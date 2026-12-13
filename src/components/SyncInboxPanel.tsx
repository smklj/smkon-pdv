import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowDownToLine, FileSearch, RefreshCw, ShieldAlert } from "lucide-react";

type RemoteEvent = Awaited<ReturnType<typeof window.smkon.listRemoteSyncInbox>>[number];
type EventFilter = "all" | "catalog" | "sensitive" | "unknown";
type Reconciliation = Awaited<ReturnType<typeof window.smkon.reconcileRemoteSyncInbox>>["results"][number];

function reconciliationLabel(outcome: Reconciliation["outcome"] | "pending") {
  const labels = { aligned: "Estado alinhado", remote_only: "Somente na nuvem", divergent: "Divergência de estado · revisar", delete_review: "Exclusão requer revisão", absent: "Já ausente localmente", unsupported: "Sem política de comparação", pending: "Aguardando comparação" };
  return labels[outcome];
}

const catalogTypes = new Set(["product", "customer", "supplier"]);
const sensitiveTypes = new Set(["sale", "purchase", "stock_movement", "cash_session", "cash_movement", "payable_payment", "installment_payment", "fiscal_document"]);

function eventPolicy(entityType: string) {
  const type = entityType.toLowerCase();
  if (catalogTypes.has(type)) return { label: "Cadastro · revisão necessária", tone: "catalog", detail: "Pode alterar cadastros e referências locais. A comparação é somente leitura; aplicação ainda depende de política e aprovação." };
  if (sensitiveTypes.has(type)) return { label: "Sensível · revisão obrigatória", tone: "sensitive", detail: "Afeta estoque, caixa, financeiro ou fiscal. Não aplicar por sobrescrita; exige reconciliação auditável." };
  return { label: "Tipo não mapeado", tone: "unknown", detail: "O aplicativo ainda não possui política de reconciliação para este tipo de evento." };
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR");
}

function describePayload(raw: string) {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const preferred = ["name", "sku", "number", "status", "total", "price", "quantity"];
    const entries = preferred.filter((key) => value && Object.prototype.hasOwnProperty.call(value, key))
      .slice(0, 3).map((key) => `${key}: ${String(value[key]).slice(0, 70)}`);
    return entries.length ? entries.join(" · ") : "Payload recebido para análise";
  } catch {
    return "Payload recebido (formato não reconhecido)";
  }
}

