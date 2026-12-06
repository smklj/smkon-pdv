import { useEffect, useState } from "react";
import {
  AlertTriangle, Bot, Check, CheckCircle2, ClipboardCheck, DollarSign,
  Package, Plus, RefreshCw, RotateCcw, Send, ShieldAlert, Sparkles,
  Store, TrendingUp, Users, X
} from "lucide-react";
import type { Product, Sale } from "../types";

const money = (v: number) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function IntelligenceView({ onNotify, onNavigate }: { onNotify: (m: string) => void; onNavigate: (p: string) => void }) {
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return d.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<any>(null);
  const [forecast, setForecast] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [intel, fc] = await Promise.all([
        window.smkon.getCommercialIntelligence(fromDate, toDate),
        window.smkon.getSmartDemandForecast(30)
      ]);
      setData(intel);
      setForecast(fc);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar inteligência.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) return <div className="panel" style={{ padding: 20 }}>Analisando dados comerciais...</div>;
  if (!data) return null;

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>SMKON Intelligence</h2>
          <p>Indicadores reais, giro de estoque, previsão de demanda e recomendações com evidências.</p>
        </div>
        <div className="lbl-row-gap">
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <button type="button" className="primary" onClick={load}><RefreshCw size={15} /> Analisar</button>
        </div>
      </div>

      <div className="stats">
        <div className="stat-card"><span>FATURAMENTO</span><b>{money(data.kpis.revenue)}</b><small>{data.kpis.salesCount} vendas</small></div>
        <div className="stat-card"><span>TICKET MÉDIO</span><b>{money(data.kpis.avgTicket)}</b><small>Desc.: {data.kpis.discountRate}%</small></div>
        <div className="stat-card"><span>LUCRO ESTIMADO</span><b>{data.kpis.estimatedProfit !== null ? money(data.kpis.estimatedProfit) : "Restrito"}</b><small>Cancel.: {data.kpis.cancelRate}%</small></div>
        <div className="stat-card"><span>PRODUTOS PARADOS</span><b>{data.stagnantProducts.length}</b><small>Com saldo sem vendas</small></div>
      </div>

      {data.recommendations.length > 0 && (
        <div className="panel" style={{ padding: 16 }}>
          <div className="panel-head"><h3>Recomendações Baseadas em Evidências</h3></div>
          <div className="lbl-notif-list">
            {data.recommendations.map((r: any, i: number) => (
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

      <div className="panel table-wrap" style={{ padding: 16 }}>
        <div className="panel-head">
          <div><h3>Previsão de Demanda & Reposição Sugerida (30 dias)</h3></div>
          <button type="button" className="secondary" onClick={() => onNavigate("Compras")}>Ir para Compras</button>
        </div>
        <table>
          <thead><tr><th>PRODUTO</th><th>ESTOQUE</th><th>VENDAS 30D</th><th>COBERTURA</th><th>SUGESTÃO COMPRA</th><th>PRIORIDADE</th></tr></thead>
          <tbody>
            {forecast.slice(0, 20).map((f) => (
              <tr key={f.id}>
                <td className="strong">{f.name}<small>{f.sku} {f.size ? `· ${f.size}` : ""}</small></td>
                <td>{f.stock}</td>
                <td>{f.sold_window}</td>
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
            <select value={saleId} onChange={(e) => setSaleId(e.target.value)}>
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
            {returns.map((r) => (
              <tr key={r.id}>
                <td>#{r.sale_number}</td><td>{r.return_type}</td><td>{money(r.total_amount)}</td><td>{r.reason}</td>
                <td><span className="pill">{r.status}</span></td><td>{r.operator_name}</td>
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

  const load = async () => { setTasks(await window.smkon.listTasks()); };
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
              await window.smkon.saveTask({ title, priority });
              setTitle("");
              await load();
              onNotify("Tarefa criada.");
            }}><Plus size={15} /> Criar Tarefa</button>
          </div>
        </div>
      )}
      <div className="panel table-wrap" style={{ padding: 16 }}>
        <table>
          <thead><tr><th>TAREFA</th><th>PRIORIDADE</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td className="strong">{t.title}<small>{t.description || t.category}</small></td>
                <td><span className="pill">{t.priority}</span></td>
                <td><span className={`pill ${t.status === "completed" ? "pill-ok" : "pill-warn"}`}>{t.status}</span></td>
                <td>
                  {t.status !== "completed" && (
                    <button type="button" className="table-action" onClick={async () => { await window.smkon.updateTaskStatus(t.id, "completed"); await load(); }}>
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

  const load = async () => {
    const list = await window.smkon.listInventoryCounts();
    setCounts(list);
    if (!activeId && list.length) setActiveId(list[0].id);
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (activeId) window.smkon.getInventoryCountItems(activeId).then(setItems); }, [activeId]);

  const handleScanAdd = async () => {
    if (!activeId || !scanCode.trim()) return;
    const prod = products.find((p) => p.barcode === scanCode.trim() || p.sku.toLowerCase() === scanCode.trim().toLowerCase() || p.name.toLowerCase().includes(scanCode.trim().toLowerCase()));
    if (!prod) { onNotify("Produto não encontrado."); return; }
    const updated = await window.smkon.upsertInventoryCountItem(activeId, prod.id, scanQty);
    setItems(updated);
    setScanCode("");
    onNotify(`Contado: ${prod.name} = ${scanQty}`);
  };

  return (
    <section className="content">
      <div className="section-head">
        <div><h2>Inventário & Conferência por Código de Barras</h2><p>Contagem rápida por SKU/código de barras com apuração de divergências.</p></div>
        <button type="button" className="primary" onClick={async () => {
          const created = await window.smkon.createInventoryCount({ title: `Inventário ${new Date().toLocaleDateString("pt-BR")}`, scope: "partial" });
          await load();
          setActiveId(created.id);
        }}><Plus size={15} /> Novo Inventário</button>
      </div>
      {activeId && (
        <div className="panel" style={{ padding: 16 }}>
          <div className="lbl-row-gap" style={{ marginBottom: 12 }}>
            <input style={{ flex: 1 }} placeholder="Leia o código de barras ou digite SKU/nome..." value={scanCode} onChange={(e) => setScanCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") handleScanAdd(); }} />
            <input type="number" min={0} style={{ width: 90 }} value={scanQty} onChange={(e) => setScanQty(Number(e.target.value))} />
            <button type="button" className="primary" onClick={handleScanAdd}><ClipboardCheck size={15} /> Registrar Contagem</button>
            {userRole !== "operator" && (
              <button type="button" className="secondary" onClick={async () => {
                await window.smkon.applyInventoryCount(activeId);
                await load();
                onDone();
                onNotify("Ajustes de inventário aplicados ao estoque.");
              }}>Aprovar e Aplicar Ajustes</button>
            )}
          </div>
          <table>
            <thead><tr><th>PRODUTO</th><th>SISTEMA</th><th>CONTADO</th><th>DIVERGÊNCIA</th></tr></thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id}>
                  <td className="strong">{it.product_name}<small>{it.sku}</small></td>
                  <td>{it.expected_qty}</td>
                  <td>{it.counted_qty}</td>
                  <td style={{ color: it.difference !== 0 ? "var(--danger)" : "var(--success)" }}>{it.difference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AuditAndApprovalsView({ onNotify }: { onNotify: (m: string) => void }) {
  const [data, setData] = useState<any>(null);
  const load = async () => {
    try { setData(await window.smkon.getAuditAnalytics()); } catch (e) { onNotify(e instanceof Error ? e.message : "Erro ao carregar auditoria."); }
  };
  useEffect(() => { load(); }, []);
  if (!data) return <div className="panel" style={{ padding: 20 }}>Carregando auditoria...</div>;

  return (
    <section className="content">
      <div className="section-head"><div><h2>Auditoria Financeira & Prevenção de Perdas</h2><p>Cancelamentos, descontos elevados, divergências de caixa e tentativas de acesso negadas.</p></div></div>
      <div className="panel table-wrap" style={{ padding: 16 }}>
        <h3>Aprovações Pendentes</h3>
        <table>
          <thead><tr><th>OPERAÇÃO</th><th>SOLICITANTE</th><th>MOTIVO</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
          <tbody>
            {data.approvals.map((a: any) => (
              <tr key={a.id}>
                <td>{a.action_type}</td><td>{a.requested_by_name}</td><td>{a.reason}</td><td><span className="pill">{a.status}</span></td>
                <td>
                  {a.status === "pending" && (
                    <div className="lbl-row-gap">
                      <button type="button" className="table-action" onClick={async () => { await window.smkon.resolveApprovalRequest(a.id, "approved"); await load(); }}>Aprovar</button>
                      <button type="button" className="table-action" onClick={async () => { await window.smkon.resolveApprovalRequest(a.id, "rejected"); await load(); }}>Rejeitar</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel table-wrap" style={{ padding: 16 }}>
        <h3>Tentativas de Acesso Negadas (Segurança RBAC)</h3>
        <table>
          <thead><tr><th>DATA</th><th>AÇÃO</th><th>DETALHES</th></tr></thead>
          <tbody>
            {data.accessDeniedLogs.map((l: any) => (
              <tr key={l.id}><td>{new Date(l.created_at).toLocaleString("pt-BR")}</td><td><span className="pill pill-warn">{l.action}</span></td><td>{l.details}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function CommissionsAndUnitsView({ userRole, mode, onNotify }: { userRole: string; mode: "commissions" | "units" | "catalog"; products?: Product[]; onNotify: (m: string) => void }) {
  const [entries, setEntries] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [ruleName, setRuleName] = useState("Comissão Padrão 3%");
  const [ruleRate, setRuleRate] = useState(3);
  const [units, setUnits] = useState<any[]>([]);
  const [unitCode, setUnitCode] = useState("");
  const [unitName, setUnitName] = useState("");

  useEffect(() => {
    if (mode === "commissions") {
      window.smkon.listCommissionEntries().then(setEntries).catch(() => {});
      if (userRole !== "operator") window.smkon.listCommissionRules().then(setRules).catch(() => {});
    } else if (mode === "units") {
      window.smkon.listUnits().then(setUnits).catch(() => {});
    }
  }, [mode, userRole]);

  if (mode === "units") {
    return (
      <section className="content">
        <div className="section-head"><div><h2>Gestão de Múltiplas Unidades</h2><p>Cadastre filiais e acompanhe unidades da empresa.</p></div></div>
        {userRole === "admin" && (
          <div className="panel" style={{ padding: 14 }}>
            <div className="lbl-row-gap">
              <input placeholder="Código (ex.: FILIAL-01)" value={unitCode} onChange={(e) => setUnitCode(e.target.value)} />
              <input placeholder="Nome da unidade" value={unitName} onChange={(e) => setUnitName(e.target.value)} />
              <button type="button" className="primary" onClick={async () => {
                await window.smkon.saveUnit({ code: unitCode, name: unitName });
                setUnitCode(""); setUnitName("");
                setUnits(await window.smkon.listUnits());
                onNotify("Unidade cadastrada.");
              }}>Adicionar Unidade</button>
            </div>
          </div>
        )}
        <div className="panel table-wrap" style={{ padding: 16 }}>
          <table>
            <thead><tr><th>CÓDIGO</th><th>UNIDADE</th><th>STATUS</th></tr></thead>
            <tbody>
              {units.map((u) => <tr key={u.id}><td className="strong">{u.code}</td><td>{u.name}</td><td><span className="pill pill-ok">{u.is_default ? "Matriz" : "Ativa"}</span></td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  return (
    <section className="content">
      <div className="section-head"><div><h2>Comissões da Equipe</h2><p>Cálculo automático sobre vendas concluídas e estorno em cancelamentos.</p></div></div>
      {userRole === "admin" && (
        <div className="panel" style={{ padding: 14 }}>
          <div className="lbl-row-gap">
            <input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Nome da regra" />
            <input type="number" step={0.5} value={ruleRate} onChange={(e) => setRuleRate(Number(e.target.value))} style={{ width: 90 }} />
            <button type="button" className="primary" onClick={async () => {
              await window.smkon.saveCommissionRule({ name: ruleName, rule_type: "percent", rate: ruleRate });
              setRules(await window.smkon.listCommissionRules());
              onNotify("Regra de comissão salva.");
            }}>Salvar Regra (%)</button>
          </div>
        </div>
      )}
      <div className="panel table-wrap" style={{ padding: 16 }}>
        <table>
          <thead><tr><th>OPERADOR</th><th>VENDA</th><th>COMISSÃO</th><th>STATUS</th><th>DATA</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}><td className="strong">{e.operator_name}</td><td>{money(e.sale_total)}</td><td className="strong">{money(e.commission_amount)}</td><td><span className="pill">{e.status}</span></td><td>{new Date(e.created_at).toLocaleDateString("pt-BR")}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function SmartAssistantDrawer({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Array<{ q: string; a: string; action?: { label: string; page: string } }>>([]);

  const ask = async () => {
    if (!question.trim()) return;
    const q = question.trim();
    setQuestion("");
    const res = await window.smkon.askSmartAssistant(q);
    setMessages((m) => [...m, { q, a: res.answer, action: res.suggestedAction }]);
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
        <button type="button" onClick={() => setOpen(false)}><X size={15} /></button>
      </div>
      <div className="assistant-msgs">
        {messages.length === 0 && <p className="lbl-muted">Pergunte sobre vendas, estoque, etiquetas pendentes ou tarefas (respeitando seu perfil de acesso).</p>}
        {messages.map((m, i) => (
          <div key={i} className="assistant-turn">
            <div className="assistant-q">{m.q}</div>
            <div className="assistant-a">
              {m.a}
              {m.action && (
                <button type="button" className="table-action" style={{ marginTop: 6 }} onClick={() => { onNavigate(m.action!.page); setOpen(false); }}>
                  {m.action.label}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="assistant-input">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ex.: quais etiquetas pendentes?" onKeyDown={(e) => { if (e.key === "Enter") ask(); }} />
        <button type="button" className="primary sm" onClick={ask}><Send size={14} /></button>
      </div>
    </div>
  );
}
