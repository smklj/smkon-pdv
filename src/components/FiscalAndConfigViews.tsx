import { useState } from "react";
import type { FormEvent } from "react";
import {
  CheckCircle2, Clock, FileCheck2, KeyRound, Printer, RefreshCw,
  ShieldAlert, Store, CreditCard, Wallet, X, AlertTriangle, Send, Cloud, CloudOff
} from "lucide-react";
import type { CloudStatus, CloudTenant, FiscalDocument, FiscalSettings, PaymentIntegrations, PrinterSettings, SyncOutboxItem } from "../types";
import { dateTime } from "./PosModals";
import { ModalBackdrop } from "./ModalBackdrop";

type StoreForm = {
  store_name: string;
  legal_name: string;
  document: string;
  phone: string;
  address: string;
  city: string;
  pix_key: string;
  receipt_footer: string;
  low_stock_threshold: string;
};

const OUTBOX_STATUS_LABEL: Record<SyncOutboxItem["status"], string> = {
  pending: "Pendente",
  processing: "Enviando",
  synced: "Sincronizado",
  failed: "Falhou"
};

const OUTBOX_ENTITY_LABEL: Record<string, string> = {
  sale: "Venda",
  sale_item: "Item de venda",
  customer: "Cliente",
  product: "Produto",
  supplier: "Fornecedor",
  purchase: "Compra",
  cash_session: "Sessão de caixa",
  fiscal_document: "Documento fiscal",
  accounts_receivable: "Conta a receber",
  receivable_payment: "Recebimento",
  service_order: "Ordem de serviço",
  lead: "Lead",
  task: "Tarefa",
  stock_movement: "Movimentação de estoque"
};

const OUTBOX_OPERATION_LABEL: Record<string, string> = {
  create: "Criação",
  update: "Atualização",
  delete: "Exclusão",
  cancel: "Cancelamento",
  upsert: "Sincronização",
  "sale.created": "Venda concluída",
  "sale.cancelled": "Venda cancelada",
  "cash.opened": "Caixa aberto",
  "cash.closed": "Caixa fechado"
};

const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT",
  "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"
];