export default function SyncInboxPanel() {
  const [events, setEvents] = useState<RemoteEvent[]>([]);
  const [analyses, setAnalyses] = useState<Reconciliation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<EventFilter>("all");
  const [query, setQuery] = useState("");
  const [decisionBusy, setDecisionBusy] = useState("");
  const [decisionMessage, setDecisionMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [received, comparison] = await Promise.all([
        window.smkon.listRemoteSyncInbox(),
        window.smkon.reconcileRemoteSyncInbox()
      ]);
      setEvents(received);
      setAnalyses(comparison.results);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível consultar os eventos recebidos.");
    } finally {
      setLoading(false);
    }
  }, []);

  const decide = useCallback(async (serverEventId: string, decision: "keep_local" | "accept_remote") => {
    const label = decision === "keep_local" ? "manter o cadastro local" : "aceitar o snapshot remoto";
    if (!window.confirm(`Confirmar ${label}? Esta decisão será registrada na auditoria e não poderá ser substituída.`)) return;
    setDecisionBusy(serverEventId);
    setDecisionMessage("");
    try {
      await window.smkon.decideRemoteSyncConflict({ serverEventId, decision });
      setDecisionMessage("Decisão registrada. A central será atualizada.");
      await refresh();
    } catch (cause) {
      setDecisionMessage(cause instanceof Error ? cause.message : "Não foi possível registrar a decisão.");
    } finally {
      setDecisionBusy("");
    }
  }, [refresh]);

  useEffect(() => { void refresh(); }, [refresh]);

  const counts = useMemo(() => events.reduce((acc, event) => {
    const tone = eventPolicy(event.entity_type).tone;
    acc.total += 1;
    if (tone === "catalog") acc.catalog += 1;
    else if (tone === "sensitive") acc.sensitive += 1;
    else acc.unknown += 1;
    return acc;
  }, { total: 0, catalog: 0, sensitive: 0, unknown: 0 }), [events]);

  const analysisByEvent = useMemo(() => new Map(analyses.map((item) => [item.server_event_id, item])), [analyses]);

  const filtered = useMemo(() => events.filter((event) => {
    const policy = eventPolicy(event.entity_type);
    const matchesFilter = filter === "all" || (filter === "catalog" && policy.tone === "catalog")
      || (filter === "sensitive" && policy.tone === "sensitive") || (filter === "unknown" && policy.tone === "unknown");
    const text = `${event.entity_type} ${event.entity_id} ${event.operation} ${event.payload_json}`.toLowerCase();
    return matchesFilter && text.includes(query.trim().toLowerCase());
  }), [events, filter, query]);

  return (
    <section className="panel sync-inbox-panel">
      <div className="panel-head">
        <div>
          <h3>Central de reconciliação</h3>
          <p>Eventos recebidos da nuvem, classificados por risco antes de qualquer aplicação local.</p>
        </div>
        <button type="button" className="secondary sync-inbox-refresh" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={14} className={loading ? "sync-spinning" : ""} /> Atualizar
        </button>
      </div>
      <div className="sync-inbox-body">
        <div className="sync-inbox-warning">
          <ShieldAlert size={16} />
          <span>Modo seguro: esta tela não altera produtos, estoque, vendas, caixa ou documentos fiscais. A comparação de cadastros está disponível em modo somente leitura. A aplicação continua bloqueada até políticas específicas e testes ponta a ponta.</span>
        </div>
        <div className="sync-inbox-metrics">
          <div><strong>{counts.total}</strong><span>Recebidos</span></div>
          <div><strong>{counts.catalog}</strong><span>Cadastros</span></div>
          <div><strong>{counts.sensitive}</strong><span>Sensíveis</span></div>
          <div><strong>{counts.unknown}</strong><span>Não mapeados</span></div>
        </div>
        <div className="sync-inbox-controls">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por tipo, ID ou conteúdo..." aria-label="Buscar eventos recebidos" />
          <div className="sync-inbox-filters" role="group" aria-label="Filtrar eventos">
            {([{ id: "all", label: "Todos" }, { id: "catalog", label: "Cadastros" }, { id: "sensitive", label: "Sensíveis" }, { id: "unknown", label: "Não mapeados" }] as const).map((item) => (
              <button key={item.id} type="button" className={filter === item.id ? "active" : ""} onClick={() => setFilter(item.id)}>{item.label}</button>
            ))}
          </div>
        </div>
        {error && <p className="sync-inbox-error">{error}</p>}
        {decisionMessage && <p className="sync-inbox-decision-message" role="status">{decisionMessage}</p>}
        {loading ? <p className="sync-inbox-empty">Consultando eventos recebidos...</p> :
          filtered.length === 0 ? <p className="sync-inbox-empty">Nenhum evento corresponde ao filtro selecionado.</p> : (
            <div className="sync-inbox-list">
              {filtered.slice(0, 100).map((event) => {
                const policy = eventPolicy(event.entity_type);
                const analysis = analysisByEvent.get(event.server_event_id);
                const outcome = analysis?.outcome ?? "pending";
                return (
                  <article className="sync-inbox-item" key={event.server_event_id}>
                    <div className="sync-inbox-item-icon"><ArrowDownToLine size={15} /></div>
                    <div className="sync-inbox-item-content">
                      <div className="sync-inbox-item-title">
                        <strong>{event.entity_type}</strong>
                        <span className={event.operation === "delete" ? "sync-operation-delete" : "sync-operation-upsert"}>{event.operation === "delete" ? "Exclusão" : "Atualização"}</span>
                        <span className={`sync-policy sync-policy-${policy.tone}`}>{policy.label}</span>
                        <span className={`sync-reconcile-status sync-reconcile-${outcome}`}>{reconciliationLabel(outcome)}</span>
                      </div>
                      <p>{describePayload(event.payload_json)}</p>
                      <small>{formatDate(event.server_received_at)} · Registro {event.entity_id.slice(0, 12)}</small>
                      <p className="sync-policy-detail">{policy.detail}</p>
                      {analysis?.outcome === "divergent" && <p className="sync-reconcile-note">O registro local e o snapshot recebido possuem valores diferentes. Isso indica divergência, mas não confirma quando ou em qual terminal ela ocorreu.</p>}
                      {analysis?.outcome === "remote_only" && <p className="sync-reconcile-note">Não existe cadastro local com este ID. O evento remoto não foi aplicado.</p>}
                      {analysis?.outcome === "delete_review" && <p className="sync-reconcile-note">Existe um registro local correspondente. A exclusão remota permanece bloqueada para revisão.</p>}
                      {analysis?.decision && <p className="sync-reconcile-note">Decisão registrada: {analysis.decision === "keep_local" ? "manter local" : analysis.decision === "accept_remote" ? "aceitar nuvem" : "mesclagem manual"}.</p>}
                      {!analysis?.decision && (analysis?.outcome === "divergent" || analysis?.outcome === "remote_only") && (
                        <div className="sync-conflict-actions">
                          <button type="button" className="secondary" disabled={decisionBusy === event.server_event_id} onClick={() => void decide(event.server_event_id, "keep_local")}>Manter local</button>
                          <button type="button" className="primary" disabled={decisionBusy === event.server_event_id} onClick={() => void decide(event.server_event_id, "accept_remote")}>Aceitar nuvem</button>
                          {decisionBusy === event.server_event_id && <small>Registrando decisão...</small>}
                        </div>
                      )}
                      <details className="sync-event-details">
                        <summary><FileSearch size={13} /> Conferir payload completo</summary>
                        <pre>{event.payload_json}</pre>
                        {analysis && <><strong>Comparação local x nuvem</strong><pre>{JSON.stringify({local: analysis.local_snapshot_json ? JSON.parse(analysis.local_snapshot_json) : null, remote: JSON.parse(analysis.remote_snapshot_json)}, null, 2)}</pre><small>Comparado em {formatDate(analysis.compared_at)} · {analysis.history_count} versões relevantes registradas</small></>}
                        <small>Evento remoto: {event.server_event_id} · Evento de origem: {event.client_event_id}</small>
                      </details>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        <small className="sync-inbox-footnote">Até 100 eventos mais recentes são consultados por terminal. A comparação é somente leitura. Divergência não confirma conflito simultâneo; nenhum evento é aplicado automaticamente.</small>
      </div>
    </section>
  );
}
