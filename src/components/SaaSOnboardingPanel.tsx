import { useEffect, useState, type FormEvent } from "react";
import { Building2, CheckCircle2, Cloud, Monitor, Store } from "lucide-react";

type CloudStatus = { configured: boolean; authenticated: boolean; user: { id: string; email: string | null } | null };
type Context = { company_id: string | null; branch_id: string | null; terminal_id: string | null; installation_id: string | null; updated_at: string };

export default function SaaSOnboardingPanel() {
  const [status, setStatus] = useState<CloudStatus>({ configured: false, authenticated: false, user: null });
  const [context, setContext] = useState<Context | null>(null);
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [company, setCompany] = useState({ legalName: "", tradeName: "", branchName: "Matriz", branchCode: "MATRIZ", terminalName: "Terminal 01" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const [s, c] = await Promise.all([window.smkon.cloudAuthStatus(), window.smkon.getSyncContext()]);
    setStatus(s); setContext(c);
  }
  useEffect(() => { refresh().catch(e => setError(e instanceof Error ? e.message : "Falha ao carregar o estado SaaS.")); }, []);

  async function submitAuth(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (mode === "signup") {
        const result = await window.smkon.cloudSignUp(email.trim(), password);
        setPassword("");
        if (result.confirmationRequired) {
          setMode("login");
          setMessage("Conta criada. Confirme seu e-mail pelo link enviado e depois entre nesta tela.");
        } else {
          await refresh();
          setMessage("Conta criada e autenticada. Agora configure sua empresa.");
        }
      } else {
        await window.smkon.cloudSignIn(email.trim(), password);
        setPassword("");
        await refresh();
        setMessage("Acesso à SMKON Cloud confirmado.");
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível autenticar."); }
    finally { setBusy(false); }
  }

  async function createTenant(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const result = await window.smkon.cloudBootstrapCompany(company);
      await window.smkon.setSyncContext({ companyId: result.company_id, branchId: result.branch_id, terminalId: result.terminal_id, installationId: result.installation_id });
      await refresh();
      setMessage("Empresa, filial e terminal criados. Esta instalação está vinculada ao ambiente.");
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível criar a empresa."); }
    finally { setBusy(false); }
  }

  async function disconnect() {
    setBusy(true); setError("");
    try { await window.smkon.cloudSignOut(); await refresh(); setMessage("Conta desconectada. O PDV local continua funcionando."); }
    catch (e) { setError(e instanceof Error ? e.message : "Falha ao desconectar."); }
    finally { setBusy(false); }
  }

  return <section className="panel saas-onboarding">
    <div className="saas-onboarding-heading">
      <div><span className="eyebrow">ONBOARDING SAAS</span><h3>Ative seu ambiente SMKON</h3><p>Crie ou conecte sua conta, cadastre a empresa e associe este computador como primeiro terminal.</p></div>
      <span className={status.authenticated ? "saas-status is-connected" : "saas-status is-disconnected"}><span className="online-dot"/>{status.authenticated ? "Autenticado" : "Não autenticado"}</span>
    </div>
    {!status.authenticated ? <form className="saas-login" onSubmit={submitAuth}>
      <div className="saas-mode-switch"><button type="button" className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>Criar conta</button><button type="button" className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>Já tenho conta</button></div>
      <div className="saas-onboarding-grid">
        <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="voce@empresa.com.br"/></label>
        <label>Senha {mode === "signup" ? "(mínimo 10 caracteres)" : ""}<input type="password" required minLength={mode === "signup" ? 10 : 8} autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder="Senha da conta"/></label>
      </div>
      <button className="primary" type="submit" disabled={busy || !status.configured}>{busy ? "Aguarde..." : mode === "signup" ? "Criar conta SMKON" : "Entrar na SMKON Cloud"}</button>
      {!status.configured && <small>Supabase não está configurado neste terminal.</small>}
    </form> : <>
      <div className="saas-account"><div className="saas-account-avatar">{(status.user?.email || "SM").slice(0,2).toUpperCase()}</div><div><b>{status.user?.email}</b><span>Conta autenticada</span></div><CheckCircle2 size={19}/><button className="secondary" type="button" onClick={disconnect} disabled={busy}>Sair</button></div>
      {!context?.company_id ? <form className="saas-login saas-tenant-form" onSubmit={createTenant}>
        <div className="saas-onboarding-heading"><div><h3><Building2 size={17}/> Dados da empresa</h3><p>O usuário atual será o proprietário (owner) da empresa criada.</p></div></div>
        <div className="saas-onboarding-grid">
          <label>Razão social<input required minLength={2} maxLength={160} value={company.legalName} onChange={e=>setCompany(v=>({...v,legalName:e.target.value}))} placeholder="Razão social"/></label>
          <label>Nome fantasia<input required minLength={2} maxLength={120} value={company.tradeName} onChange={e=>setCompany(v=>({...v,tradeName:e.target.value}))} placeholder="Nome da loja"/></label>
          <label>Primeira filial<input required minLength={2} value={company.branchName} onChange={e=>setCompany(v=>({...v,branchName:e.target.value}))} placeholder="Matriz"/></label>
          <label>Código da filial<input required maxLength={20} value={company.branchCode} onChange={e=>setCompany(v=>({...v,branchCode:e.target.value.toUpperCase()}))} placeholder="MATRIZ"/></label>
          <label>Nome deste terminal<input required minLength={2} value={company.terminalName} onChange={e=>setCompany(v=>({...v,terminalName:e.target.value}))} placeholder="Terminal 01"/></label>
        </div>
        <button className="primary" type="submit" disabled={busy}><Store size={16}/>{busy ? "Provisionando..." : "Criar empresa e vincular terminal"}</button>
      </form> : <div className="saas-onboarding-complete"><CheckCircle2 size={20}/><div><b>Primeiro acesso configurado</b><p>Empresa, filial e terminal já estão associados a esta instalação.</p><small>Empresa: {context.company_id}<br/>Filial: {context.branch_id}<br/>Terminal: {context.terminal_id}</small></div><Monitor size={22}/></div>}
    </>}
    {message && <div className="saas-inline-success">{message}</div>}
    {error && <div className="auth-error">{error}</div>}
  </section>;
}
