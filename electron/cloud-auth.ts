import { app, ipcMain, safeStorage } from "electron";
import { createClient, type Session } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";

const SUPABASE_URL = "https://xupnslgygooozxfslaau.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_b4_a6fy2i-INkJN4ZGJWlw_BcvIl6yM";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: false,
    detectSessionInUrl: false,
    flowType: "pkce"
  }
});

// Keep only an in-flight restore; failed/offline attempts must remain retryable.
let restorePromise: Promise<void> | null = null;

function sessionFilePath(): string {
  return path.join(app.getPath("userData"), "cloud-session.dat");
}

function persistSession(session: Session | null): void {
  const filename = sessionFilePath();
  if (!session) {
    try { fs.rmSync(filename, { force: true }); } catch { /* best effort */ }
    return;
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("O Windows não disponibilizou armazenamento criptografado para a sessão.");
  }
  const encrypted = safeStorage.encryptString(JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token
  }));
  const temporary = filename + ".tmp";
  fs.writeFileSync(temporary, encrypted, { mode: 0o600 });
  fs.renameSync(temporary, filename);
}

async function restoreSession(): Promise<void> {
  if (restorePromise) return restorePromise;

  const attempt = (async () => {
    const filename = sessionFilePath();
    if (!fs.existsSync(filename)) return;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Não foi possível desbloquear a sessão salva com segurança.");
    }
    try {
      const encrypted = fs.readFileSync(filename);
      const stored = JSON.parse(safeStorage.decryptString(encrypted)) as {
        access_token?: string;
        refresh_token?: string;
      };
      if (!stored.access_token || !stored.refresh_token) throw new Error("Sessão local inválida.");
      const { data, error } = await supabase.auth.setSession({
        access_token: stored.access_token,
        refresh_token: stored.refresh_token
      });
      if (error || !data.session) throw error || new Error("Sessão expirada.");
      persistSession(data.session);
    } catch {
      // Preserve encrypted credentials on transient failures; a later auth call retries.
    }
  })();

  restorePromise = attempt;
  try {
    await attempt;
  } finally {
    if (restorePromise === attempt) restorePromise = null;
  }
}

supabase.auth.onAuthStateChange((_event, session) => {
  try { persistSession(session); } catch { /* handlers report persistence failures */ }
});

function assertTrustedFrame(event: Electron.IpcMainInvokeEvent): void {
  if (event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Origem IPC não autorizada.");
  }
}

function installationId(): string {
  const filename = path.join(app.getPath("userData"), "installation-id");
  try {
    const existing = fs.readFileSync(filename, "utf8").trim();
    if (/^[0-9a-f-]{36}$/i.test(existing)) return existing;
  } catch { /* create below */ }
  const id = randomUUID();
  fs.writeFileSync(filename, id, { encoding: "utf8", mode: 0o600 });
  return id;
}

