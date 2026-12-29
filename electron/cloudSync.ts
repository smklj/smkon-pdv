import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

type CloudSessionTokens = {
  access_token: string;
  refresh_token: string;
  email: string;
  user_id: string;
};

export function createCloudSyncManager(params: {
  db: any;
  userDataDir: string;
  appVersion: string;
  encryptSecret: (plain: string) => string;
  decryptSecret: (stored: string) => string;
}) {
  const sessionPath = path.join(params.userDataDir, "cloud-session.dat");

  function readTokens(): CloudSessionTokens | null {
    try {
      if (!fs.existsSync(sessionPath)) return null;
      const raw = fs.readFileSync(sessionPath, "utf8").trim();
      if (!raw) return null;
      const decrypted = params.decryptSecret(raw);
      const parsed = JSON.parse(decrypted);
      if (parsed?.access_token && parsed?.refresh_token) return parsed as CloudSessionTokens;
      return null;
    } catch {
      return null;
    }
  }

  function writeTokens(tokens: CloudSessionTokens | null) {
    if (!tokens) {
      if (fs.existsSync(sessionPath)) fs.rmSync(sessionPath, { force: true });
      return;
    }
    const encrypted = params.encryptSecret(JSON.stringify(tokens));
    fs.writeFileSync(sessionPath, encrypted, { encoding: "utf8", mode: 0o600 });
  }

  async function buildClient(requireSession = false): Promise<{ client: SupabaseClient; tokens: CloudSessionTokens | null; ctx: any }> {
    const ctx = params.db.getCloudContext();
    const url = String(ctx?.supabase_url || "").trim();
    const anonKey = String(ctx?.supabase_anon_key || "").trim();
    if (!url || !anonKey) {
      throw new Error("Informe a URL do projeto Supabase e a Publishable/Anon Key em Configurações > Nuvem & Sync.");
    }
    const client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const tokens = readTokens();
    if (tokens) {
      const { data, error } = await client.auth.setSession({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token
      });
      if (!error && data.session) {
        const updated: CloudSessionTokens = {
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
          email: data.session.user.email || tokens.email,
          user_id: data.session.user.id
        };
        if (updated.access_token !== tokens.access_token || updated.refresh_token !== tokens.refresh_token) {
          writeTokens(updated);
        }
        return { client, tokens: updated, ctx };
      }
      if (requireSession) {
        const errMsg = String(error?.message || "").toLowerCase();
        const isAuthInvalid =
          error?.status === 400 ||
          error?.status === 401 ||
          errMsg.includes("invalid_grant") ||
          errMsg.includes("refresh_token_not_found") ||
          errMsg.includes("invalid refresh token") ||
          errMsg.includes("jwt");
        // NEVER delete refresh token when offline / network unreachable!
        if (isAuthInvalid) {
          writeTokens(null);
          throw new Error("Sessão na nuvem expirada. Entre novamente com seu e-mail e senha.");
        }
        throw new Error(`Sem conexão com a nuvem (${error?.message || "offline"}). A fila local será enviada quando a internet voltar.`);
      }
    } else if (requireSession) {
      throw new Error("Faça login na conta da nuvem antes de continuar.");
    }
    return { client, tokens: null, ctx };
  }

  return {
    getStatus() {
      const ctx = params.db.getCloudContext();
      const tokens = readTokens();
      const outbox = params.db.getOutboxStats();
      return {
        configured: Boolean(ctx?.supabase_url && ctx?.supabase_anon_key),
        supabaseUrl: ctx?.supabase_url || "",
        hasAnonKey: Boolean(ctx?.supabase_anon_key),
        authenticated: Boolean(tokens?.access_token),
        userEmail: tokens?.email || "",
        companyId: ctx?.company_id || null,
        companyName: ctx?.company_name || null,
        branchId: ctx?.branch_id || null,
        branchName: ctx?.branch_name || null,
        terminalId: ctx?.terminal_id || null,
        terminalCode: ctx?.terminal_code || null,
        installationId: ctx?.installation_id || "",
        syncEnabled: ctx?.sync_enabled === 1,
        lastSyncAt: ctx?.last_sync_at || null,
        lastSyncError: ctx?.last_sync_error || null,
        outbox
      };
    },

    configure(supabaseUrl: string, supabaseAnonKey?: string) {
      const cleanUrl = String(supabaseUrl || "").trim();
      if (cleanUrl) {
        let parsed: URL;
        try { parsed = new URL(cleanUrl); } catch { throw new Error("URL do Supabase inválida. Use o formato https://seu-projeto.supabase.co"); }
        if (parsed.protocol !== "https:") throw new Error("A URL do Supabase deve usar HTTPS.");
      }
      params.db.saveCloudContext({
        supabase_url: cleanUrl || null,
        ...(supabaseAnonKey && supabaseAnonKey.trim() ? { supabase_anon_key: supabaseAnonKey.trim() } : {})
      });
      return this.getStatus();
    },

    async signIn(email: string, password: string) {
      const { client } = await buildClient(false);
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password
      });
      if (error || !data.session) {
        throw new Error(error?.message || "Não foi possível autenticar no Supabase.");
      }
      writeTokens({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        email: data.session.user.email || email.trim(),
        user_id: data.session.user.id
      });
      return this.getStatus();
    },

    async signUp(email: string, password: string) {
      const { client } = await buildClient(false);
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password
      });
      if (error) throw new Error(error.message || "Não foi possível criar a conta.");
      if (data.session) {
        writeTokens({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
          email: data.session.user.email || email.trim(),
          user_id: data.session.user.id
        });
      }
      return {
        status: this.getStatus(),
        confirmationRequired: !data.session
      };
    },

    async signOut() {
      try {
        const { client, tokens } = await buildClient(false);
        if (tokens) await client.auth.signOut();
      } catch { /* ignore remote error on local signout */ }
      writeTokens(null);
      params.db.saveCloudContext({ sync_enabled: false });
      return this.getStatus();
    },

    async listTenants() {
      const { client, tokens } = await buildClient(true);
      const { data: memberships, error: mErr } = await client
        .from("company_memberships")
        .select("company_id, role, status")
        .eq("user_id", tokens!.user_id)
        .eq("status", "active");
      if (mErr) throw new Error(mErr.message);
      if (!memberships?.length) return [];

      const companyIds = memberships.map((m) => m.company_id);
      const [{ data: companies, error: cErr }, { data: branches, error: bErr }] = await Promise.all([
        client.from("companies").select("id, legal_name, trade_name, tax_document, status").in("id", companyIds),
        client.from("branches").select("id, company_id, code, name, status").in("company_id", companyIds).eq("status", "active")
      ]);
      if (cErr) throw new Error(cErr.message);
      if (bErr) throw new Error(bErr.message);

      return (companies || []).map((c) => ({
        ...c,
        role: memberships.find((m) => m.company_id === c.id)?.role || "viewer",
        branches: (branches || []).filter((b) => b.company_id === c.id)
      }));
    },

    async createCompany(input: { legalName: string; tradeName: string; taxDocument?: string; branchName?: string }) {
      const { client } = await buildClient(true);
      const { data, error } = await client.rpc("create_company_with_owner", {
        p_legal_name: input.legalName.trim(),
        p_trade_name: input.tradeName.trim(),
        p_branch_name: input.branchName?.trim() || "Matriz",
        p_branch_code: "MATRIZ"
      });
      if (error) throw new Error(error.message || "Falha ao criar empresa na nuvem.");
      const companyId = (data as { company_id?: string } | null)?.company_id;
      if (companyId && input.taxDocument?.trim()) {
        await client.from("companies").update({ tax_document: input.taxDocument.trim() }).eq("id", companyId);
      }
      return data;
    },

    async bindTerminal(input: {
      companyId: string;
      companyName: string;
      branchId: string;
      branchName: string;
      terminalCode: string;
      displayName: string;
      enableSync?: boolean;
    }) {
      const { client, ctx } = await buildClient(true);
      const code = input.terminalCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 24) || "CAIXA-01";
      const { data: existing, error: findErr } = await client
        .from("terminals")
        .select("id, terminal_code, status")
        .eq("installation_id", ctx.installation_id)
        .maybeSingle();
      if (findErr) throw new Error(findErr.message);

      let terminalId = existing?.id || null;
      if (existing) {
        if (existing.status === "revoked" || existing.status === "blocked") {
          throw new Error("Este terminal foi revogado ou bloqueado pelo administrador na nuvem.");
        }
        const { error: updErr } = await client
          .from("terminals")
          .update({
            display_name: input.displayName.trim() || "PDV Principal",
            app_version: params.appVersion,
            last_seen_at: new Date().toISOString()
          })
          .eq("id", existing.id);
        if (updErr) throw new Error(updErr.message);
      } else {
        const { data: created, error: insErr } = await client
          .from("terminals")
          .insert({
            company_id: input.companyId,
            branch_id: input.branchId,
            terminal_code: code,
            display_name: input.displayName.trim() || "PDV Principal",
            installation_id: ctx.installation_id,
            app_version: params.appVersion,
            platform: process.platform === "win32" ? "windows" : process.platform,
            status: "active",
            last_seen_at: new Date().toISOString()
          })
          .select("id")
          .single();
        if (insErr || !created) throw new Error(insErr?.message || "Não foi possível registrar o terminal.");
        terminalId = created.id;
      }

      params.db.saveCloudContext({
        company_id: input.companyId,
        company_name: input.companyName,
        branch_id: input.branchId,
        branch_name: input.branchName,
        terminal_id: terminalId,
        terminal_code: existing?.terminal_code || code,
        sync_enabled: input.enableSync !== false,
        last_sync_error: null
      });
      return this.getStatus();
    },

    setSyncEnabled(enabled: boolean) {
      const ctx = params.db.getCloudContext();
      if (enabled && (!ctx?.company_id || !ctx?.branch_id || !ctx?.terminal_id)) {
        throw new Error("Vincule uma empresa, filial e terminal antes de ativar a sincronização.");
      }
      params.db.saveCloudContext({ sync_enabled: enabled });
      return this.getStatus();
    },

    listOutbox(limit = 50) {
      return params.db.listSyncOutbox(limit);
    },

    retryFailed() {
      return params.db.retryFailedOutboxEvents();
    },

    syncNow: (() => {
      let inFlight = false;
      let lastPullAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
      return async function syncNow(): Promise<{ synced: number; pulled?: number; skipped?: boolean; error?: string }> {
        if (inFlight) return { synced: 0, skipped: true };
        const ctx = params.db.getCloudContext();
        if (!ctx || ctx.sync_enabled !== 1 || !ctx.company_id || !ctx.branch_id || !ctx.terminal_id) {
          return { synced: 0, skipped: true };
        }
        const tokens = readTokens();
        if (!tokens) {
          return { synced: 0, skipped: true };
        }
        inFlight = true;
        try {
          const events = params.db.claimPendingOutboxEvents(25) as any[];
          try {
            const { client } = await buildClient(true);
            const { data: termRow, error: termErr } = await client
              .from("terminals")
              .select("status")
              .eq("id", ctx.terminal_id)
              .maybeSingle();
            if (termErr) throw new Error(termErr.message);
            if (termRow && (termRow.status === "revoked" || termRow.status === "blocked")) {
              params.db.saveCloudContext({ sync_enabled: false, last_sync_error: "Terminal revogado na nuvem." });
              for (const ev of events) {
                params.db.markOutboxRetry(ev.id, "Terminal revogado na nuvem.", 3600, true);
              }
              return { synced: 0, error: "Terminal revogado na nuvem." };
            }

            if (events.length) {
              const rowsToInsert = events.map((ev) => ({
                company_id: ev.company_id,
                branch_id: ev.branch_id,
                terminal_id: ev.terminal_id,
                entity_type: ev.entity_type,
                entity_id: ev.entity_id,
                operation: ev.operation,
                client_event_id: ev.id,
                payload: {
                  schema_version: ev.schema_version,
                  data: JSON.parse(ev.payload_json)
                },
                client_created_at: ev.occurred_at
              }));

              const { error: upErr } = await client
                .from("sync_events")
                .upsert(rowsToInsert, { onConflict: "company_id,client_event_id", ignoreDuplicates: true });
              if (upErr) throw new Error(upErr.message);

              params.db.markOutboxSynced(events.map((e) => e.id));
            }

            // Pull sync multi-terminal: aplica alterações de produtos e clientes de outros caixas
            let pulled = 0;
            const { data: remoteEvents, error: pullErr } = await client
              .from("sync_events")
              .select("entity_type, entity_id, payload, created_at")
              .eq("company_id", ctx.company_id)
              .neq("terminal_id", ctx.terminal_id)
              .in("entity_type", ["product", "customer"])
              .gt("created_at", lastPullAt)
              .order("created_at", { ascending: true })
              .limit(100);
            if (!pullErr && Array.isArray(remoteEvents) && remoteEvents.length) {
              for (const rev of remoteEvents) {
                const payloadData = (rev.payload as any)?.data;
                if (payloadData && params.db.applyRemoteSyncEvent(rev.entity_type, rev.entity_id, payloadData)) {
                  pulled++;
                }
                if (rev.created_at && String(rev.created_at) > lastPullAt) {
                  lastPullAt = String(rev.created_at);
                }
              }
            }

            await client.from("terminals").update({ last_seen_at: new Date().toISOString() }).eq("id", ctx.terminal_id);
            if (events.length || pulled > 0) {
              params.db.saveCloudContext({ last_sync_at: new Date().toISOString(), last_sync_error: null });
            }
            return { synced: events.length, pulled };
          } catch (err) {
            const message = err instanceof Error ? err.message : "Erro ao sincronizar com a nuvem.";
            for (const ev of events) {
              const attempts = Number(ev.attempt_count || 0) + 1;
              const jitter = Math.floor(Math.random() * 5);
              const delay = Math.min(3600, 5 * Math.pow(2, Math.min(9, attempts)) + jitter);
              params.db.markOutboxRetry(ev.id, message, delay, false);
            }
            params.db.saveCloudContext({ last_sync_error: message.slice(0, 300) });
            return { synced: 0, error: message };
          }
        } finally {
          inFlight = false;
        }
      };
    })()
  };
}
