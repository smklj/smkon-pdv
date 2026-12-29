import { useEffect, useState, type ChangeEvent } from "react";
import {
  AlertTriangle, Bot, Check, ClipboardCheck, DollarSign, Package, Plus, RefreshCw,
  RotateCcw, Send, ShieldAlert, Sparkles, Store, Users, X
} from "lucide-react";
import { ConfirmModal } from "../components/ConfirmModal";
import type { Product, Sale } from "../types";
import { sanitizeBarcode, sanitizeSearchQuery, sanitizeText } from "../utils/sanitize";

const money = (v: number) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const pad2 = (n: number) => String(n).padStart(2, "0");
const toLocalDateInput = (date = new Date()) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

const parseStoredDate = (value?: string | null): Date | null => {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
  const withTimeZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = new Date(withTimeZone);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatDateBR = (value?: string | null) => {
  const date = parseStoredDate(value);
  return date ? date.toLocaleDateString("pt-BR") : "—";
};

const formatDateTimeBR = (value?: string | null) => {
  const date = parseStoredDate(value);
  return date
    ? date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";
};

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const labelFor = (map: Record<string, string>, value: unknown) => {
  const key = String(value ?? "");
  return map[key] || (key ? key : "—");
};

const formatQty = (value: unknown) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return String(Math.round(n * 1000) / 1000);
};

const TASK_PRIORITY_LABEL: Record<string, string> = { low: "Baixa", medium: "Média", high: "Alta", urgent: "Urgente" };
const TASK_STATUS_LABEL: Record<string, string> = { pending: "Pendente", in_progress: "Em andamento", completed: "Concluída", cancelled: "Cancelada" };
const RETURN_TYPE_LABEL: Record<string, string> = { exchange: "Troca", store_credit: "Crédito Loja", refund: "Estorno" };
const RETURN_STATUS_LABEL: Record<string, string> = { completed: "Concluída", pending_approval: "Aguardando aprovação", rejected: "Rejeitada", cancelled: "Cancelada" };
const COMMISSION_ENTRY_STATUS_LABEL: Record<string, string> = { earned: "Concedida", paid: "Paga", cancelled: "Cancelada" };
const INVENTORY_SCOPE_LABEL: Record<string, string> = { full: "Completo", partial: "Parcial", category: "Categoria" };
const INVENTORY_STATUS_LABEL: Record<string, string> = { open: "Em andamento", pending_approval: "Aguardando aprovação", applied: "Aplicada", cancelled: "Cancelada" };
const APPROVAL_STATUS_LABEL: Record<string, string> = { pending: "Pendente", approved: "Aprovada", rejected: "Rejeitada" };
const APPROVAL_ACTION_LABEL: Record<string, string> = { sale_refund: "Estorno / Devolução" };
const TRANSFER_STATUS_LABEL: Record<string, string> = { pending: "Pendente", completed: "Concluída", cancelled: "Cancelada" };
const PURCHASE_ORDER_STATUS_LABEL: Record<string, string> = { draft: "Rascunho", ordered: "Pedido", partial: "Parcial", received: "Recebido", cancelled: "Cancelado" };
const AUDIT_ACTION_LABEL: Record<string, string> = { "access.denied": "Acesso negado" };
const AUDIT_DETAIL_LABEL: Record<string, string> = { operator: "Operador", role: "Perfil", channel: "Canal", reason: "Motivo" };