export function FiscalDocumentsView({
  documents,
  fiscalSettings,
  onRefresh,
  onNotice
}: {
  documents: FiscalDocument[];
  fiscalSettings: FiscalSettings | null;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
}) {
  const [cancelTarget, setCancelTarget] = useState<FiscalDocument | null>(null);
  const [cancelError, setCancelError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const authorizedCount = documents.filter((d) => d.status === "authorized").length;
  const contingencyCount = documents.filter((d) => d.status === "contingency").length;
  const rejectedCount = documents.filter((d) => d.status === "rejected").length;

  async function handleRetransmit(doc: FiscalDocument) {
    setBusyId(doc.id);
    try {
      const updated = await window.smkon.retransmitNfce(doc.id);
      await onRefresh();
      onNotice(updated.status === "authorized" ? `NFC-e #${updated.number} autorizada pela SEFAZ!` : `SEFAZ retornou (${updated.c_stat}): ${updated.x_motivo}`);
    } catch (e) {
      onNotice(e instanceof Error ? e.message : "Falha ao retransmitir NFC-e.");
    } finally { setBusyId(null); }
  }

  async function handlePrintDanfe(doc: FiscalDocument) {
    setBusyId(doc.id);
    try {
      await window.smkon.printDanfe(doc.id);
      onNotice("DANFE NFC-e enviado para impressão.");
    } catch (e) {
      onNotice(e instanceof Error ? e.message : "Falha ao imprimir DANFE.");
    } finally { setBusyId(null); }
  }

  async function handleCancelSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!cancelTarget) return;
    const reason = String(new FormData(e.currentTarget).get("reason") || "").trim();
    if (reason.length < 15) {
      setCancelError("A justificativa deve ter pelo menos 15 caracteres.");
      return;
    }
    setBusyId(cancelTarget.id);
    setCancelError("");
    try {
      await window.smkon.cancelNfce(cancelTarget.id, reason);
      setCancelTarget(null);
      await onRefresh();
      onNotice("NFC-e cancelada na SEFAZ com sucesso.");
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : "Não foi possível cancelar a NFC-e.");
      onNotice(e instanceof Error ? e.message : "Não foi possível cancelar a NFC-e.");
    } finally { setBusyId(null); }
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Notas Fiscais (NFC-e · Modelo 65)</h2>
          <p>Acompanhe autorizações SEFAZ, contingência offline, cancelamentos e impressão de DANFE.</p>
        </div>
        <button className="secondary" onClick={() => onRefresh()}><RefreshCw size={16} /> Atualizar</button>
      </div>

      <div className="stats">
        <div className="stat-card">
          <div className="stat-icon"><FileCheck2 /></div>
          <span>NFC-e Autorizadas</span>
          <b>{authorizedCount}</b>
          <small>{fiscalSettings?.environment === 1 ? "Ambiente: Produção" : "Ambiente: Homologação"}</small>
        </div>
        <div className="stat-card">
          <div className="stat-icon"><Clock /></div>
          <span>Em contingência</span>
          <b className={contingencyCount > 0 ? "warning" : ""}>{contingencyCount}</b>
          <small>Aguardando transmissão à SEFAZ</small>
        </div>
        <div className="stat-card">
          <div className="stat-icon"><AlertTriangle /></div>
          <span>Rejeitadas</span>
          <b>{rejectedCount}</b>
          <small>Verificar dados fiscais/NCM/CSC</small>
        </div>
        <div className="stat-card">
          <div className="stat-icon"><KeyRound /></div>
          <span>Certificado A1</span>
          <b>{fiscalSettings?.cert_path ? "Carregado" : "Pendente"}</b>
          <small>{fiscalSettings?.cert_valid_to ? `Válido até ${new Date(fiscalSettings.cert_valid_to).toLocaleDateString("pt-BR")}` : "Configure em Configurações > Fiscal"}</small>
        </div>
      </div>

      <div className="panel table-wrap">
        <div className="panel-head">
          <div><h3>Documentos emitidos</h3><p>As vendas podem emitir NFC-e automaticamente ou sob demanda em Vendas.</p></div>
        </div>
        <table>
          <thead>
            <tr>
              <th>NFC-e</th>
              <th>VENDA</th>
              <th>DATA</th>
              <th>CHAVE DE ACESSO</th>
              <th>STATUS</th>
              <th>RETORNO SEFAZ</th>
              <th>PROTOCOLO</th>
              <th>AÇÕES</th>
            </tr>
          </thead>
          <tbody>
            {documents.map((doc) => (
              <tr key={doc.id}>
                <td className="strong">#{doc.number} · S{doc.serie}</td>
                <td>#{doc.sale_number}</td>
                <td>{dateTime(doc.created_at)}</td>
                <td className="mono-cell">{doc.chave}</td>
                <td>
                  <span className={`pill ${doc.status === "authorized" ? "pill-ok" : doc.status === "contingency" ? "pill-neutral" : "pill-warn"}`}>
                    {doc.status === "authorized" ? "Autorizada" : doc.status === "contingency" ? "Contingência" : doc.status === "cancelled" ? "Cancelada" : "Rejeitada"}
                  </span>
                </td>
                <td className="audit-details">{doc.c_stat ? `${doc.c_stat} · ${doc.x_motivo || ""}` : "—"}</td>
                <td>{doc.protocol || doc.cancel_protocol || "—"}</td>
                <td className="actions-cell">
                  {(doc.status === "authorized" || doc.status === "contingency") && (
                    <button className="table-action print-action" disabled={busyId === doc.id} onClick={() => handlePrintDanfe(doc)}>
                      <Printer size={13} /> DANFE
                    </button>
                  )}
                  {doc.status === "contingency" && (
                    <button className="table-action print-action" disabled={busyId === doc.id} onClick={() => handleRetransmit(doc)}>
                      <Send size={13} /> Transmitir
                    </button>
                  )}
                  {doc.status === "authorized" && (
                    <button className="table-action" disabled={busyId === doc.id} onClick={() => setCancelTarget(doc)}>
                      Cancelar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {documents.length === 0 && (
          <div className="empty">
            <FileCheck2 size={24} />
            <span>Nenhuma NFC-e emitida ainda. Configure o certificado A1, CNPJ, IE e CSC em Configurações &gt; Fiscal.</span>
          </div>
        )}
      </div>

      {cancelTarget && (
        <ModalBackdrop onClose={() => { if (busyId !== cancelTarget.id) { setCancelTarget(null); setCancelError(""); } }}>
          <form className="modal small-modal" onSubmit={handleCancelSubmit}>
            <div className="modal-head">
              <div>
                <h2>Cancelar NFC-e #{cancelTarget.number}</h2>
                <p>Envia evento 110111 de cancelamento para a SEFAZ.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" disabled={busyId === cancelTarget.id} onClick={() => { setCancelTarget(null); setCancelError(""); }}><X /></button>
            </div>
            <label>
              Justificativa SEFAZ (mínimo 15 caracteres)
              <input name="reason" required minLength={15} maxLength={255} autoFocus disabled={busyId === cancelTarget.id} placeholder="Ex.: Cancelamento por erro de digitação no atendimento" />
            </label>
            {cancelError && <div className="form-error" role="alert">{cancelError}</div>}
            <div className="modal-actions">
              <button type="button" className="secondary" disabled={busyId === cancelTarget.id} onClick={() => { setCancelTarget(null); setCancelError(""); }}>Voltar</button>
              <button type="submit" className="primary danger-btn" disabled={busyId === cancelTarget.id}>{busyId === cancelTarget.id ? "Cancelando..." : "Cancelar na SEFAZ"}</button>
            </div>
          </form>
        </ModalBackdrop>
      )}
    </section>
  );
}

export function SettingsView({
  storeForm,
  setStoreForm,
  storeBusy,
  onSaveStore,
  printerSettings,
  setPrinterSettings,
  availablePrinters,
  printerBusy,
  onSavePrinter,
  onRefreshPrinters,
  onTestDrawer,
  fiscalForm,
  setFiscalForm,
  fiscalSecrets,
  setFiscalSecrets,
  fiscalBusy,
  onSelectCert,
  onTestCert,
  onSaveFiscal,
  payIntegrations,
  setPayIntegrations,
  payTokens,
  setPayTokens,
  payBusy,
  onSavePayIntegrations,
  cloudStatus,
  onCloudRefresh,
  onNotice
}: {
  storeForm: StoreForm;
  setStoreForm: (v: StoreForm) => void;
  storeBusy: boolean;
  onSaveStore: (e: FormEvent) => Promise<void>;
  printerSettings: PrinterSettings;
  setPrinterSettings: (v: PrinterSettings) => void;
  availablePrinters: Array<{ name: string; displayName: string; isDefault: boolean; status: number }>;
  printerBusy: boolean;
  onSavePrinter: () => Promise<void>;
  onRefreshPrinters: () => Promise<void>;
  onTestDrawer: () => Promise<void>;
  fiscalForm: FiscalSettings;
  setFiscalForm: (v: FiscalSettings) => void;
  fiscalSecrets: { csc_token: string; cert_password: string };
  setFiscalSecrets: (v: { csc_token: string; cert_password: string }) => void;
  fiscalBusy: boolean;
  onSelectCert: () => Promise<void>;
  onTestCert: () => Promise<void>;
  onSaveFiscal: (e: FormEvent) => Promise<void>;
  payIntegrations: PaymentIntegrations;
  setPayIntegrations: (v: PaymentIntegrations) => void;
  payTokens: { pix_token: string; tef_token: string };
  setPayTokens: (v: { pix_token: string; tef_token: string }) => void;
  payBusy: boolean;
  onSavePayIntegrations: (e: FormEvent) => Promise<void>;
  cloudStatus: CloudStatus | null;
  onCloudRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
}) {
  const [tab, setTab] = useState<"loja" | "impressora" | "fiscal" | "pagamentos" | "nuvem">("loja");
  const [cloudUrl, setCloudUrl] = useState(cloudStatus?.supabaseUrl || "");
  const [cloudAnonKey, setCloudAnonKey] = useState("");
  const [cloudEmail, setCloudEmail] = useState("");
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const [tenants, setTenants] = useState<CloudTenant[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState(cloudStatus?.companyId || "");
  const [selectedBranchId, setSelectedBranchId] = useState(cloudStatus?.branchId || "");
  const [terminalCode, setTerminalCode] = useState(cloudStatus?.terminalCode || "CAIXA-01");
  const [terminalName, setTerminalName] = useState("PDV Principal");
  const [newCompanyLegal, setNewCompanyLegal] = useState("");
  const [newCompanyTrade, setNewCompanyTrade] = useState("");
  const [newCompanyDoc, setNewCompanyDoc] = useState("");
  const [newBranchName, setNewBranchName] = useState("Matriz");
  const [outboxItems, setOutboxItems] = useState<SyncOutboxItem[]>([]);

  async function loadCloudDetails() {
    setCloudBusy(true);
    try {
      await onCloudRefresh();
      const [outbox, loadedTenants] = await Promise.all([
        window.smkon.listCloudOutbox(30),
        cloudStatus?.authenticated ? window.smkon.listCloudTenants() : Promise.resolve([])
      ]);
      setOutboxItems(outbox);
      if (loadedTenants.length) {
        setTenants(loadedTenants);
        const firstComp = loadedTenants.find((t) => t.id === (cloudStatus?.companyId || selectedCompanyId)) || loadedTenants[0];
        if (firstComp) {
          setSelectedCompanyId(firstComp.id);
          if (firstComp.branches[0]) setSelectedBranchId(firstComp.branches[0].id);
        }
      }
    } catch (e) {
      onNotice(e instanceof Error ? e.message : "Erro ao carregar dados da nuvem.");
    } finally { setCloudBusy(false); }
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Configurações do terminal</h2>
          <p>Gerencie dados da loja, impressora térmica e gaveta ESC/POS, emissão fiscal NFC-e, pagamentos e nuvem.</p>
        </div>
        <button className="secondary" onClick={onRefreshPrinters} disabled={printerBusy}><RefreshCw size={16} /> Atualizar impressoras</button>
      </div>

      <div className="category-pills" style={{ marginBottom: 18 }}>
        <button type="button" className={`cat-pill ${tab === "loja" ? "active" : ""}`} onClick={() => setTab("loja")}><Store size={14} /> Dados da Loja &amp; Cupom</button>
        <button type="button" className={`cat-pill ${tab === "impressora" ? "active" : ""}`} onClick={() => setTab("impressora")}><Printer size={14} /> Impressora &amp; Gaveta ESC/POS</button>
        <button type="button" className={`cat-pill ${tab === "fiscal" ? "active" : ""}`} onClick={() => setTab("fiscal")}><FileCheck2 size={14} /> Fiscal · NFC-e (SEFAZ)</button>
        <button type="button" className={`cat-pill ${tab === "pagamentos" ? "active" : ""}`} onClick={() => setTab("pagamentos")}><CreditCard size={14} /> PIX API &amp; Maquininha</button>
        <button type="button" className={`cat-pill ${tab === "nuvem" ? "active" : ""}`} onClick={() => { setTab("nuvem"); loadCloudDetails(); }}><Cloud size={14} /> Nuvem &amp; Sync (SaaS)</button>
      </div>

      {tab === "loja" && (
        <form className="panel printer-settings-panel" onSubmit={onSaveStore}>
          <div className="panel-head"><div><h3>Dados da loja, PIX estático e cupom</h3><p>Exibidos na barra lateral, no QR Code PIX local e nos comprovantes impressos.</p></div></div>
          <div className="printer-settings-body">
            <label>Nome fantasia<input required maxLength={80} value={storeForm.store_name} onChange={(e) => setStoreForm({ ...storeForm, store_name: e.target.value })} /></label>
            <label>Razão social<input maxLength={120} value={storeForm.legal_name} onChange={(e) => setStoreForm({ ...storeForm, legal_name: e.target.value })} /></label>
            <label>CNPJ / CPF<input maxLength={30} value={storeForm.document} onChange={(e) => setStoreForm({ ...storeForm, document: e.target.value })} placeholder="00.000.000/0001-00" /></label>
            <label>Telefone / WhatsApp<input maxLength={30} value={storeForm.phone} onChange={(e) => setStoreForm({ ...storeForm, phone: e.target.value })} /></label>
            <label>Endereço completo<input maxLength={160} value={storeForm.address} onChange={(e) => setStoreForm({ ...storeForm, address: e.target.value })} /></label>
            <label>Cidade (QR Code PIX)<input required maxLength={60} value={storeForm.city} onChange={(e) => setStoreForm({ ...storeForm, city: e.target.value })} /></label>
            <label>Chave PIX estática<input maxLength={77} value={storeForm.pix_key} onChange={(e) => setStoreForm({ ...storeForm, pix_key: e.target.value })} placeholder="CNPJ, e-mail, +55... ou aleatória" /></label>
            <label>Alerta de estoque mínimo (un.)<input type="number" min="0" max="1000" value={storeForm.low_stock_threshold} onChange={(e) => setStoreForm({ ...storeForm, low_stock_threshold: e.target.value })} /></label>
            <label className="full-field">Rodapé do comprovante<input maxLength={220} value={storeForm.receipt_footer} onChange={(e) => setStoreForm({ ...storeForm, receipt_footer: e.target.value })} /></label>
            <div className="printer-settings-actions"><button type="submit" className="primary" disabled={storeBusy}>{storeBusy ? "Salvando..." : "Salvar dados da loja"}</button></div>
          </div>
        </form>
      )}

      {tab === "impressora" && (
        <div className="panel printer-settings-panel">
          <div className="panel-head"><div><h3>Impressora térmica e gaveta de dinheiro (ESC/POS)</h3><p>Configure o envio direto ao spooler Windows e o pulso RJ11 para abrir a gaveta automaticamente.</p></div></div>
          <div className="printer-settings-body">
            <label>Impressora térmica<select value={printerSettings.printerName} onChange={(e) => setPrinterSettings({ ...printerSettings, printerName: e.target.value })}><option value="">Impressora padrão do Windows</option>{availablePrinters.map((p) => <option key={p.name} value={p.name}>{p.displayName || p.name}{p.isDefault ? " · Padrão" : ""}</option>)}</select></label>
            <label>Largura da bobina<select value={printerSettings.paperWidth} onChange={(e) => setPrinterSettings({ ...printerSettings, paperWidth: Number(e.target.value) as 58 | 80 })}><option value={58}>58 mm</option><option value={80}>80 mm</option></select></label>

            <div className="printer-toggle">
              <div><b>Impressão direta silenciosa</b><p>Envia diretamente à impressora configurada sem exibir o diálogo do Windows.</p></div>
              <label className="switch-label"><input type="checkbox" checked={printerSettings.directPrint} onChange={(e) => setPrinterSettings({ ...printerSettings, directPrint: e.target.checked })} /> Ativar</label>
            </div>

            <div className="printer-toggle">
              <div><b>Modo ESC/POS RAW puro (recomendado para térmicas)</b><p>Envia comandos binários ESC/POS diretos para o spooler Windows (impressão instantânea com guilhotina).</p></div>
              <label className="switch-label"><input type="checkbox" checked={printerSettings.rawEscPosPrint} onChange={(e) => setPrinterSettings({ ...printerSettings, rawEscPosPrint: e.target.checked })} /> Ativar</label>
            </div>

            <div className="printer-toggle">
              <div><b>Abrir gaveta automaticamente em vendas em Dinheiro</b><p>Dispara o pulso elétrico RJ11 (comando ESC p) conectado atrás da impressora térmica ao concluir venda em dinheiro.</p></div>
              <label className="switch-label"><input type="checkbox" checked={printerSettings.autoOpenDrawer} onChange={(e) => setPrinterSettings({ ...printerSettings, autoOpenDrawer: e.target.checked })} /> Ativar</label>
            </div>

            <label>Pino da gaveta RJ11
              <select value={printerSettings.drawerPin} onChange={(e) => setPrinterSettings({ ...printerSettings, drawerPin: Number(e.target.value) === 1 ? 1 : 0 })}>
                <option value={0}>Pino 2 (padrão Epson / Bematech / Elgin)</option>
                <option value={1}>Pino 5 (alternativo)</option>
              </select>
            </label>

            <div className="printer-settings-actions">
              <button className="primary" onClick={onSavePrinter} disabled={printerBusy}>{printerBusy ? "Salvando..." : "Salvar impressora e gaveta"}</button>
              <button type="button" className="secondary" onClick={onTestDrawer}><Wallet size={15} /> Testar abertura de gaveta</button>
              <span>{availablePrinters.length} impressora(s) detectada(s)</span>
            </div>
          </div>
        </div>
      )}

      {tab === "fiscal" && (
        <form className="panel printer-settings-panel" onSubmit={onSaveFiscal}>
          <div className="panel-head">
            <div>
              <h3>Emissão Fiscal NFC-e v4.00 (SEFAZ Modelo 65)</h3>
              <p>Assinatura XMLDSig com certificado digital A1 (.pfx/.p12), QR Code v2 com CSC e contingência offline.</p>
            </div>
          </div>
          <div className="printer-settings-body">
            <div className="printer-toggle">
              <div><b>Emitir NFC-e automaticamente ao finalizar venda</b><p>Quando desativado, o PDV opera em modo não-fiscal e permite emitir manualmente em Vendas.</p></div>
              <label className="switch-label"><input type="checkbox" checked={fiscalForm.enabled} onChange={(e) => setFiscalForm({ ...fiscalForm, enabled: e.target.checked })} /> Ativar</label>
            </div>

            <label>Ambiente SEFAZ
              <select value={fiscalForm.environment} onChange={(e) => setFiscalForm({ ...fiscalForm, environment: Number(e.target.value) === 1 ? 1 : 2 })}>
                <option value={2}>2 — Homologação (testes SEFAZ)</option>
                <option value={1}>1 — Produção (validade fiscal)</option>
              </select>
            </label>
            <label>UF do emitente
              <select value={fiscalForm.uf} onChange={(e) => setFiscalForm({ ...fiscalForm, uf: e.target.value })}>
                {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
              </select>
            </label>

            <label>CNPJ emissor (14 dígitos)<input maxLength={18} value={fiscalForm.cnpj} onChange={(e) => setFiscalForm({ ...fiscalForm, cnpj: e.target.value })} placeholder="00.000.000/0001-00" /></label>
            <label>Inscrição Estadual (IE)<input maxLength={20} value={fiscalForm.ie} onChange={(e) => setFiscalForm({ ...fiscalForm, ie: e.target.value })} placeholder="Somente números" /></label>
            <label>Razão social<input maxLength={120} value={fiscalForm.legal_name} onChange={(e) => setFiscalForm({ ...fiscalForm, legal_name: e.target.value })} /></label>
            <label>Nome fantasia<input maxLength={120} value={fiscalForm.trade_name} onChange={(e) => setFiscalForm({ ...fiscalForm, trade_name: e.target.value })} /></label>

            <label>Regime tributário (CRT)
              <select value={fiscalForm.crt} onChange={(e) => setFiscalForm({ ...fiscalForm, crt: Number(e.target.value) as 1 | 2 | 3 })}>
                <option value={1}>1 — Simples Nacional</option>
                <option value={2}>2 — Simples Nacional (excesso sublimite)</option>
                <option value={3}>3 — Regime Normal</option>
              </select>
            </label>
            <label>Código IBGE do Município (7 dígitos)<input maxLength={7} value={fiscalForm.city_ibge} onChange={(e) => setFiscalForm({ ...fiscalForm, city_ibge: e.target.value })} placeholder="Ex.: 3550308 (São Paulo)" /></label>

            <label>Logradouro<input maxLength={100} value={fiscalForm.street} onChange={(e) => setFiscalForm({ ...fiscalForm, street: e.target.value })} /></label>
            <label>Número<input maxLength={20} value={fiscalForm.street_number} onChange={(e) => setFiscalForm({ ...fiscalForm, street_number: e.target.value })} /></label>
            <label>Bairro<input maxLength={80} value={fiscalForm.neighborhood} onChange={(e) => setFiscalForm({ ...fiscalForm, neighborhood: e.target.value })} /></label>
            <label>Município<input maxLength={80} value={fiscalForm.city_name} onChange={(e) => setFiscalForm({ ...fiscalForm, city_name: e.target.value })} /></label>
            <label>CEP<input maxLength={9} value={fiscalForm.zip_code} onChange={(e) => setFiscalForm({ ...fiscalForm, zip_code: e.target.value })} /></label>
            <label>Telefone<input maxLength={15} value={fiscalForm.phone} onChange={(e) => setFiscalForm({ ...fiscalForm, phone: e.target.value })} /></label>

            <label>Série NFC-e<input type="number" min="1" max="999" value={fiscalForm.serie} onChange={(e) => setFiscalForm({ ...fiscalForm, serie: Number(e.target.value) || 1 })} /></label>
            <label>Próximo número (nNF)<input type="number" min="1" value={fiscalForm.next_number} onChange={(e) => setFiscalForm({ ...fiscalForm, next_number: Number(e.target.value) || 1 })} /></label>

            <label>ID do Token CSC<input maxLength={10} value={fiscalForm.csc_id} onChange={(e) => setFiscalForm({ ...fiscalForm, csc_id: e.target.value })} placeholder="Ex.: 1 ou 000001" /></label>
            <label>Código CSC ({fiscalForm.hasCscToken ? "já cadastrado — preencha só para trocar" : "obrigatório"})
              <input type="password" value={fiscalSecrets.csc_token} onChange={(e) => setFiscalSecrets({ ...fiscalSecrets, csc_token: e.target.value })} placeholder={fiscalForm.hasCscToken ? "••••••••••••" : "Token alfanumérico da SEFAZ"} />
            </label>

            <label className="full-field">Arquivo do Certificado Digital A1 (.pfx / .p12)
              <div style={{ display: "flex", gap: 8 }}>
                <input readOnly value={fiscalForm.cert_path} placeholder="Nenhum certificado selecionado" />
                <button type="button" className="secondary" onClick={onSelectCert}>Selecionar .pfx</button>
                <button type="button" className="secondary" onClick={onTestCert}>Validar A1</button>
              </div>
            </label>
            <label>Senha do Certificado A1 ({fiscalForm.hasCertPassword ? "salva com proteção do Windows" : "informe a senha"})
              <input type="password" value={fiscalSecrets.cert_password} onChange={(e) => setFiscalSecrets({ ...fiscalSecrets, cert_password: e.target.value })} placeholder={fiscalForm.hasCertPassword ? "••••••••" : "Senha do .pfx"} />
            </label>
            <div className="printer-toggle">
              <div><b>Contingência offline automática (tpEmis = 9)</b><p>Se a internet ou SEFAZ estiverem fora do ar, emite NFC-e em contingência para transmissão posterior.</p></div>
              <label className="switch-label"><input type="checkbox" checked={fiscalForm.allow_contingency} onChange={(e) => setFiscalForm({ ...fiscalForm, allow_contingency: e.target.checked })} /> Ativar</label>
            </div>

            {fiscalForm.cert_subject && (
              <div className="printer-empty" style={{ background: "var(--success-bg)", borderColor: "var(--success-line)", color: "var(--success)" }}>
                <CheckCircle2 size={14} /> Certificado A1 ativo: <strong>{fiscalForm.cert_subject}</strong>
                {fiscalForm.cert_valid_to ? ` · Válido até ${new Date(fiscalForm.cert_valid_to).toLocaleDateString("pt-BR")}` : ""}
              </div>
            )}

            <div className="printer-settings-actions">
              <button type="submit" className="primary" disabled={fiscalBusy}>{fiscalBusy ? "Salvando..." : "Salvar configuração fiscal"}</button>
            </div>
          </div>
        </form>
      )}

      {tab === "pagamentos" && (
        <form className="panel printer-settings-panel" onSubmit={onSavePayIntegrations}>
          <div className="panel-head">
            <div>
              <h3>PIX Dinâmico (API Bancária/PSP) e Maquininha SmartPOS / TEF</h3>
              <p>Todos os tokens são armazenados criptografados com o Cofre de Credenciais do Windows (safeStorage).</p>
            </div>
          </div>
          <div className="printer-settings-body">
            <label>Provedor PIX
              <select value={payIntegrations.pix_provider} onChange={(e) => setPayIntegrations({ ...payIntegrations, pix_provider: e.target.value as PaymentIntegrations["pix_provider"] })}>
                <option value="static">Chave PIX estática local (BR Code offline)</option>
                <option value="mercadopago">Mercado Pago PIX API (confirmação automática)</option>
                <option value="asaas">Asaas PIX API (confirmação automática)</option>
              </select>
            </label>
            <label>Access Token / API Key PIX ({payIntegrations.hasPixToken ? "salvo com segurança" : "não configurado"})
              <input type="password" value={payTokens.pix_token} onChange={(e) => setPayTokens({ ...payTokens, pix_token: e.target.value })} placeholder={payIntegrations.hasPixToken ? "••••••••••••" : "Cole seu APP_USR-... ou $aact_..."} />
            </label>
            {payIntegrations.pix_provider === "asaas" && (
              <div className="printer-toggle">
                <div><b>Modo Sandbox (Asaas)</b><p>Usa sandbox.asaas.com para testes antes de ir para produção.</p></div>
                <label className="switch-label"><input type="checkbox" checked={payIntegrations.pix_sandbox} onChange={(e) => setPayIntegrations({ ...payIntegrations, pix_sandbox: e.target.checked })} /> Sandbox</label>
              </div>
            )}

            <label>Integração Cartão / SmartPOS (TEF)
              <select value={payIntegrations.tef_provider} onChange={(e) => setPayIntegrations({ ...payIntegrations, tef_provider: e.target.value as PaymentIntegrations["tef_provider"] })}>
                <option value="manual">Maquininha externa (informar bandeira, parcelas e NSU)</option>
                <option value="mercadopago_point">Mercado Pago Point SmartPOS (envio direto ao terminal)</option>
              </select>
            </label>
            <label>ID do Terminal Point (Device ID)
              <input value={payIntegrations.tef_device_id} onChange={(e) => setPayIntegrations({ ...payIntegrations, tef_device_id: e.target.value })} placeholder="Ex.: PAX_A910__SMARTPOS123456" />
            </label>
            <label className="full-field">Access Token Point ({payIntegrations.hasTefToken ? "salvo com segurança" : "opcional se usar o mesmo"})
              <input type="password" value={payTokens.tef_token} onChange={(e) => setPayTokens({ ...payTokens, tef_token: e.target.value })} placeholder={payIntegrations.hasTefToken ? "••••••••••••" : "APP_USR-... com escopo Point"} />
            </label>

            <div className="printer-empty">
              <ShieldAlert size={14} /> No desktop, a confirmação automática de PIX e SmartPOS funciona por consulta ativa em tempo real (polling HTTPS direto no PSP), sem precisar expor portas ou servidor público na loja.
            </div>

            <div className="printer-settings-actions">
              <button type="submit" className="primary" disabled={payBusy}>{payBusy ? "Salvando..." : "Salvar integrações de pagamento"}</button>
            </div>
          </div>
        </form>
      )}

      {tab === "nuvem" && (
        <>
          <div className="panel printer-settings-panel">
            <div className="panel-head">
              <div>
                <h3>Conexão Supabase &amp; Autenticação do Proprietário</h3>
                <p>SQLite continua sendo a fonte local offline-first. Os eventos são enfileirados em outbox e sincronizados com segurança via RLS.</p>
              </div>
              <span className={`pill ${cloudStatus?.syncEnabled ? "pill-ok" : "pill-neutral"}`}>
                {cloudStatus?.syncEnabled ? <><Cloud size={12} /> Sync ativo</> : <><CloudOff size={12} /> Modo local</>}
              </span>
            </div>
            <div className="printer-settings-body">
              <label>URL do Projeto Supabase
                <input value={cloudUrl || cloudStatus?.supabaseUrl || ""} onChange={(e) => setCloudUrl(e.target.value)} placeholder="https://seu-projeto.supabase.co" />
              </label>
              <label>Publishable / Anon Key ({cloudStatus?.hasAnonKey ? "configurada" : "pendente"})
                <input type="password" value={cloudAnonKey} onChange={(e) => setCloudAnonKey(e.target.value)} placeholder={cloudStatus?.hasAnonKey ? "••••••••••••" : "eyJ... ou sb_publishable_..."} />
              </label>
              <div className="printer-settings-actions">
                <button type="button" className="secondary" disabled={cloudBusy} onClick={async () => {
                  setCloudBusy(true);
                  try {
                    await window.smkon.configureCloud(cloudUrl || cloudStatus?.supabaseUrl || "", cloudAnonKey || undefined);
                    setCloudAnonKey("");
                    await loadCloudDetails();
                    onNotice("Projeto Supabase salvo.");
                  } catch (e) { onNotice(e instanceof Error ? e.message : "Erro ao salvar Supabase."); }
                  finally { setCloudBusy(false); }
                }}>Salvar projeto Supabase</button>
                <span className="muted">Instalação deste terminal: <code>{cloudStatus?.installationId || "—"}</code></span>
              </div>

              {cloudStatus?.authenticated ? (
                <div className="printer-toggle">
                  <div>
                    <b>Conectado como {cloudStatus.userEmail}</b>
                    <p>{cloudStatus.companyName ? `Empresa: ${cloudStatus.companyName} · Filial: ${cloudStatus.branchName} · Terminal: ${cloudStatus.terminalCode}` : "Selecione ou crie uma empresa abaixo para vincular este terminal."}</p>
                  </div>
                  <button type="button" className="secondary" disabled={cloudBusy} onClick={async () => {
                    setCloudBusy(true);
                    try { await window.smkon.cloudSignOut(); await loadCloudDetails(); onNotice("Sessão na nuvem encerrada."); }
                    catch (e) { onNotice(e instanceof Error ? e.message : "Erro ao sair."); }
                    finally { setCloudBusy(false); }
                  }}>Desconectar conta</button>
                </div>
              ) : (
                <>
                  <label>E-mail da conta proprietária
                    <input type="email" value={cloudEmail} onChange={(e) => setCloudEmail(e.target.value)} placeholder="gestao@sualoja.com.br" />
                  </label>
                  <label>Senha
                    <input type="password" value={cloudPassword} onChange={(e) => setCloudPassword(e.target.value)} placeholder="Sua senha" />
                  </label>
                  <div className="printer-settings-actions">
                    <button type="button" className="primary" disabled={cloudBusy || !cloudStatus?.configured} onClick={async () => {
                      setCloudBusy(true);
                      try {
                        await window.smkon.cloudSignIn(cloudEmail, cloudPassword);
                        setCloudPassword("");
                        await loadCloudDetails();
                        onNotice("Autenticado na nuvem com sucesso.");
                      } catch (e) { onNotice(e instanceof Error ? e.message : "Falha no login."); }
                      finally { setCloudBusy(false); }
                    }}>Entrar na nuvem</button>
                    <button type="button" className="secondary" disabled={cloudBusy || !cloudStatus?.configured} onClick={async () => {
                      setCloudBusy(true);
                      try {
                        const res = await window.smkon.cloudSignUp(cloudEmail, cloudPassword);
                        setCloudPassword("");
                        await loadCloudDetails();
                        onNotice(res.confirmationRequired ? "Conta criada! Confirme seu e-mail antes de entrar." : "Conta criada e conectada!");
                      } catch (e) { onNotice(e instanceof Error ? e.message : "Falha ao criar conta."); }
                      finally { setCloudBusy(false); }
                    }}>Criar nova conta</button>
                  </div>
                </>
              )}
            </div>
          </div>

          {cloudStatus?.authenticated && (
            <div className="panel printer-settings-panel">
              <div className="panel-head">
                <div><h3>Vínculo de Empresa, Filial e Terminal</h3><p>Associe este computador a uma empresa e filial para habilitar a fila de sincronização.</p></div>
                <button type="button" className="secondary" disabled={cloudBusy} onClick={() => { void loadCloudDetails(); }}><RefreshCw size={14} /> Atualizar empresas</button>
              </div>
              <div className="printer-settings-body">
                {tenants.length > 0 && (
                  <>
                    <label>Empresa
                      <select value={selectedCompanyId} onChange={(e) => {
                        setSelectedCompanyId(e.target.value);
                        const comp = tenants.find((t) => t.id === e.target.value);
                        setSelectedBranchId(comp?.branches[0]?.id || "");
                      }}>
                        {tenants.map((t) => <option key={t.id} value={t.id}>{t.trade_name} ({t.role})</option>)}
                      </select>
                    </label>
                    <label>Filial
                      <select value={selectedBranchId} onChange={(e) => setSelectedBranchId(e.target.value)}>
                        {(tenants.find((t) => t.id === selectedCompanyId)?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
                      </select>
                    </label>
                    <label>Código do terminal
                      <input value={terminalCode} onChange={(e) => setTerminalCode(e.target.value)} placeholder="CAIXA-01" />
                    </label>
                    <label>Nome do terminal
                      <input value={terminalName} onChange={(e) => setTerminalName(e.target.value)} placeholder="PDV Balcão" />
                    </label>
                    <div className="printer-settings-actions">
                      <button type="button" className="primary" disabled={cloudBusy || !selectedCompanyId || !selectedBranchId} onClick={async () => {
                        const comp = tenants.find((t) => t.id === selectedCompanyId);
                        const branch = comp?.branches.find((b) => b.id === selectedBranchId);
                        if (!comp || !branch) return;
                        setCloudBusy(true);
                        try {
                          await window.smkon.bindCloudTerminal({
                            companyId: comp.id,
                            companyName: comp.trade_name,
                            branchId: branch.id,
                            branchName: branch.name,
                            terminalCode,
                            displayName: terminalName,
                            enableSync: true
                          });
                          await loadCloudDetails();
                          onNotice(`Terminal ${terminalCode} vinculado à filial ${branch.name}!`);
                        } catch (e) { onNotice(e instanceof Error ? e.message : "Erro ao vincular terminal."); }
                        finally { setCloudBusy(false); }
                      }}>Vincular e ativar sync</button>
                      {cloudStatus.terminalId && (
                        <button type="button" className="secondary" disabled={cloudBusy} onClick={async () => {
                          setCloudBusy(true);
                          try {
                            await window.smkon.toggleCloudSync(!cloudStatus.syncEnabled);
                            await loadCloudDetails();
                            onNotice(cloudStatus.syncEnabled ? "Sincronização pausada." : "Sincronização retomada.");
                          } catch (e) {
                            onNotice(e instanceof Error ? e.message : "Erro ao alterar sincronização.");
                          } finally { setCloudBusy(false); }
                        }}>{cloudStatus.syncEnabled ? "Pausar sincronização" : "Retomar sincronização"}</button>
                      )}
                    </div>
                  </>
                )}

                <div className="full-field" style={{ borderTop: "1px solid var(--line)", paddingTop: 14, marginTop: 4 }}>
                  <b style={{ fontSize: 13, color: "var(--brand)" }}>Criar nova empresa na nuvem</b>
                </div>
                <label>Razão social<input value={newCompanyLegal} onChange={(e) => setNewCompanyLegal(e.target.value)} placeholder="SMKON Comércio Ltda" /></label>
                <label>Nome fantasia<input value={newCompanyTrade} onChange={(e) => setNewCompanyTrade(e.target.value)} placeholder="SMKON Loja 1" /></label>
                <label>CNPJ (opcional)<input value={newCompanyDoc} onChange={(e) => setNewCompanyDoc(e.target.value)} placeholder="00.000.000/0001-00" /></label>
                <label>Nome da filial inicial<input value={newBranchName} onChange={(e) => setNewBranchName(e.target.value)} placeholder="Matriz" /></label>
                <div className="printer-settings-actions">
                  <button type="button" className="secondary" disabled={cloudBusy || !newCompanyLegal.trim() || !newCompanyTrade.trim()} onClick={async () => {
                    setCloudBusy(true);
                    try {
                      await window.smkon.createCloudCompany({ legalName: newCompanyLegal, tradeName: newCompanyTrade, taxDocument: newCompanyDoc, branchName: newBranchName });
                      setNewCompanyLegal(""); setNewCompanyTrade(""); setNewCompanyDoc("");
                      await loadCloudDetails();
                      onNotice("Empresa e filial criadas na nuvem!");
                    } catch (e) { onNotice(e instanceof Error ? e.message : "Erro ao criar empresa."); }
                    finally { setCloudBusy(false); }
                  }}>Criar empresa na nuvem</button>
                </div>
              </div>
            </div>
          )}

          <div className="panel table-wrap">
            <div className="panel-head">
              <div>
                <h3>Fila de sincronização local (Outbox)</h3>
                <p>
                  Pendentes: <strong>{cloudStatus?.outbox.pending ?? 0}</strong> · Sincronizados: <strong>{cloudStatus?.outbox.synced ?? 0}</strong> · Falhas: <strong>{cloudStatus?.outbox.failed ?? 0}</strong>
                  {cloudStatus?.lastSyncAt ? ` · Último envio: ${dateTime(cloudStatus.lastSyncAt)}` : ""}
                </p>
              </div>
              <div className="actions-cell">
                {(cloudStatus?.outbox.failed ?? 0) > 0 && (
                  <button type="button" className="secondary" disabled={cloudBusy} onClick={async () => {
                    setCloudBusy(true);
                    try {
                      await window.smkon.retryFailedOutbox();
                      await loadCloudDetails();
                      onNotice("Falhas reenfileiradas para sincronização.");
                    } catch (e) {
                      onNotice(e instanceof Error ? e.message : "Erro ao reenfileirar falhas.");
                    } finally { setCloudBusy(false); }
                  }}>Reenfileirar falhas</button>
                )}
                <button type="button" className="primary" disabled={cloudBusy || !cloudStatus?.syncEnabled} onClick={async () => {
                  setCloudBusy(true);
                  try {
                    const res = await window.smkon.syncCloudNow();
                    await loadCloudDetails();
                    onNotice(res.error ? `Sync com alerta: ${res.error}` : `${res.synced} evento(s) sincronizado(s).`);
                  } catch (e) {
                    onNotice(e instanceof Error ? e.message : "Erro ao sincronizar.");
                  } finally { setCloudBusy(false); }
                }}><RefreshCw size={14} /> Sincronizar agora</button>
              </div>
            </div>
            {cloudStatus?.lastSyncError && <div className="form-error" style={{ margin: "12px 16px" }}>{cloudStatus.lastSyncError}</div>}
            <table>
              <thead><tr><th>OCORRÊNCIA</th><th>ENTIDADE</th><th>OPERAÇÃO</th><th>STATUS</th><th>TENTATIVAS</th><th>ÚLTIMO ERRO</th></tr></thead>
              <tbody>
                {outboxItems.map((ev) => (
                  <tr key={ev.id}>
                    <td>{dateTime(ev.occurred_at)}</td>
                    <td className="strong">{OUTBOX_ENTITY_LABEL[ev.entity_type] || ev.entity_type}</td>
                    <td>{OUTBOX_OPERATION_LABEL[ev.operation] || ev.operation}</td>
                    <td><span className={`pill ${ev.status === "synced" ? "pill-ok" : ev.status === "failed" ? "pill-warn" : "pill-neutral"}`}>{OUTBOX_STATUS_LABEL[ev.status] || ev.status}</span></td>
                    <td>{ev.attempt_count}</td>
                    <td className="audit-details">{ev.last_error || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {outboxItems.length === 0 && (
              <div className="empty"><Cloud size={22} /><span>Nenhum evento na fila outbox ainda. As operações continuam salvas normalmente no SQLite local.</span></div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