export function registerCloudAuthHandlers(): void {
  ipcMain.handle("cloud-auth:status", async (event) => {
    assertTrustedFrame(event);
    await restoreSession();
    const { data } = await supabase.auth.getUser();
    return { configured: true, authenticated: Boolean(data.user), user: data.user ? {
      id: data.user.id, email: data.user.email ?? null
    } : null };
  });

  ipcMain.handle("cloud-auth:sign-in", async (event, email: string, password: string) => {
    assertTrustedFrame(event);
    await restoreSession();
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== "string" || password.length < 8 || password.length > 256) {
      throw new Error("Informe um e-mail válido e uma senha de 8 a 256 caracteres.");
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(), password
    });
    if (error || !data.session || !data.user) {
      throw new Error(error?.message || "Não foi possível autenticar a conta.");
    }
    try {
      persistSession(data.session);
    } catch (persistError) {
      await supabase.auth.signOut();
      throw persistError;
    }
    return { id: data.user.id, email: data.user.email ?? null };
  });


  ipcMain.handle("cloud-auth:sign-up", async (event, email: string, password: string) => {
    assertTrustedFrame(event);
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== "string" || password.length < 10 || password.length > 128) {
      throw new Error("Informe um e-mail válido e uma senha de 10 a 128 caracteres.");
    }
    const { data, error } = await supabase.auth.signUp({ email: email.trim().toLowerCase(), password });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error("Não foi possível criar a conta.");
    if (data.session) persistSession(data.session);
    return { id: data.user.id, email: data.user.email ?? null, confirmationRequired: !data.session };
  });

  ipcMain.handle("cloud-auth:bootstrap-company", async (event, input: {
    legalName: string; tradeName: string; branchName: string; branchCode: string; terminalName: string;
  }) => {
    assertTrustedFrame(event);
    await restoreSession();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) throw new Error("Entre na conta SMKON antes de cadastrar a empresa.");
    const clean = {
      legal_name: String(input?.legalName || "").trim().slice(0, 160),
      trade_name: String(input?.tradeName || "").trim().slice(0, 120),
      branch_name: String(input?.branchName || "").trim().slice(0, 100),
      branch_code: String(input?.branchCode || "MATRIZ").trim().toUpperCase().slice(0, 20),
      terminal_name: String(input?.terminalName || "Terminal 01").trim().slice(0, 80),
      installation_id: installationId()
    };
    if (clean.legal_name.length < 2 || clean.trade_name.length < 2 || clean.branch_name.length < 2 || clean.terminal_name.length < 2) {
      throw new Error("Preencha razão social, nome fantasia, filial e identificação do terminal.");
    }
    const { data, error } = await supabase.rpc("bootstrap_company_with_terminal", {
      p_legal_name: clean.legal_name,
      p_trade_name: clean.trade_name,
      p_branch_name: clean.branch_name,
      p_branch_code: clean.branch_code || "MATRIZ",
      p_terminal_name: clean.terminal_name,
      p_installation_id: clean.installation_id,
      p_app_version: app.getVersion()
    });
    if (error) throw new Error(error.message);
    const result = data as { company_id: string; branch_id: string; terminal_id: string };
    if (!result?.company_id || !result.branch_id || !result.terminal_id) throw new Error("O servidor não retornou os identificadores da empresa, filial e terminal.");
    return { ...result, installation_id: clean.installation_id };
  });

  ipcMain.handle("cloud-auth:create-terminal-invitation", async (event, input: {
    companyId: string; branchId: string; role: "manager" | "cashier" | "inventory" | "viewer";
  }) => {
    assertTrustedFrame(event);
    await restoreSession();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) throw new Error("Entre na conta SMKON antes de gerar um convite.");
    const companyId = String(input?.companyId || "");
    const branchId = String(input?.branchId || "");
    const role = input?.role;
    if (!/^[0-9a-f-]{36}$/i.test(companyId) || !/^[0-9a-f-]{36}$/i.test(branchId) ||
        !["manager", "cashier", "inventory", "viewer"].includes(role)) {
      throw new Error("Dados do convite inválidos.");
    }
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
    const { data, error } = await supabase.rpc("create_terminal_invitation", {
      p_company_id: companyId,
      p_branch_id: branchId,
      p_role: role,
      p_token_hash: tokenHash
    });
    if (error) throw new Error(error.message);
    const result = data as { invitation_id?: string; expires_at?: string };
    if (!result?.invitation_id || !result.expires_at) throw new Error("O servidor não confirmou a criação do convite.");
    return { token, expires_at: result.expires_at };
  });

  ipcMain.handle("cloud-auth:accept-terminal-invitation", async (event, input: {
    token: string; terminalName: string;
  }) => {
    assertTrustedFrame(event);
    await restoreSession();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) throw new Error("Entre na conta SMKON antes de vincular este terminal.");
    const token = String(input?.token || "").trim();
    const terminalName = String(input?.terminalName || "").trim().slice(0, 80);
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token) || terminalName.length < 2) {
      throw new Error("Informe um convite válido e o nome deste terminal.");
    }
    const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
    const localInstallationId = installationId();
    const { data, error } = await supabase.rpc("accept_terminal_invitation", {
      p_token_hash: tokenHash,
      p_terminal_name: terminalName,
      p_installation_id: localInstallationId,
      p_app_version: app.getVersion()
    });
    if (error) throw new Error(error.message);
    const result = data as { company_id?: string; branch_id?: string; terminal_id?: string };
    if (!result?.company_id || !result.branch_id || !result.terminal_id) {
      throw new Error("O servidor não confirmou o vínculo deste terminal.");
    }
    return { ...result, installation_id: localInstallationId };
  });

  ipcMain.handle("cloud-auth:sign-out", async (event) => {
    assertTrustedFrame(event);
    await restoreSession();
    const { error } = await supabase.auth.signOut();
    persistSession(null);
    if (error) throw new Error(error.message);
    return { success: true };
  });
}