function formatAuditDetails(raw: unknown): string {
  const renderRecord = (obj: Record<string, unknown>) => {
    const entries = Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && v !== "");
    if (!entries.length) return "—";
    return entries
      .map(([k, v]) => `${AUDIT_DETAIL_LABEL[k] || k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
      .join(" · ");
  };
  if (raw === null || raw === undefined) return "—";
  if (typeof raw === "object") return renderRecord(raw as Record<string, unknown>);
  const text = String(raw);
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") return renderRecord(parsed as Record<string, unknown>);
  } catch {
    // detalhes podem ser texto livre
  }
  return text || "—";
}

function LoadingPanel({ text }: { text: string }) {
  return (
    <section className="content">
      <div className="panel" style={{ padding: 20 }}>{text}</div>
    </section>
  );
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="content">
      <div className="panel" style={{ padding: 20 }}>
        <div className="form-error">{message}</div>
        <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={onRetry}>
          <RefreshCw size={15} /> Tentar novamente
        </button>
      </div>
    </section>
  );
}

export function IntelligenceView({ onNotify, onNavigate }: { onNotify: (m: string) => void; onNavigate: (p: string) => void }) {
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return toLocalDateInput(d);
  });
  const [toDate, setToDate] = useState(() => toLocalDateInput());
  const [data, setData] = useState<any>(null);
  const [forecast, setForecast] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    if (!fromDate || !toDate) {
      setError("Informe a data inicial e a data final.");
      return;
    }
    if (fromDate > toDate) {
      setError("A data inicial não pode ser posterior à data final.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [intel, fc] = await Promise.all([
        window.smkon.getCommercialIntelligence(fromDate, toDate),
        window.smkon.getSmartDemandForecast(30)
      ]);
      setData(intel);
      setForecast(Array.isArray(fc) ? fc : []);
    } catch (err) {
      const msg = errorMessage(err, "Erro ao carregar inteligência.");
      setError(msg);
      onNotify(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) return <LoadingPanel text="Analisando dados comerciais..." />;
  if (error && !data) return <ErrorPanel message={error} onRetry={() => { void load(); }} />;
  if (!data) return <ErrorPanel message="Não foi possível carregar os dados comerciais." onRetry={() => { void load(); }} />;

  const kpis = data.kpis || {};
  const recommendations: any[] = Array.isArray(data.recommendations) ? data.recommendations : [];
  const topProducts: any[] = Array.isArray(data.topProducts) ? data.topProducts : [];
  const byHour: any[] = Array.isArray(data.byHour) ? data.byHour : [];
  const byCategory: any[] = Array.isArray(data.byCategory) ? data.byCategory : [];
  const byOperator: any[] = Array.isArray(data.byOperator) ? data.byOperator : [];
  const stagnantProducts: any[] = Array.isArray(data.stagnantProducts) ? data.stagnantProducts : [];
  const boughtTogether: any[] = Array.isArray(data.boughtTogether) ? data.boughtTogether : [];

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>SMKON Intelligence</h2>
          <p>Indicadores reais, giro de estoque, previsão de demanda e recomendações com evidências.</p>
        </div>
        <div className="lbl-row-gap">
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="Data inicial" />
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="Data final" />
          <button type="button" className="primary" onClick={() => { void load(); }}><RefreshCw size={15} /> Analisar</button>
        </div>
      </div>

      {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="stats">
        <div className="stat-card"><span>FATURAMENTO</span><b>{money(Number(kpis.revenue || 0))}</b><small>{Number(kpis.salesCount || 0)} vendas</small></div>
        <div className="stat-card"><span>TICKET MÉDIO</span><b>{money(Number(kpis.avgTicket || 0))}</b><small>Desc.: {Number(kpis.discountRate || 0)}%</small></div>
        <div className="stat-card">
          <span>LUCRO ESTIMADO</span>
          <b>{kpis.estimatedProfit !== null && kpis.estimatedProfit !== undefined ? money(Number(kpis.estimatedProfit)) : "Restrito"}</b>
          <small>Cancel.: {Number(kpis.cancelRate || 0)}%</small>
        </div>
        <div className="stat-card"><span>PRODUTOS PARADOS</span><b>{stagnantProducts.length}</b><small>Com saldo sem vendas</small></div>
      </div>

      {recommendations.length > 0 && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <div className="panel-head"><h3>Recomendações Baseadas em Evidências</h3></div>
          <div className="lbl-notif-list">
            {recommendations.map((r: any, i: number) => (
              <div key={i} className="lbl-notif-card">
                <div>
                  <strong>{r.title} <span className="pill">{r.confidence}</span></strong>
                  <p><b>Dados:</b> {r.dataAnalyzed} ({r.period}) · <b>Evidência:</b> {r.evidence}</p>
                  <p><b>Recomendação:</b> {r.recommendation}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, marginBottom: 16 }}>
        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Top 15 produtos mais vendidos</h3><p>Quantidade e receita no período.</p></div></div>
          <table>
            <thead><tr><th>PRODUTO</th><th>QTD</th><th className="right">RECEITA</th></tr></thead>
            <tbody>
              {topProducts.length === 0 ? (
                <tr><td colSpan={3} className="lbl-muted">Nenhuma venda de produto no período.</td></tr>
              ) : topProducts.map((tp) => (
                <tr key={tp.product_id}>
                  <td className="strong">{tp.name}<small>{tp.sku}{tp.size ? ` · ${tp.size}` : ""}</small></td>
                  <td>{formatQty(tp.qty_sold)}</td>
                  <td className="right strong">{money(Number(tp.revenue || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Vendas por hora</h3><p>Distribuição do faturamento ao longo do dia.</p></div></div>
          <table>
            <thead><tr><th>HORA</th><th>VENDAS</th><th className="right">FATURAMENTO</th></tr></thead>
            <tbody>
              {byHour.length === 0 ? (
                <tr><td colSpan={3} className="lbl-muted">Sem vendas no período.</td></tr>
              ) : byHour.map((h) => (
                <tr key={h.hour}>
                  <td className="strong">{String(h.hour || "").padStart(2, "0")}:00</td>
                  <td>{Number(h.sales_count || 0)}</td>
                  <td className="right">{money(Number(h.revenue || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Vendas por categoria</h3><p>Participação de cada categoria no período.</p></div></div>
          <table>
            <thead><tr><th>CATEGORIA</th><th>QTD</th><th className="right">RECEITA</th></tr></thead>
            <tbody>
              {byCategory.length === 0 ? (
                <tr><td colSpan={3} className="lbl-muted">Sem vendas no período.</td></tr>
              ) : byCategory.map((c, idx) => (
                <tr key={`${c.category || "sem-categoria"}-${idx}`}>
                  <td className="strong">{c.category || "Sem categoria"}</td>
                  <td>{formatQty(c.qty_sold)}</td>
                  <td className="right">{money(Number(c.revenue || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Desempenho por operador</h3><p>Vendas concluídas por atendente.</p></div></div>
          <table>
            <thead><tr><th>OPERADOR</th><th>VENDAS</th><th className="right">RECEITA</th></tr></thead>
            <tbody>
              {byOperator.length === 0 ? (
                <tr><td colSpan={3} className="lbl-muted">Sem vendas no período.</td></tr>
              ) : byOperator.map((o, idx) => (
                <tr key={`${o.operator_name || "operador"}-${idx}`}>
                  <td className="strong">{o.operator_name || "Sem operador"}</td>
                  <td>{Number(o.sales_count || 0)}</td>
                  <td className="right">{money(Number(o.revenue || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Produtos parados</h3><p>Ativos com saldo e sem vendas no período.</p></div></div>
          <table>
            <thead><tr><th>PRODUTO</th><th>ESTOQUE</th><th className="right">PREÇO</th></tr></thead>
            <tbody>
              {stagnantProducts.length === 0 ? (
                <tr><td colSpan={3} className="lbl-muted">Todos os produtos com saldo tiveram saída no período.</td></tr>
              ) : stagnantProducts.map((p) => (
                <tr key={p.id}>
                  <td className="strong">{p.name}<small>{p.sku}{p.size ? ` · ${p.size}` : ""}</small></td>
                  <td>{formatQty(p.stock)}</td>
                  <td className="right">{money(Number(p.price || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Produtos vendidos juntos</h3><p>Combinações mais frequentes no mesmo atendimento.</p></div></div>
          <table>
            <thead><tr><th>PRODUTO A</th><th>PRODUTO B</th><th>PARES</th></tr></thead>
            <tbody>
              {boughtTogether.length === 0 ? (
                <tr><td colSpan={3} className="lbl-muted">Nenhuma combinação identificada no período.</td></tr>
              ) : boughtTogether.map((b, idx) => (
                <tr key={`${b.prod_a}-${b.prod_b}-${idx}`}>
                  <td className="strong">{b.name_a}</td>
                  <td>{b.name_b}</td>
                  <td>{Number(b.pair_count || 0)}x</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel table-wrap" style={{ padding: 16 }}>
        <div className="panel-head">
          <div><h3>Previsão de Demanda & Reposição Sugerida (30 dias)</h3></div>
          <button type="button" className="secondary" onClick={() => onNavigate("Compras")}>Ir para Compras</button>
        </div>
        <table>
          <thead><tr><th>PRODUTO</th><th>ESTOQUE</th><th>VENDAS 30D</th><th>COBERTURA</th><th>SUGESTÃO COMPRA</th><th>PRIORIDADE</th></tr></thead>
          <tbody>
            {forecast.length === 0 ? (
              <tr><td colSpan={6} className="lbl-muted">Nenhum produto ativo para previsão de demanda.</td></tr>
            ) : forecast.slice(0, 20).map((f) => (
              <tr key={f.id}>
                <td className="strong">{f.name}<small>{f.sku} {f.size ? `· ${f.size}` : ""}</small></td>
                <td>{formatQty(f.stock)}</td>
                <td>{formatQty(f.sold_window)}</td>
                <td>{f.daysCover !== null ? `${f.daysCover} dias` : "Sem giro"}</td>
                <td className="strong">{f.suggestedQty} un.</td>
                <td><span className={`pill ${f.priority === "alta" ? "pill-warn" : ""}`}>{f.priority}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function AutopilotView({ onNavigate, onNotify }: { onNavigate: (p: string) => void; onNotify: (m: string) => void }) {
  const [actions, setActions] = useState<any[]>([]);
  const load = async () => {
    try {
      setActions(await window.smkon.getAutopilotActions());
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Erro ao carregar Autopilot.");
    }
  };
  useEffect(() => { load(); }, []);

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>SMKON Autopilot</h2><p>Central de ações prioritárias detectadas automaticamente nos módulos autorizados.</p></div>
        <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
      </div>
      <div className="panel" style={{ padding: 16 }}>
        {actions.length === 0 ? (
          <p className="lbl-muted">Tudo em ordem! Nenhuma ação pendente no momento.</p>
        ) : (
          <div className="lbl-notif-list">
            {actions.map((a) => (
              <div key={a.id} className="lbl-notif-card">
                <div>
                  <strong>{a.title} <span className="pill pill-warn">{a.priority}</span></strong>
                  <p>{a.description}</p>
                  <p><small><b>Origem:</b> {a.origin} · <b>Ação:</b> {a.recommendedAction}</small></p>
                </div>
                <button type="button" className="primary sm" onClick={() => onNavigate(a.targetPage)}>Executar</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function PricingView({ onNotify }: { onNotify: (m: string) => void }) {
  const [form, setForm] = useState({ cost: 25, freight: 2, taxPercent: 6, cardFeePercent: 3.5, commissionPercent: 3, otherExpenses: 0, discountPercent: 0, salePrice: 69.9 });
  const [result, setResult] = useState<any>(null);

  const runSim = async () => {
    try {
      setResult(await window.smkon.simulatePricing(form));
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Erro na simulação.");
    }
  };
  useEffect(() => { runSim(); }, []);

  return (
    <section className="content">
      <div className="section-head"><div><h2>Precificação e Lucratividade</h2><p>Simulador de margem real considerando impostos, taxas de cartão, comissões e descontos.</p></div></div>
      <div className="panel" style={{ padding: 18 }}>
        <div className="lbl-form-grid">
          <label>Custo aquisição (R$)<input type="number" step={0.1} value={form.cost} onChange={(e) => setForm({ ...form, cost: Number(e.target.value) })} /></label>
          <label>Frete unitário (R$)<input type="number" step={0.1} value={form.freight} onChange={(e) => setForm({ ...form, freight: Number(e.target.value) })} /></label>
          <label>Impostos (%)<input type="number" step={0.1} value={form.taxPercent} onChange={(e) => setForm({ ...form, taxPercent: Number(e.target.value) })} /></label>
          <label>Taxa pagamento (%)<input type="number" step={0.1} value={form.cardFeePercent} onChange={(e) => setForm({ ...form, cardFeePercent: Number(e.target.value) })} /></label>
          <label>Comissão (%)<input type="number" step={0.1} value={form.commissionPercent} onChange={(e) => setForm({ ...form, commissionPercent: Number(e.target.value) })} /></label>
          <label>Desconto simulado (%)<input type="number" step={0.5} value={form.discountPercent} onChange={(e) => setForm({ ...form, discountPercent: Number(e.target.value) })} /></label>
          <label>Preço de venda (R$)<input type="number" step={0.1} value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: Number(e.target.value) })} /></label>
        </div>
        <button type="button" className="primary" style={{ marginTop: 12 }} onClick={runSim}><DollarSign size={15} /> Simular Margem</button>
        {result && (
          <div className="stats" style={{ marginTop: 16 }}>
            <div className="stat-card"><span>PREÇO EFETIVO</span><b>{money(result.effectivePrice)}</b></div>
            <div className="stat-card"><span>CUSTO TOTAL</span><b>{money(result.totalCost)}</b></div>
            <div className="stat-card"><span>LUCRO LÍQUIDO</span><b>{money(result.netProfit)}</b></div>
            <div className="stat-card">
              <span>MARGEM LÍQUIDA</span>
              <b style={{ color: result.belowMinimumMargin ? "var(--danger)" : "var(--success)" }}>{result.marginPercent}%</b>
              <small>Mínimo recomendado: {money(result.minRecommendedPrice)}</small>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export function ReturnsView({ sales, onNotify, onDone }: { sales: Sale[]; onNotify: (m: string) => void; onDone: () => void }) {
  const [returns, setReturns] = useState<any[]>([]);
  const [saleId, setSaleId] = useState("");
  const [saleItems, setSaleItems] = useState<any[]>([]);
  const [returnType, setReturnType] = useState<"exchange" | "refund" | "store_credit">("exchange");
  const [reason, setReason] = useState("");
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});

  const load = async () => {
    try { setReturns(await window.smkon.listReturns()); } catch {}
  };
  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!saleId) { setSaleItems([]); return; }
    window.smkon.listSaleItems(saleId).then(setSaleItems).catch(() => {});
  }, [saleId]);

  const submit = async () => {
    const items = Object.entries(qtyMap).filter(([, q]) => q > 0).map(([productId, quantity]) => ({ productId, quantity, conditionStatus: "good" }));
    try {
      await window.smkon.createReturn({ saleId, returnType, reason, items });
      setReason("");
      setQtyMap({});
      await load();
      onDone();
      onNotify("Troca/Devolução registrada com sucesso.");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Erro ao registrar devolução.");
    }
  };

  return (
    <section className="content">
      <div className="section-head"><div><h2>Trocas e Devoluções</h2><p>Estorno de estoque, crédito em loja ou devolução com controle de aprovação.</p></div></div>
      <div className="panel" style={{ padding: 16 }}>
        <div className="lbl-form-grid">
          <label>Venda
            <select value={saleId} onChange={(e) => { setSaleId(e.target.value); setQtyMap({}); }}>
              <option value="">Selecione a venda...</option>
              {sales.filter((s) => s.status === "completed").slice(0, 60).map((s) => (
                <option key={s.id} value={s.id}>#{s.number} · {money(s.total)} · {s.customer_name || "Consumidor"}</option>
              ))}
            </select>
          </label>
          <label>Tipo de operação
            <select value={returnType} onChange={(e) => setReturnType(e.target.value as any)}>
              <option value="exchange">Troca de mercadoria</option>
              <option value="store_credit">Crédito para cliente</option>
              <option value="refund">Devolução financeira</option>
            </select>
          </label>
          <label>Motivo<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: Tamanho incorreto / Defeito" /></label>
        </div>
        {saleItems.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>PRODUTO</th><th>QTD VENDIDA</th><th>QTD DEVOLVER</th></tr></thead>
              <tbody>
                {saleItems.map((si) => (
                  <tr key={si.id}>
                    <td>{si.product_name}</td>
                    <td>{si.quantity}</td>
                    <td><input type="number" min={0} max={si.quantity} style={{ width: 70 }} value={qtyMap[si.product_id] ?? 0} onChange={(e) => setQtyMap({ ...qtyMap, [si.product_id]: Number(e.target.value) })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className="primary" style={{ marginTop: 10 }} onClick={submit}><RotateCcw size={15} /> Confirmar Operação</button>
          </div>
        )}
      </div>

      <div className="panel table-wrap" style={{ padding: 16 }}>
        <h3>Histórico de Trocas e Devoluções</h3>
        <table>
          <thead><tr><th>VENDA</th><th>TIPO</th><th>VALOR</th><th>MOTIVO</th><th>STATUS</th><th>OPERADOR</th></tr></thead>
          <tbody>
            {returns.length === 0 ? (
              <tr><td colSpan={6} className="lbl-muted">Nenhuma troca ou devolução registrada.</td></tr>
            ) : returns.map((r) => (
              <tr key={r.id}>
                <td>#{r.sale_number}</td>
                <td>{labelFor(RETURN_TYPE_LABEL, r.return_type)}</td>
                <td>{money(r.total_amount)}</td>
                <td>{r.reason}</td>
                <td><span className={`pill ${r.status === "completed" ? "pill-ok" : "pill-warn"}`}>{labelFor(RETURN_STATUS_LABEL, r.status)}</span></td>
                <td>{r.operator_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function TasksView({ userRole, onNotify }: { userRole: string; onNotify: (m: string) => void }) {
  const [tasks, setTasks] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("medium");
  const [error, setError] = useState("");

  const load = async () => {
    try {
      setError("");
      setTasks(await window.smkon.listTasks());
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar tarefas.");
      setError(msg);
      onNotify(msg);
    }
  };
  useEffect(() => { load(); }, []);

  return (
    <section className="content">
      <div className="section-head"><div><h2>Tarefas Operacionais</h2><p>Conferência de mercadorias, etiquetas, inventário e rotinas da equipe.</p></div></div>
      {userRole !== "operator" && (
        <div className="panel" style={{ padding: 14 }}>
          <div className="lbl-row-gap">
            <input style={{ flex: 1 }} placeholder="Nova tarefa operacional..." value={title} onChange={(e) => setTitle(e.target.value)} />
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="urgent">Urgente</option>
            </select>
            <button type="button" className="primary" onClick={async () => {
              if (!title.trim()) return;
              try {
                await window.smkon.saveTask({ title: sanitizeText(title, 160), priority });
                setTitle("");
                await load();
                onNotify("Tarefa criada.");
              } catch (e) {
                onNotify(errorMessage(e, "Erro ao criar tarefa."));
              }
            }}><Plus size={15} /> Criar Tarefa</button>
          </div>
        </div>
      )}
      {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="panel table-wrap" style={{ padding: 16 }}>
        <table>
          <thead><tr><th>TAREFA</th><th>PRIORIDADE</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
          <tbody>
            {tasks.length === 0 ? (
              <tr><td colSpan={4} className="lbl-muted">Nenhuma tarefa operacional registrada.</td></tr>
            ) : tasks.map((t) => (
              <tr key={t.id}>
                <td className="strong">{t.title}<small>{t.description || t.category}</small></td>
                <td><span className="pill">{labelFor(TASK_PRIORITY_LABEL, t.priority)}</span></td>
                <td><span className={`pill ${t.status === "completed" ? "pill-ok" : "pill-warn"}`}>{labelFor(TASK_STATUS_LABEL, t.status)}</span></td>
                <td>
                  {t.status !== "completed" && (
                    <button type="button" className="table-action ok-action" onClick={async () => {
                      try {
                        await window.smkon.updateTaskStatus(t.id, "completed");
                        await load();
                      } catch (e) {
                        onNotify(errorMessage(e, "Erro ao concluir tarefa."));
                      }
                    }}>
                      <Check size={13} /> Concluir
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function InventoryCountView({ products, userRole, onNotify, onDone }: { products: Product[]; userRole: string; onNotify: (m: string) => void; onDone: () => void }) {
  const [counts, setCounts] = useState<any[]>([]);
  const [activeId, setActiveId] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [scanCode, setScanCode] = useState("");
  const [scanQty, setScanQty] = useState(1);
  const [searchMode, setSearchMode] = useState<"code" | "name">("code");
  const [loadingCounts, setLoadingCounts] = useState(true);
  const [loadingItems, setLoadingItems] = useState(false);
  const [countsError, setCountsError] = useState("");
  const [itemsError, setItemsError] = useState("");
  const [creating, setCreating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);

  const loadCounts = async (preferredId?: string) => {
    setLoadingCounts(true);
    setCountsError("");
    try {
      const list = await window.smkon.listInventoryCounts();
      const safe = Array.isArray(list) ? list : [];
      setCounts(safe);
      setActiveId((prev) => {
        const desired = preferredId || prev;
        if (desired && safe.some((c) => c.id === desired)) return desired;
        return safe[0]?.id || "";
      });
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar contagens de inventário.");
      setCountsError(msg);
      onNotify(msg);
    } finally {
      setLoadingCounts(false);
    }
  };

  const loadItems = async (countId: string) => {
    if (!countId) { setItems([]); setItemsError(""); return; }
    setLoadingItems(true);
    setItemsError("");
    try {
      const list = await window.smkon.getInventoryCountItems(countId);
      setItems(Array.isArray(list) ? list : []);
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar itens da contagem.");
      setItemsError(msg);
      setItems([]);
      onNotify(msg);
    } finally {
      setLoadingItems(false);
    }
  };

  useEffect(() => { void loadCounts(); }, []);
  useEffect(() => { void loadItems(activeId); }, [activeId]);

  const activeCount = counts.find((c) => c.id === activeId) || null;
  const isClosed = activeCount?.status === "applied" || activeCount?.status === "cancelled";

  const handleCreateCount = async () => {
    setCreating(true);
    try {
      const created = await window.smkon.createInventoryCount({ title: `Inventário ${new Date().toLocaleDateString("pt-BR")}`, scope: "partial" });
      await loadCounts(created.id);
      setActiveId(created.id);
      await loadItems(created.id);
      onNotify("Nova contagem de inventário criada.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao criar contagem de inventário."));
    } finally {
      setCreating(false);
    }
  };

  const handleScanAdd = async () => {
    if (!activeId || isClosed) return;
    const query = searchMode === "code" ? sanitizeBarcode(scanCode) : sanitizeSearchQuery(scanCode).trim();
    if (!query) return;
    if (!Number.isFinite(scanQty) || scanQty < 0) {
      onNotify("A quantidade contada não pode ser negativa.");
      return;
    }

    let prod: Product | undefined;
    if (searchMode === "code") {
      const needle = query.toLowerCase();
      prod = products.find((p) => (p.barcode || "").trim().toLowerCase() === needle || (p.sku || "").trim().toLowerCase() === needle);
      if (!prod) {
        onNotify("Nenhum produto encontrado com esse código de barras/SKU exato. Use a busca por nome se necessário.");
        return;
      }
    } else {
      const needle = query.toLowerCase();
      prod = products.find((p) => (p.name || "").toLowerCase().includes(needle));
      if (!prod) {
        onNotify("Nenhum produto encontrado com esse nome.");
        return;
      }
    }

    try {
      const updated = await window.smkon.upsertInventoryCountItem(activeId, prod.id, scanQty);
      setItems(Array.isArray(updated) ? updated : []);
      setScanCode("");
      onNotify(`Contado: ${prod.name} = ${formatQty(scanQty)}`);
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao registrar item do inventário."));
    }
  };

  const handleApply = async () => {
    if (!activeId || applying) return;
    setApplying(true);
    try {
      await window.smkon.applyInventoryCount(activeId);
      setConfirmApply(false);
      await loadCounts(activeId);
      await loadItems(activeId);
      onDone();
      onNotify("Ajustes de inventário aplicados ao estoque.");
    } catch (e) {
      setConfirmApply(false);
      onNotify(errorMessage(e, "Erro ao aplicar ajustes de inventário."));
    } finally {
      setApplying(false);
    }
  };

  const divergentCount = items.filter((it) => Math.abs(Number(it.difference || 0)) > 0.0001).length;
  const visibleStockCount = activeCount?.items_count;

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>Inventário & Conferência por Código de Barras</h2><p>Contagem rápida por SKU/código de barras com apuração de divergências.</p></div>
        <button type="button" className="primary" disabled={creating} onClick={() => { void handleCreateCount(); }}>
          <Plus size={15} /> {creating ? "Criando..." : "Novo Inventário"}
        </button>
      </div>

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head">
          <div><h3>Contagens de inventário</h3><p>Selecione uma contagem para conferir ou continuar a contagem.</p></div>
          <button type="button" className="secondary" onClick={() => { void loadCounts(activeId); }}><RefreshCw size={15} /> Atualizar</button>
        </div>
        {countsError && !counts.length ? (
          <div>
            <div className="form-error">{countsError}</div>
            <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => { void loadCounts(activeId); }}>Tentar novamente</button>
          </div>
        ) : loadingCounts && !counts.length ? (
          <p className="lbl-muted">Carregando contagens...</p>
        ) : counts.length === 0 ? (
          <p className="lbl-muted">Nenhuma contagem de inventário criada. Use “Novo Inventário” para iniciar.</p>
        ) : (
          <table>
            <thead><tr><th>TÍTULO</th><th>ESCOPO</th><th>OPERADOR</th><th>CRIADA EM</th><th>ITENS</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id}>
                  <td className="strong">{c.title}</td>
                  <td>{labelFor(INVENTORY_SCOPE_LABEL, c.scope)}</td>
                  <td>{c.operator_name || "—"}</td>
                  <td>{formatDateBR(c.created_at)}</td>
                  <td>{c.items_count !== undefined ? Number(c.items_count) : "—"}</td>
                  <td>
                    <span className={`pill ${c.status === "applied" ? "pill-ok" : c.status === "cancelled" ? "pill-neutral" : "pill-warn"}`}>
                      {labelFor(INVENTORY_STATUS_LABEL, c.status)}
                    </span>
                    {c.status === "applied" && c.applied_at && (
                      <small className="lbl-muted" style={{ display: "block" }}>
                        {formatDateBR(c.applied_at)}{c.approved_by_name ? ` · ${c.approved_by_name}` : ""}
                      </small>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="table-action neutral-action"
                      disabled={c.id === activeId}
                      onClick={() => setActiveId(c.id)}
                    >
                      {c.id === activeId ? "Selecionada" : "Selecionar"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {countsError && counts.length > 0 && <div className="form-error" style={{ marginTop: 10 }}>{countsError}</div>}
      </div>

      {activeCount && (
        <div className="panel" style={{ padding: 16 }}>
          <div className="panel-head">
            <div>
              <h3>{activeCount.title}</h3>
              <p>
                {labelFor(INVENTORY_SCOPE_LABEL, activeCount.scope)} · {labelFor(INVENTORY_STATUS_LABEL, activeCount.status)}
                {visibleStockCount !== undefined ? ` · ${visibleStockCount} item(ns)` : ""}
              </p>
            </div>
          </div>

          {isClosed && (
            <div className="form-error" style={{ marginBottom: 12 }}>
              <AlertTriangle size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              {activeCount.status === "applied"
                ? `Esta contagem já foi aplicada ao estoque${activeCount.applied_at ? ` em ${formatDateBR(activeCount.applied_at)}` : ""}${activeCount.approved_by_name ? ` por ${activeCount.approved_by_name}` : ""}.`
                : "Esta contagem foi cancelada e está disponível apenas para consulta."}
            </div>
          )}

          <div className="lbl-row-gap" style={{ marginBottom: 12 }}>
            <select value={searchMode} onChange={(e) => { setSearchMode(e.target.value as "code" | "name"); setScanCode(""); }} disabled={isClosed} aria-label="Modo de busca">
              <option value="code">Código/SKU exato (scanner)</option>
              <option value="name">Nome do produto (contém)</option>
            </select>
            <input
              style={{ flex: 1 }}
              placeholder={searchMode === "code" ? "Leia o código de barras ou digite o SKU exato..." : "Digite parte do nome do produto..."}
              value={scanCode}
              disabled={isClosed}
              onChange={(e) => setScanCode(searchMode === "code" ? sanitizeBarcode(e.target.value) : sanitizeSearchQuery(e.target.value))}
              onKeyDown={(e) => { if (e.key === "Enter") void handleScanAdd(); }}
            />
            <input
              type="number"
              min={0}
              step="any"
              style={{ width: 90 }}
              value={scanQty}
              disabled={isClosed}
              aria-label="Quantidade contada"
              onChange={(e) => {
                const next = e.target.value === "" ? 0 : Number(e.target.value);
                setScanQty(Number.isFinite(next) ? Math.max(0, next) : 0);
              }}
            />
            <button type="button" className="primary" disabled={isClosed} onClick={() => { void handleScanAdd(); }}><ClipboardCheck size={15} /> Registrar Contagem</button>
            {userRole !== "operator" && (
              <button type="button" className="secondary" disabled={isClosed || items.length === 0 || applying} onClick={() => setConfirmApply(true)}>
                {applying ? "Aplicando..." : "Aprovar e Aplicar Ajustes"}
              </button>
            )}
          </div>

          {itemsError ? (
            <div>
              <div className="form-error">{itemsError}</div>
              <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => { void loadItems(activeId); }}>Tentar novamente</button>
            </div>
          ) : loadingItems ? (
            <p className="lbl-muted">Carregando itens da contagem...</p>
          ) : items.length === 0 ? (
            <p className="lbl-muted">Nenhum item contado ainda. Bipe um código de barras ou pesquise pelo nome para começar.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>PRODUTO</th><th>SISTEMA</th><th>CONTADO</th><th>DIVERGÊNCIA</th></tr></thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id}>
                      <td className="strong">{it.product_name}<small>{it.sku}</small></td>
                      <td>{formatQty(it.expected_qty)}</td>
                      <td>{formatQty(it.counted_qty)}</td>
                      <td style={{ color: Number(it.difference) !== 0 ? "var(--danger)" : "var(--success)" }}>{formatQty(it.difference)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {confirmApply && activeCount && (
            <ConfirmModal
              title="Aplicar ajustes de inventário?"
              message={`A contagem "${activeCount.title}" possui ${items.length} item(ns) contado(s), sendo ${divergentCount} com divergência. O estoque dos produtos será ajustado para as quantidades contadas.`}
              confirmLabel="Aplicar ajustes"
              danger
              onConfirm={() => { void handleApply(); }}
              onCancel={() => { if (!applying) setConfirmApply(false); }}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function AuditAndApprovalsView({ onNotify }: { onNotify: (m: string) => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [resolvingId, setResolvingId] = useState("");

  const load = async () => {
    setLoading(true);
    setLoadErr("");
    try {
      setData(await window.smkon.getAuditAnalytics());
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar auditoria.");
      setLoadErr(msg);
      onNotify(msg);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const resolveApproval = async (id: string, decision: "approved" | "rejected") => {
    setResolvingId(id);
    try {
      await window.smkon.resolveApprovalRequest(id, decision);
      await load();
      onNotify(decision === "approved" ? "Solicitação aprovada e aplicada." : "Solicitação rejeitada.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao resolver solicitação."));
    } finally {
      setResolvingId("");
    }
  };

  if (loading && !data) return <LoadingPanel text="Carregando auditoria..." />;
  if (loadErr && !data) return <ErrorPanel message={loadErr} onRetry={() => { void load(); }} />;
  if (!data) return <ErrorPanel message="Não foi possível carregar a auditoria." onRetry={() => { void load(); }} />;

  const cancelledSales: any[] = Array.isArray(data.cancelledSales) ? data.cancelledSales : [];
  const highDiscounts: any[] = Array.isArray(data.highDiscounts) ? data.highDiscounts : [];
  const cashDivergences: any[] = Array.isArray(data.cashDivergences) ? data.cashDivergences : [];
  const approvals: any[] = Array.isArray(data.approvals) ? data.approvals : [];
  const accessDeniedLogs: any[] = Array.isArray(data.accessDeniedLogs) ? data.accessDeniedLogs : [];

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>Auditoria Financeira & Prevenção de Perdas</h2><p>Cancelamentos, descontos elevados, divergências de caixa e tentativas de acesso negadas.</p></div>
        <button type="button" className="secondary" disabled={loading} onClick={() => { void load(); }}><RefreshCw size={15} /> Atualizar</button>
      </div>

      {loadErr && <div className="form-error" style={{ marginBottom: 12 }}>{loadErr}</div>}

      <div className="stats" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
        <div className="stat-card"><span>Vendas canceladas</span><b>{cancelledSales.length}</b><small>Últimos 30 registros</small></div>
        <div className="stat-card"><span>Descontos aplicados</span><b>{highDiscounts.length}</b><small>Vendas com desconto</small></div>
        <div className="stat-card"><span>Divergências de caixa</span><b>{cashDivergences.length}</b><small>Fechamentos com diferença</small></div>
      </div>

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Aprovações e solicitações</h3><p>Operações sensíveis aguardando análise ou já resolvidas.</p></div></div>
        <table>
          <thead><tr><th>OPERAÇÃO</th><th>SOLICITANTE</th><th>MOTIVO</th><th>DATA</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
          <tbody>
            {approvals.length === 0 ? (
              <tr><td colSpan={6} className="lbl-muted">Nenhuma solicitação de aprovação registrada.</td></tr>
            ) : approvals.map((a: any) => (
              <tr key={a.id}>
                <td>{labelFor(APPROVAL_ACTION_LABEL, a.action_type)}</td>
                <td>{a.requested_by_name}</td>
                <td>{a.reason}</td>
                <td>{formatDateBR(a.created_at)}</td>
                <td>
                  <span className={`pill ${a.status === "approved" ? "pill-ok" : a.status === "rejected" ? "pill-neutral" : "pill-warn"}`}>
                    {labelFor(APPROVAL_STATUS_LABEL, a.status)}
                  </span>
                </td>
                <td>
                  {a.status === "pending" ? (
                    <div className="lbl-row-gap">
                      <button type="button" className="table-action ok-action" disabled={resolvingId === a.id} onClick={() => { void resolveApproval(a.id, "approved"); }}>Aprovar</button>
                      <button type="button" className="table-action" disabled={resolvingId === a.id} onClick={() => { void resolveApproval(a.id, "rejected"); }}>Rejeitar</button>
                    </div>
                  ) : (
                    <small className="lbl-muted">{a.resolved_at ? `${formatDateBR(a.resolved_at)}${a.approved_by_name ? ` · ${a.approved_by_name}` : ""}` : "—"}</small>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Vendas canceladas</h3><p>Últimos cancelamentos com motivo e responsável.</p></div></div>
        <table>
          <thead><tr><th>VENDA</th><th>DATA</th><th>OPERADOR</th><th>MOTIVO</th><th className="right">VALOR</th></tr></thead>
          <tbody>
            {cancelledSales.length === 0 ? (
              <tr><td colSpan={5} className="lbl-muted">Nenhuma venda cancelada registrada.</td></tr>
            ) : cancelledSales.map((s: any) => (
              <tr key={s.id}>
                <td className="strong">#{s.number}</td>
                <td>{formatDateBR(s.cancelled_at)}</td>
                <td>{s.operator_name || "—"}</td>
                <td>{s.cancellation_reason || "—"}</td>
                <td className="right strong">{money(Number(s.total || 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Descontos aplicados</h3><p>Maiores descontos concedidos em vendas concluídas.</p></div></div>
        <table>
          <thead><tr><th>VENDA</th><th>DATA</th><th>OPERADOR</th><th className="right">TOTAL</th><th className="right">DESCONTO</th></tr></thead>
          <tbody>
            {highDiscounts.length === 0 ? (
              <tr><td colSpan={5} className="lbl-muted">Nenhuma venda com desconto registrada.</td></tr>
            ) : highDiscounts.map((s: any) => (
              <tr key={s.id}>
                <td className="strong">#{s.number}</td>
                <td>{formatDateBR(s.created_at)}</td>
                <td>{s.operator_name || "—"}</td>
                <td className="right">{money(Number(s.total || 0))}</td>
                <td className="right strong">{money(Number(s.discount_amount || 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Divergências de caixa</h3><p>Fechamentos com diferença entre valor esperado e contado.</p></div></div>
        <table>
          <thead><tr><th>FECHAMENTO</th><th>ABERTO POR</th><th>FECHADO POR</th><th className="right">ESPERADO</th><th className="right">CONTADO</th><th className="right">DIFERENÇA</th></tr></thead>
          <tbody>
            {cashDivergences.length === 0 ? (
              <tr><td colSpan={6} className="lbl-muted">Nenhuma divergência de caixa registrada.</td></tr>
            ) : cashDivergences.map((c: any) => (
              <tr key={c.id}>
                <td>{formatDateBR(c.closed_at)}</td>
                <td>{c.opened_by_name || "—"}</td>
                <td>{c.closed_by_name || "—"}</td>
                <td className="right">{money(Number(c.expected_amount || 0))}</td>
                <td className="right">{money(Number(c.closing_amount || 0))}</td>
                <td className="right strong" style={{ color: Number(c.difference) !== 0 ? "var(--danger)" : "var(--success)" }}>
                  {money(Number(c.difference || 0))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel table-wrap" style={{ padding: 16 }}>
        <div className="panel-head"><div><h3>Tentativas de acesso negadas (Segurança RBAC)</h3><p>Registros de bloqueios por perfil ou permissão insuficiente.</p></div></div>
        <table>
          <thead><tr><th>DATA</th><th>AÇÃO</th><th>DETALHES</th></tr></thead>
          <tbody>
            {accessDeniedLogs.length === 0 ? (
              <tr><td colSpan={3} className="lbl-muted">Nenhuma tentativa de acesso negada registrada.</td></tr>
            ) : accessDeniedLogs.map((l: any) => (
              <tr key={l.id}>
                <td>{formatDateTimeBR(l.created_at)}</td>
                <td><span className="pill pill-warn">{labelFor(AUDIT_ACTION_LABEL, l.action)}</span></td>
                <td>{formatAuditDetails(l.details)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CommissionsPanel({ userRole, onNotify }: { userRole: string; onNotify: (m: string) => void }) {
  const [entries, setEntries] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [operators, setOperators] = useState<any[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [entriesError, setEntriesError] = useState("");
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<any>(null);

  const canViewRules = userRole !== "operator";
  const canManageRules = userRole === "admin";

  const [editingId, setEditingId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState("Comissão Padrão 3%");
  const [ruleRate, setRuleRate] = useState(3);
  const [ruleType, setRuleType] = useState<"percent" | "fixed">("percent");
  const [ruleOperatorId, setRuleOperatorId] = useState("");
  const [ruleCategory, setRuleCategory] = useState("");
  const [ruleGoal, setRuleGoal] = useState(0);
  const [ruleActive, setRuleActive] = useState(true);

  const resetRuleForm = () => {
    setEditingId(null);
    setRuleName("");
    setRuleRate(3);
    setRuleType("percent");
    setRuleOperatorId("");
    setRuleCategory("");
    setRuleGoal(0);
    setRuleActive(true);
  };

  const loadEntries = async () => {
    setLoadingEntries(true);
    setEntriesError("");
    try {
      const list = await window.smkon.listCommissionEntries();
      setEntries(Array.isArray(list) ? list : []);
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar comissões.");
      setEntriesError(msg);
      onNotify(msg);
    } finally {
      setLoadingEntries(false);
    }
  };

  const loadRules = async () => {
    if (!canViewRules) return;
    setRulesLoading(true);
    setRulesError("");
    try {
      const [ruleList, operatorList] = await Promise.all([
        window.smkon.listCommissionRules(),
        window.smkon.listOperators().catch(() => [])
      ]);
      setRules(Array.isArray(ruleList) ? ruleList : []);
      setOperators(Array.isArray(operatorList) ? operatorList : []);
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar regras de comissão.");
      setRulesError(msg);
      onNotify(msg);
    } finally {
      setRulesLoading(false);
    }
  };

  useEffect(() => {
    void loadEntries();
    if (canViewRules) void loadRules();
  }, [userRole]);

  const operatorLabel = (id?: string | null) => {
    if (!id) return "Todos os operadores";
    return operators.find((o) => o.id === id)?.name || id;
  };

  const startEdit = (rule: any) => {
    setEditingId(rule.id);
    setRuleName(rule.name || "");
    setRuleRate(Number(rule.rate || 0));
    setRuleType(rule.rule_type === "fixed" ? "fixed" : "percent");
    setRuleOperatorId(rule.operator_id || "");
    setRuleCategory(rule.category || "");
    setRuleGoal(Number(rule.goal_amount || 0));
    setRuleActive(!(rule.active === 0 || rule.active === false));
  };

  const saveRule = async () => {
    const name = sanitizeText(ruleName, 120);
    if (!name) { onNotify("Informe o nome da regra de comissão."); return; }
    const rate = Number(ruleRate);
    if (!Number.isFinite(rate) || rate < 0) { onNotify("Informe uma taxa de comissão válida."); return; }
    const goal = Number(ruleGoal);
    if (!Number.isFinite(goal) || goal < 0) { onNotify("Informe uma meta válida."); return; }
    const wasEditing = Boolean(editingId);
    setSavingRule(true);
    try {
      await window.smkon.saveCommissionRule({
        id: editingId || undefined,
        name,
        rule_type: ruleType,
        rate,
        operator_id: ruleOperatorId || null,
        category: sanitizeText(ruleCategory, 80) || null,
        goal_amount: goal,
        active: ruleActive
      });
      resetRuleForm();
      await loadRules();
      onNotify(wasEditing ? "Regra de comissão atualizada." : "Regra de comissão salva.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao salvar regra de comissão."));
    } finally {
      setSavingRule(false);
    }
  };

  const toggleRuleActive = async (rule: any) => {
    const nextActive = !(rule.active === 1 || rule.active === true);
    setBusyRuleId(rule.id);
    try {
      await window.smkon.saveCommissionRule({
        id: rule.id,
        name: rule.name,
        rule_type: rule.rule_type,
        rate: rule.rate,
        operator_id: rule.operator_id || null,
        category: rule.category || null,
        goal_amount: rule.goal_amount,
        active: nextActive
      });
      await loadRules();
      onNotify(nextActive ? "Regra de comissão reativada." : "Regra de comissão desativada.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao alterar status da regra."));
    } finally {
      setBusyRuleId("");
    }
  };

  const confirmDeleteRule = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setBusyRuleId(target.id);
    try {
      await window.smkon.saveCommissionRule({ id: target.id, delete: true });
      if (editingId === target.id) resetRuleForm();
      await loadRules();
      onNotify("Regra de comissão excluída.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao excluir regra de comissão."));
    } finally {
      setBusyRuleId("");
    }
  };

  return (
    <section className="content">
      <div className="section-head"><div><h2>Comissões da Equipe</h2><p>Cálculo automático sobre vendas concluídas e estorno em cancelamentos.</p></div></div>

      {canManageRules && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <div className="panel-head">
            <div>
              <h3>{editingId ? "Editar regra de comissão" : "Nova regra de comissão"}</h3>
              <p>Defina percentual ou valor fixo por operador e categoria.</p>
            </div>
            {editingId && (
              <button type="button" className="secondary sm" onClick={resetRuleForm}>Cancelar edição</button>
            )}
          </div>
          <div className="lbl-form-grid">
            <label>Nome da regra
              <input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Ex.: Comissão Padrão 3%" />
            </label>
            <label>Tipo de cálculo
              <select value={ruleType} onChange={(e) => setRuleType(e.target.value as "percent" | "fixed")}>
                <option value="percent">Percentual (%)</option>
                <option value="fixed">Valor fixo (R$)</option>
              </select>
            </label>
            <label>{ruleType === "fixed" ? "Valor fixo (R$)" : "Taxa (%)"}
              <input type="number" min={0} step={0.5} value={ruleRate} onChange={(e) => setRuleRate(Number(e.target.value))} />
            </label>
            <label>Operador
              <select value={ruleOperatorId} onChange={(e) => setRuleOperatorId(e.target.value)}>
                <option value="">Todos os operadores</option>
                {operators.map((o) => (
                  <option key={o.id} value={o.id}>{o.name} ({o.role === "admin" ? "Administrador" : o.role === "manager" ? "Gerente" : "Operador"})</option>
                ))}
              </select>
            </label>
            <label>Categoria (opcional)
              <input value={ruleCategory} onChange={(e) => setRuleCategory(e.target.value)} placeholder="Ex.: Vestuário" />
            </label>
            <label>Meta (R$, opcional)
              <input type="number" min={0} step={10} value={ruleGoal} onChange={(e) => setRuleGoal(Number(e.target.value))} />
            </label>
          </div>
          <div className="lbl-row-gap" style={{ marginTop: 12 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" checked={ruleActive} onChange={(e) => setRuleActive(e.target.checked)} /> Regra ativa
            </label>
            <button type="button" className="primary" disabled={savingRule} onClick={() => { void saveRule(); }}>
              {savingRule ? "Salvando..." : editingId ? "Salvar alterações" : "Salvar Regra"}
            </button>
          </div>
        </div>
      )}

      {canViewRules && (
        <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
          <div className="panel-head">
            <div><h3>Regras de comissão</h3><p>Regras cadastradas e situação atual.</p></div>
            <button type="button" className="secondary" disabled={rulesLoading} onClick={() => { void loadRules(); }}>
              <RefreshCw size={15} /> Atualizar
            </button>
          </div>
          {rulesError && !rules.length ? (
            <div>
              <div className="form-error">{rulesError}</div>
              <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => { void loadRules(); }}>Tentar novamente</button>
            </div>
          ) : rulesLoading && !rules.length ? (
            <p className="lbl-muted">Carregando regras...</p>
          ) : rules.length === 0 ? (
            <p className="lbl-muted">Nenhuma regra de comissão cadastrada.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>NOME</th><th>TIPO</th><th>TAXA / VALOR</th><th>OPERADOR</th><th>CATEGORIA</th><th>META</th><th>STATUS</th>
                  {canManageRules && <th>AÇÕES</th>}
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => {
                  const isActive = rule.active === 1 || rule.active === true;
                  const busy = busyRuleId === rule.id;
                  return (
                    <tr key={rule.id}>
                      <td className="strong">{rule.name}</td>
                      <td>{rule.rule_type === "fixed" ? "Valor fixo" : "Percentual"}</td>
                      <td className="strong">{rule.rule_type === "fixed" ? money(Number(rule.rate || 0)) : `${Number(rule.rate || 0)}%`}</td>
                      <td>{operatorLabel(rule.operator_id)}</td>
                      <td>{rule.category || "Todas"}</td>
                      <td>{Number(rule.goal_amount || 0) > 0 ? money(Number(rule.goal_amount || 0)) : "—"}</td>
                      <td><span className={`pill ${isActive ? "pill-ok" : "pill-neutral"}`}>{isActive ? "Ativa" : "Inativa"}</span></td>
                      {canManageRules && (
                        <td>
                          <div className="lbl-row-gap">
                            <button type="button" className="table-action neutral-action" disabled={busy} onClick={() => startEdit(rule)}>Editar</button>
                            <button type="button" className={`table-action ${isActive ? "neutral-action" : "ok-action"}`} disabled={busy} onClick={() => { void toggleRuleActive(rule); }}>
                              {isActive ? "Desativar" : "Ativar"}
                            </button>
                            <button type="button" className="table-action" disabled={busy} onClick={() => setDeleteTarget(rule)}>Excluir</button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {rulesError && rules.length > 0 && <div className="form-error" style={{ marginTop: 10 }}>{rulesError}</div>}
        </div>
      )}

      <div className="panel table-wrap" style={{ padding: 16 }}>
        <div className="panel-head">
          <div><h3>Lançamentos de comissão</h3><p>Comissões geradas pelas vendas concluídas.</p></div>
          <button type="button" className="secondary" disabled={loadingEntries} onClick={() => { void loadEntries(); }}>
            <RefreshCw size={15} /> Atualizar
          </button>
        </div>
        {entriesError && !entries.length ? (
          <div>
            <div className="form-error">{entriesError}</div>
            <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => { void loadEntries(); }}>Tentar novamente</button>
          </div>
        ) : loadingEntries && !entries.length ? (
          <p className="lbl-muted">Carregando comissões...</p>
        ) : entries.length === 0 ? (
          <p className="lbl-muted">Nenhuma comissão lançada.</p>
        ) : (
          <table>
            <thead><tr><th>OPERADOR</th><th>VENDA</th><th>COMISSÃO</th><th>STATUS</th><th>DATA</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="strong">{e.operator_name}</td>
                  <td>{money(Number(e.sale_total || 0))}</td>
                  <td className="strong">{money(Number(e.commission_amount || 0))}</td>
                  <td><span className={`pill ${e.status === "cancelled" ? "pill-neutral" : "pill-ok"}`}>{labelFor(COMMISSION_ENTRY_STATUS_LABEL, e.status)}</span></td>
                  <td>{formatDateBR(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {entriesError && entries.length > 0 && <div className="form-error" style={{ marginTop: 10 }}>{entriesError}</div>}
      </div>

      {deleteTarget && (
        <ConfirmModal
          title="Excluir regra de comissão?"
          message={`A regra "${deleteTarget.name}" será removida. As comissões já lançadas não serão alteradas.`}
          confirmLabel="Excluir regra"
          danger
          onConfirm={() => { void confirmDeleteRule(); }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </section>
  );
}

function UnitsPanel({ userRole, onNotify }: { userRole: string; onNotify: (m: string) => void }) {
  const [units, setUnits] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [transfersLoading, setTransfersLoading] = useState(false);
  const [transfersError, setTransfersError] = useState("");
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [unitCode, setUnitCode] = useState("");
  const [unitName, setUnitName] = useState("");
  const [savingUnit, setSavingUnit] = useState(false);
  const [transferFrom, setTransferFrom] = useState("");
  const [transferTo, setTransferTo] = useState("");
  const [transferProductId, setTransferProductId] = useState("");
  const [transferQty, setTransferQty] = useState(1);
  const [transferNotes, setTransferNotes] = useState("");
  const [savingTransfer, setSavingTransfer] = useState(false);

  const canTransfer = userRole !== "operator";

  const loadProducts = async () => {
    try {
      const list = await window.smkon.listProducts();
      setProducts(Array.isArray(list) ? list : []);
    } catch {
      setProducts([]);
    }
  };

  const loadUnits = async () => {
    setLoading(true);
    setError("");
    try {
      const list = await window.smkon.listUnits();
      const safe = Array.isArray(list) ? list : [];
      setUnits(safe);
      setSelectedUnitId((prev) => (prev && safe.some((u) => u.id === prev) ? prev : safe[0]?.id || ""));
      setTransferFrom((prev) => (prev && safe.some((u) => u.id === prev) ? prev : safe[0]?.id || ""));
      setTransferTo((prev) => {
        if (prev && safe.some((u) => u.id === prev)) return prev;
        return safe.find((u) => u.id !== safe[0]?.id)?.id || "";
      });
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar unidades.");
      setError(msg);
      onNotify(msg);
    } finally {
      setLoading(false);
    }
  };

  const loadTransfers = async () => {
    if (!canTransfer) return;
    setTransfersLoading(true);
    setTransfersError("");
    try {
      const list = await window.smkon.listStockTransfers();
      setTransfers(Array.isArray(list) ? list : []);
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar transferências.");
      setTransfersError(msg);
      onNotify(msg);
    } finally {
      setTransfersLoading(false);
    }
  };

  useEffect(() => {
    void loadUnits();
    void loadProducts();
    if (canTransfer) void loadTransfers();
  }, [userRole]);

  const saveNewUnit = async () => {
    const code = sanitizeText(unitCode, 30).toUpperCase();
    const name = sanitizeText(unitName, 120);
    if (!code || !name) { onNotify("Informe código e nome da unidade."); return; }
    setSavingUnit(true);
    try {
      await window.smkon.saveUnit({ code, name });
      setUnitCode("");
      setUnitName("");
      await loadUnits();
      onNotify("Unidade cadastrada.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao cadastrar unidade."));
    } finally {
      setSavingUnit(false);
    }
  };

  const selectedUnit = units.find((u) => u.id === selectedUnitId) || null;
  const selectedUnitStock = selectedUnit && Array.isArray(selectedUnit.stock_items)
    ? selectedUnit.stock_items.filter((it: any) => Math.abs(Number(it.quantity)) > 0.0001)
    : [];
  const fromUnit = units.find((u) => u.id === transferFrom) || null;
  const fromStockItem = fromUnit && Array.isArray(fromUnit.stock_items)
    ? fromUnit.stock_items.find((it: any) => it.product_id === transferProductId)
    : null;
  const availableQty = fromStockItem ? Number(fromStockItem.quantity) : 0;

  const submitTransfer = async () => {
    if (!transferFrom || !transferTo || !transferProductId) {
      onNotify("Selecione unidade de origem, destino e produto.");
      return;
    }
    if (transferFrom === transferTo) {
      onNotify("Unidade de origem e destino devem ser diferentes.");
      return;
    }
    const qty = Number(transferQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      onNotify("Informe uma quantidade maior que zero.");
      return;
    }
    if (qty > availableQty + 0.0001) {
      onNotify(`Saldo insuficiente na unidade de origem. Disponível: ${formatQty(availableQty)}.`);
      return;
    }
    setSavingTransfer(true);
    try {
      await window.smkon.createStockTransfer({
        fromUnitId: transferFrom,
        toUnitId: transferTo,
        productId: transferProductId,
        quantity: qty,
        notes: sanitizeText(transferNotes, 300) || undefined
      });
      setTransferQty(1);
      setTransferNotes("");
      await Promise.all([loadUnits(), loadTransfers()]);
      onNotify("Transferência de estoque registrada com sucesso.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao registrar transferência de estoque."));
    } finally {
      setSavingTransfer(false);
    }
  };

  if (loading && !units.length) return <LoadingPanel text="Carregando unidades..." />;
  if (error && !units.length) return <ErrorPanel message={error} onRetry={() => { void loadUnits(); }} />;

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>Gestão de Múltiplas Unidades</h2><p>Cadastre filiais, acompanhe o estoque por unidade e registre transferências.</p></div>
        <button type="button" className="secondary" disabled={loading} onClick={() => { void loadUnits(); }}><RefreshCw size={15} /> Atualizar</button>
      </div>

      {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}

      {userRole === "admin" && (
        <div className="panel" style={{ padding: 14 }}>
          <div className="lbl-row-gap">
            <input placeholder="Código (ex.: FILIAL-01)" value={unitCode} onChange={(e) => setUnitCode(sanitizeText(e.target.value, 30))} />
            <input placeholder="Nome da unidade" value={unitName} onChange={(e) => setUnitName(sanitizeText(e.target.value, 120))} />
            <button type="button" className="primary" disabled={savingUnit} onClick={() => { void saveNewUnit(); }}>
              <Plus size={15} /> {savingUnit ? "Salvando..." : "Adicionar Unidade"}
            </button>
          </div>
        </div>
      )}

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Unidades cadastradas</h3><p>Selecione uma unidade para ver os itens com saldo.</p></div></div>
        <table>
          <thead><tr><th>CÓDIGO</th><th>UNIDADE</th><th>STATUS</th><th className="right">ITENS COM SALDO</th><th className="right">TOTAL EM ESTOQUE</th><th>AÇÕES</th></tr></thead>
          <tbody>
            {units.length === 0 ? (
              <tr><td colSpan={6} className="lbl-muted">Nenhuma unidade cadastrada.</td></tr>
            ) : units.map((u) => {
              const nonZero = Array.isArray(u.stock_items) ? u.stock_items.filter((it: any) => Math.abs(Number(it.quantity)) > 0.0001).length : 0;
              return (
                <tr key={u.id}>
                  <td className="strong">{u.code}</td>
                  <td>{u.name}</td>
                  <td><span className="pill pill-ok">{u.is_default ? "Matriz" : u.active === 0 ? "Inativa" : "Ativa"}</span></td>
                  <td className="right">{nonZero}</td>
                  <td className="right">{formatQty(u.stock_total)}</td>
                  <td>
                    <button type="button" className="table-action neutral-action" disabled={u.id === selectedUnitId} onClick={() => setSelectedUnitId(u.id)}>
                      {u.id === selectedUnitId ? "Selecionada" : "Ver estoque"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head">
          <div><h3>Estoque por unidade</h3><p>Itens com saldo diferente de zero na unidade selecionada.</p></div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
            Unidade:
            <select value={selectedUnitId} onChange={(e) => setSelectedUnitId(e.target.value)}>
              {units.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
            </select>
          </label>
        </div>
        {!selectedUnit ? (
          <p className="lbl-muted">Selecione uma unidade para consultar o estoque.</p>
        ) : selectedUnitStock.length === 0 ? (
          <p className="lbl-muted">Nenhum item com saldo nesta unidade.</p>
        ) : (
          <>
            <table>
              <thead><tr><th>PRODUTO</th><th>SKU</th><th>LOCALIZAÇÃO</th><th className="right">QUANTIDADE</th></tr></thead>
              <tbody>
                {selectedUnitStock.slice(0, 200).map((it: any) => (
                  <tr key={`${it.unit_id}-${it.product_id}`}>
                    <td className="strong">{it.product_name}</td>
                    <td>{it.sku}</td>
                    <td>{it.location || "—"}</td>
                    <td className="right strong">{formatQty(it.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {selectedUnitStock.length > 200 && (
              <p className="lbl-muted" style={{ marginTop: 8 }}>Exibindo 200 de {selectedUnitStock.length} itens com saldo nesta unidade.</p>
            )}
          </>
        )}
      </div>

      {canTransfer && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <div className="panel-head"><div><h3>Transferência entre unidades</h3><p>Debita o saldo da origem e credita o destino de forma transacional.</p></div></div>
          {units.length < 2 ? (
            <p className="lbl-muted">Cadastre ao menos duas unidades para registrar transferências.</p>
          ) : (
            <>
              <div className="lbl-form-grid">
                <label>Unidade de origem
                  <select value={transferFrom} onChange={(e) => {
                    const nextFrom = e.target.value;
                    setTransferFrom(nextFrom);
                    if (nextFrom === transferTo) {
                      setTransferTo(units.find((u) => u.id !== nextFrom)?.id || "");
                    }
                  }}>
                    {units.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
                  </select>
                </label>
                <label>Unidade de destino
                  <select value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
                    {units.filter((u) => u.id !== transferFrom).map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
                  </select>
                </label>
                <label>Produto
                  <select value={transferProductId} onChange={(e) => setTransferProductId(e.target.value)}>
                    <option value="">Selecione o produto...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>
                    ))}
                  </select>
                </label>
                <label>Quantidade
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={transferQty}
                    onChange={(e) => {
                      const next = e.target.value === "" ? 0 : Number(e.target.value);
                      setTransferQty(Number.isFinite(next) ? Math.max(0, next) : 0);
                    }}
                  />
                </label>
                <label>Observação (opcional)
                  <input value={transferNotes} onChange={(e) => setTransferNotes(sanitizeText(e.target.value, 300))} placeholder="Ex.: Reposição de vitrine" />
                </label>
              </div>
              <div className="lbl-row-gap" style={{ marginTop: 12 }}>
                <small className="lbl-muted">
                  {transferProductId ? `Disponível na origem: ${formatQty(availableQty)}` : "Selecione um produto para ver o saldo disponível na origem."}
                </small>
                <button type="button" className="primary" disabled={savingTransfer} onClick={() => { void submitTransfer(); }}>
                  {savingTransfer ? "Transferindo..." : "Registrar Transferência"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {canTransfer && (
        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Histórico de transferências</h3><p>Movimentações entre unidades registradas recentemente.</p></div></div>
          {transfersError && !transfers.length ? (
            <div>
              <div className="form-error">{transfersError}</div>
              <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => { void loadTransfers(); }}>Tentar novamente</button>
            </div>
          ) : transfersLoading && !transfers.length ? (
            <p className="lbl-muted">Carregando transferências...</p>
          ) : transfers.length === 0 ? (
            <p className="lbl-muted">Nenhuma transferência registrada.</p>
          ) : (
            <table>
              <thead><tr><th>DATA</th><th>PRODUTO</th><th>ORIGEM</th><th>DESTINO</th><th className="right">QTD</th><th>STATUS</th><th>OPERADOR</th></tr></thead>
              <tbody>
                {transfers.map((t: any) => (
                  <tr key={t.id}>
                    <td>{formatDateBR(t.created_at)}</td>
                    <td className="strong">{t.product_name}<small>{t.sku}</small></td>
                    <td>{t.from_unit_name}</td>
                    <td>{t.to_unit_name}</td>
                    <td className="right strong">{formatQty(t.quantity)}</td>
                    <td><span className={`pill ${t.status === "completed" ? "pill-ok" : t.status === "cancelled" ? "pill-neutral" : "pill-warn"}`}>{labelFor(TRANSFER_STATUS_LABEL, t.status)}</span></td>
                    <td>{t.operator_name || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {transfersError && transfers.length > 0 && <div className="form-error" style={{ marginTop: 10 }}>{transfersError}</div>}
        </div>
      )}
    </section>
  );
}

function CatalogPanel({ userRole, products, onNotify }: { userRole: string; products?: Product[]; onNotify: (m: string) => void }) {
  const [productList, setProductList] = useState<Product[]>(products || []);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [media, setMedia] = useState<any[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(!products || products.length === 0);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [error, setError] = useState("");
  const [mediaError, setMediaError] = useState("");
  const [reloadMediaKey, setReloadMediaKey] = useState(0);
  const [uploadPrimary, setUploadPrimary] = useState(true);
  const [saving, setSaving] = useState(false);

  const canManageMedia = userRole !== "operator";

  useEffect(() => {
    if (products && products.length > 0) {
      setProductList(products);
      setLoadingProducts(false);
      return;
    }
    let cancelled = false;
    setLoadingProducts(true);
    setError("");
    window.smkon.listProducts()
      .then((list) => { if (!cancelled) setProductList(Array.isArray(list) ? list : []); })
      .catch((e) => {
        if (cancelled) return;
        const msg = errorMessage(e, "Erro ao carregar produtos do catálogo.");
        setError(msg);
        onNotify(msg);
      })
      .finally(() => { if (!cancelled) setLoadingProducts(false); });
    return () => { cancelled = true; };
  }, [products]);

  useEffect(() => {
    if (!selectedProductId && productList.length > 0) setSelectedProductId(productList[0].id);
  }, [productList, selectedProductId]);

  useEffect(() => {
    if (!selectedProductId) { setMedia([]); setMediaError(""); return; }
    let cancelled = false;
    setMediaLoading(true);
    setMediaError("");
    window.smkon.listProductMedia(selectedProductId)
      .then((list) => { if (!cancelled) setMedia(Array.isArray(list) ? list : []); })
      .catch((e) => {
        if (cancelled) return;
        const msg = errorMessage(e, "Erro ao carregar imagens do produto.");
        setMediaError(msg);
        onNotify(msg);
      })
      .finally(() => { if (!cancelled) setMediaLoading(false); });
    return () => { cancelled = true; };
  }, [selectedProductId, reloadMediaKey]);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !selectedProductId) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
      onNotify("Selecione uma imagem PNG, JPG, WEBP ou GIF.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onNotify("Imagem muito grande. Use um arquivo de até 2 MB.");
      return;
    }
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Não foi possível ler a imagem selecionada."));
        reader.readAsDataURL(file);
      });
      await window.smkon.saveProductMedia(selectedProductId, dataUrl, uploadPrimary);
      setReloadMediaKey((k) => k + 1);
      onNotify("Imagem do catálogo salva com sucesso.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao salvar imagem do catálogo."));
    } finally {
      setSaving(false);
    }
  };

  if (loadingProducts && !productList.length) return <LoadingPanel text="Carregando catálogo..." />;
  if (error && !productList.length) return <ErrorPanel message={error} onRetry={() => { setError(""); setLoadingProducts(true); window.smkon.listProducts().then((list) => setProductList(Array.isArray(list) ? list : [])).catch((e) => setError(errorMessage(e, "Erro ao carregar produtos do catálogo."))).finally(() => setLoadingProducts(false)); }} />;

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>Catálogo Digital & Galeria de Produtos</h2><p>Gerencie as imagens exibidas no catálogo dos produtos.</p></div>
      </div>

      <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
        <div className="lbl-row-gap">
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
            Produto:
            <select value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)}>
              {productList.length === 0 && <option value="">Nenhum produto cadastrado</option>}
              {productList.map((p) => (
                <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>
              ))}
            </select>
          </label>
          {selectedProductId && (
            <button type="button" className="secondary sm" onClick={() => setReloadMediaKey((k) => k + 1)}>
              <RefreshCw size={14} /> Atualizar imagens
            </button>
          )}
        </div>
      </div>

      <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Imagens cadastradas</h3><p>Imagem principal e demais fotos vinculadas ao produto selecionado.</p></div></div>
        {!selectedProductId ? (
          <p className="lbl-muted">Selecione um produto para visualizar a galeria.</p>
        ) : mediaError ? (
          <div>
            <div className="form-error">{mediaError}</div>
            <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => setReloadMediaKey((k) => k + 1)}>Tentar novamente</button>
          </div>
        ) : mediaLoading ? (
          <p className="lbl-muted">Carregando imagens...</p>
        ) : media.length === 0 ? (
          <p className="lbl-muted">Nenhuma imagem cadastrada para este produto.</p>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12 }}>
            {media.map((m) => (
              <div key={m.id} className="panel" style={{ padding: 8, margin: 0 }}>
                <img src={m.data_url} alt={`Imagem do produto`} style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 8, marginBottom: 6 }} />
                <span className={`pill ${m.is_primary ? "pill-ok" : "pill-neutral"}`}>{m.is_primary ? "Principal" : "Galeria"}</span>
                <small className="lbl-muted" style={{ display: "block", marginTop: 4 }}>{formatDateBR(m.created_at)}</small>
              </div>
            ))}
          </div>
        )}
      </div>

      {canManageMedia && (
        <div className="panel" style={{ padding: 16 }}>
          <div className="panel-head"><div><h3>Adicionar imagem ao catálogo</h3><p>Envie uma imagem PNG, JPG, WEBP ou GIF de até 2 MB.</p></div></div>
          <div className="lbl-row-gap">
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" checked={uploadPrimary} onChange={(e) => setUploadPrimary(e.target.checked)} /> Definir como imagem principal
            </label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              disabled={!selectedProductId || saving}
              onChange={(e) => { void handleFile(e); }}
            />
            {saving && <small className="lbl-muted">Enviando imagem...</small>}
          </div>
          <p className="lbl-muted" style={{ marginTop: 8 }}>
            Para substituir a imagem principal, envie uma nova imagem marcando a opção “Definir como imagem principal”.
          </p>
        </div>
      )}
    </section>
  );
}

export function CommissionsAndUnitsView({ userRole, mode, onNotify, products }: { userRole: string; mode: "commissions" | "units" | "catalog"; products?: Product[]; onNotify: (m: string) => void }) {
  if (mode === "units") return <UnitsPanel userRole={userRole} onNotify={onNotify} />;
  if (mode === "catalog") return <CatalogPanel userRole={userRole} products={products} onNotify={onNotify} />;
  return <CommissionsPanel userRole={userRole} onNotify={onNotify} />;
}

export function PurchaseOrdersView({ onNotify, onDone }: { onNotify: (m: string) => void; onDone?: () => void }) {
  const [orders, setOrders] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [orderItems, setOrderItems] = useState<any[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState("");
  const [receiveQty, setReceiveQty] = useState<Record<string, number>>({});
  const [receiveNotes, setReceiveNotes] = useState<Record<string, string>>({});
  const [savingReceive, setSavingReceive] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [draftItems, setDraftItems] = useState<Array<{ productId: string; quantity: number; unitCost: number }>>([{ productId: "", quantity: 1, unitCost: 0 }]);
  const [savingOrder, setSavingOrder] = useState(false);

  const loadBase = async () => {
    setLoading(true);
    setError("");
    try {
      const [orderList, supplierList, productList] = await Promise.all([
        window.smkon.listPurchaseOrders(),
        window.smkon.listSuppliers(),
        window.smkon.listProducts()
      ]);
      setOrders(Array.isArray(orderList) ? orderList : []);
      setSuppliers(Array.isArray(supplierList) ? supplierList : []);
      setProducts(Array.isArray(productList) ? productList : []);
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar pedidos de compra.");
      setError(msg);
      onNotify(msg);
    } finally {
      setLoading(false);
    }
  };

  const loadOrderItems = async (orderId: string) => {
    if (!orderId) { setOrderItems([]); setItemsError(""); return; }
    setItemsLoading(true);
    setItemsError("");
    try {
      const list = await window.smkon.getPurchaseOrderItems(orderId);
      const safe = Array.isArray(list) ? list : [];
      setOrderItems(safe);
      const qtyMap: Record<string, number> = {};
      for (const item of safe) qtyMap[item.product_id] = 0;
      setReceiveQty(qtyMap);
      setReceiveNotes({});
    } catch (e) {
      const msg = errorMessage(e, "Erro ao carregar itens do pedido.");
      setItemsError(msg);
      setOrderItems([]);
      onNotify(msg);
    } finally {
      setItemsLoading(false);
    }
  };

  useEffect(() => { void loadBase(); }, []);

  const selectOrder = (orderId: string) => {
    setSelectedOrderId(orderId);
    void loadOrderItems(orderId);
  };

  const addDraftItem = () => setDraftItems((items) => [...items, { productId: "", quantity: 1, unitCost: 0 }]);
  const removeDraftItem = (index: number) => {
    setDraftItems((items) => {
      if (items.length <= 1) return [{ productId: "", quantity: 1, unitCost: 0 }];
      return items.filter((_, idx) => idx !== index);
    });
  };
  const updateDraftItem = (index: number, patch: Partial<{ productId: string; quantity: number; unitCost: number }>) => {
    setDraftItems((items) => items.map((it, idx) => (idx === index ? { ...it, ...patch } : it)));
  };

  const submitOrder = async () => {
    if (!supplierId) { onNotify("Selecione um fornecedor."); return; }
    const items = draftItems.map((it) => ({
      productId: it.productId,
      quantity: Number(it.quantity),
      unitCost: Number(it.unitCost)
    }));
    if (!items.length || items.some((it) => !it.productId || !Number.isFinite(it.quantity) || it.quantity <= 0 || !Number.isFinite(it.unitCost) || it.unitCost < 0)) {
      onNotify("Preencha produto, quantidade maior que zero e custo válido em todos os itens.");
      return;
    }
    if (new Set(items.map((it) => it.productId)).size !== items.length) {
      onNotify("Remova produtos duplicados do pedido.");
      return;
    }
    setSavingOrder(true);
    try {
      await window.smkon.createPurchaseOrder({
        supplierId,
        expectedDate: expectedDate || undefined,
        notes: sanitizeText(orderNotes, 300) || undefined,
        items
      });
      setShowCreate(false);
      setSupplierId("");
      setExpectedDate("");
      setOrderNotes("");
      setDraftItems([{ productId: "", quantity: 1, unitCost: 0 }]);
      await loadBase();
      onNotify("Pedido de compra criado.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao criar pedido de compra."));
    } finally {
      setSavingOrder(false);
    }
  };

  const submitReceive = async () => {
    if (!selectedOrderId) return;
    const payload = orderItems
      .map((it) => {
        const qty = Number(receiveQty[it.product_id] || 0);
        return {
          productId: it.product_id,
          quantityReceived: qty,
          divergenceNote: sanitizeText(receiveNotes[it.product_id] || "", 200) || undefined
        };
      })
      .filter((it) => it.quantityReceived > 0);
    if (!payload.length) {
      onNotify("Informe a quantidade recebida de ao menos um item.");
      return;
    }
    setSavingReceive(true);
    try {
      await window.smkon.receivePurchaseOrder(selectedOrderId, payload);
      await loadBase();
      await loadOrderItems(selectedOrderId);
      onDone?.();
      onNotify("Recebimento e conferência registrados.");
    } catch (e) {
      onNotify(errorMessage(e, "Erro ao registrar recebimento do pedido."));
    } finally {
      setSavingReceive(false);
    }
  };

  if (loading && !orders.length) return <LoadingPanel text="Carregando pedidos de compra..." />;
  if (error && !orders.length) return <ErrorPanel message={error} onRetry={() => { void loadBase(); }} />;

  const selectedOrder = orders.find((o) => o.id === selectedOrderId) || null;
  const canReceiveSelected = selectedOrder && selectedOrder.status !== "received" && selectedOrder.status !== "cancelled";

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>Pedidos de Compra & Conferência</h2><p>Crie pedidos para fornecedores e registre recebimentos totais ou parciais.</p></div>
        <div className="lbl-row-gap">
          <button type="button" className="secondary" disabled={loading} onClick={() => { void loadBase(); }}><RefreshCw size={15} /> Atualizar</button>
          <button type="button" className="primary" onClick={() => setShowCreate((v) => !v)}>
            <Plus size={15} /> {showCreate ? "Fechar formulário" : "Novo pedido"}
          </button>
        </div>
      </div>

      {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}

      {showCreate && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <div className="panel-head"><div><h3>Novo pedido de compra</h3><p>Informe fornecedor, previsão e itens do pedido.</p></div></div>
          <div className="lbl-form-grid">
            <label>Fornecedor
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Selecione...</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label>Previsão de entrega (opcional)
              <input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </label>
            <label>Observações (opcional)
              <input value={orderNotes} onChange={(e) => setOrderNotes(sanitizeText(e.target.value, 300))} placeholder="Ex.: Urgência de reposição" />
            </label>
          </div>
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>PRODUTO</th><th>QUANTIDADE</th><th>CUSTO UNIT. (R$)</th><th>SUBTOTAL</th><th>AÇÕES</th></tr></thead>
              <tbody>
                {draftItems.map((item, index) => (
                  <tr key={index}>
                    <td>
                      <select
                        value={item.productId}
                        onChange={(e) => {
                          const product = products.find((p) => p.id === e.target.value);
                          updateDraftItem(index, { productId: e.target.value, unitCost: product ? Number(product.cost || 0) : item.unitCost });
                        }}
                      >
                        <option value="">Selecione...</option>
                        {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number" min={0} step="any" style={{ width: 90 }} value={item.quantity}
                        onChange={(e) => {
                          const next = e.target.value === "" ? 0 : Number(e.target.value);
                          updateDraftItem(index, { quantity: Number.isFinite(next) ? Math.max(0, next) : 0 });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="number" min={0} step={0.01} style={{ width: 100 }} value={item.unitCost}
                        onChange={(e) => {
                          const next = e.target.value === "" ? 0 : Number(e.target.value);
                          updateDraftItem(index, { unitCost: Number.isFinite(next) ? Math.max(0, next) : 0 });
                        }}
                      />
                    </td>
                    <td>{money(Number(item.quantity || 0) * Number(item.unitCost || 0))}</td>
                    <td>
                      <button type="button" className="table-action neutral-action" onClick={() => removeDraftItem(index)}>Remover</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lbl-row-gap" style={{ marginTop: 12 }}>
            <button type="button" className="secondary" onClick={addDraftItem}><Plus size={15} /> Adicionar item</button>
            <button type="button" className="primary" disabled={savingOrder} onClick={() => { void submitOrder(); }}>
              {savingOrder ? "Criando..." : "Criar pedido de compra"}
            </button>
          </div>
        </div>
      )}

      <div className="panel table-wrap" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-head"><div><h3>Pedidos de compra</h3><p>Pedidos emitidos e situação de recebimento.</p></div></div>
        {orders.length === 0 ? (
          <p className="lbl-muted">Nenhum pedido de compra registrado.</p>
        ) : (
          <table>
            <thead><tr><th>PEDIDO</th><th>FORNECEDOR</th><th>PREVISÃO</th><th>CRIADO EM</th><th>OPERADOR</th><th className="right">TOTAL EST.</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="strong">#{o.number}</td>
                  <td>{o.supplier_name}</td>
                  <td>{formatDateBR(o.expected_date)}</td>
                  <td>{formatDateBR(o.created_at)}</td>
                  <td>{o.operator_name || "—"}</td>
                  <td className="right strong">{money(Number(o.total_estimated || 0))}</td>
                  <td>
                    <span className={`pill ${o.status === "received" ? "pill-ok" : o.status === "cancelled" ? "pill-neutral" : "pill-warn"}`}>
                      {labelFor(PURCHASE_ORDER_STATUS_LABEL, o.status)}
                    </span>
                  </td>
                  <td>
                    <button type="button" className={`table-action ${o.id === selectedOrderId ? "ok-action" : "neutral-action"}`} onClick={() => selectOrder(o.id)}>
                      {o.status === "received" || o.status === "cancelled" ? "Ver itens" : "Conferir / receber"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selectedOrder && (
        <div className="panel table-wrap" style={{ padding: 16 }}>
          <div className="panel-head">
            <div>
              <h3>Pedido #{selectedOrder.number} · {selectedOrder.supplier_name}</h3>
              <p>
                Status: {labelFor(PURCHASE_ORDER_STATUS_LABEL, selectedOrder.status)}
                {selectedOrder.notes ? ` · ${selectedOrder.notes}` : ""}
              </p>
            </div>
            {canReceiveSelected && (
              <button type="button" className="primary" disabled={savingReceive || orderItems.length === 0} onClick={() => { void submitReceive(); }}>
                {savingReceive ? "Registrando..." : "Registrar recebimento"}
              </button>
            )}
          </div>
          {itemsError ? (
            <div>
              <div className="form-error">{itemsError}</div>
              <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => { void loadOrderItems(selectedOrder.id); }}>Tentar novamente</button>
            </div>
          ) : itemsLoading ? (
            <p className="lbl-muted">Carregando itens do pedido...</p>
          ) : orderItems.length === 0 ? (
            <p className="lbl-muted">Este pedido não possui itens.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>PRODUTO</th><th>SOCICITADO</th><th>JÁ RECEBIDO</th><th>RESTANTE</th><th className="right">CUSTO UNIT.</th>
                  {canReceiveSelected && <th>RECEBER AGORA</th>}
                  {canReceiveSelected && <th>OBSERVAÇÃO</th>}
                </tr>
              </thead>
              <tbody>
                {orderItems.map((it: any) => {
                  const ordered = Number(it.quantity_ordered || 0);
                  const received = Number(it.quantity_received || 0);
                  const remaining = Math.max(0, Math.round((ordered - received) * 1000) / 1000);
                  return (
                    <tr key={it.id}>
                      <td className="strong">{it.product_name}<small>{it.sku}{it.divergence_note ? ` · ${it.divergence_note}` : ""}</small></td>
                      <td>{formatQty(ordered)}</td>
                      <td>{formatQty(received)}</td>
                      <td>{formatQty(remaining)}</td>
                      <td className="right">{money(Number(it.unit_cost || 0))}</td>
                      {canReceiveSelected && (
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            style={{ width: 90 }}
                            value={receiveQty[it.product_id] ?? 0}
                            aria-label={`Quantidade recebida de ${it.product_name}`}
                            onChange={(e) => {
                              const next = e.target.value === "" ? 0 : Number(e.target.value);
                              setReceiveQty((prev) => ({ ...prev, [it.product_id]: Number.isFinite(next) ? Math.max(0, next) : 0 }));
                            }}
                          />
                        </td>
                      )}
                      {canReceiveSelected && (
                        <td>
                          <input
                            placeholder={remaining > 0 ? `Restante ${formatQty(remaining)}` : "Recebido completo"}
                            value={receiveNotes[it.product_id] || ""}
                            onChange={(e) => setReceiveNotes((prev) => ({ ...prev, [it.product_id]: sanitizeText(e.target.value, 200) }))}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}

export function SmartAssistantDrawer({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<Array<{ q: string; a: string; action?: { label: string; page: string }; restricted?: boolean }>>([]);

  const ask = async () => {
    const q = sanitizeText(question, 300);
    if (!q || sending) return;
    setQuestion("");
    setSending(true);
    try {
      const res = await window.smkon.askSmartAssistant(q);
      setMessages((m) => [...m, { q, a: res.answer, action: res.suggestedAction, restricted: res.restricted }]);
    } catch (e) {
      setMessages((m) => [...m, { q, a: errorMessage(e, "Não foi possível responder sua pergunta agora.") }]);
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button type="button" className="assistant-fab" onClick={() => setOpen(true)} title="Assistente Inteligente SMKON">
        <Bot size={20} /> <span>Assistente</span>
      </button>
    );
  }

  return (
    <div className="assistant-box">
      <div className="assistant-head">
        <strong><Sparkles size={15} /> Assistente SMKON</strong>
        <button type="button" onClick={() => setOpen(false)} aria-label="Fechar assistente"><X size={15} /></button>
      </div>
      <div className="assistant-msgs">
        {messages.length === 0 && <p className="lbl-muted">Pergunte sobre vendas, estoque, etiquetas pendentes ou tarefas (respeitando seu perfil de acesso).</p>}
        {messages.map((m, i) => (
          <div key={i} className="assistant-turn">
            <div className="assistant-q">{m.q}</div>
            <div className="assistant-a">
              {m.restricted && <span className="pill pill-warn" style={{ marginRight: 6 }}><ShieldAlert size={12} /> Restrito</span>}
              {m.a}
              {m.action && (
                <button type="button" className="table-action neutral-action" style={{ marginTop: 6, display: "flex" }} onClick={() => { onNavigate(m.action!.page); setOpen(false); }}>
                  {m.action.label}
                </button>
              )}
            </div>
          </div>
        ))}
        {sending && <div className="assistant-a">Consultando...</div>}
      </div>
      <div className="assistant-input">
        <input
          value={question}
          onChange={(e) => setQuestion(sanitizeText(e.target.value, 300))}
          placeholder="Ex.: quais etiquetas pendentes?"
          onKeyDown={(e) => { if (e.key === "Enter") void ask(); }}
          disabled={sending}
        />
        <button type="button" className="primary sm" disabled={sending} onClick={() => { void ask(); }} aria-label="Enviar pergunta"><Send size={14} /></button>
      </div>
    </div>
  );
}
