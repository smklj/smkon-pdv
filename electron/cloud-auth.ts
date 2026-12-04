import { app, ipcMain, safeStorage } from "electron";
import { createClient, type Session } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";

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

let restoreAttempted = false;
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
  if (restoreAttempted) return restorePromise || Promise.resolve();
  restoreAttempted = true;
  restorePromise = (async () => {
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
      persistSession(null);
    }
  })();
  return restorePromise;
}

supabase.auth.onAuthStateChange((_event, session) => {
  try { persistSession(session); } catch { /* handlers report persistence failures */ }
});

function assertTrustedFrame(event: Electron.IpcMainInvokeEvent): void {
  if (event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Origem IPC não autorizada.");
  }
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
    if (typeof email !== "string" || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) ||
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

  ipcMain.handle("cloud-auth:sign-out", async (event) => {
    assertTrustedFrame(event);
    await restoreSession();
    const { error } = await supabase.auth.signOut();
    persistSession(null);
    if (error) throw new Error(error.message);
    return { success: true };
  });
}