export type PendingCloudEvent = {
  id: string;
  client_event_id: string;
  company_id: string;
  branch_id: string;
  terminal_id: string | null;
  entity_type: string;
  entity_id: string;
  operation: "upsert" | "delete";
  payload_json: string;
  created_at: string;
};

export async function uploadCloudEvents(events: PendingCloudEvent[]): Promise<{
  accepted: string[];
  failed: Array<{ id: string; message: string }>;
}> {
  await restoreSession();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Autenticação SaaS necessária para sincronizar.");

  const accepted: string[] = [];
  const failed: Array<{ id: string; message: string }> = [];
  for (const event of events.slice(0, 100)) {
    try {
      if (!event.id || !event.client_event_id || !event.company_id || !event.branch_id ||
          !event.entity_type || !event.entity_id || !["upsert", "delete"].includes(event.operation)) {
        throw new Error("Evento de sincronização incompleto ou inválido.");
      }
      const payload = JSON.parse(event.payload_json || "{}");
      const createdAt = new Date(event.created_at.endsWith("Z") ? event.created_at : event.created_at + "Z");
      if (!Number.isFinite(createdAt.getTime())) throw new Error("Data de criação do evento inválida.");

      // Idempotency is scoped to the explicit client_event_id conflict target.
      // Other unique violations must remain failures and must never acknowledge the local event.
      const { error } = await supabase.from("sync_events").upsert({
        company_id: event.company_id,
        branch_id: event.branch_id,
        terminal_id: event.terminal_id,
        entity_type: event.entity_type,
        entity_id: event.entity_id,
        operation: event.operation,
        payload,
        client_event_id: event.client_event_id,
        client_created_at: createdAt.toISOString()
      }, { onConflict: "company_id,client_event_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      accepted.push(event.id);
    } catch (error) {
      failed.push({ id: event.id, message: error instanceof Error ? error.message : "Falha desconhecida" });
    }
  }
  return { accepted, failed };
}

export type RemoteCloudEvent = {
  id:string;
  company_id:string;
  branch_id:string;
  terminal_id:string|null;
  entity_type:string;
  entity_id:string;
  operation:"upsert"|"delete";
  payload:unknown;
  client_event_id:string;
  client_created_at:string;
  server_received_at:string;
};

export async function downloadCloudEvents(
  companyId:string,
  branchId:string,
  cursor:{server_received_at:string;id:string}|null,
  requestedLimit=200
):Promise<{events:RemoteCloudEvent[];nextCursor:{server_received_at:string;id:string}|null;hasMore:boolean}> {
  await restoreSession();
  const {data:userData,error:userError}=await supabase.auth.getUser();
  if(userError || !userData.user) throw new Error("Autenticação SaaS necessária para receber atualizações.");
  if(!companyId || !branchId) throw new Error("Empresa e filial são obrigatórias para baixar eventos.");
  const limit=Math.max(1,Math.min(200,Math.trunc(requestedLimit)||200));
  let request:any=supabase.from("sync_events")
    .select("id,company_id,branch_id,terminal_id,entity_type,entity_id,operation,payload,client_event_id,client_created_at,server_received_at")
    .eq("company_id",companyId)
    .eq("branch_id",branchId)
    .order("server_received_at",{ascending:true})
    .order("id",{ascending:true})
    .limit(limit);
  if(cursor) {
    const timestamp=cursor.server_received_at;
    if(!Number.isFinite(new Date(timestamp).getTime()) || !cursor.id) throw new Error("Cursor remoto inválido.");
    request=request.or(`server_received_at.gt.${timestamp},and(server_received_at.eq.${timestamp},id.gt.${cursor.id})`);
  }
  const {data,error}=await request;
  if(error) throw new Error(error.message);
  const events=(data||[]) as RemoteCloudEvent[];
  const last=events[events.length-1];
  return {
    events,
    nextCursor:last?{server_received_at:last.server_received_at,id:last.id}:cursor,
    hasMore:events.length===limit
  };
}
