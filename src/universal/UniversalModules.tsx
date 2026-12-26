import { useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2, ClipboardList, Download, FileSpreadsheet, FileText,
  KeyRound, Plus, Receipt, RefreshCw, Send, ShoppingCart, Sliders,
  Trash2, Upload, Utensils, Wrench, Wallet, X
} from "lucide-react";
import type {
  BusinessSegment, Customer, CustomerReceivable, DreReport, LicenseState,
  PosTableRecord, Product, QuoteRecord, ServiceOrderRecord, UniversalFeatureFlags
} from "../types";
import { money } from "../components/PosModals";

function todayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* =========================================================================
   1. MESAS & COMANDAS (Lanchonete / Bar / Restaurante / Cafeteria)
   ========================================================================= */
export function TablesComandasView({
  products,
  onSendTableToPos,
  onNotify
}: {
  products: Product[];
  onSendTableToPos: (table: PosTableRecord) => void;
  onNotify: (msg: string) => void;
}) {
  const [tables, setTables] = useState<PosTableRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [waiterName, setWaiterName] = useState("");
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("1");
  const [itemNotes, setItemNotes] = useState("");

  async function load() {
    try {
      const list = await window.smkon.listTables();
      setTables(list);
      if (!selectedId && list[0]) setSelectedId(list[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar mesas.");
    }
  }

  useEffect(() => { load(); }, []);
  useEffect(() => { if (!productId && products[0]) setProductId(products[0].id); }, [products, productId]);

  const selected = tables.find((t) => t.id === selectedId) || null;

  async function handleAddItem(e: FormEvent) {
    e.preventDefault();
    if (!selected || !productId) return;
    try {
      const updated = await window.smkon.addTableItem({
        tableId: selected.id,
        productId,
        quantity: Number(qty.replace(",", ".")) || 1,
        notes: itemNotes
      });
      setTables(updated);
      setQty("1");
      setItemNotes("");
      onNotify(`Item lançado na ${selected.label}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao lançar item.");
    }
  }

  async function handleAddNewTable() {
    const nextNum = tables.reduce((m, t) => Math.max(m, t.number), 0) + 1;
    const updated = await window.smkon.saveTable({ number: nextNum, label: `Mesa ${String(nextNum).padStart(2, "0")}`, capacity: 4 });
    setTables(updated);
    setSelectedId(`table-${nextNum}`);
    onNotify(`Mesa ${nextNum} criada.`);
  }

  const kitchenLabel: Record<string, string> = {
    pending: "Pendente",
    preparing: "Preparando",
    ready: "Pronto",
    served: "Servido"
  };

  const nextKitchenStatus: Record<string, "preparing" | "ready" | "served"> = {
    pending: "preparing",
    preparing: "ready",
    ready: "served",
    served: "served"
  };

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Mesas & Comandas</h2>
          <p>Controle mesas ocupadas, pedidos com observações de preparo, status de cozinha (KDS) e fechamento direto no caixa.</p>
        </div>
        <div className="actions-cell">
          <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
          <button type="button" className="primary" onClick={handleAddNewTable}><Plus size={15} /> Nova mesa</button>
        </div>
      </div>

      <div className="universal-split-grid">
        <div className="tables-grid">
          {tables.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`table-card status-${t.status} ${selected?.id === t.id ? "selected" : ""}`}
              onClick={() => {
                setSelectedId(t.id);
                setCustomerName(t.customer_name || "");
                setWaiterName(t.waiter_name || "");
              }}
            >
              <div className="table-card-head">
                <strong><Utensils size={14} /> {t.label}</strong>
                <span className={`pill ${t.status === "free" ? "pill-ok" : t.status === "bill_requested" ? "pill-warn" : "pill-neutral"}`}>
                  {t.status === "free" ? "Livre" : t.status === "bill_requested" ? "Conta" : "Ocupada"}
                </span>
              </div>
              <small>{t.customer_name || `${t.capacity} lugares`}</small>
              <div className="table-card-foot">
                <span>{t.items.length} item(ns)</span>
                <b className="tnum">{money(t.subtotal)}</b>
              </div>
            </button>
          ))}
        </div>

        <div className="panel" style={{ padding: 18 }}>
          {!selected ? (
            <p className="muted">Selecione uma mesa para gerenciar a comanda.</p>
          ) : (
            <>
              <div className="panel-head" style={{ padding: "0 0 12px", marginBottom: 14 }}>
                <div>
                  <h3>{selected.label} · {money(selected.subtotal)}</h3>
                  <p>{selected.customer_name ? `Cliente: ${selected.customer_name}` : "Mesa pronta para atendimento"}</p>
                </div>
                <div className="actions-cell">
                  {selected.items.length > 0 && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => onSendTableToPos(selected)}
                    >
                      <ShoppingCart size={15} /> Fechar no Caixa
                    </button>
                  )}
                </div>
              </div>

              <div className="form-grid" style={{ marginBottom: 14 }}>
                <label>Cliente / Comanda
                  <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Ex.: Família Silva / Comanda 14" />
                </label>
                <label>Atendente / Garçom
                  <input value={waiterName} onChange={(e) => setWaiterName(e.target.value)} placeholder="Ex.: João" />
                </label>
              </div>
              <div className="actions-cell" style={{ marginBottom: 16 }}>
                <button type="button" className="secondary" onClick={async () => {
                  setTables(await window.smkon.openTable(selected.id, customerName, waiterName));
                  onNotify(`${selected.label} atualizada.`);
                }}>Salvar ocupação</button>
                <button type="button" className="secondary" onClick={async () => {
                  setTables(await window.smkon.setTableStatus(selected.id, "bill_requested"));
                  onNotify(`Conta solicitada para ${selected.label}.`);
                }}>Pedir conta</button>
                <button type="button" className="table-action" onClick={async () => {
                  if (selected.items.length && !window.confirm(`Limpar e liberar ${selected.label}?`)) return;
                  setTables(await window.smkon.setTableStatus(selected.id, "free"));
                  onNotify(`${selected.label} liberada.`);
                }}>Liberar mesa</button>
              </div>

              <form onSubmit={handleAddItem} className="universal-inline-form">
                <select value={productId} onChange={(e) => setProductId(e.target.value)}>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({money(p.price)})</option>)}
                </select>
                <input type="number" min="0.1" step="0.1" value={qty} onChange={(e) => setQty(e.target.value)} style={{ maxWidth: 80 }} />
                <input value={itemNotes} onChange={(e) => setItemNotes(e.target.value)} placeholder="Obs.: sem cebola, +bacon, gelo..." />
                <button type="submit" className="primary"><Plus size={15} /> Lançar</button>
              </form>

              <div className="table-wrap" style={{ marginTop: 14 }}>
                <table>
                  <thead>
                    <tr><th>ITEM</th><th>QTD</th><th>COZINHA</th><th className="right">TOTAL</th><th></th></tr>
                  </thead>
                  <tbody>
                    {selected.items.length === 0 ? (
                      <tr><td colSpan={5} className="muted">Nenhum item lançado nesta comanda.</td></tr>
                    ) : selected.items.map((it) => (
                      <tr key={it.id}>
                        <td>
                          <strong>{it.product_name}</strong>
                          {it.notes && <small>Obs.: {it.notes}</small>}
                        </td>
                        <td className="tnum">{it.quantity}</td>
                        <td>
                          <button
                            type="button"
                            className={`pill ${it.kitchen_status === "ready" || it.kitchen_status === "served" ? "pill-ok" : "pill-warn"}`}
                            onClick={async () => setTables(await window.smkon.updateTableItemStatus(it.id, nextKitchenStatus[it.kitchen_status] || "served"))}
                            title="Clique para avançar status na cozinha"
                          >
                            {kitchenLabel[it.kitchen_status] || it.kitchen_status}
                          </button>
                        </td>
                        <td className="right tnum strong">{money(it.unit_price * it.quantity)}</td>
                        <td className="right">
                          <button type="button" className="icon-btn" onClick={async () => setTables(await window.smkon.removeTableItem(it.id))}><Trash2 size={14} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* =========================================================================
   2. ORDENS DE SERVIÇO (Assistência Técnica / Oficina / Salão / Pet Shop)
   ========================================================================= */
export function ServiceOrdersView({
  customers,
  onBillServiceOrder,
  onNotify
}: {
  customers: Customer[];
  onBillServiceOrder: (os: ServiceOrderRecord) => void;
  onNotify: (msg: string) => void;
}) {
  const [orders, setOrders] = useState<ServiceOrderRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ServiceOrderRecord | null>(null);
  const [form, setForm] = useState({
    customerId: "", customerName: "", customerPhone: "", deviceLabel: "", serialImei: "",
    reportedIssue: "", technicalNotes: "", laborAmount: "0", partsAmount: "0",
    discountAmount: "0", warrantyDays: "90", status: "open" as ServiceOrderRecord["status"], technicianName: ""
  });

  async function load() {
    setOrders(await window.smkon.listServiceOrders(statusFilter));
  }
  useEffect(() => { load(); }, [statusFilter]);

  function openNew() {
    setEditing(null);
    setForm({
      customerId: "", customerName: "", customerPhone: "", deviceLabel: "", serialImei: "",
      reportedIssue: "", technicalNotes: "", laborAmount: "0", partsAmount: "0",
      discountAmount: "0", warrantyDays: "90", status: "open", technicianName: ""
    });
    setShowForm(true);
  }

  function openEdit(os: ServiceOrderRecord) {
    setEditing(os);
    setForm({
      customerId: os.customer_id || "",
      customerName: os.customer_name,
      customerPhone: os.customer_phone || "",
      deviceLabel: os.device_label,
      serialImei: os.serial_imei || "",
      reportedIssue: os.reported_issue,
      technicalNotes: os.technical_notes || "",
      laborAmount: String(os.labor_amount || 0),
      partsAmount: String(os.parts_amount || 0),
      discountAmount: String(os.discount_amount || 0),
      warrantyDays: String(os.warranty_days ?? 90),
      status: os.status,
      technicianName: os.technician_name || ""
    });
    setShowForm(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      const partsVal = Number(form.partsAmount.replace(",", ".")) || 0;
      const items = partsVal > 0 ? [{ name: "Peças / Insumos aplicados", quantity: 1, unitPrice: partsVal }] : [];
      await window.smkon.saveServiceOrder({
        id: editing?.id,
        customerId: form.customerId || undefined,
        customerName: form.customerName,
        customerPhone: form.customerPhone,
        deviceLabel: form.deviceLabel,
        serialImei: form.serialImei,
        reportedIssue: form.reportedIssue,
        technicalNotes: form.technicalNotes,
        items,
        laborAmount: Number(form.laborAmount.replace(",", ".")) || 0,
        discountAmount: Number(form.discountAmount.replace(",", ".")) || 0,
        warrantyDays: Number(form.warrantyDays) || 0,
        status: form.status,
        technicianName: form.technicianName
      });
      setShowForm(false);
      await load();
      onNotify(editing ? `OS #${editing.number} atualizada.` : "Ordem de Serviço aberta com sucesso.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar OS.");
    }
  }

  const statusLabels: Record<string, string> = {
    open: "Aberta",
    in_progress: "Em atendimento",
    waiting_parts: "Aguard. peças",
    ready: "Pronta",
    delivered: "Entregue",
    cancelled: "Cancelada"
  };

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Ordens de Serviço (OS)</h2>
          <p>Ideal para assistência técnica, oficina mecânica, informática, pet shop, barbearia e prestação de serviços.</p>
        </div>
        <button type="button" className="primary" onClick={openNew}><Wrench size={15} /> Abrir OS</button>
      </div>

      <div className="category-pills">
        {(["all", "open", "in_progress", "waiting_parts", "ready", "delivered"] as const).map((st) => (
          <button key={st} type="button" className={`cat-pill ${statusFilter === st ? "active" : ""}`} onClick={() => setStatusFilter(st)}>
            {st === "all" ? "Todas" : statusLabels[st]}
          </button>
        ))}
      </div>

      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>OS</th><th>CLIENTE</th><th>EQUIPAMENTO / SERVIÇO</th><th>DEFEITO / SOLICITAÇÃO</th><th>STATUS</th><th className="right">TOTAL</th><th>AÇÕES</th></tr>
            </thead>
            <tbody>
              {orders.length === 0 ? (
                <tr><td colSpan={7} className="muted">Nenhuma ordem de serviço cadastrada.</td></tr>
              ) : orders.map((os) => (
                <tr key={os.id}>
                  <td className="strong tnum">#{os.number}</td>
                  <td><strong>{os.customer_name}</strong>{os.customer_phone && <small>{os.customer_phone}</small>}</td>
                  <td><strong>{os.device_label}</strong>{os.serial_imei && <small>Serial/IMEI: {os.serial_imei}</small>}</td>
                  <td>{os.reported_issue}{os.warranty_days > 0 && <small>Garantia: {os.warranty_days} dias</small>}</td>
                  <td><span className={`pill ${os.status === "ready" || os.status === "delivered" ? "pill-ok" : "pill-warn"}`}>{statusLabels[os.status]}</span></td>
                  <td className="right strong tnum">{money(os.total_amount)}</td>
                  <td className="actions-cell">
                    <button type="button" className="secondary sm" onClick={() => openEdit(os)}>Editar</button>
                    {os.status !== "delivered" && os.status !== "cancelled" && os.total_amount > 0 && (
                      <button type="button" className="primary sm" onClick={() => onBillServiceOrder(os)}>
                        <ShoppingCart size={13} /> Faturar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <form className="modal business-modal" onSubmit={handleSave} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h2>{editing ? `Editar OS #${editing.number}` : "Nova Ordem de Serviço"}</h2><p>Registre cliente, item atendido, diagnóstico, mão de obra e garantia.</p></div>
              <button type="button" className="icon-btn" onClick={() => setShowForm(false)}><X size={18} /></button>
            </div>
            <div className="form-grid">
              <label>Cliente cadastrado (opcional)
                <select value={form.customerId} onChange={(e) => {
                  const c = customers.find((x) => x.id === e.target.value);
                  setForm({ ...form, customerId: e.target.value, customerName: c?.name || form.customerName, customerPhone: c?.phone || form.customerPhone });
                }}>
                  <option value="">Informar manualmente</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>Nome do cliente *
                <input required value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Nome completo" />
              </label>
              <label>Telefone / WhatsApp
                <input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="(11) 99999-9999" />
              </label>
              <label>Equipamento / Veículo / Pet / Serviço *
                <input required value={form.deviceLabel} onChange={(e) => setForm({ ...form, deviceLabel: e.target.value })} placeholder="Ex.: iPhone 13 Pro / Honda Civic / Banho & Tosa" />
              </label>
              <label>Serial / IMEI / Placa
                <input value={form.serialImei} onChange={(e) => setForm({ ...form, serialImei: e.target.value })} placeholder="Opcional" />
              </label>
              <label>Técnico / Responsável
                <input value={form.technicianName} onChange={(e) => setForm({ ...form, technicianName: e.target.value })} placeholder="Responsável" />
              </label>
              <label className="full-field">Defeito relatado / Solicitação *
                <input required value={form.reportedIssue} onChange={(e) => setForm({ ...form, reportedIssue: e.target.value })} placeholder="Descreva o problema ou serviço solicitado" />
              </label>
              <label className="full-field">Diagnóstico / Laudo técnico
                <input value={form.technicalNotes} onChange={(e) => setForm({ ...form, technicalNotes: e.target.value })} placeholder="Observações técnicas" />
              </label>
              <label>Mão de obra (R$)
                <input type="number" min="0" step="0.01" value={form.laborAmount} onChange={(e) => setForm({ ...form, laborAmount: e.target.value })} />
              </label>
              <label>Peças / Insumos (R$)
                <input type="number" min="0" step="0.01" value={form.partsAmount} onChange={(e) => setForm({ ...form, partsAmount: e.target.value })} />
              </label>
              <label>Garantia (dias)
                <input type="number" min="0" value={form.warrantyDays} onChange={(e) => setForm({ ...form, warrantyDays: e.target.value })} />
              </label>
              <label>Status
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ServiceOrderRecord["status"] })}>
                  {Object.entries(statusLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => setShowForm(false)}>Cancelar</button>
              <button type="submit" className="primary">Salvar OS</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

/* =========================================================================
   3. CONTAS A RECEBER / FIADO / CREDIÁRIO PRÓPRIO
   ========================================================================= */
export function ReceivablesFiadoView({
  customers,
  onNotify
}: {
  customers: Customer[];
  onNotify: (msg: string) => void;
}) {
  const [list, setList] = useState<CustomerReceivable[]>([]);
  const [filter, setFilter] = useState("all");
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({ customerId: "", description: "", dueDate: todayIso(30), totalAmount: "" });
  const [payTarget, setPayTarget] = useState<CustomerReceivable | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("PIX");

  async function load() {
    setList(await window.smkon.listReceivables(filter));
  }
  useEffect(() => { load(); }, [filter]);

  const totalOpen = list.filter((r) => r.status === "open" || r.status === "partial").reduce((s, r) => s + r.balance, 0);
  const today = todayIso();
  const overdueTotal = list.filter((r) => (r.status === "open" || r.status === "partial") && r.due_date < today).reduce((s, r) => s + r.balance, 0);

  async function createManual(e: FormEvent) {
    e.preventDefault();
    try {
      await window.smkon.createReceivable({
        customerId: newForm.customerId,
        description: newForm.description,
        dueDate: newForm.dueDate,
        totalAmount: Number(newForm.totalAmount.replace(",", "."))
      });
      setShowNew(false);
      setNewForm({ customerId: "", description: "", dueDate: todayIso(30), totalAmount: "" });
      await load();
      onNotify("Lançamento de crediário criado.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao lançar crediário.");
    }
  }

  async function submitReceive(e: FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    try {
      const res = await window.smkon.receiveReceivablePayment({
        receivableId: payTarget.id,
        amount: Number(payAmount.replace(",", ".")),
        method: payMethod
      });
      setPayTarget(null);
      await load();
      onNotify(res.status === "paid" ? "Título quitado com sucesso!" : `Recebimento parcial salvo. Saldo restante: ${money(res.balance)}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao registrar recebimento.");
    }
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Crediário & Contas a Receber (Fiado)</h2>
          <p>Vendas no crediário caem aqui automaticamente com controle de limite de crédito, vencimentos e baixas parciais.</p>
        </div>
        <button type="button" className="primary" onClick={() => setShowNew(true)}><Plus size={15} /> Novo título</button>
      </div>

      <div className="stats" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
        <div className="stat-card"><span>Total a receber</span><b className="tnum">{money(totalOpen)}</b><small>Títulos abertos e parciais</small></div>
        <div className="stat-card"><span>Em atraso</span><b className="tnum warning">{money(overdueTotal)}</b><small>Vencimento anterior a hoje</small></div>
        <div className="stat-card"><span>Títulos listados</span><b className="tnum">{list.length}</b><small>Filtro atual</small></div>
      </div>

      <div className="category-pills">
        {(["all", "open", "partial", "paid"] as const).map((st) => (
          <button key={st} type="button" className={`cat-pill ${filter === st ? "active" : ""}`} onClick={() => setFilter(st)}>
            {st === "all" ? "Todos" : st === "open" ? "Abertos" : st === "partial" ? "Parciais" : "Quitados"}
          </button>
        ))}
      </div>

      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>CLIENTE</th><th>DESCRIÇÃO</th><th>VENCIMENTO</th><th className="right">TOTAL</th><th className="right">PAGO</th><th className="right">SALDO</th><th>STATUS</th><th>AÇÕES</th></tr>
            </thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={8} className="muted">Nenhum título a receber encontrado.</td></tr>
              ) : list.map((r) => {
                const isOverdue = (r.status === "open" || r.status === "partial") && r.due_date < today;
                return (
                  <tr key={r.id}>
                    <td><strong>{r.customer_name}</strong>{r.customer_phone && <small>{r.customer_phone}</small>}</td>
                    <td>{r.description}</td>
                    <td className={isOverdue ? "warning strong" : ""}>{r.due_date}{isOverdue ? " (Vencido)" : ""}</td>
                    <td className="right tnum">{money(r.total_amount)}</td>
                    <td className="right tnum">{money(r.paid_amount)}</td>
                    <td className="right strong tnum">{money(r.balance)}</td>
                    <td><span className={`pill ${r.status === "paid" ? "pill-ok" : "pill-warn"}`}>{r.status === "paid" ? "Quitado" : r.status === "partial" ? "Parcial" : "Em aberto"}</span></td>
                    <td>
                      {r.status !== "paid" && (
                        <button type="button" className="primary sm" onClick={() => { setPayTarget(r); setPayAmount(r.balance.toFixed(2)); }}>
                          <Wallet size={13} /> Receber
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showNew && (
        <div className="modal-backdrop" onClick={() => setShowNew(false)}>
          <form className="modal small-modal" onSubmit={createManual} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><div><h2>Novo título a receber</h2><p>Cadastre um lançamento manual de crediário.</p></div><button type="button" className="icon-btn" onClick={() => setShowNew(false)}><X size={18} /></button></div>
            <label>Cliente *
              <select required value={newForm.customerId} onChange={(e) => setNewForm({ ...newForm, customerId: e.target.value })}>
                <option value="">Selecione...</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>Descrição *<input required value={newForm.description} onChange={(e) => setNewForm({ ...newForm, description: e.target.value })} placeholder="Ex.: Compras da semana" /></label>
            <label>Vencimento *<input type="date" required value={newForm.dueDate} onChange={(e) => setNewForm({ ...newForm, dueDate: e.target.value })} /></label>
            <label>Valor (R$) *<input type="number" min="0.01" step="0.01" required value={newForm.totalAmount} onChange={(e) => setNewForm({ ...newForm, totalAmount: e.target.value })} /></label>
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowNew(false)}>Cancelar</button><button type="submit" className="primary">Salvar</button></div>
          </form>
        </div>
      )}

      {payTarget && (
        <div className="modal-backdrop" onClick={() => setPayTarget(null)}>
          <form className="modal small-modal" onSubmit={submitReceive} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><div><h2>Receber de {payTarget.customer_name}</h2><p>Saldo atual: <strong>{money(payTarget.balance)}</strong></p></div><button type="button" className="icon-btn" onClick={() => setPayTarget(null)}><X size={18} /></button></div>
            <label>Valor recebido (R$) *<input autoFocus type="number" min="0.01" max={payTarget.balance} step="0.01" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} /></label>
            <label>Forma de pagamento
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                <option>PIX</option><option>Dinheiro</option><option>Débito</option><option>Crédito</option>
              </select>
            </label>
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setPayTarget(null)}>Cancelar</button><button type="submit" className="primary">Confirmar recebimento</button></div>
          </form>
        </div>
      )}
    </section>
  );
}

/* =========================================================================
   4. ORÇAMENTOS / PRÉ-VENDAS
   ========================================================================= */
export function QuotesView({
  onConvertQuoteToPos,
  onNotify
}: {
  onConvertQuoteToPos: (quote: QuoteRecord) => void;
  onNotify: (msg: string) => void;
}) {
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);

  async function load() {
    setQuotes(await window.smkon.listQuotes());
  }
  useEffect(() => { load(); }, []);

  function shareWhatsapp(q: QuoteRecord) {
    const items = JSON.parse(q.items_json || "[]") as Array<{ productName: string; quantity: number; unitPrice: number }>;
    const lines = [
      `*Orçamento #${q.number}*`,
      `Cliente: ${q.customer_name || "Avulso"}`,
      `Validade: ${q.valid_until}`,
      "",
      ...items.map((it) => `• ${it.quantity}× ${it.productName} — ${money(it.unitPrice * it.quantity)}`),
      "",
      q.discount_amount > 0 ? `Desconto: -${money(q.discount_amount)}` : "",
      `*Total: ${money(q.total)}*`
    ].filter(Boolean).join("\n");
    const phone = (q.customer_phone || "").replace(/\D/g, "");
    const url = phone ? `https://wa.me/55${phone}?text=${encodeURIComponent(lines)}` : `https://wa.me/?text=${encodeURIComponent(lines)}`;
    window.open(url, "_blank");
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Orçamentos & Pré-Vendas</h2>
          <p>Gere orçamentos diretamente a partir do carrinho na Frente de Caixa, compartilhe no WhatsApp e converta em venda com 1 clique.</p>
        </div>
        <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
      </div>

      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Nº</th><th>CLIENTE</th><th>VALIDADE</th><th className="right">TOTAL</th><th>STATUS</th><th>AÇÕES</th></tr>
            </thead>
            <tbody>
              {quotes.length === 0 ? (
                <tr><td colSpan={6} className="muted">Nenhum orçamento salvo. Na Frente de Caixa, monte o carrinho e clique em "Gerar orçamento".</td></tr>
              ) : quotes.map((q) => (
                <tr key={q.id}>
                  <td className="strong tnum">#{q.number}</td>
                  <td><strong>{q.customer_name || "Cliente avulso"}</strong>{q.notes && <small>{q.notes}</small>}</td>
                  <td>{q.valid_until}</td>
                  <td className="right strong tnum">{money(q.total)}</td>
                  <td><span className={`pill ${q.status === "converted" ? "pill-ok" : "pill-neutral"}`}>{q.status === "converted" ? "Convertido" : q.status === "cancelled" ? "Cancelado" : "Em aberto"}</span></td>
                  <td className="actions-cell">
                    <button type="button" className="secondary sm" onClick={() => shareWhatsapp(q)}><Send size={13} /> WhatsApp</button>
                    {q.status !== "converted" && q.status !== "cancelled" && (
                      <button type="button" className="primary sm" onClick={() => onConvertQuoteToPos(q)}>
                        <ShoppingCart size={13} /> Levar ao Caixa
                      </button>
                    )}
                    {q.status === "open" && (
                      <button type="button" className="table-action" onClick={async () => {
                        await window.smkon.updateQuoteStatus(q.id, "cancelled");
                        await load();
                        onNotify(`Orçamento #${q.number} cancelado.`);
                      }}>Cancelar</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/* =========================================================================
   5. DESPESAS OPERACIONAIS, TAXAS DE CARTÃO & DRE REAL
   ========================================================================= */
export function DreExpensesView({ onNotify }: { onNotify: (msg: string) => void }) {
  const [fromDate, setFromDate] = useState(todayIso(-29));
  const [toDate, setToDate] = useState(todayIso());
  const [dre, setDre] = useState<DreReport | null>(null);
  const [expenses, setExpenses] = useState<Array<{ id: string; category: string; description: string; amount: number; expense_date: string; payment_method: string }>>([]);
  const [fees, setFees] = useState<Array<{ id: string; method: string; fee_percent: number }>>([]);
  const [expForm, setExpForm] = useState({ category: "Aluguel / Estrutura", description: "", amount: "", expenseDate: todayIso(), paymentMethod: "PIX" });

  async function load() {
    const [d, ex, cf] = await Promise.all([
      window.smkon.getDreReport(fromDate, toDate),
      window.smkon.listExpenses(fromDate, toDate),
      window.smkon.listCardFeeRates()
    ]);
    setDre(d);
    setExpenses(ex);
    setFees(cf);
  }
  useEffect(() => { load(); }, [fromDate, toDate]);

  async function addExpense(e: FormEvent) {
    e.preventDefault();
    try {
      await window.smkon.saveExpense({
        category: expForm.category,
        description: expForm.description,
        amount: Number(expForm.amount.replace(",", ".")),
        expenseDate: expForm.expenseDate,
        paymentMethod: expForm.paymentMethod
      });
      setExpForm({ ...expForm, description: "", amount: "" });
      await load();
      onNotify("Despesa operacional lançada.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao lançar despesa.");
    }
  }

  async function saveFees() {
    await window.smkon.saveCardFeeRates(fees.map((f) => ({ method: f.method, fee_percent: f.fee_percent })));
    await load();
    onNotify("Taxas de maquininha atualizadas no cálculo de DRE.");
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>DRE Real & Despesas Operacionais</h2>
          <p>Lucro líquido real descontando CMV (custo das mercadorias), taxas de maquininha e despesas fixas/variáveis.</p>
        </div>
        <div className="actions-cell">
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
        </div>
      </div>

      {dre && (
        <div className="stats">
          <div className="stat-card"><span>Receita líquida ({dre.salesCount} vendas)</span><b className="tnum">{money(dre.netRevenue)}</b><small>Bruta {money(dre.grossRevenue)} · Desc. {money(dre.discounts)}</small></div>
          <div className="stat-card"><span>Lucro bruto (após CMV)</span><b className="tnum">{money(dre.grossProfit)}</b><small>Custo mercadorias: {money(dre.cmv)}</small></div>
          <div className="stat-card"><span>Taxas + Despesas</span><b className="tnum warning">{money(dre.cardFees + dre.operatingExpenses)}</b><small>Cartão {money(dre.cardFees)} · Desp. {money(dre.operatingExpenses)}</small></div>
          <div className="stat-card"><span>Lucro líquido real</span><b className={`tnum ${dre.netProfit < 0 ? "warning" : ""}`}>{money(dre.netProfit)}</b><small>Margem líquida: {dre.netMarginPct.toFixed(1)}%</small></div>
        </div>
      )}

      <div className="dashboard-grid">
        <div className="panel" style={{ padding: 18 }}>
          <h3 style={{ marginTop: 0 }}>Lançar despesa operacional</h3>
          <form onSubmit={addExpense} className="form-grid" style={{ marginBottom: 16 }}>
            <label>Categoria
              <select value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}>
                <option>Aluguel / Estrutura</option><option>Energia / Água / Internet</option><option>Salários / Pró-labore</option>
                <option>Marketing / Tráfego</option><option>Impostos / Contabilidade</option><option>Embalagens / Insumos</option><option>Outros</option>
              </select>
            </label>
            <label>Data<input type="date" value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} /></label>
            <label className="full-field">Descrição *<input required value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} placeholder="Ex.: Aluguel da loja mês atual" /></label>
            <label>Valor (R$) *<input required type="number" min="0.01" step="0.01" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} /></label>
            <label>Forma<select value={expForm.paymentMethod} onChange={(e) => setExpForm({ ...expForm, paymentMethod: e.target.value })}><option>PIX</option><option>Boleto</option><option>Transferência</option><option>Dinheiro</option></select></label>
            <div className="full-field"><button type="submit" className="primary"><Plus size={15} /> Registrar despesa</button></div>
          </form>

          <div className="table-wrap">
            <table>
              <thead><tr><th>DATA</th><th>DESCRIÇÃO</th><th className="right">VALOR</th><th></th></tr></thead>
              <tbody>
                {expenses.length === 0 ? <tr><td colSpan={4} className="muted">Nenhuma despesa no período.</td></tr> : expenses.map((ex) => (
                  <tr key={ex.id}>
                    <td>{ex.expense_date}</td>
                    <td><strong>{ex.description}</strong><small>{ex.category}</small></td>
                    <td className="right tnum strong">{money(ex.amount)}</td>
                    <td className="right"><button type="button" className="icon-btn" onClick={async () => { await window.smkon.deleteExpense(ex.id); await load(); }}><Trash2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel" style={{ padding: 18 }}>
          <h3 style={{ marginTop: 0 }}>Taxas de maquininha (MDR %)</h3>
          <p className="muted" style={{ marginBottom: 14 }}>Usadas automaticamente para calcular o custo real de cartão no DRE.</p>
          <div style={{ display: "grid", gap: 10 }}>
            {fees.map((f, idx) => (
              <div key={f.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <strong>{f.method}</strong>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="number"
                    min="0"
                    max="30"
                    step="0.01"
                    value={f.fee_percent}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setFees((prev) => prev.map((item, i) => i === idx ? { ...item, fee_percent: val } : item));
                    }}
                    style={{ width: 92, height: 34 }}
                  />
                  <span>%</span>
                </div>
              </div>
            ))}
          </div>
          <button type="button" className="primary" style={{ marginTop: 14 }} onClick={saveFees}>Salvar taxas</button>
        </div>
      </div>
    </section>
  );
}

/* =========================================================================
   6. CENTRAL UNIVERSAL (Perfil do Comércio + Importações + Licença + Logs)
   ========================================================================= */
export function UniversalControlView({
  profile,
  onProfileChange,
  onRefreshAll,
  onNotify
}: {
  profile: UniversalFeatureFlags;
  onProfileChange: (next: UniversalFeatureFlags) => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [license, setLicense] = useState<LicenseState | null>(null);
  const [licenseInput, setLicenseInput] = useState("");
  const [markupPct, setMarkupPct] = useState("50");
  const [diagLogs, setDiagLogs] = useState("");

  useEffect(() => {
    window.smkon.getLicenseStatus().then(setLicense).catch(() => {});
  }, []);

  const segments: Array<{ id: BusinessSegment; title: string; desc: string }> = [
    { id: "all", title: "Universal Completo", desc: "Todos os módulos ativos para operação completa" },
    { id: "retail", title: "Varejo Geral", desc: "Lojas de presentes, variedades, papelaria e eletrônicos" },
    { id: "market", title: "Mercadinho / Açougue / Padaria", desc: "Balança EAN-13, peso/fração, lote/validade e atacarejo" },
    { id: "fashion", title: "Moda / Calçados / Ótica", desc: "Grade Cor×Tamanho, trocas, etiquetas e crediário" },
    { id: "food", title: "Lanchonete / Bar / Restaurante", desc: "Mesas, comandas, obs. de preparo e status de cozinha" },
    { id: "service", title: "Assistência Técnica / Oficina / Salão", desc: "Ordens de Serviço (OS), mão de obra, garantia e serial" },
    { id: "wholesale", title: "Atacado / Distribuidora / Construção", desc: "Atacarejo, crediário, orçamentos, kits e XML NF-e" }
  ];

  async function applyPreset(seg: BusinessSegment) {
    const saved = await window.smkon.applySegmentPreset(seg);
    onProfileChange(saved);
    onNotify(`Perfil "${segments.find((s) => s.id === seg)?.title}" aplicado.`);
  }

  async function toggleFlag(key: keyof UniversalFeatureFlags, value: boolean | string | number) {
    const saved = await window.smkon.saveBusinessProfile({ [key]: value });
    onProfileChange(saved);
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Central Universal do Comércio</h2>
          <p>Adapte o SMKON PDV para qualquer segmento, importe catálogos CSV / XML NF-e, gerencie sua licença e exporte diagnósticos.</p>
        </div>
      </div>

      <div className="panel" style={{ padding: 20, marginBottom: 18 }}>
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><Sliders size={17} /> Perfil do Negócio (Presets Inteligentes)</h3>
        <div className="segment-preset-grid">
          {segments.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`segment-card ${profile.segment === s.id ? "active" : ""}`}
              onClick={() => applyPreset(s.id)}
            >
              <strong>{s.title}</strong>
              <span>{s.desc}</span>
            </button>
          ))}
        </div>

        <div className="universal-flags-grid">
          <label className="switch-label"><input type="checkbox" checked={profile.enableWeightedScale} onChange={(e) => toggleFlag("enableWeightedScale", e.target.checked)} /> Balança EAN-13 (prefixo 2)</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableLotsExpiry} onChange={(e) => toggleFlag("enableLotsExpiry", e.target.checked)} /> Controle de Lote & Validade</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableWholesalePricing} onChange={(e) => toggleFlag("enableWholesalePricing", e.target.checked)} /> Preço de Atacarejo por Qtd.</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableTablesComandas} onChange={(e) => toggleFlag("enableTablesComandas", e.target.checked)} /> Mesas & Comandas (Food)</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableServiceOrders} onChange={(e) => toggleFlag("enableServiceOrders", e.target.checked)} /> Ordens de Serviço (OS)</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableReceivablesFiado} onChange={(e) => toggleFlag("enableReceivablesFiado", e.target.checked)} /> Crediário / Fiado</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableQuotes} onChange={(e) => toggleFlag("enableQuotes", e.target.checked)} /> Orçamentos / Pré-Venda</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableBlindCashClose} onChange={(e) => toggleFlag("enableBlindCashClose", e.target.checked)} /> Fechamento Cego de Caixa</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableProductPhotos} onChange={(e) => toggleFlag("enableProductPhotos", e.target.checked)} /> Fotos nos Cards do PDV</label>
          <label className="switch-label"><input type="checkbox" checked={profile.enableCustomerDisplay} onChange={(e) => toggleFlag("enableCustomerDisplay", e.target.checked)} /> Segunda Tela do Cliente</label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, fontWeight: 650 }}>
            Modo balança:
            <select value={profile.scaleBarcodeMode} onChange={(e) => toggleFlag("scaleBarcodeMode", e.target.value)} style={{ height: 32, width: "auto" }}>
              <option value="weight">Peso em gramas (kg)</option>
              <option value="price">Valor em centavos (R$)</option>
            </select>
          </label>
        </div>
      </div>

      <div className="dashboard-grid" style={{ marginBottom: 18 }}>
        <div className="panel" style={{ padding: 20 }}>
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><Upload size={17} /> Importação em Massa (Migração & Compras)</h3>
          <p className="muted">Cadastre milhares de produtos via CSV ou dê entrada automática no estoque lendo o XML de NF-e do fornecedor.</p>
          <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
            <button type="button" className="secondary" onClick={async () => {
              const res = await window.smkon.importProductsCsvFile();
              if (!res.canceled) {
                await onRefreshAll();
                onNotify(`CSV importado: ${res.imported} novos, ${res.updated} atualizados.`);
              }
            }}>
              <FileSpreadsheet size={15} /> Importar Produtos via CSV (nome;sku;barcode;preco;custo;estoque)
            </button>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Markup padrão (%):
                <input type="number" min="0" value={markupPct} onChange={(e) => setMarkupPct(e.target.value)} style={{ width: 76, height: 36, marginLeft: 6 }} />
              </label>
              <button type="button" className="primary" onClick={async () => {
                try {
                  const res = await window.smkon.importNfeXmlFile(Number(markupPct) || 50);
                  if (!res.canceled) {
                    await onRefreshAll();
                    onNotify(`NF-e #${res.nfeNumber} (${res.supplierName}) importada! ${res.createdProducts} novos, ${res.updatedProducts} atualizados.`);
                  }
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : "Erro ao importar XML NF-e.");
                }
              }}>
                <FileText size={15} /> Importar XML de NF-e (Entrada automática)
              </button>
            </div>
          </div>
        </div>

        <div className="panel" style={{ padding: 20 }}>
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><KeyRound size={17} /> Licença Comercial (Vitalício / Mensal)</h3>
          {license && (
            <div style={{ display: "grid", gap: 6, marginBottom: 12, fontSize: 12.5 }}>
              <div>Status: <span className={`pill ${license.valid ? "pill-ok" : "pill-warn"}`}>{license.status}</span> {license.plan ? `· Plano ${license.plan === "lifetime" ? "Vitalício" : "Mensal"}` : ""}</div>
              <div className="muted">{license.message}</div>
              <div style={{ fontSize: 11.5 }}>ID do Terminal: <code>{license.deviceFingerprint}</code></div>
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <input value={licenseInput} onChange={(e) => setLicenseInput(e.target.value)} placeholder="Cole o token JSON assinado da licença..." style={{ flex: 1, height: 36 }} />
            <button type="button" className="primary" onClick={async () => {
              try {
                const updated = await window.smkon.saveLicenseToken(licenseInput);
                setLicense(updated);
                setLicenseInput("");
                onNotify("Licença salva e validada.");
              } catch (err) {
                onNotify(err instanceof Error ? err.message : "Token de licença inválido.");
              }
            }}><CheckCircle2 size={15} /> Ativar</button>
          </div>
        </div>
      </div>

      <div className="panel" style={{ padding: 20 }}>
        <div className="panel-head" style={{ padding: "0 0 12px", marginBottom: 12 }}>
          <div><h3><ClipboardList size={16} style={{ verticalAlign: "middle" }} /> Diagnóstico & Logs Técnicos</h3><p>Verificação de integridade e histórico local para suporte técnico.</p></div>
          <div className="actions-cell">
            <button type="button" className="secondary" onClick={async () => {
              const d = await window.smkon.readDiagnostics();
              setDiagLogs(`Versão: ${d.version} · ${d.platform}\nBanco: ${d.databasePath}\n\n${d.logs}`);
            }}><Receipt size={15} /> Ler logs recentes</button>
            <button type="button" className="primary" onClick={async () => {
              const res = await window.smkon.exportDiagnostics();
              if (!res.canceled) onNotify(`Diagnóstico exportado em ${res.filePath}`);
            }}><Download size={15} /> Exportar diagnóstico</button>
          </div>
        </div>
        {diagLogs && <pre className="diag-log-pre">{diagLogs}</pre>}
      </div>
    </section>
  );
}
