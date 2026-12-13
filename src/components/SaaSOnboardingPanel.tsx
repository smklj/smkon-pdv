import { useEffect, useState, type FormEvent } from "react";
import { Building2, CheckCircle2, KeyRound, Monitor, Store, Users } from "lucide-react";

type CloudStatus = { configured: boolean; authenticated: boolean; user: { id: string; email: string | null } | null };
type Context = { company_id: string | null; branch_id: string | null; terminal_id: string | null; installation_id: string | null; updated_at: string };
type InviteRole = "manager" | "cashier" | "inventory" | "viewer";

export default function SaaSOnboardingPanel() {
  const [status, setStatus] = useState<CloudStatus>({ configured: false, authenticated: false, user: null });
  const [context, setContext] = useState<Context | null>(null);
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [setupMode, setSetupMode] = useState<"create" | "join">("create");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [company, setCompany] = useState({ legalName: "", tradeName: "", branchName: "Matriz", branchCode: "MATRIZ", terminalName: "Terminal 01" });
  const [inviteToken, setInviteToken] = useState("");
  const [terminalName, setTerminalName] = useState("Terminal 02");
  const [inviteRole, setInviteRole] = useState<InviteRole>("cashier");
  const [generatedInvite, setGeneratedInvite] = useState<{ token: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const [s, c] = await Promise.all([window.smkon.cloudAuthStatus(), window.smkon.getSyncContext()]);
    setStatus(s);
    setContext(c);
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
          setMessage("Conta criada e autenticada. Agora crie uma empresa ou use um convite.");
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
      setMessage("Empresa, filial e primeiro terminal criados. Esta instalação está vinculada ao ambiente.");
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível criar a empresa."); }
    finally { setBusy(false); }
  }

  async function acceptInvite(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const result = await window.smkon.cloudAcceptTerminalInvitation({ token: inviteToken.trim(), terminalName });
      await window.smkon.setSyncContext({ companyId: result.company_id, branchId: result.branch_id, terminalId: result.terminal_id, installationId: result.installation_id });
      setInviteToken("");
      await refresh();
      setMessage("Terminal vinculado à empresa e filial do convite. A sincronização pode ser iniciada neste computador.");
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível vincular o terminal."); }
    finally { setBusy(false); }
  }

  async function createInvite(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setMessage(""); setGeneratedInvite(null);
    try {
      if (!context?.company_id || !context.branch_id) throw new Error("Esta instalação não possui empresa e filial vinculadas.");
      const result = await window.smkon.cloudCreateTerminalInvitation({ companyId: context.company_id, branchId: context.branch_id, role: inviteRole });
      setGeneratedInvite(result);
      setMessage("Convite criado. Ele pode ser utilizado uma única vez e expira em 30 minutos.");
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível gerar o convite."); }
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
      <div><span className="eyebrow">ONBOARDING SAAS</span><h3>Ative seu ambiente SMKON</h3><p>Conecte sua conta, configure a empresa e vincule outros computadores com convites seguros.</p></div>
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
      {!context?.company_id ? <>
        <div className="saas-mode-switch">
          <button type="button" className={setupMode === "create" ? "active" : ""} onClick={() => {setSetupMode("create");setError("");setMessage("");}}>Criar empresa</button>
          <button type="button" className={setupMode === "join" ? "active" : ""} onClick={() => {setSetupMode("join");setError("");setMessage("");}}>Vincular por convite</button>
        </div>
        {setupMode === "create" ? <form className="saas-login saas-tenant-form" onSubmit={createTenant}>
          <div className="saas-onboarding-heading"><div><h3><Building2 size={17}/> Dados da empresa</h3><p>O usuário atual será o proprietário (owner) da empresa criada.</p></div></div>
          <div className="saas-onboarding-grid">
            <label>Razão social<input required minLength={2} maxLength={160} value={company.legalName} onChange={e=>setCompany(v=>({...v,legalName:e.target.value}))} placeholder="Razão social"/></label>
            <label>Nome fantasia<input required minLength={2} maxLength={120} value={company.tradeName} onChange={e=>setCompany(v=>({...v,tradeName:e.target.value}))} placeholder="Nome da loja"/></label>
            <label>Primeira filial<input required minLength={2} value={company.branchName} onChange={e=>setCompany(v=>({...v,branchName:e.target.value}))} placeholder="Matriz"/></label>
            <label>Código da filial<input required maxLength={20} value={company.branchCode} onChange={e=>setCompany(v=>({...v,branchCode:e.target.value.toUpperCase()}))} placeholder="MATRIZ"/></label>
            <label>Nome deste terminal<input required minLength={2} value={company.terminalName} onChange={e=>setCompany(v=>({...v,terminalName:e.target.value}))} placeholder="Terminal 01"/></label>
          </div>
          <button className="primary" type="submit" disabled={busy}><Store size={16}/>{busy ? "Provisionando..." : "Criar empresa e vincular terminal"}</button>
        </form> : <form className="saas-login saas-tenant-form" onSubmit={acceptInvite}>
          <div className="saas-onboarding-heading"><div><h3><KeyRound size={17}/> Vincular a uma empresa existente</h3><p>Use o código temporário gerado por um administrador em outro terminal. O convite é de uso único.</p></div></div>
          <div className="saas-onboarding-grid">
            <label className="saas-invite-full">Código do convite<input required minLength={40} maxLength={60} autoComplete="off" spellCheck={false} value={inviteToken} onChange={e=>setInviteToken(e.target.value.trim())} placeholder="Cole aqui o código recebido"/></label>
            <label>Nome deste terminal<input required minLength={2} maxLength={80} value={terminalName} onChange={e=>setTerminalName(e.target.value)} placeholder="Ex.: Caixa 02"/></label>
          </div>
          <button className="primary" type="submit" disabled={busy || inviteToken.trim().length < 40}><Users size={16}/>{busy ? "Validando convite..." : "Vincular este terminal"}</button>
        </form>}
      </> : <>
        <div className="saas-onboarding-complete"><CheckCircle2 size={20}/><div><b>Terminal vinculado</b><p>Esta instalação está associada à empresa e filial cadastradas na nuvem.</p><small>Empresa: {context.company_id}<br/>Filial: {context.branch_id}<br/>Terminal: {context.terminal_id}</small></div><Monitor size={22}/></div>
        <form className="saas-login saas-tenant-form saas-invitation-panel" onSubmit={createInvite}>
          <div className="saas-onboarding-heading"><div><h3><Users size={17}/> Adicionar outro terminal</h3><p>Gere um convite de uso único para vincular outro computador à mesma empresa e filial. Validade de 30 minutos.</p></div></div>
          <div className="saas-onboarding-grid">
            <label>Perfil inicial do novo usuário<select value={inviteRole} onChange={e=>setInviteRole(e.target.value as InviteRole)}><option value="cashier">Operador de caixa</option><option value="inventory">Estoque</option><option value="manager">Gerente</option><option value="viewer">Somente consulta</option></select></label>
          </div>
          <button className="primary" type="submit" disabled={busy || !context.branch_id}>{busy ? "Gerando convite..." : "Gerar convite seguro"}</button>
          {generatedInvite && <div className="saas-invite-result"><b>Convite temporário</b><p>Compartilhe este código com o usuário do outro computador. Ele será exibido somente nesta tela e não é armazenado em texto puro no servidor.</p><input aria-label="Código do convite" readOnly value={generatedInvite.token} onFocus={e=>e.currentTarget.select()}/><small>Expira em: {new Date(generatedInvite.expires_at).toLocaleString("pt-BR")}</small></div>}
        </form>
      </>}
    </>}
    {message && <div className="saas-inline-success">{message}</div>}
    {error && <div className="auth-error">{error}</div>}
  </section>;
}
