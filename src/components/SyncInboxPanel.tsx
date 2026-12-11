import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArrowDownToLine, RefreshCw } from "lucide-react";

type RemoteEvent = Awaited<ReturnType<typeof window.smkon.listRemoteSyncInbox>>[number];

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR");
}

function describePayload(raw: string) {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const preferred = ["name", "sku", "number", "status", "total", "price", "quantity"];
    const entries = preferred
      .filter((key) => value && Object.prototype.hasOwnProperty.call(value, key))
      .slice(0, 3)
      .map((key) => `${key}: ${String(value[key]).slice(0, 70)}`);
    return entries.length ? entries.join(" · ") : "Payload recebido para análise";
  } catch {
    return "Payload recebido (formato não reconhecido)";
  }
}

export default function SyncInboxPanel() {
  const [events, setEvents] = useState<RemoteEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const rows = await window.smkon.listRemoteSyncInbox();
      setEvents(rows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível consultar os eventos recebidos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <section className="panel sync-inbox-panel">
      <div className="panel-head">
        <div>
          <h3>Eventos recebidos da nuvem</h3>
          <p>Registro de entrada para conferência e reconciliação.</p>
        </div>
        <button type="button" className="secondary sync-inbox-refresh" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={14} className={loading ? "sync-spinning" : ""} />
          Atualizar
        </button>
      </div>
      <div className="sync-inbox-body">
        <div className="sync-inbox-warning">
          <AlertCircle size={16} />
          <span>Estes eventos foram recebidos e armazenados localmente. Ainda não são aplicados automaticamente aos cadastros ou ao estoque.</span>
        </div>
        {error && <p className="sync-inbox-error">{error}</p>}
        {loading ? (
          <p className="sync-inbox-empty">Consultando eventos recebidos...</p>
        ) : events.length === 0 ? (
          <p className="sync-inbox-empty">Nenhum evento remoto recebido neste terminal.</p>
        ) : (
          <div className="sync-inbox-list">
            {events.slice(0, 30).map((event) => (
              <article className="sync-inbox-item" key={event.server_event_id}>
                <div className="sync-inbox-item-icon"><ArrowDownToLine size={15} /></div>
                <div className="sync-inbox-item-content">
                  <div className="sync-inbox-item-title">
                    <strong>{event.entity_type}</strong>
                    <span className={event.operation === "delete" ? "sync-operation-delete" : "sync-operation-upsert"}>
                      {event.operation === "delete" ? "Exclusão" : "Atualização"}
                    </span>
                  </div>
                  <p>{describePayload(event.payload_json)}</p>
                  <small>{formatDate(event.server_received_at)} · ID {event.entity_id.slice(0, 12)}</small>
                </div>
              </article>
            ))}
          </div>
        )}
        <small className="sync-inbox-footnote">Exibindo até 30 eventos mais recentes. A reconciliação por tipo de registro será liberada após os testes de conflito e integridade.</small>
      </div>
    </section>
  );
}
