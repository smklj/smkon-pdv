import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  ArrowRightLeft, CheckCircle2, ClipboardList, Download, Eye, FileSpreadsheet, FileText,
  History, KeyRound, Minus, Pencil, Plus, Printer, Receipt, RefreshCw, Search, Send,
  ShoppingCart, Sliders, Trash2, Upload, Utensils, Wallet, Wrench, X
} from "lucide-react";
import type {
  BusinessSegment, Customer, CustomerReceivable, DreReport, LicenseState,
  PosTableRecord, Product, QuoteRecord, ServiceOrderRecord, UniversalFeatureFlags
} from "../types";
import { money } from "../components/PosModals";
import { ModalBackdrop } from "../components/ModalBackdrop";
import { ConfirmModal } from "../components/ConfirmModal";
import { sanitizeSearchQuery, sanitizeText } from "../utils/sanitize";

/* =========================================================================
   HELPERS GERAIS (formatação, impressão segura e valores)
   ========================================================================= */
type PendingConfirm = {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
};

function todayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDateBr(value: string | null | undefined): string {
  const m = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(value || "");
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function roundQty(value: number): number {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

function parseNumberInput(value: string): number {
  return Number(String(value ?? "").replace(",", "."));
}

function formatQty(value: number): string {
  return (Number(value) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

const RECEIPT_CSS = `
  @page { margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { padding: 4mm; width: 100%; max-width: 80mm; margin: 0 auto; font-family: Arial, Helvetica, sans-serif; font-size: 11px; line-height: 1.35; color: #111; }
  h1 { font-size: 14px; text-align: center; margin: 0 0 2mm; }
  h2 { font-size: 12px; margin: 3mm 0 1mm; }
  .muted { color: #555; }
  .center { text-align: center; }
  .right { text-align: right; }
  .strong { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin: 2mm 0; }
  th, td { padding: 1mm 0; vertical-align: top; text-align: left; }
  th { border-bottom: 1px dashed #333; font-size: 10px; text-transform: uppercase; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  .line { border-top: 1px dashed #333; margin: 2mm 0; }
  .total { display: flex; justify-content: space-between; gap: 8px; margin: 1mm 0; }
  .total.strong { font-weight: 700; font-size: 14px; border-top: 1px solid #111; padding-top: 1.5mm; margin-top: 2mm; }
  .notes { font-size: 10px; color: #333; }
  .legal { margin-top: 3mm; font-size: 9px; text-align: center; color: #555; }
  .field { margin: 1mm 0; }
  .signature { margin-top: 10mm; border-top: 1px solid #111; padding-top: 1mm; text-align: center; font-size: 10px; }
`;

const A4_CSS = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; line-height: 1.45; color: #111; padding: 6mm; }
  h1 { font-size: 18px; margin: 0 0 2mm; }
  h2 { font-size: 13px; margin: 5mm 0 2mm; }
  .muted { color: #555; }
  .right { text-align: right; }
  .strong { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin: 2mm 0; }
  th, td { padding: 1.5mm 1mm; border-bottom: 1px solid #ccc; vertical-align: top; text-align: left; }
  th { background: #f2f2f2; font-size: 11px; text-transform: uppercase; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  .line { border-top: 1px dashed #999; margin: 3mm 0; }
  .total { display: flex; justify-content: space-between; gap: 8px; margin: 1.5mm 0; max-width: 90mm; margin-left: auto; }
  .total.strong { font-weight: 700; font-size: 15px; border-top: 1px solid #111; padding-top: 1.5mm; }
  .legal { margin-top: 8mm; font-size: 10px; color: #555; text-align: center; }
  .signature { margin-top: 14mm; border-top: 1px solid #111; padding-top: 1mm; text-align: center; font-size: 11px; }
`;

function buildPrintDocument(title: string, bodyHtml: string, css = RECEIPT_CSS): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title><style>${css}</style></head><body>${bodyHtml}</body></html>`;
}

async function printHtmlDocument(
  title: string,
  bodyHtml: string,
  onNotify: (msg: string) => void,
  opts?: { css?: string; pageWidthMm?: number; pageHeightMm?: number }
): Promise<void> {
  const html = buildPrintDocument(title, bodyHtml, opts?.css || RECEIPT_CSS);
  try {
    if (window.smkon?.labelsPrintHtml) {
      const res = await window.smkon.labelsPrintHtml({
        html,
        pageWidthMm: opts?.pageWidthMm ?? 80,
        pageHeightMm: opts?.pageHeightMm ?? 297,
        silent: false
      });
      if (res && res.success === false) {
        onNotify(res.error ? `Impressão não concluída: ${res.error}` : "Impressão cancelada.");
      }
      return;
    }
    const win = window.open("", "_blank", "noopener,noreferrer,width=420,height=640");
    if (!win) {
      onNotify("Não foi possível abrir a janela de impressão (pop-up bloqueado).");
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  } catch (err) {
    onNotify(err instanceof Error ? err.message : "Erro ao preparar impressão.");
  }
}

async function exportPdfDocument(
  title: string,
  bodyHtml: string,
  defaultFilename: string,
  onNotify: (msg: string) => void,
  opts?: { css?: string; pageWidthMm?: number; pageHeightMm?: number }
): Promise<void> {
  const html = buildPrintDocument(title, bodyHtml, opts?.css || A4_CSS);
  try {
    if (window.smkon?.labelsExportPdf) {
      const res = await window.smkon.labelsExportPdf({
        html,
        pageWidthMm: opts?.pageWidthMm ?? 210,
        pageHeightMm: opts?.pageHeightMm ?? 297,
        defaultFilename
      });
      if (!res.canceled) onNotify(`PDF salvo em ${res.filePath || defaultFilename}.`);
      return;
    }
    await printHtmlDocument(title, bodyHtml, onNotify, opts);
  } catch (err) {
    onNotify(err instanceof Error ? err.message : "Erro ao exportar PDF.");
  }
}

function ConfirmDialog({ state, onClose }: { state: PendingConfirm | null; onClose: () => void }) {
  if (!state) return null;
  return (
    <ConfirmModal
      title={state.title}
      message={state.message}
      confirmLabel={state.confirmLabel}
      danger={state.danger ?? true}
      onCancel={onClose}
      onConfirm={() => {
        onClose();
        state.onConfirm();
      }}
    />
  );
}

function statusBadgeClass(status: string): string {
  if (status === "free" || status === "paid" || status === "delivered" || status === "converted" || status === "approved" || status === "ready") return "pill-ok";
  if (status === "bill_requested" || status === "open" || status === "partial" || status === "pending" || status === "preparing" || status === "in_progress" || status === "waiting_parts") return "pill-warn";
  return "pill-neutral";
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
  const [productQuery, setProductQuery] = useState("");
  const [qty, setQty] = useState("1");
  const [itemNotes, setItemNotes] = useState("");
  const [serviceFeePct, setServiceFeePct] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [editingItem, setEditingItem] = useState<PosTableRecord["items"][number] | null>(null);
  const [editQty, setEditQty] = useState("1");
  const [editNotes, setEditNotes] = useState("");
  const [showMove, setShowMove] = useState(false);
  const [moveTargetId, setMoveTargetId] = useState("");
  const [moveMode, setMoveMode] = useState<"transfer" | "merge">("transfer");

  function selectTable(t: PosTableRecord) {
    setSelectedId(t.id);
    setCustomerName(t.customer_name || "");
    setWaiterName(t.waiter_name || "");
  }

  async function load() {
    try {
      const list = await window.smkon.listTables();
      setTables(list);
      if (!selectedId && list[0]) {
        setSelectedId(list[0].id);
        setCustomerName(list[0].customer_name || "");
        setWaiterName(list[0].waiter_name || "");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar mesas.");
    }
  }

  useEffect(() => {
    void load();
    window.smkon.getBusinessProfile()
      .then((profile) => setServiceFeePct(Math.max(0, Number(profile.tableServiceFeePercent) || 0)))
      .catch(() => setServiceFeePct(0));
  }, []);

  useEffect(() => {
    if (!productId && products[0]) setProductId(products[0].id);
  }, [products, productId]);

  const selected = tables.find((t) => t.id === selectedId) || null;

  const filteredProducts = useMemo(() => {
    const q = sanitizeSearchQuery(productQuery).trim().toLowerCase();
    return products
      .filter((p) => p.active !== 0)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.sku || "").toLowerCase().includes(q) || (p.barcode || "").toLowerCase().includes(q))
      .slice(0, 40);
  }, [products, productQuery]);

  const selectedProduct = products.find((p) => p.id === productId) || null;
  const subtotal = selected ? roundMoney(selected.subtotal) : 0;
  const serviceFee = roundMoney(subtotal * serviceFeePct / 100);
  const totalWithFee = roundMoney(subtotal + serviceFee);

  function adjustQty(delta: number) {
    const current = parseNumberInput(qty);
    const next = Math.max(0.1, roundQty((Number.isFinite(current) ? current : 0) + delta));
    setQty(String(next).replace(".", ","));
  }

  async function handleSaveOccupancy() {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await window.smkon.openTable(selected.id, sanitizeText(customerName, 80), sanitizeText(waiterName, 80));
      setTables(updated);
      const fresh = updated.find((t) => t.id === selected.id);
      setCustomerName(fresh?.customer_name || "");
      setWaiterName(fresh?.waiter_name || "");
      onNotify(`${selected.label} atualizada.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar ocupação.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddItem(e: FormEvent) {
    e.preventDefault();
    if (!selected || !productId) return;
    const parsedQty = roundQty(parseNumberInput(qty));
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      onNotify("Informe uma quantidade maior que zero.");
      return;
    }
    setBusy(true);
    try {
      let updated = await window.smkon.addTableItem({
        tableId: selected.id,
        productId,
        quantity: parsedQty,
        notes: sanitizeText(itemNotes, 160)
      });
      if (customerName.trim() || waiterName.trim()) {
        updated = await window.smkon.openTable(selected.id, sanitizeText(customerName, 80), sanitizeText(waiterName, 80));
      }
      setTables(updated);
      setQty("1");
      setItemNotes("");
      onNotify(`Item lançado na ${selected.label}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao lançar item.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddNewTable() {
    try {
      const nextNum = tables.reduce((m, t) => Math.max(m, t.number), 0) + 1;
      const updated = await window.smkon.saveTable({ number: nextNum, label: `Mesa ${String(nextNum).padStart(2, "0")}`, capacity: 4 });
      setTables(updated);
      setSelectedId(`table-${nextNum}`);
      setCustomerName("");
      setWaiterName("");
      onNotify(`Mesa ${nextNum} criada.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao criar mesa.");
    }
  }

  function requestSendToPos() {
    if (!selected) return;
    setConfirmState({
      title: "Fechar no caixa",
      message: `Enviar ${selected.items.length} item(ns) da ${selected.label} para o carrinho do PDV? O carrinho atual será substituído.${serviceFeePct > 0 ? ` A taxa de serviço configurada (${serviceFeePct}%) não é aplicada automaticamente pelo caixa; confira o total antes de finalizar.` : ""}`,
      confirmLabel: "Enviar ao Caixa",
      danger: false,
      onConfirm: () => {
        onSendTableToPos(selected);
        onNotify(`Comanda da ${selected.label} enviada ao caixa.`);
      }
    });
  }

  function requestRelease() {
    if (!selected) return;
    if (selected.status === "free" && selected.items.length === 0) {
      onNotify(`${selected.label} já está livre.`);
      return;
    }
    setConfirmState({
      title: "Liberar mesa",
      message: selected.items.length > 0
        ? `Limpar ${selected.items.length} item(ns) e liberar ${selected.label}? Esta ação não pode ser desfeita.`
        : `Liberar ${selected.label}?`,
      confirmLabel: "Liberar mesa",
      onConfirm: () => { void releaseTable(); }
    });
  }

  async function releaseTable() {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await window.smkon.setTableStatus(selected.id, "free");
      setTables(updated);
      setCustomerName("");
      setWaiterName("");
      onNotify(`${selected.label} liberada.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao liberar mesa.");
    } finally {
      setBusy(false);
    }
  }

  function requestRemoveItem(itemId: string, productName: string) {
    setConfirmState({
      title: "Remover item",
      message: `Remover "${productName}" da comanda?`,
      confirmLabel: "Remover item",
      onConfirm: () => {
        void (async () => {
          try {
            setTables(await window.smkon.removeTableItem(itemId));
            onNotify("Item removido da comanda.");
          } catch (err) {
            onNotify(err instanceof Error ? err.message : "Erro ao remover item.");
          }
        })();
      }
    });
  }

  function openItemEdit(item: PosTableRecord["items"][number]) {
    setEditingItem(item);
    setEditQty(String(item.quantity));
    setEditNotes(item.notes || "");
  }

  async function saveItemEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingItem || !selected) return;
    const newQty = roundQty(parseNumberInput(editQty));
    if (!Number.isFinite(newQty) || newQty <= 0) {
      onNotify("Informe uma quantidade maior que zero.");
      return;
    }
    setBusy(true);
    try {
      // Sem IPC dedicado de edição: lança a versão nova e remove a antiga na sequência.
      await window.smkon.addTableItem({
        tableId: selected.id,
        productId: editingItem.product_id,
        quantity: newQty,
        notes: sanitizeText(editNotes, 160)
      });
      const updated = await window.smkon.removeTableItem(editingItem.id);
      setTables(updated);
      setEditingItem(null);
      onNotify(`Item atualizado na ${selected.label}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao editar item.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  function openMoveModal() {
    if (!selected) return;
    const target = tables.find((t) => t.id !== selected.id && (t.status === "free" || selected.items.length === 0)) || tables.find((t) => t.id !== selected.id);
    setMoveTargetId(target?.id || "");
    setMoveMode("transfer");
    setShowMove(true);
  }

  async function executeMove() {
    if (!selected) return;
    const target = tables.find((t) => t.id === moveTargetId);
    if (!target || target.id === selected.id) {
      onNotify("Selecione outra mesa de destino.");
      return;
    }
    if (selected.items.length === 0) {
      onNotify("A mesa de origem não possui itens para mover.");
      return;
    }
    if (moveMode === "transfer" && target.items.length > 0) {
      onNotify("A mesa de destino já está ocupada. Use a opção Juntar comandas.");
      return;
    }
    setBusy(true);
    try {
      for (const item of selected.items) {
        await window.smkon.addTableItem({
          tableId: target.id,
          productId: item.product_id,
          quantity: item.quantity,
          notes: item.notes || undefined
        });
      }
      for (const item of selected.items) {
        await window.smkon.removeTableItem(item.id);
      }
      const mergedCustomer = moveMode === "merge"
        ? [target.customer_name, selected.customer_name].filter(Boolean).join(" / ") || undefined
        : selected.customer_name || target.customer_name || undefined;
      const mergedWaiter = target.waiter_name || selected.waiter_name || undefined;
      await window.smkon.openTable(target.id, mergedCustomer, mergedWaiter);
      const updated = await window.smkon.setTableStatus(selected.id, "free");
      setTables(updated);
      setShowMove(false);
      setSelectedId(target.id);
      const fresh = updated.find((t) => t.id === target.id);
      setCustomerName(fresh?.customer_name || "");
      setWaiterName(fresh?.waiter_name || "");
      onNotify(moveMode === "merge"
        ? `Comanda da ${selected.label} juntada em ${target.label}.`
        : `Comanda transferida da ${selected.label} para ${target.label}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao mover comanda.");
      await load();
    } finally {
      setBusy(false);
    }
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

  function printKitchenSlip(t: PosTableRecord) {
    const active = t.items.filter((it) => it.kitchen_status !== "served");
    const items = active.length > 0 ? active : t.items;
    const rows = items.map((it) => `
      <tr>
        <td class="strong">${escapeHtml(formatQty(it.quantity))}× ${escapeHtml(it.product_name)}${it.notes ? `<div class="notes">Obs.: ${escapeHtml(it.notes)}</div>` : ""}</td>
        <td class="num">${escapeHtml(kitchenLabel[it.kitchen_status] || it.kitchen_status)}</td>
      </tr>`).join("");
    const body = `
      <h1>Comanda — Cozinha</h1>
      <div class="field strong">${escapeHtml(t.label)}</div>
      ${t.customer_name ? `<div class="field">Cliente/Comanda: ${escapeHtml(t.customer_name)}</div>` : ""}
      ${t.waiter_name ? `<div class="field">Atendente: ${escapeHtml(t.waiter_name)}</div>` : ""}
      <div class="field muted">Emitido em ${escapeHtml(new Date().toLocaleString("pt-BR"))}</div>
      <table>
        <thead><tr><th>Item</th><th class="num">Cozinha</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="2" class="muted">Nenhum item na comanda.</td></tr>`}</tbody>
      </table>
      <div class="legal">Documento de produção interna — não é documento fiscal.</div>`;
    void printHtmlDocument("Comanda Cozinha", body, onNotify);
  }

  function printPreBill(t: PosTableRecord) {
    const sub = roundMoney(t.subtotal);
    const fee = roundMoney(sub * serviceFeePct / 100);
    const total = roundMoney(sub + fee);
    const rows = t.items.map((it) => `
      <tr>
        <td>${escapeHtml(formatQty(it.quantity))}× ${escapeHtml(it.product_name)}${it.notes ? `<div class="notes">Obs.: ${escapeHtml(it.notes)}</div>` : ""}</td>
        <td class="num">${escapeHtml(money(it.unit_price * it.quantity))}</td>
      </tr>`).join("");
    const body = `
      <h1>Pré-conta</h1>
      <div class="field strong">${escapeHtml(t.label)}</div>
      ${t.customer_name ? `<div class="field">Cliente/Comanda: ${escapeHtml(t.customer_name)}</div>` : ""}
      ${t.waiter_name ? `<div class="field">Atendente: ${escapeHtml(t.waiter_name)}</div>` : ""}
      <div class="field muted">Emitido em ${escapeHtml(new Date().toLocaleString("pt-BR"))}</div>
      <table>
        <thead><tr><th>Item</th><th class="num">Total</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="2" class="muted">Nenhum item lançado.</td></tr>`}</tbody>
      </table>
      <div class="line"></div>
      <div class="total"><span>Subtotal</span><span>${escapeHtml(money(sub))}</span></div>
      ${fee > 0 ? `<div class="total"><span>Taxa de serviço (${escapeHtml(String(serviceFeePct))}%)</span><span>${escapeHtml(money(fee))}</span></div>` : ""}
      <div class="total strong"><span>Total${fee > 0 ? " com taxa" : ""}</span><span>${escapeHtml(money(total))}</span></div>
      <div class="legal">Pré-conta sem valor fiscal. O total final é confirmado no caixa.</div>`;
    void printHtmlDocument("Pré-conta", body, onNotify);
  }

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
              onClick={() => selectTable(t)}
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
                  <h3>{selected.label} · {money(totalWithFee)}</h3>
                  <p>
                    {selected.customer_name ? `Cliente: ${selected.customer_name}` : "Mesa pronta para atendimento"}
                    {feeLabel(serviceFeePct)}
                  </p>
                </div>
                <div className="actions-cell">
                  {selected.items.length > 0 && (
                    <>
                      <button type="button" className="secondary sm" onClick={() => printKitchenSlip(selected)} title="Imprimir comanda de cozinha">
                        <Printer size={14} /> Cozinha
                      </button>
                      <button type="button" className="secondary sm" onClick={() => printPreBill(selected)} title="Imprimir pré-conta">
                        <Receipt size={14} /> Pré-conta
                      </button>
                      <button type="button" className="primary" disabled={busy} onClick={requestSendToPos}>
                        <ShoppingCart size={15} /> Fechar no Caixa
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="form-grid" style={{ marginBottom: 14 }}>
                <label>Cliente / Comanda
                  <input value={customerName} onChange={(e) => setCustomerName(sanitizeText(e.target.value, 80))} placeholder="Ex.: Família Silva / Comanda 14" />
                </label>
                <label>Atendente / Garçom
                  <input value={waiterName} onChange={(e) => setWaiterName(sanitizeText(e.target.value, 80))} placeholder="Ex.: João" />
                </label>
              </div>
              <div className="actions-cell" style={{ marginBottom: 16, flexWrap: "wrap" }}>
                <button type="button" className="secondary" disabled={busy} onClick={handleSaveOccupancy}>Salvar ocupação</button>
                <button type="button" className="secondary" disabled={busy} onClick={async () => {
                  try {
                    setTables(await window.smkon.setTableStatus(selected.id, "bill_requested"));
                    onNotify(`Conta solicitada para ${selected.label}.`);
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : "Erro ao pedir conta.");
                  }
                }}>Pedir conta</button>
                <button type="button" className="secondary" disabled={busy || selected.items.length === 0 || tables.length < 2} onClick={openMoveModal}>
                  <ArrowRightLeft size={14} /> Transferir / Juntar
                </button>
                <button type="button" className="table-action" disabled={busy} onClick={requestRelease}>Liberar mesa</button>
              </div>

              {selected.items.length > 0 && (
                <div style={{ marginBottom: 14, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 10 }}>
                  <div className="total-line"><span>Subtotal</span><b className="tnum">{money(subtotal)}</b></div>
                  {serviceFeePct > 0 && (
                    <div className="total-line"><span>Taxa de serviço ({serviceFeePct}%)</span><b className="tnum">{money(serviceFee)}</b></div>
                  )}
                  <div className="total-line"><span>Total{serviceFeePct > 0 ? " com taxa" : ""}</span><b className="tnum">{money(totalWithFee)}</b></div>
                </div>
              )}

              <form onSubmit={handleAddItem} style={{ marginBottom: 14 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
                  <Search size={15} />
                  <input
                    value={productQuery}
                    onChange={(e) => setProductQuery(sanitizeSearchQuery(e.target.value))}
                    placeholder="Buscar produto por nome, SKU ou código de barras..."
                    style={{ flex: 1 }}
                  />
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 124, overflowY: "auto", marginBottom: 10 }}>
                  {filteredProducts.length === 0 ? (
                    <span className="muted">Nenhum produto encontrado.</span>
                  ) : filteredProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`cat-pill ${productId === p.id ? "active" : ""}`}
                      onClick={() => setProductId(p.id)}
                      title={`${p.name} · ${money(p.price)}`}
                    >
                      {p.name} · {money(p.price)}
                    </button>
                  ))}
                </div>
                <div className="universal-inline-form">
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <button type="button" className="icon-btn" aria-label="Diminuir quantidade" onClick={() => adjustQty(-1)}><Minus size={14} /></button>
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      aria-label="Quantidade"
                      style={{ maxWidth: 72, textAlign: "center" }}
                    />
                    <button type="button" className="icon-btn" aria-label="Aumentar quantidade" onClick={() => adjustQty(1)}><Plus size={14} /></button>
                  </div>
                  <input value={itemNotes} onChange={(e) => setItemNotes(sanitizeText(e.target.value, 160))} placeholder="Obs.: sem cebola, +bacon, gelo..." />
                  <button type="submit" className="primary" disabled={busy || !selectedProduct}>
                    <Plus size={15} /> Lançar
                  </button>
                </div>
              </form>

              <div className="table-wrap">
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
                        <td className="tnum">{formatQty(it.quantity)}</td>
                        <td>
                          <button
                            type="button"
                            className={`pill ${it.kitchen_status === "ready" || it.kitchen_status === "served" ? "pill-ok" : "pill-warn"}`}
                            onClick={async () => {
                              try {
                                setTables(await window.smkon.updateTableItemStatus(it.id, nextKitchenStatus[it.kitchen_status] || "served"));
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : "Erro ao atualizar status da cozinha.");
                              }
                            }}
                            title="Clique para avançar status na cozinha"
                          >
                            {kitchenLabel[it.kitchen_status] || it.kitchen_status}
                          </button>
                        </td>
                        <td className="right tnum strong">{money(it.unit_price * it.quantity)}</td>
                        <td className="right" style={{ whiteSpace: "nowrap" }}>
                          <button type="button" className="icon-btn" title="Editar item" aria-label={`Editar ${it.product_name}`} onClick={() => openItemEdit(it)}>
                            <Pencil size={14} />
                          </button>
                          <button type="button" className="icon-btn" title="Remover item" aria-label={`Remover ${it.product_name}`} onClick={() => requestRemoveItem(it.id, it.product_name)}>
                            <Trash2 size={14} />
                          </button>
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

      {editingItem && (
        <ModalBackdrop onClose={() => setEditingItem(null)}>
          <form className="modal small-modal" onSubmit={saveItemEdit}>
            <div className="modal-head">
              <div>
                <h2>Editar item da comanda</h2>
                <p>{editingItem.product_name} · O lançamento será refeito e o status de cozinha voltará para Pendente.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => setEditingItem(null)}><X size={18} /></button>
            </div>
            <label>Quantidade *
              <input autoFocus type="number" min="0.1" step="0.1" required value={editQty} onChange={(e) => setEditQty(e.target.value)} />
            </label>
            <label>Observação
              <input value={editNotes} onChange={(e) => setEditNotes(sanitizeText(e.target.value, 160))} placeholder="Ex.: sem cebola" />
            </label>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => setEditingItem(null)}>Cancelar</button>
              <button type="submit" className="primary" disabled={busy}>Salvar item</button>
            </div>
          </form>
        </ModalBackdrop>
      )}

      {showMove && selected && (
        <ModalBackdrop onClose={() => setShowMove(false)}>
          <form className="modal small-modal" onSubmit={(e) => { e.preventDefault(); void executeMove(); }}>
            <div className="modal-head">
              <div>
                <h2>Transferir / Juntar comanda</h2>
                <p>Origem: <strong>{selected.label}</strong> ({selected.items.length} item(ns)).</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => setShowMove(false)}><X size={18} /></button>
            </div>
            <label>Mesa de destino *
              <select required value={moveTargetId} onChange={(e) => setMoveTargetId(e.target.value)}>
                <option value="">Selecione...</option>
                {tables.filter((t) => t.id !== selected.id).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} — {t.status === "free" ? "Livre" : `Ocupada (${t.items.length} itens)`}
                  </option>
                ))}
              </select>
            </label>
            <label>Ação
              <select value={moveMode} onChange={(e) => setMoveMode(e.target.value as "transfer" | "merge")}>
                <option value="transfer">Transferir comanda para mesa livre</option>
                <option value="merge">Juntar com outra comanda (mesa destino pode estar ocupada)</option>
              </select>
            </label>
            <p className="muted">Todos os itens serão recriados no destino (status de cozinha reiniciado) e a mesa de origem será liberada.</p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => setShowMove(false)}>Cancelar</button>
              <button type="submit" className="primary" disabled={busy || !moveTargetId}>Confirmar</button>
            </div>
          </form>
        </ModalBackdrop>
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </section>
  );
}

function feeLabel(pct: number): string {
  return pct > 0 ? ` · Taxa de serviço configurada: ${pct}%` : "";
}


/* =========================================================================
   2. ORDENS DE SERVIÇO (Assistência Técnica / Oficina / Salão / Pet Shop)
   ========================================================================= */
type ServiceItemRow = { name: string; quantity: string; unitPrice: string; productId?: string };

function parseServiceItems(json: string | null | undefined): ServiceItemRow[] {
  try {
    const parsed = JSON.parse(json || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it) => it && typeof it === "object" && String(it.name || "").trim())
      .map((it) => ({
        name: String(it.name).trim(),
        quantity: String(Number(it.quantity) || 1),
        unitPrice: String(Number(it.unitPrice) || 0),
        productId: typeof it.productId === "string" && it.productId ? it.productId : undefined
      }));
  } catch {
    return [];
  }
}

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
  const [saving, setSaving] = useState(false);
  const [billingId, setBillingId] = useState<string | null>(null);
  const billingLock = useRef<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [form, setForm] = useState({
    customerId: "", customerName: "", customerPhone: "", deviceLabel: "", serialImei: "",
    reportedIssue: "", technicalNotes: "", laborAmount: "0",
    items: [] as ServiceItemRow[],
    discountAmount: "0", warrantyDays: "90", status: "open" as ServiceOrderRecord["status"], technicianName: ""
  });

  async function load() {
    try {
      setOrders(await window.smkon.listServiceOrders(statusFilter));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar ordens de serviço.");
    }
  }
  useEffect(() => { void load(); }, [statusFilter]);

  const partsTotal = useMemo(
    () => roundMoney(form.items.reduce((sum, it) => {
      const q = parseNumberInput(it.quantity) || 0;
      const p = parseNumberInput(it.unitPrice) || 0;
      return sum + Math.max(0, q) * Math.max(0, p);
    }, 0)),
    [form.items]
  );

  function openNew() {
    setEditing(null);
    setForm({
      customerId: "", customerName: "", customerPhone: "", deviceLabel: "", serialImei: "",
      reportedIssue: "", technicalNotes: "", laborAmount: "0",
      items: [],
      discountAmount: "0", warrantyDays: "90", status: "open", technicianName: ""
    });
    setShowForm(true);
  }

  function openEdit(os: ServiceOrderRecord) {
    let items = parseServiceItems(os.items_json);
    if (items.length === 0 && Number(os.parts_amount || 0) > 0) {
      items = [{ name: "Peças / Insumos aplicados", quantity: "1", unitPrice: String(os.parts_amount) }];
    }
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
      items,
      discountAmount: String(os.discount_amount || 0),
      warrantyDays: String(os.warranty_days ?? 90),
      status: os.status,
      technicianName: os.technician_name || ""
    });
    setShowForm(true);
  }

  function updateItemRow(index: number, patch: Partial<ServiceItemRow>) {
    setForm((prev) => ({ ...prev, items: prev.items.map((it, i) => i === index ? { ...it, ...patch } : it) }));
  }

  function addItemRow() {
    setForm((prev) => ({ ...prev, items: [...prev.items, { name: "", quantity: "1", unitPrice: "0" }] }));
  }

  function removeItemRow(index: number) {
    setForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const customerName = sanitizeText(form.customerName, 120);
    const deviceLabel = sanitizeText(form.deviceLabel, 120);
    const reportedIssue = sanitizeText(form.reportedIssue, 300);
    if (!customerName || !deviceLabel || !reportedIssue) {
      onNotify("Informe cliente, equipamento/serviço e defeito/solicitação.");
      return;
    }
    const items = form.items
      .map((it) => {
        const quantity = roundQty(parseNumberInput(it.quantity) || 0);
        const unitPrice = roundMoney(parseNumberInput(it.unitPrice) || 0);
        return { ...(it.productId ? { productId: it.productId } : {}), name: sanitizeText(it.name, 120), quantity, unitPrice };
      })
      .filter((it) => it.name && it.quantity > 0 && it.unitPrice >= 0);
    setSaving(true);
    try {
      await window.smkon.saveServiceOrder({
        id: editing?.id,
        customerId: form.customerId || undefined,
        customerName,
        customerPhone: sanitizeText(form.customerPhone, 30),
        deviceLabel,
        serialImei: sanitizeText(form.serialImei, 60),
        reportedIssue,
        technicalNotes: sanitizeText(form.technicalNotes, 400),
        items,
        laborAmount: roundMoney(parseNumberInput(form.laborAmount) || 0),
        discountAmount: roundMoney(parseNumberInput(form.discountAmount) || 0),
        warrantyDays: Math.max(0, Math.floor(Number(form.warrantyDays) || 0)),
        status: form.status,
        technicianName: sanitizeText(form.technicianName, 80)
      });
      setShowForm(false);
      await load();
      onNotify(editing ? `OS #${editing.number} atualizada.` : "Ordem de Serviço aberta com sucesso.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar OS.");
    } finally {
      setSaving(false);
    }
  }

  function requestCancelOrder(os: ServiceOrderRecord) {
    setConfirmState({
      title: `Cancelar OS #${os.number}?`,
      message: `A OS de ${os.customer_name} (${os.device_label}) será marcada como cancelada e não poderá ser faturada.`,
      confirmLabel: "Cancelar OS",
      onConfirm: () => {
        void (async () => {
          try {
            await window.smkon.saveServiceOrder({ id: os.id, status: "cancelled" });
            await load();
            onNotify(`OS #${os.number} cancelada.`);
          } catch (err) {
            onNotify(err instanceof Error ? err.message : "Erro ao cancelar OS.");
          }
        })();
      }
    });
  }

  function requestBillOrder(os: ServiceOrderRecord) {
    if (billingLock.current === os.id) return;
    billingLock.current = os.id;
    setBillingId(os.id);
    onBillServiceOrder(os);
    onNotify(`OS #${os.number} enviada ao caixa para faturamento.`);
  }

  function printOrder(os: ServiceOrderRecord) {
    const items = parseServiceItems(os.items_json);
    if (items.length === 0 && Number(os.parts_amount || 0) > 0) {
      items.push({ name: "Peças / Insumos aplicados", quantity: "1", unitPrice: String(os.parts_amount) });
    }
    const rows = items.map((it) => {
      const q = parseNumberInput(it.quantity) || 0;
      const p = parseNumberInput(it.unitPrice) || 0;
      return `<tr><td>${escapeHtml(formatQty(q))}× ${escapeHtml(it.name)}</td><td class="num">${escapeHtml(money(q * p))}</td></tr>`;
    }).join("");
    const body = `
      <h1>Ordem de Serviço #${escapeHtml(os.number)}</h1>
      <div class="field muted">Aberta em ${escapeHtml(formatDateBr(os.created_at))}</div>
      <div class="line"></div>
      <div class="field"><b>Cliente:</b> ${escapeHtml(os.customer_name)}</div>
      ${os.customer_phone ? `<div class="field"><b>Telefone:</b> ${escapeHtml(os.customer_phone)}</div>` : ""}
      <div class="field"><b>Equipamento/Serviço:</b> ${escapeHtml(os.device_label)}</div>
      ${os.serial_imei ? `<div class="field"><b>Serial/IMEI/Placa:</b> ${escapeHtml(os.serial_imei)}</div>` : ""}
      <div class="field"><b>Defeito/Solicitação:</b> ${escapeHtml(os.reported_issue)}</div>
      ${os.technical_notes ? `<div class="field"><b>Diagnóstico técnico:</b> ${escapeHtml(os.technical_notes)}</div>` : ""}
      ${os.technician_name ? `<div class="field"><b>Técnico:</b> ${escapeHtml(os.technician_name)}</div>` : ""}
      <div class="field"><b>Status:</b> ${escapeHtml(statusLabels[os.status] || os.status)}</div>
      <table>
        <thead><tr><th>Peças / Itens</th><th class="num">Total</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="2" class="muted">Sem peças/itens lançados.</td></tr>`}</tbody>
      </table>
      <div class="line"></div>
      <div class="total"><span>Mão de obra</span><span>${escapeHtml(money(os.labor_amount))}</span></div>
      <div class="total"><span>Peças / Insumos</span><span>${escapeHtml(money(os.parts_amount))}</span></div>
      ${os.discount_amount > 0 ? `<div class="total"><span>Desconto</span><span>-${escapeHtml(money(os.discount_amount))}</span></div>` : ""}
      <div class="total strong"><span>Total</span><span>${escapeHtml(money(os.total_amount))}</span></div>
      ${os.warranty_days > 0 ? `<div class="field"><b>Garantia:</b> ${escapeHtml(os.warranty_days)} dias</div>` : ""}
      <div class="field muted">Declaro ciência do defeito relatado e das condições de atendimento.</div>
      <div class="signature">Assinatura do cliente</div>
      <div class="legal">Comprovante de entrada / OS — não é documento fiscal.</div>`;
    void printHtmlDocument(`OS ${os.number}`, body, onNotify);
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
        {(["all", "open", "in_progress", "waiting_parts", "ready", "delivered", "cancelled"] as const).map((st) => (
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
                  <td><span className={`pill ${statusBadgeClass(os.status)}`}>{statusLabels[os.status] || os.status}</span></td>
                  <td className="right strong tnum">{money(os.total_amount)}</td>
                  <td className="actions-cell">
                    <button type="button" className="secondary sm" onClick={() => openEdit(os)}>Editar</button>
                    <button type="button" className="secondary sm" onClick={() => printOrder(os)} title="Imprimir comprovante / OS">
                      <Printer size={13} /> Imprimir
                    </button>
                    {os.status !== "delivered" && os.status !== "cancelled" && os.total_amount > 0 && (
                      <button type="button" className="primary sm" disabled={billingId === os.id} onClick={() => requestBillOrder(os)}>
                        <ShoppingCart size={13} /> {billingId === os.id ? "Enviando..." : "Faturar"}
                      </button>
                    )}
                    {os.status !== "delivered" && os.status !== "cancelled" && (
                      <button type="button" className="table-action" onClick={() => requestCancelOrder(os)}>Cancelar</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <ModalBackdrop onClose={() => setShowForm(false)}>
          <form className="modal business-modal" onSubmit={handleSave}>
            <div className="modal-head">
              <div><h2>{editing ? `Editar OS #${editing.number}` : "Nova Ordem de Serviço"}</h2><p>Registre cliente, item atendido, diagnóstico, peças, mão de obra e garantia.</p></div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => setShowForm(false)}><X size={18} /></button>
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
                <input required value={form.customerName} onChange={(e) => setForm({ ...form, customerName: sanitizeText(e.target.value, 120) })} placeholder="Nome completo" />
              </label>
              <label>Telefone / WhatsApp
                <input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: sanitizeText(e.target.value, 30) })} placeholder="(11) 99999-9999" />
              </label>
              <label>Equipamento / Veículo / Pet / Serviço *
                <input required value={form.deviceLabel} onChange={(e) => setForm({ ...form, deviceLabel: sanitizeText(e.target.value, 120) })} placeholder="Ex.: iPhone 13 Pro / Honda Civic / Banho & Tosa" />
              </label>
              <label>Serial / IMEI / Placa
                <input value={form.serialImei} onChange={(e) => setForm({ ...form, serialImei: sanitizeText(e.target.value, 60) })} placeholder="Opcional" />
              </label>
              <label>Técnico / Responsável
                <input value={form.technicianName} onChange={(e) => setForm({ ...form, technicianName: sanitizeText(e.target.value, 80) })} placeholder="Responsável" />
              </label>
              <label className="full-field">Defeito relatado / Solicitação *
                <input required value={form.reportedIssue} onChange={(e) => setForm({ ...form, reportedIssue: sanitizeText(e.target.value, 300) })} placeholder="Descreva o problema ou serviço solicitado" />
              </label>
              <label className="full-field">Diagnóstico / Laudo técnico
                <input value={form.technicalNotes} onChange={(e) => setForm({ ...form, technicalNotes: sanitizeText(e.target.value, 400) })} placeholder="Observações técnicas" />
              </label>
              <label>Mão de obra (R$)
                <input type="number" min="0" step="0.01" value={form.laborAmount} onChange={(e) => setForm({ ...form, laborAmount: e.target.value })} />
              </label>
              <label>Desconto (R$)
                <input type="number" min="0" step="0.01" value={form.discountAmount} onChange={(e) => setForm({ ...form, discountAmount: e.target.value })} />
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

            <div style={{ marginTop: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <strong>Peças / Itens aplicados</strong>
                <button type="button" className="secondary sm" onClick={addItemRow}><Plus size={13} /> Adicionar item</button>
              </div>
              {form.items.length === 0 ? (
                <p className="muted" style={{ margin: "0 0 8px" }}>Nenhuma peça lançada. O valor de peças será R$ 0,00.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Descrição</th><th style={{ width: 90 }}>Qtd.</th><th style={{ width: 120 }}>Unitário (R$)</th><th className="right">Total</th><th></th></tr></thead>
                    <tbody>
                      {form.items.map((it, idx) => {
                        const lineTotal = Math.max(0, parseNumberInput(it.quantity) || 0) * Math.max(0, parseNumberInput(it.unitPrice) || 0);
                        return (
                          <tr key={idx}>
                            <td><input required value={it.name} onChange={(e) => updateItemRow(idx, { name: sanitizeText(e.target.value, 120) })} placeholder="Ex.: Tela OLED / Bateria" /></td>
                            <td><input type="number" min="0.01" step="0.01" value={it.quantity} onChange={(e) => updateItemRow(idx, { quantity: e.target.value })} /></td>
                            <td><input type="number" min="0" step="0.01" value={it.unitPrice} onChange={(e) => updateItemRow(idx, { unitPrice: e.target.value })} /></td>
                            <td className="right tnum">{money(lineTotal)}</td>
                            <td className="right"><button type="button" className="icon-btn" aria-label="Remover item" onClick={() => removeItemRow(idx)}><Trash2 size={14} /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="total-line"><span>Total de peças/itens</span><b className="tnum">{money(partsTotal)}</b></div>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => setShowForm(false)}>Cancelar</button>
              <button type="submit" className="primary" disabled={saving}>{saving ? "Salvando..." : "Salvar OS"}</button>
            </div>
          </form>
        </ModalBackdrop>
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </section>
  );
}


/* =========================================================================
   3. CONTAS A RECEBER / FIADO / CREDIÁRIO PRÓPRIO
   ========================================================================= */
type ReceivablePaymentRow = {
  id: string;
  amount: number;
  method: string;
  payment_date: string;
  notes: string | null;
  operator_name: string | null;
  created_at: string;
};

export function ReceivablesFiadoView({
  customers,
  onNotify
}: {
  customers: Customer[];
  onNotify: (msg: string) => void;
}) {
  const [list, setList] = useState<CustomerReceivable[]>([]);
  const [allReceivables, setAllReceivables] = useState<CustomerReceivable[]>([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({ customerId: "", description: "", dueDate: todayIso(30), totalAmount: "" });
  const [payTarget, setPayTarget] = useState<CustomerReceivable | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("PIX");
  const [payDate, setPayDate] = useState(todayIso());
  const [payNotes, setPayNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [paymentsByReceivable, setPaymentsByReceivable] = useState<Record<string, ReceivablePaymentRow[]>>({});
  const [historyLoading, setHistoryLoading] = useState<string | null>(null);

  async function loadPayments(receivableId: string) {
    setHistoryLoading(receivableId);
    try {
      const rows = await window.smkon.listReceivablePayments(receivableId);
      setPaymentsByReceivable((prev) => ({ ...prev, [receivableId]: rows }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar histórico de pagamentos.");
    } finally {
      setHistoryLoading((cur) => cur === receivableId ? null : cur);
    }
  }

  async function load() {
    try {
      const apiFilter = filter === "overdue" ? "all" : filter;
      const [filtered, all] = await Promise.all([
        window.smkon.listReceivables(apiFilter),
        window.smkon.listReceivables("all")
      ]);
      setList(filtered);
      setAllReceivables(all);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Erro ao carregar crediário.");
    }
  }
  useEffect(() => { void load(); }, [filter]);

  const today = todayIso();
  const totalOpen = allReceivables.filter((r) => r.status === "open" || r.status === "partial").reduce((s, r) => s + r.balance, 0);
  const totalReceived = allReceivables.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0);
  const overdueAll = allReceivables.filter((r) => (r.status === "open" || r.status === "partial") && r.due_date < today);
  const overdueTotal = overdueAll.reduce((s, r) => s + r.balance, 0);

  const filteredList = useMemo(() => {
    const q = sanitizeSearchQuery(search).trim().toLowerCase();
    return list
      .filter((r) => filter !== "overdue" || ((r.status === "open" || r.status === "partial") && r.due_date < today))
      .filter((r) => !q || r.customer_name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || (r.customer_phone || "").includes(q));
  }, [list, filter, search, today]);

  const creditUsage = useMemo(() => {
    return customers
      .filter((c) => Number(c.credit_limit || 0) > 0)
      .map((c) => {
        const open = allReceivables
          .filter((r) => r.customer_id === c.id && (r.status === "open" || r.status === "partial"))
          .reduce((s, r) => s + r.balance, 0);
        const limit = roundMoney(Number(c.credit_limit || 0));
        return {
          customer: c,
          open: roundMoney(open),
          limit,
          pct: limit > 0 ? Math.round((open / limit) * 100) : 0
        };
      })
      .sort((a, b) => b.pct - a.pct);
  }, [customers, allReceivables]);

  async function createManual(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const description = sanitizeText(newForm.description, 180);
    const amount = roundMoney(parseNumberInput(newForm.totalAmount));
    if (!newForm.customerId || !description || !Number.isFinite(amount) || amount <= 0) {
      onNotify("Informe cliente, descrição e valor maior que zero.");
      return;
    }
    setSaving(true);
    try {
      await window.smkon.createReceivable({
        customerId: newForm.customerId,
        description,
        dueDate: newForm.dueDate,
        totalAmount: amount
      });
      setShowNew(false);
      setNewForm({ customerId: "", description: "", dueDate: todayIso(30), totalAmount: "" });
      await load();
      onNotify("Lançamento de crediário criado.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao lançar crediário.");
    } finally {
      setSaving(false);
    }
  }

  function openReceive(r: CustomerReceivable) {
    setPayTarget(r);
    setPayAmount(roundMoney(r.balance).toFixed(2));
    setPayMethod("PIX");
    setPayDate(todayIso());
    setPayNotes("");
  }

  async function submitReceive(e: FormEvent) {
    e.preventDefault();
    if (!payTarget || saving) return;
    const amount = roundMoney(parseNumberInput(payAmount));
    if (!Number.isFinite(amount) || amount <= 0) {
      onNotify("Informe um valor recebido maior que zero.");
      return;
    }
    if (amount > roundMoney(payTarget.balance) + 0.001) {
      onNotify(`Valor maior que o saldo devedor (${money(payTarget.balance)}).`);
      return;
    }
    setSaving(true);
    try {
      const notes = sanitizeText(payNotes, 180);
      const res = await window.smkon.receiveReceivablePayment({
        receivableId: payTarget.id,
        amount,
        method: payMethod,
        paymentDate: payDate,
        notes: notes || undefined
      });
      const target = payTarget;
      setPayTarget(null);
      setPaymentsByReceivable((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      await load();
      if (expandedId === target.id) await loadPayments(target.id);
      printPaymentReceipt(target, { amount, method: payMethod, paymentDate: payDate, notes, balanceAfter: res.balance });
      onNotify(res.status === "paid" ? "Título quitado com sucesso!" : `Recebimento parcial salvo. Saldo restante: ${money(res.balance)}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao registrar recebimento.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleHistory(r: CustomerReceivable) {
    if (expandedId === r.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(r.id);
    if (!paymentsByReceivable[r.id]) await loadPayments(r.id);
  }

  function printPaymentReceipt(
    r: CustomerReceivable,
    data: { amount: number; method: string; paymentDate: string; notes?: string | null; balanceAfter?: number }
  ) {
    const body = `
      <h1>Recibo de pagamento</h1>
      <div class="field muted">Emitido em ${escapeHtml(new Date().toLocaleString("pt-BR"))}</div>
      <div class="line"></div>
      <div class="field"><b>Cliente:</b> ${escapeHtml(r.customer_name)}</div>
      ${r.customer_phone ? `<div class="field"><b>Telefone:</b> ${escapeHtml(r.customer_phone)}</div>` : ""}
      <div class="field"><b>Título:</b> ${escapeHtml(r.description)}</div>
      <div class="field"><b>Vencimento:</b> ${escapeHtml(formatDateBr(r.due_date))}</div>
      <div class="field"><b>Data do pagamento:</b> ${escapeHtml(formatDateBr(data.paymentDate))}</div>
      <div class="field"><b>Forma:</b> ${escapeHtml(data.method)}</div>
      ${data.notes ? `<div class="field"><b>Observação:</b> ${escapeHtml(data.notes)}</div>` : ""}
      <div class="line"></div>
      <div class="total"><span>Valor do título</span><span>${escapeHtml(money(r.total_amount))}</span></div>
      <div class="total strong"><span>Valor recebido</span><span>${escapeHtml(money(data.amount))}</span></div>
      <div class="total"><span>${data.balanceAfter !== undefined ? "Saldo restante" : "Saldo atual do título"}</span><span>${escapeHtml(money(data.balanceAfter !== undefined ? data.balanceAfter : r.balance))}</span></div>
      ${data.balanceAfter !== undefined && data.balanceAfter <= 0 ? `<div class="field strong">Título quitado.</div>` : ""}
      <div class="signature">Assinatura do recebedor</div>
      <div class="legal">Recibo de crediário próprio — não é documento fiscal.</div>`;
    void printHtmlDocument("Recibo de pagamento", body, onNotify);
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Crediário & Contas a Receber (Fiado)</h2>
          <p>Vendas no crediário caem aqui automaticamente com controle de limite de crédito, vencimentos e baixas parciais.</p>
        </div>
        <div className="actions-cell">
          <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
          <button type="button" className="primary" onClick={() => setShowNew(true)}><Plus size={15} /> Novo título</button>
        </div>
      </div>

      <div className="stats">
        <div className="stat-card"><span>Total a receber</span><b className="tnum">{money(totalOpen)}</b><small>Títulos abertos e parciais</small></div>
        <div className="stat-card"><span>Em atraso</span><b className="tnum warning">{money(overdueTotal)}</b><small>{overdueAll.length} título(s) vencido(s)</small></div>
        <div className="stat-card"><span>Já recebido</span><b className="tnum">{money(totalReceived)}</b><small>Baixas acumuladas na carteira</small></div>
        <div className="stat-card"><span>Títulos listados</span><b className="tnum">{filteredList.length}</b><small>Busca e filtro atuais</small></div>
      </div>

      {creditUsage.length > 0 && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <h3 style={{ marginTop: 0, marginBottom: 10 }}>Uso do limite de crédito</h3>
          <div style={{ display: "grid", gap: 10 }}>
            {creditUsage.map((u) => (
              <div key={u.customer.id} style={{ display: "grid", gridTemplateColumns: "minmax(140px, 1.1fr) 1fr auto", gap: 12, alignItems: "center" }}>
                <div>
                  <strong>{u.customer.name}</strong>
                  <small className="muted" style={{ display: "block" }}>Em aberto {money(u.open)} · Limite {money(u.limit)}</small>
                </div>
                <div style={{ height: 8, background: "var(--line)", borderRadius: 999, overflow: "hidden" }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, u.pct))} aria-label={`Uso do limite de ${u.customer.name}`}>
                  <div style={{ width: `${Math.min(100, Math.max(0, u.pct))}%`, height: "100%", background: u.pct > 100 ? "#c0392b" : u.pct >= 80 ? "var(--warning)" : "var(--brand)" }} />
                </div>
                <span className={`pill ${u.pct > 100 ? "pill-warn" : "pill-neutral"}`}>{u.pct}%{u.pct > 100 ? " · Excedido" : ""}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="category-pills">
        {(["all", "open", "partial", "paid", "overdue"] as const).map((st) => (
          <button key={st} type="button" className={`cat-pill ${filter === st ? "active" : ""}`} onClick={() => setFilter(st)}>
            {st === "all" ? "Todos" : st === "open" ? "Abertos" : st === "partial" ? "Parciais" : st === "paid" ? "Quitados" : "Em atraso"}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <Search size={15} />
        <input
          value={search}
          onChange={(e) => setSearch(sanitizeSearchQuery(e.target.value))}
          placeholder="Buscar por cliente, telefone ou descrição..."
          style={{ flex: 1, maxWidth: 420 }}
        />
      </div>

      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>CLIENTE</th><th>DESCRIÇÃO</th><th>VENCIMENTO</th><th className="right">TOTAL</th><th className="right">PAGO</th><th className="right">SALDO</th><th>STATUS</th><th>AÇÕES</th></tr>
            </thead>
            <tbody>
              {filteredList.length === 0 ? (
                <tr><td colSpan={8} className="muted">Nenhum título a receber encontrado.</td></tr>
              ) : filteredList.map((r) => {
                const isOverdue = (r.status === "open" || r.status === "partial") && r.due_date < today;
                const expanded = expandedId === r.id;
                const payments = paymentsByReceivable[r.id] || [];
                return (
                  <Fragment key={r.id}>
                    <tr>
                      <td><strong>{r.customer_name}</strong>{r.customer_phone && <small>{r.customer_phone}</small>}</td>
                      <td>{r.description}</td>
                      <td className={isOverdue ? "warning strong" : ""}>{formatDateBr(r.due_date)}{isOverdue ? " (Vencido)" : ""}</td>
                      <td className="right tnum">{money(r.total_amount)}</td>
                      <td className="right tnum">{money(r.paid_amount)}</td>
                      <td className="right strong tnum">{money(r.balance)}</td>
                      <td><span className={`pill ${r.status === "paid" ? "pill-ok" : "pill-warn"}`}>{r.status === "paid" ? "Quitado" : r.status === "partial" ? "Parcial" : r.status === "cancelled" ? "Cancelado" : "Em aberto"}</span></td>
                      <td>
                        <div className="actions-cell" style={{ flexWrap: "wrap" }}>
                          {r.status !== "paid" && r.status !== "cancelled" && (
                            <button type="button" className="primary sm" onClick={() => openReceive(r)}>
                              <Wallet size={13} /> Receber
                            </button>
                          )}
                          <button type="button" className="secondary sm" onClick={() => void toggleHistory(r)}>
                            <History size={13} /> {expanded ? "Ocultar" : "Histórico"}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={8} style={{ background: "var(--surface-soft)" }}>
                          {historyLoading === r.id ? (
                            <span className="muted">Carregando histórico...</span>
                          ) : payments.length === 0 ? (
                            <span className="muted">Nenhum pagamento registrado para este título.</span>
                          ) : (
                            <table>
                              <thead>
                                <tr><th>DATA</th><th className="right">VALOR</th><th>FORMA</th><th>OBSERVAÇÃO</th><th>OPERADOR</th><th></th></tr>
                              </thead>
                              <tbody>
                                {payments.map((p) => (
                                  <tr key={p.id}>
                                    <td>{formatDateBr(p.payment_date)}</td>
                                    <td className="right tnum">{money(p.amount)}</td>
                                    <td>{p.method}</td>
                                    <td>{p.notes || "-"}</td>
                                    <td>{p.operator_name || "-"}</td>
                                    <td className="right">
                                      <button
                                        type="button"
                                        className="secondary sm"
                                        onClick={() => printPaymentReceipt(r, { amount: p.amount, method: p.method, paymentDate: p.payment_date, notes: p.notes })}
                                      >
                                        <Printer size={12} /> Recibo
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showNew && (
        <ModalBackdrop onClose={() => setShowNew(false)}>
          <form className="modal small-modal" onSubmit={createManual}>
            <div className="modal-head"><div><h2>Novo título a receber</h2><p>Cadastre um lançamento manual de crediário.</p></div><button type="button" className="icon-btn" aria-label="Fechar" onClick={() => setShowNew(false)}><X size={18} /></button></div>
            <label>Cliente *
              <select required value={newForm.customerId} onChange={(e) => setNewForm({ ...newForm, customerId: e.target.value })}>
                <option value="">Selecione...</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>Descrição *<input required value={newForm.description} onChange={(e) => setNewForm({ ...newForm, description: sanitizeText(e.target.value, 180) })} placeholder="Ex.: Compras da semana" /></label>
            <label>Vencimento *<input type="date" required value={newForm.dueDate} onChange={(e) => setNewForm({ ...newForm, dueDate: e.target.value })} /></label>
            <label>Valor (R$) *<input type="number" min="0.01" step="0.01" required value={newForm.totalAmount} onChange={(e) => setNewForm({ ...newForm, totalAmount: e.target.value })} /></label>
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowNew(false)}>Cancelar</button><button type="submit" className="primary" disabled={saving}>Salvar</button></div>
          </form>
        </ModalBackdrop>
      )}

      {payTarget && (
        <ModalBackdrop onClose={() => setPayTarget(null)}>
          <form className="modal small-modal" onSubmit={submitReceive}>
            <div className="modal-head"><div><h2>Receber de {payTarget.customer_name}</h2><p>Saldo atual: <strong>{money(payTarget.balance)}</strong> · Título: {payTarget.description}</p></div><button type="button" className="icon-btn" aria-label="Fechar" onClick={() => setPayTarget(null)}><X size={18} /></button></div>
            <label>Valor recebido (R$) *<input autoFocus type="number" min="0.01" max={payTarget.balance} step="0.01" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} /></label>
            <label>Data do recebimento *<input type="date" required max={todayIso(1)} value={payDate} onChange={(e) => setPayDate(e.target.value)} /></label>
            <label>Forma de pagamento
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                <option>PIX</option><option>Dinheiro</option><option>Débito</option><option>Crédito</option>
              </select>
            </label>
            <label>Observação
              <input value={payNotes} onChange={(e) => setPayNotes(sanitizeText(e.target.value, 180))} placeholder="Ex.: parcela combinada, pagamento parcial..." />
            </label>
            <p className="muted">Ao confirmar, o recibo será preparado para impressão.</p>
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setPayTarget(null)}>Cancelar</button><button type="submit" className="primary" disabled={saving}>{saving ? "Registrando..." : "Confirmar recebimento"}</button></div>
          </form>
        </ModalBackdrop>
      )}
    </section>
  );
}


/* =========================================================================
   4. ORÇAMENTOS / PRÉ-VENDAS
   ========================================================================= */
type QuoteItem = {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
};

type QuoteFormItem = {
  productId: string;
  productName: string;
  sku: string;
  quantity: string;
  unitPrice: string;
  discountAmount: number;
};

function parseQuoteItems(json: string | null | undefined): QuoteItem[] {
  try {
    const parsed = JSON.parse(json || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it) => it && typeof it === "object")
      .map((it: any) => ({
        productId: String(it.productId || it.product_id || ""),
        productName: String(it.productName || it.product_name || it.name || "Item").trim(),
        sku: String(it.sku || ""),
        quantity: Math.max(0, Number(it.quantity) || 0),
        unitPrice: Math.max(0, Number(it.unitPrice ?? it.unit_price ?? 0) || 0),
        discountAmount: Math.max(0, Number(it.discountAmount ?? it.discount_amount ?? 0) || 0)
      }))
      .filter((it: QuoteItem) => it.productName && it.quantity > 0);
  } catch {
    return [];
  }
}

function normalizeWhatsappPhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits.length >= 12 ? digits : `55${digits}`;
}

function quoteStatusLabel(status: string): string {
  switch (status) {
    case "open": return "Em aberto";
    case "approved": return "Aprovado";
    case "converted": return "Convertido";
    case "expired": return "Vencido";
    case "cancelled": return "Cancelado";
    default: return status;
  }
}

export function QuotesView({
  onConvertQuoteToPos,
  onNotify
}: {
  onConvertQuoteToPos: (quote: QuoteRecord) => void;
  onNotify: (msg: string) => void;
}) {
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<QuoteRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [catalogProductId, setCatalogProductId] = useState("");
  const [qForm, setQForm] = useState({
    customerId: "", customerName: "", customerPhone: "", validUntil: todayIso(7),
    discountAmount: "0", notes: "", items: [] as QuoteFormItem[]
  });

  async function load() {
    try {
      setQuotes(await window.smkon.listQuotes());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar orçamentos.");
    }
  }

  async function loadCatalog() {
    try {
      const [prods, custs] = await Promise.all([
        window.smkon.listProducts(),
        window.smkon.listCustomers()
      ]);
      setProducts(prods);
      setCustomers(custs);
      if (!catalogProductId && prods[0]) setCatalogProductId(prods[0].id);
    } catch {
      // Catálogo é opcional para listar/imprimir; o formulário avisa se não houver produtos.
    }
  }

  useEffect(() => {
    void load();
    void loadCatalog();
  }, []);

  const today = todayIso();

  function effectiveStatus(q: QuoteRecord): string {
    if ((q.status === "open" || q.status === "approved") && q.valid_until < today) return "expired";
    return q.status;
  }

  const filteredQuotes = useMemo(() => {
    const q = sanitizeSearchQuery(search).trim().toLowerCase();
    return quotes
      .filter((quote) => statusFilter === "all" || effectiveStatus(quote) === statusFilter)
      .filter((quote) => !q
        || String(quote.number).includes(q)
        || `#${quote.number}`.includes(q)
        || (quote.customer_name || "").toLowerCase().includes(q)
        || (quote.customer_phone || "").includes(q)
        || (quote.notes || "").toLowerCase().includes(q));
  }, [quotes, statusFilter, search, today]);

  const qSubtotal = roundMoney(qForm.items.reduce((sum, it) => {
    const gross = Math.max(0, parseNumberInput(it.quantity) || 0) * Math.max(0, parseNumberInput(it.unitPrice) || 0);
    return sum + Math.max(0, gross - Math.max(0, it.discountAmount || 0));
  }, 0));
  const qDiscount = Math.min(qSubtotal, Math.max(0, roundMoney(parseNumberInput(qForm.discountAmount) || 0)));
  const qTotal = roundMoney(qSubtotal - qDiscount);

  function shareWhatsapp(q: QuoteRecord) {
    const items = parseQuoteItems(q.items_json);
    const lines = [
      `*Orçamento #${q.number}*`,
      `Cliente: ${q.customer_name || "Avulso"}`,
      `Validade: ${formatDateBr(q.valid_until)}`,
      "",
      ...items.map((it) => `• ${formatQty(it.quantity)}× ${it.productName} — ${money(Math.max(0, it.unitPrice * it.quantity - it.discountAmount))}`),
      "",
      q.discount_amount > 0 ? `Desconto: -${money(q.discount_amount)}` : "",
      `*Total: ${money(q.total)}*`,
      q.notes ? `Obs.: ${q.notes}` : ""
    ].filter(Boolean).join("\n");
    const normalizedPhone = normalizeWhatsappPhone(q.customer_phone || "");
    const url = normalizedPhone
      ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(lines)}`
      : `https://wa.me/?text=${encodeURIComponent(lines)}`;
    if (window.smkon?.openExternal) {
      window.smkon.openExternal(url).catch((err) => onNotify(err instanceof Error ? err.message : "Erro ao abrir WhatsApp."));
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  function buildQuoteBody(q: QuoteRecord): string {
    const items = parseQuoteItems(q.items_json);
    const rows = items.map((it) => `
      <tr>
        <td>${escapeHtml(it.productName)}${it.sku ? `<div class="muted">SKU: ${escapeHtml(it.sku)}</div>` : ""}</td>
        <td class="num">${escapeHtml(formatQty(it.quantity))}</td>
        <td class="num">${escapeHtml(money(it.unitPrice))}</td>
        <td class="num">${escapeHtml(money(Math.max(0, it.unitPrice * it.quantity - it.discountAmount)))}</td>
      </tr>`).join("");
    return `
      <h1>Orçamento #${escapeHtml(q.number)}</h1>
      <div class="muted">Emitido em ${escapeHtml(formatDateBr(q.created_at))} · Validade: ${escapeHtml(formatDateBr(q.valid_until))}</div>
      <div class="line"></div>
      <div><b>Cliente:</b> ${escapeHtml(q.customer_name || "Cliente avulso")}${q.customer_phone ? ` · ${escapeHtml(q.customer_phone)}` : ""}</div>
      <table>
        <thead><tr><th>Produto</th><th class="num">Qtd.</th><th class="num">Unitário</th><th class="num">Total</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="4" class="muted">Nenhum item.</td></tr>`}</tbody>
      </table>
      <div class="total"><span>Subtotal</span><span>${escapeHtml(money(q.subtotal))}</span></div>
      ${q.discount_amount > 0 ? `<div class="total"><span>Desconto</span><span>-${escapeHtml(money(q.discount_amount))}</span></div>` : ""}
      <div class="total strong"><span>Total</span><span>${escapeHtml(money(q.total))}</span></div>
      ${q.notes ? `<div class="line"></div><div><b>Observações:</b> ${escapeHtml(q.notes)}</div>` : ""}
      <div class="line"></div>
      <div class="signature">Aceite do cliente</div>
      <div class="legal">Orçamento sujeito à disponibilidade de estoque e à validade indicada. Não é documento fiscal.</div>`;
  }

  function printQuote(q: QuoteRecord) {
    void printHtmlDocument(`Orçamento ${q.number}`, buildQuoteBody(q), onNotify, { css: A4_CSS, pageWidthMm: 210, pageHeightMm: 297 });
  }

  function exportQuotePdf(q: QuoteRecord) {
    void exportPdfDocument(`Orçamento ${q.number}`, buildQuoteBody(q), `orcamento-${q.number}.pdf`, onNotify);
  }

  function openNewQuote() {
    setEditing(null);
    setQForm({
      customerId: "", customerName: "", customerPhone: "", validUntil: todayIso(7),
      discountAmount: "0", notes: "", items: []
    });
    if (!catalogProductId && products[0]) setCatalogProductId(products[0].id);
    setShowForm(true);
  }

  function openEditQuote(q: QuoteRecord) {
    setEditing(q);
    setQForm({
      customerId: q.customer_id || "",
      customerName: q.customer_name || "",
      customerPhone: q.customer_phone || "",
      validUntil: q.valid_until,
      discountAmount: String(q.discount_amount || 0),
      notes: q.notes || "",
      items: parseQuoteItems(q.items_json).map((it) => ({
        productId: it.productId,
        productName: it.productName,
        sku: it.sku,
        quantity: String(it.quantity),
        unitPrice: String(it.unitPrice),
        discountAmount: it.discountAmount
      }))
    });
    if (!catalogProductId && products[0]) setCatalogProductId(products[0].id);
    setShowForm(true);
  }

  function addCatalogItem() {
    const prod = products.find((p) => p.id === catalogProductId);
    if (!prod) {
      onNotify("Selecione um produto do catálogo.");
      return;
    }
    setQForm((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku || "",
          quantity: "1",
          unitPrice: String(prod.price ?? 0),
          discountAmount: 0
        }
      ]
    }));
  }

  function updateQuoteItem(index: number, patch: Partial<QuoteFormItem>) {
    setQForm((prev) => ({ ...prev, items: prev.items.map((it, i) => i === index ? { ...it, ...patch } : it) }));
  }

  function removeQuoteItem(index: number) {
    setQForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  }

  async function saveQuoteForm(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const items = qForm.items
      .map((it) => ({
        productId: it.productId || "",
        productName: sanitizeText(it.productName, 120),
        sku: sanitizeText(it.sku, 40),
        quantity: roundQty(parseNumberInput(it.quantity) || 0),
        unitPrice: roundMoney(parseNumberInput(it.unitPrice) || 0),
        discountAmount: roundMoney(it.discountAmount || 0)
      }))
      .filter((it) => it.productName && it.quantity > 0);
    if (items.length === 0) {
      onNotify("Adicione pelo menos um item ao orçamento.");
      return;
    }
    setSaving(true);
    try {
      const saved = await window.smkon.saveQuote({
        id: editing?.id,
        customerId: qForm.customerId || undefined,
        customerName: sanitizeText(qForm.customerName, 120) || "Cliente avulso",
        customerPhone: sanitizeText(qForm.customerPhone, 30),
        items,
        discountAmount: qDiscount,
        validUntil: qForm.validUntil,
        notes: sanitizeText(qForm.notes, 300)
      });
      if (editing && editing.status === "expired" && qForm.validUntil >= todayIso()) {
        await window.smkon.updateQuoteStatus(saved.id, "open");
      }
      setShowForm(false);
      await load();
      onNotify(editing ? `Orçamento #${editing.number} atualizado.` : `Orçamento #${saved.number} criado.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar orçamento.");
    } finally {
      setSaving(false);
    }
  }

  async function requestConvert(q: QuoteRecord) {
    const items = parseQuoteItems(q.items_json);
    if (items.length === 0) {
      onNotify("Orçamento sem itens para converter.");
      return;
    }
    try {
      const freshProducts = await window.smkon.listProducts();
      for (const it of items) {
        if (!it.productId) continue;
        const prod = freshProducts.find((p) => p.id === it.productId);
        if (!prod) {
          onNotify(`Produto "${it.productName}" não encontrado no catálogo. Atualize o orçamento antes de converter.`);
          return;
        }
        if (prod.item_type === "service" || prod.item_type === "kit") continue;
        const available = Number(prod.stock) || 0;
        if (available + 0.0001 < it.quantity) {
          onNotify(`Estoque insuficiente para ${it.productName}: disponível ${formatQty(available)}, solicitado ${formatQty(it.quantity)}.`);
          return;
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao validar estoque do orçamento.");
      return;
    }
    setConfirmState({
      title: `Levar orçamento #${q.number} ao caixa?`,
      message: `Os ${items.length} item(ns) serão carregados no PDV. O carrinho atual será substituído.`,
      confirmLabel: "Levar ao Caixa",
      danger: false,
      onConfirm: () => {
        onConvertQuoteToPos(q);
        onNotify(`Orçamento #${q.number} enviado ao caixa.`);
      }
    });
  }

  function requestCancelQuote(q: QuoteRecord) {
    setConfirmState({
      title: `Cancelar orçamento #${q.number}?`,
      message: `O orçamento de ${q.customer_name || "cliente avulso"} (${money(q.total)}) será marcado como cancelado.`,
      confirmLabel: "Cancelar orçamento",
      onConfirm: () => {
        void (async () => {
          try {
            await window.smkon.updateQuoteStatus(q.id, "cancelled");
            await load();
            onNotify(`Orçamento #${q.number} cancelado.`);
          } catch (err) {
            onNotify(err instanceof Error ? err.message : "Erro ao cancelar orçamento.");
          }
        })();
      }
    });
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>Orçamentos & Pré-Vendas</h2>
          <p>Gere orçamentos diretamente a partir do carrinho na Frente de Caixa, compartilhe no WhatsApp e converta em venda com 1 clique.</p>
        </div>
        <div className="actions-cell">
          <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
          <button type="button" className="primary" onClick={openNewQuote}><Plus size={15} /> Novo orçamento</button>
        </div>
      </div>

      <div className="category-pills">
        {(["all", "open", "approved", "expired", "converted", "cancelled"] as const).map((st) => (
          <button key={st} type="button" className={`cat-pill ${statusFilter === st ? "active" : ""}`} onClick={() => setStatusFilter(st)}>
            {st === "all" ? "Todos" : quoteStatusLabel(st)}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <Search size={15} />
        <input
          value={search}
          onChange={(e) => setSearch(sanitizeSearchQuery(e.target.value))}
          placeholder="Buscar por número, cliente, telefone ou observação..."
          style={{ flex: 1, maxWidth: 420 }}
        />
      </div>

      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Nº</th><th>CLIENTE</th><th>VALIDADE</th><th className="right">TOTAL</th><th>STATUS</th><th>AÇÕES</th></tr>
            </thead>
            <tbody>
              {filteredQuotes.length === 0 ? (
                <tr><td colSpan={6} className="muted">Nenhum orçamento encontrado. Use "Novo orçamento" ou gere a partir do carrinho no PDV.</td></tr>
              ) : filteredQuotes.map((q) => {
                const st = effectiveStatus(q);
                const isExpanded = expandedId === q.id;
                const items = isExpanded ? parseQuoteItems(q.items_json) : [];
                const canEdit = q.status !== "converted" && q.status !== "cancelled";
                return (
                  <Fragment key={q.id}>
                    <tr>
                      <td className="strong tnum">#{q.number}</td>
                      <td><strong>{q.customer_name || "Cliente avulso"}</strong>{q.customer_phone && <small>{q.customer_phone}</small>}{q.notes && <small>{q.notes}</small>}</td>
                      <td className={st === "expired" && q.status !== "converted" ? "warning strong" : ""}>
                        {formatDateBr(q.valid_until)}{st === "expired" && q.status !== "cancelled" && q.status !== "converted" ? " (Vencido)" : ""}
                      </td>
                      <td className="right strong tnum">{money(q.total)}</td>
                      <td><span className={`pill ${st === "converted" ? "pill-ok" : st === "cancelled" ? "pill-neutral" : st === "expired" ? "pill-warn" : "pill-warn"}`}>{quoteStatusLabel(st)}</span></td>
                      <td>
                        <div className="actions-cell" style={{ flexWrap: "wrap" }}>
                          <button type="button" className="secondary sm" onClick={() => setExpandedId(isExpanded ? null : q.id)}>
                            <Eye size={13} /> {isExpanded ? "Ocultar" : "Itens"}
                          </button>
                          <button type="button" className="secondary sm" onClick={() => shareWhatsapp(q)}><Send size={13} /> WhatsApp</button>
                          <button type="button" className="secondary sm" onClick={() => printQuote(q)}><Printer size={13} /> Imprimir</button>
                          <button type="button" className="secondary sm" onClick={() => exportQuotePdf(q)}><FileText size={13} /> PDF</button>
                          {canEdit && (
                            <button type="button" className="secondary sm" onClick={() => openEditQuote(q)}><Pencil size={13} /> Editar</button>
                          )}
                          {canEdit && (
                            <button type="button" className="primary sm" onClick={() => void requestConvert(q)}>
                              <ShoppingCart size={13} /> Levar ao Caixa
                            </button>
                          )}
                          {canEdit && (
                            <button type="button" className="table-action" onClick={() => requestCancelQuote(q)}>Cancelar</button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={6} style={{ background: "var(--surface-soft)" }}>
                          {items.length === 0 ? (
                            <span className="muted">Nenhum item registrado neste orçamento.</span>
                          ) : (
                            <table>
                              <thead>
                                <tr><th>PRODUTO</th><th className="right">QTD.</th><th className="right">UNITÁRIO</th><th className="right">DESCONTO</th><th className="right">TOTAL</th></tr>
                              </thead>
                              <tbody>
                                {items.map((it, idx) => (
                                  <tr key={`${q.id}-${idx}`}>
                                    <td>{it.productName}{it.sku && <small>SKU: {it.sku}</small>}</td>
                                    <td className="right tnum">{formatQty(it.quantity)}</td>
                                    <td className="right tnum">{money(it.unitPrice)}</td>
                                    <td className="right tnum">{it.discountAmount > 0 ? `-${money(it.discountAmount)}` : "-"}</td>
                                    <td className="right tnum strong">{money(Math.max(0, it.unitPrice * it.quantity - it.discountAmount))}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <ModalBackdrop onClose={() => setShowForm(false)}>
          <form className="modal business-modal" onSubmit={saveQuoteForm}>
            <div className="modal-head">
              <div>
                <h2>{editing ? `Editar orçamento #${editing.number}` : "Novo orçamento"}</h2>
                <p>Monte os itens a partir do catálogo, defina validade e desconto.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => setShowForm(false)}><X size={18} /></button>
            </div>

            <div className="form-grid">
              <label>Cliente cadastrado (opcional)
                <select value={qForm.customerId} onChange={(e) => {
                  const c = customers.find((x) => x.id === e.target.value);
                  setQForm({ ...qForm, customerId: e.target.value, customerName: c?.name || qForm.customerName, customerPhone: c?.phone || qForm.customerPhone });
                }}>
                  <option value="">Informar manualmente</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>Nome do cliente
                <input value={qForm.customerName} onChange={(e) => setQForm({ ...qForm, customerName: sanitizeText(e.target.value, 120) })} placeholder="Cliente avulso" />
              </label>
              <label>Telefone / WhatsApp
                <input value={qForm.customerPhone} onChange={(e) => setQForm({ ...qForm, customerPhone: sanitizeText(e.target.value, 30) })} placeholder="(11) 99999-9999" />
              </label>
              <label>Validade *
                <input type="date" required value={qForm.validUntil} onChange={(e) => setQForm({ ...qForm, validUntil: e.target.value })} />
              </label>
              <label className="full-field">Observações
                <input value={qForm.notes} onChange={(e) => setQForm({ ...qForm, notes: sanitizeText(e.target.value, 300) })} placeholder="Ex.: condições de pagamento, prazo de entrega" />
              </label>
            </div>

            <div style={{ marginTop: 12 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
                <select value={catalogProductId} onChange={(e) => setCatalogProductId(e.target.value)} style={{ flex: 1, minWidth: 220 }}>
                  <option value="">Selecione um produto...</option>
                  {products.filter((p) => p.active !== 0).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — {money(p.price)}</option>
                  ))}
                </select>
                <button type="button" className="secondary" onClick={addCatalogItem}><Plus size={14} /> Adicionar item</button>
              </div>
              {qForm.items.length === 0 ? (
                <p className="muted">Nenhum item adicionado ao orçamento.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Descrição</th><th style={{ width: 80 }}>Qtd.</th><th style={{ width: 110 }}>Unitário (R$)</th><th className="right">Total</th><th></th></tr></thead>
                    <tbody>
                      {qForm.items.map((it, idx) => {
                        const lineTotal = Math.max(0, (parseNumberInput(it.quantity) || 0) * (parseNumberInput(it.unitPrice) || 0) - Math.max(0, it.discountAmount || 0));
                        return (
                          <tr key={idx}>
                            <td><input value={it.productName} onChange={(e) => updateQuoteItem(idx, { productName: sanitizeText(e.target.value, 120) })} /></td>
                            <td><input type="number" min="0.01" step="0.01" value={it.quantity} onChange={(e) => updateQuoteItem(idx, { quantity: e.target.value })} /></td>
                            <td><input type="number" min="0" step="0.01" value={it.unitPrice} onChange={(e) => updateQuoteItem(idx, { unitPrice: e.target.value })} /></td>
                            <td className="right tnum">{money(lineTotal)}</td>
                            <td className="right"><button type="button" className="icon-btn" aria-label="Remover item" onClick={() => removeQuoteItem(idx)}><Trash2 size={14} /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="form-grid" style={{ marginTop: 8 }}>
                <label>Desconto geral (R$)
                  <input type="number" min="0" step="0.01" value={qForm.discountAmount} onChange={(e) => setQForm({ ...qForm, discountAmount: e.target.value })} />
                </label>
                <div style={{ display: "grid", gap: 2, alignSelf: "end", paddingBottom: 6 }}>
                  <div className="total-line"><span>Subtotal</span><span className="tnum">{money(qSubtotal)}</span></div>
                  {qDiscount > 0 && <div className="total-line"><span>Desconto</span><span className="tnum">-{money(qDiscount)}</span></div>}
                  <div className="total-line"><strong>Total</strong><strong className="tnum">{money(qTotal)}</strong></div>
                </div>
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => setShowForm(false)}>Cancelar</button>
              <button type="submit" className="primary" disabled={saving}>{saving ? "Salvando..." : "Salvar orçamento"}</button>
            </div>
          </form>
        </ModalBackdrop>
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </section>
  );
}


/* =========================================================================
   5. DESPESAS OPERACIONAIS, TAXAS DE CARTÃO & DRE REAL
   ========================================================================= */
const EXPENSE_CATEGORIES = [
  "Aluguel / Estrutura",
  "Energia / Água / Internet",
  "Salários / Pró-labore",
  "Marketing / Tráfego",
  "Impostos / Contabilidade",
  "Embalagens / Insumos",
  "Outros"
];

type ExpenseRow = {
  id: string;
  category: string;
  description: string;
  amount: number;
  expense_date: string;
  payment_method: string;
  operator_name?: string | null;
};

export function DreExpensesView({ onNotify }: { onNotify: (msg: string) => void }) {
  const [fromDate, setFromDate] = useState(todayIso(-29));
  const [toDate, setToDate] = useState(todayIso());
  const [dre, setDre] = useState<DreReport | null>(null);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [fees, setFees] = useState<Array<{ id: string; method: string; fee_percent: number }>>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [savingExpense, setSavingExpense] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const emptyExpenseForm = { category: EXPENSE_CATEGORIES[0], description: "", amount: "", expenseDate: todayIso(), paymentMethod: "PIX" };
  const [expForm, setExpForm] = useState(emptyExpenseForm);

  async function load() {
    try {
      const [d, ex, cf] = await Promise.all([
        window.smkon.getDreReport(fromDate, toDate),
        window.smkon.listExpenses(fromDate, toDate),
        window.smkon.listCardFeeRates()
      ]);
      setDre(d);
      setExpenses(ex);
      setFees(cf);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar DRE e despesas.");
    }
  }
  useEffect(() => { void load(); }, [fromDate, toDate]);
  useEffect(() => {
    window.smkon.authCurrent()
      .then((session) => setIsAdmin(session?.role === "admin"))
      .catch(() => setIsAdmin(false));
  }, []);

  const commissions = dre ? Number((dre as DreReport & { commissions?: number }).commissions || 0) : 0;
  const totalOutflows = dre ? roundMoney(dre.cardFees + dre.operatingExpenses + commissions) : 0;

  function resetExpenseForm() {
    setEditingExpenseId(null);
    setExpForm({ ...emptyExpenseForm, expenseDate: todayIso() });
  }

  async function saveExpense(e: FormEvent) {
    e.preventDefault();
    if (savingExpense) return;
    const description = sanitizeText(expForm.description, 180);
    const amount = roundMoney(parseNumberInput(expForm.amount));
    if (!description || !Number.isFinite(amount) || amount <= 0) {
      onNotify("Informe descrição e valor maior que zero.");
      return;
    }
    if (!expForm.expenseDate) {
      onNotify("Informe a data da despesa.");
      return;
    }
    setSavingExpense(true);
    try {
      const payload: { id?: string; category: string; description: string; amount: number; expenseDate: string; paymentMethod: string } = {
        category: expForm.category || "Outros",
        description,
        amount,
        expenseDate: expForm.expenseDate,
        paymentMethod: expForm.paymentMethod
      };
      if (editingExpenseId) payload.id = editingExpenseId;
      await window.smkon.saveExpense(payload);
      const wasEditing = Boolean(editingExpenseId);
      resetExpenseForm();
      await load();
      onNotify(wasEditing ? "Despesa operacional atualizada." : "Despesa operacional lançada.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar despesa.");
    } finally {
      setSavingExpense(false);
    }
  }

  function startEditExpense(ex: ExpenseRow) {
    setEditingExpenseId(ex.id);
    setExpForm({
      category: EXPENSE_CATEGORIES.includes(ex.category) ? ex.category : ex.category || "Outros",
      description: ex.description,
      amount: String(ex.amount),
      expenseDate: ex.expense_date,
      paymentMethod: ex.payment_method || "PIX"
    });
  }

  function requestDeleteExpense(ex: ExpenseRow) {
    setConfirmState({
      title: "Excluir despesa?",
      message: `Excluir "${ex.description}" (${money(ex.amount)}) em ${formatDateBr(ex.expense_date)}? Esta ação não pode ser desfeita.`,
      confirmLabel: "Excluir despesa",
      onConfirm: () => {
        void (async () => {
          try {
            await window.smkon.deleteExpense(ex.id);
            if (editingExpenseId === ex.id) resetExpenseForm();
            await load();
            onNotify("Despesa excluída.");
          } catch (err) {
            onNotify(err instanceof Error ? err.message : "Erro ao excluir despesa.");
          }
        })();
      }
    });
  }

  async function saveFees() {
    try {
      await window.smkon.saveCardFeeRates(fees.map((f) => ({ method: f.method, fee_percent: f.fee_percent })));
      await load();
      onNotify("Taxas de maquininha atualizadas no cálculo de DRE.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar taxas de maquininha.");
    }
  }

  function cascadeRows(): Array<{ label: string; value: number; kind: "line" | "subtotal" | "total" }> {
    if (!dre) return [];
    const rows: Array<{ label: string; value: number; kind: "line" | "subtotal" | "total" }> = [
      { label: "Receita bruta", value: dre.grossRevenue, kind: "line" },
      { label: "(-) Descontos concedidos", value: -dre.discounts, kind: "line" },
      { label: "= Receita líquida", value: dre.netRevenue, kind: "subtotal" },
      { label: "(-) CMV (custo das mercadorias)", value: -dre.cmv, kind: "line" },
      { label: "= Lucro bruto", value: dre.grossProfit, kind: "subtotal" },
      { label: "(-) Taxas de cartão / maquininha", value: -dre.cardFees, kind: "line" },
      { label: "(-) Despesas operacionais", value: -dre.operatingExpenses, kind: "line" }
    ];
    if (commissions > 0) rows.push({ label: "(-) Comissões", value: -commissions, kind: "line" });
    rows.push({ label: "= Lucro líquido real", value: dre.netProfit, kind: "total" });
    return rows;
  }

  function signedMoney(value: number): string {
    return value < 0 ? `-${money(Math.abs(value))}` : money(value);
  }

  function buildDreBody(): string {
    if (!dre) return "";
    const rows = cascadeRows().map((r) => `
      <tr>
        <td class="${r.kind === "line" ? "muted" : "strong"}">${escapeHtml(r.label)}</td>
        <td class="num ${r.kind === "total" ? "strong" : ""}">${escapeHtml(signedMoney(r.value))}</td>
      </tr>`).join("");
    const categories = dre.expensesByCategory.map((c) => {
      const pct = dre.operatingExpenses > 0 ? Math.round((c.total / dre.operatingExpenses) * 100) : 0;
      return `<tr><td>${escapeHtml(c.category)}</td><td class="num">${escapeHtml(money(c.total))}</td><td class="num">${pct}%</td></tr>`;
    }).join("");
    const expenseRows = expenses.map((ex) => `
      <tr>
        <td>${escapeHtml(formatDateBr(ex.expense_date))}</td>
        <td>${escapeHtml(ex.category)}</td>
        <td>${escapeHtml(ex.description)}</td>
        <td>${escapeHtml(ex.payment_method)}</td>
        <td class="num">${escapeHtml(money(ex.amount))}</td>
      </tr>`).join("");
    return `
      <h1>DRE — Demonstrativo de Resultado</h1>
      <div class="muted">Período: ${escapeHtml(formatDateBr(dre.fromDate))} a ${escapeHtml(formatDateBr(dre.toDate))} · ${escapeHtml(dre.salesCount)} venda(s) · Margem líquida ${escapeHtml(dre.netMarginPct.toFixed(2))}%</div>
      <div class="line"></div>
      <h2>Resultado</h2>
      <table><tbody>${rows}</tbody></table>
      <h2>Despesas operacionais por categoria</h2>
      <table>
        <thead><tr><th>Categoria</th><th class="num">Total</th><th class="num">% das despesas</th></tr></thead>
        <tbody>${categories || `<tr><td colspan="3" class="muted">Nenhuma despesa operacional no período.</td></tr>`}</tbody>
      </table>
      <h2>Lançamentos de despesas</h2>
      <table>
        <thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th>Forma</th><th class="num">Valor</th></tr></thead>
        <tbody>${expenseRows || `<tr><td colspan="5" class="muted">Nenhuma despesa lançada no período.</td></tr>`}</tbody>
      </table>
      <div class="legal">Relatório gerencial gerado pelo SMKON PDV. Não substitui demonstrativos contábeis oficiais.</div>`;
  }

  function printDre() {
    if (!dre) return;
    void printHtmlDocument("DRE", buildDreBody(), onNotify, { css: A4_CSS, pageWidthMm: 210, pageHeightMm: 297 });
  }

  function exportDrePdf() {
    if (!dre) return;
    void exportPdfDocument("DRE", buildDreBody(), `dre-${dre.fromDate}-a-${dre.toDate}.pdf`, onNotify);
  }

  return (
    <section className="content">
      <div className="section-head">
        <div>
          <h2>DRE Real & Despesas Operacionais</h2>
          <p>Lucro líquido real descontando CMV (custo das mercadorias), taxas de maquininha, comissões e despesas fixas/variáveis.</p>
        </div>
        <div className="actions-cell">
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="Data inicial" />
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="Data final" />
          <button type="button" className="secondary" onClick={load}><RefreshCw size={15} /> Atualizar</button>
          <button type="button" className="secondary" disabled={!dre} onClick={printDre}><Printer size={15} /> Imprimir DRE</button>
          <button type="button" className="secondary" disabled={!dre} onClick={exportDrePdf}><Download size={15} /> PDF</button>
        </div>
      </div>

      {dre && (
        <div className="stats">
          <div className="stat-card"><span>Receita líquida ({dre.salesCount} vendas)</span><b className="tnum">{money(dre.netRevenue)}</b><small>Bruta {money(dre.grossRevenue)} · Desc. {money(dre.discounts)}</small></div>
          <div className="stat-card"><span>Lucro bruto (após CMV)</span><b className="tnum">{money(dre.grossProfit)}</b><small>Custo mercadorias: {money(dre.cmv)}</small></div>
          <div className="stat-card"><span>Taxas, comissões + Despesas</span><b className="tnum warning">{money(totalOutflows)}</b><small>Cartão {money(dre.cardFees)} · Desp. {money(dre.operatingExpenses)}{commissions > 0 ? ` · Com. ${money(commissions)}` : ""}</small></div>
          <div className="stat-card"><span>Lucro líquido real</span><b className={`tnum ${dre.netProfit < 0 ? "warning" : ""}`}>{money(dre.netProfit)}</b><small>Margem líquida: {dre.netMarginPct.toFixed(1)}%</small></div>
        </div>
      )}

      {dre && (
        <div className="dashboard-grid" style={{ marginBottom: 16 }}>
          <div className="panel" style={{ padding: 18 }}>
            <h3 style={{ marginTop: 0 }}>Cascata do resultado</h3>
            <div style={{ display: "grid", gap: 4 }}>
              {cascadeRows().map((row) => (
                <div
                  key={row.label}
                  className="total-line"
                  style={{
                    padding: row.kind === "line" ? "4px 0 4px 10px" : "7px 0",
                    borderTop: row.kind === "total" ? "1px solid var(--line)" : row.kind === "subtotal" ? "1px dashed var(--line)" : undefined,
                    fontWeight: row.kind === "line" ? 500 : 750,
                    color: row.kind === "line" ? "var(--muted)" : undefined
                  }}
                >
                  <span>{row.label}</span>
                  <span className="tnum">{signedMoney(row.value)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel" style={{ padding: 18 }}>
            <h3 style={{ marginTop: 0 }}>Despesas por categoria</h3>
            {dre.expensesByCategory.length === 0 ? (
              <p className="muted">Nenhuma despesa operacional no período.</p>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {dre.expensesByCategory.map((c) => {
                  const pct = dre.operatingExpenses > 0 ? Math.round((c.total / dre.operatingExpenses) * 100) : 0;
                  return (
                    <div key={c.category}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                        <span>{c.category}</span>
                        <strong className="tnum">{money(c.total)} · {pct}%</strong>
                      </div>
                      <div style={{ height: 8, background: "var(--line)", borderRadius: 999, overflow: "hidden" }}>
                        <div style={{ width: `${Math.min(100, Math.max(0, pct))}%`, height: "100%", background: "var(--warning)" }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="dashboard-grid">
        <div className="panel" style={{ padding: 18 }}>
          <h3 style={{ marginTop: 0 }}>{editingExpenseId ? "Editar despesa operacional" : "Lançar despesa operacional"}</h3>
          <form onSubmit={saveExpense} className="form-grid" style={{ marginBottom: 16 }}>
            <label>Categoria
              <select value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}>
                {!EXPENSE_CATEGORIES.includes(expForm.category) && expForm.category && (
                  <option value={expForm.category}>{expForm.category}</option>
                )}
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label>Data<input type="date" required value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} /></label>
            <label className="full-field">Descrição *<input required value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: sanitizeText(e.target.value, 180) })} placeholder="Ex.: Aluguel da loja mês atual" /></label>
            <label>Valor (R$) *<input required type="number" min="0.01" step="0.01" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} /></label>
            <label>Forma<select value={expForm.paymentMethod} onChange={(e) => setExpForm({ ...expForm, paymentMethod: e.target.value })}><option>PIX</option><option>Boleto</option><option>Transferência</option><option>Dinheiro</option></select></label>
            <div className="full-field actions-cell">
              <button type="submit" className="primary" disabled={savingExpense}>
                {editingExpenseId ? <CheckCircle2 size={15} /> : <Plus size={15} />} {savingExpense ? "Salvando..." : editingExpenseId ? "Salvar alterações" : "Registrar despesa"}
              </button>
              {editingExpenseId && (
                <button type="button" className="secondary" onClick={resetExpenseForm}>Cancelar edição</button>
              )}
            </div>
          </form>

          <div className="table-wrap">
            <table>
              <thead><tr><th>DATA</th><th>DESCRIÇÃO</th><th className="right">VALOR</th><th></th></tr></thead>
              <tbody>
                {expenses.length === 0 ? <tr><td colSpan={4} className="muted">Nenhuma despesa no período.</td></tr> : expenses.map((ex) => (
                  <tr key={ex.id}>
                    <td>{formatDateBr(ex.expense_date)}</td>
                    <td><strong>{ex.description}</strong><small>{ex.category} · {ex.payment_method}</small></td>
                    <td className="right tnum strong">{money(ex.amount)}</td>
                    <td className="right" style={{ whiteSpace: "nowrap" }}>
                      <button type="button" className="icon-btn" title="Editar despesa" aria-label={`Editar ${ex.description}`} onClick={() => startEditExpense(ex)}><Pencil size={14} /></button>
                      {isAdmin && (
                        <button type="button" className="icon-btn" title="Excluir despesa" aria-label={`Excluir ${ex.description}`} onClick={() => requestDeleteExpense(ex)}><Trash2 size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!isAdmin && <p className="muted" style={{ marginTop: 10 }}>Exclusão de despesas é restrita ao administrador.</p>}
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
                    disabled={!isAdmin}
                    value={f.fee_percent}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(30, Number(e.target.value) || 0));
                      setFees((prev) => prev.map((item, i) => i === idx ? { ...item, fee_percent: val } : item));
                    }}
                    style={{ width: 92, height: 34 }}
                  />
                  <span>%</span>
                </div>
              </div>
            ))}
          </div>
          {isAdmin ? (
            <button type="button" className="primary" style={{ marginTop: 14 }} onClick={saveFees}>Salvar taxas</button>
          ) : (
            <p className="muted" style={{ marginTop: 14 }}>Ajuste de taxas restrito ao administrador.</p>
          )}
        </div>
      </div>

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </section>
  );
}


/* =========================================================================
   6. CENTRAL UNIVERSAL (Perfil do Comércio + Importações + Licença + Logs)
   ========================================================================= */
const CSV_TEMPLATE = "nome;sku;barcode;preco;custo;estoque;categoria;unidade;tipo\nCaneta Azul;CAN-001;7891234567890;3,50;1,20;100;Papelaria;UN;product\nCaderno 96f;CAD-096;;18,90;9,50;40;Papelaria;UN;product\n";

type CsvPreview = {
  fileName: string;
  headers: string[];
  rowCount: number;
  validCount: number;
  missingNameColumn: boolean;
  warnings: string[];
  sample: string[][];
};

type NfePreview = {
  fileName: string;
  accessKey: string;
  number: string;
  series: string;
  issueDate: string;
  supplierName: string;
  supplierCnpj: string;
  total: number;
  itemsCount: number;
  items: Array<{ name: string; quantity: number; unitCost: number; total: number }>;
  installments: Array<{ number: string; dueDate: string; amount: number }>;
  warnings: string[];
};

function splitCsvPreviewText(raw: string): { headers: string[]; rows: string[][] } {
  const text = raw.replace(/^\uFEFF/, "");
  let inQuotes = false;
  let semicolons = 0;
  let commas = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') { i++; continue; }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === "\n" || ch === "\r") {
      if (semicolons > 0 || commas > 0) break;
      continue;
    }
    if (ch === ";") semicolons++;
    else if (ch === ",") commas++;
  }
  const sep = semicolons > 0 && semicolons >= commas ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  const headers = (rows[0] || []).map((h) => h.trim().replace(/^"|"$/g, ""));
  return { headers, rows: rows.slice(1) };
}

function nfeLocalText(root: Document | Element, tag: string): string {
  try {
    const list = root.getElementsByTagNameNS("*", tag);
    return list.length > 0 ? String(list[0].textContent || "").trim() : "";
  } catch {
    return "";
  }
}

function parseNfePreviewText(fileName: string, raw: string): NfePreview {
  const doc = new DOMParser().parseFromString(raw, "application/xml");
  const parseErrors = doc.getElementsByTagNameNS("*", "parsererror").length + doc.getElementsByTagName("parsererror").length;
  if (parseErrors > 0) throw new Error("XML inválido: não foi possível interpretar o arquivo.");
  const infNFe = doc.getElementsByTagNameNS("*", "infNFe")[0];
  const idDigits = (infNFe?.getAttribute("Id") || "").replace(/\D/g, "");
  const chNFeDigits = nfeLocalText(doc, "chNFe").replace(/\D/g, "");
  const accessKey = idDigits.length === 44 ? idDigits : (chNFeDigits.length === 44 ? chNFeDigits : "");
  const number = nfeLocalText(doc, "nNF");
  const series = nfeLocalText(doc, "serie");
  const issueRaw = nfeLocalText(doc, "dhEmi") || nfeLocalText(doc, "dEmi");
  const issueDate = /^\d{4}-\d{2}-\d{2}/.test(issueRaw) ? issueRaw.slice(0, 10) : issueRaw;
  const emit = doc.getElementsByTagNameNS("*", "emit")[0];
  const supplierName = emit ? nfeLocalText(emit, "xNome") : nfeLocalText(doc, "xNome");
  const supplierCnpj = emit ? nfeLocalText(emit, "CNPJ") : nfeLocalText(doc, "CNPJ");
  const total = roundMoney(Number((nfeLocalText(doc, "vNF") || "0").replace(",", ".")) || 0);

  const items: NfePreview["items"] = [];
  const detNodes = doc.getElementsByTagNameNS("*", "det");
  for (let i = 0; i < detNodes.length; i++) {
    const prod = detNodes[i].getElementsByTagNameNS("*", "prod")[0];
    if (!prod) continue;
    const name = nfeLocalText(prod, "xProd");
    const quantity = Number((nfeLocalText(prod, "qCom") || "0").replace(",", ".")) || 0;
    const lineTotal = Number((nfeLocalText(prod, "vProd") || "0").replace(",", ".")) || 0;
    const rawUnit = Number((nfeLocalText(prod, "vUnCom") || "0").replace(",", ".")) || 0;
    const unitCost = rawUnit > 0 ? rawUnit : (quantity > 0 ? lineTotal / quantity : 0);
    if (name) items.push({ name, quantity, unitCost: roundMoney(unitCost), total: roundMoney(lineTotal) });
  }

  const installments: NfePreview["installments"] = [];
  const dupNodes = doc.getElementsByTagNameNS("*", "dup");
  for (let i = 0; i < dupNodes.length; i++) {
    const due = nfeLocalText(dupNodes[i], "dVenc");
    const amount = roundMoney(Number((nfeLocalText(dupNodes[i], "vDup") || "0").replace(",", ".")) || 0);
    if (amount > 0) {
      installments.push({
        number: nfeLocalText(dupNodes[i], "nDup") || String(i + 1),
        dueDate: /^\d{4}-\d{2}-\d{2}/.test(due) ? due.slice(0, 10) : due,
        amount
      });
    }
  }

  const warnings: string[] = [];
  if (!accessKey) warnings.push("NF-e sem chave de acesso: a proteção contra duplicidade usará CNPJ/série/número.");
  if (items.length === 0) warnings.push("Nenhum item (<det><prod>) encontrado no XML.");
  if (total <= 0) warnings.push("Valor total (vNF) não encontrado ou igual a zero.");
  if (installments.length === 0) warnings.push("Sem parcelas (<dup>) no XML: será gerada 1 parcela na data de emissão.");

  return {
    fileName, accessKey, number, series, issueDate, supplierName, supplierCnpj, total,
    itemsCount: items.length,
    items: items.slice(0, 8),
    installments,
    warnings
  };
}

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
  const [role, setRole] = useState<"admin" | "manager" | "operator" | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);
  const [nfePreview, setNfePreview] = useState<NfePreview | null>(null);
  const [importing, setImporting] = useState<"csv" | "nfe" | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);

  const isAdmin = role === "admin";
  const canManage = role === "admin" || role === "manager";

  useEffect(() => {
    window.smkon.getLicenseStatus().then(setLicense).catch(() => {});
    window.smkon.authCurrent()
      .then((session) => setRole(session?.role || null))
      .catch(() => setRole(null));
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
    try {
      const saved = await window.smkon.applySegmentPreset(seg);
      onProfileChange(saved);
      onNotify(`Perfil "${segments.find((s) => s.id === seg)?.title}" aplicado.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao aplicar perfil.");
    }
  }

  async function toggleFlag(key: keyof UniversalFeatureFlags, value: boolean | string | number) {
    try {
      const saved = await window.smkon.saveBusinessProfile({ [key]: value });
      onProfileChange(saved);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar perfil do negócio.");
    }
  }

  async function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setCsvPreview(null);
      onNotify("Arquivo CSV excede o limite de 15 MB.");
      return;
    }
    try {
      const text = await file.text();
      const { headers, rows } = splitCsvPreviewText(text);
      if (rows.length < 1) {
        setCsvPreview(null);
        onNotify("CSV deve conter cabeçalho e ao menos 1 produto.");
        return;
      }
      const normalized = headers.map((h) => h.trim().toLowerCase());
      const nameIdx = normalized.findIndex((h) => ["nome", "name", "produto", "descricao"].includes(h));
      const validCount = nameIdx >= 0 ? rows.filter((r) => (r[nameIdx] || "").trim()).length : 0;
      const warnings: string[] = [];
      if (nameIdx < 0) warnings.push("Coluna de nome não encontrada (use nome, name, produto ou descricao).");
      if (rows.length > 50000) warnings.push("Mais de 50.000 linhas: o sistema recusará o arquivo.");
      if (validCount < rows.length) warnings.push(`${rows.length - validCount} linha(s) sem nome serão ignoradas.`);
      setCsvPreview({
        fileName: file.name,
        headers,
        rowCount: rows.length,
        validCount,
        missingNameColumn: nameIdx < 0,
        warnings,
        sample: rows.slice(0, 5)
      });
    } catch (err) {
      setCsvPreview(null);
      onNotify(err instanceof Error ? err.message : "Erro ao ler o arquivo CSV.");
    }
  }

  async function handleNfeFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setNfePreview(null);
      onNotify("Arquivo XML excede o limite de 15 MB.");
      return;
    }
    try {
      const text = await file.text();
      setNfePreview(parseNfePreviewText(file.name, text));
    } catch (err) {
      setNfePreview(null);
      onNotify(err instanceof Error ? err.message : "Erro ao ler o XML da NF-e.");
    }
  }

  async function runCsvImport(fromPreview: boolean) {
    if (importing) return;
    setImporting("csv");
    try {
      if (fromPreview) onNotify("Selecione na janela o mesmo arquivo conferido na prévia.");
      const res = await window.smkon.importProductsCsvFile();
      if (!res.canceled) {
        await onRefreshAll();
        setCsvPreview(null);
        onNotify(`CSV importado: ${res.imported ?? 0} novos, ${res.updated ?? 0} atualizados.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao importar CSV.");
    } finally {
      setImporting(null);
    }
  }

  async function runNfeImport(fromPreview: boolean) {
    if (importing) return;
    const parsedMarkup = Number(markupPct);
    const markup = Number.isFinite(parsedMarkup) && parsedMarkup >= 0 ? parsedMarkup : 50;
    setImporting("nfe");
    try {
      if (fromPreview) onNotify("Selecione na janela o mesmo XML conferido na prévia.");
      const res = await window.smkon.importNfeXmlFile(markup);
      if (!res.canceled) {
        await onRefreshAll();
        setNfePreview(null);
        onNotify(`NF-e #${res.nfeNumber} (${res.supplierName}) importada! ${res.createdProducts ?? 0} novos, ${res.updatedProducts ?? 0} atualizados.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao importar XML NF-e. Verifique se esta NF-e já foi importada.");
    } finally {
      setImporting(null);
    }
  }

  function downloadCsvTemplate() {
    try {
      const blob = new Blob(["\uFEFF" + CSV_TEMPLATE], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "modelo-produtos-smkon.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotify("Modelo CSV baixado.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Não foi possível baixar o modelo CSV.");
    }
  }

  function copyCsvTemplate() {
    navigator.clipboard.writeText(CSV_TEMPLATE)
      .then(() => onNotify("Modelo CSV copiado para a área de transferência."))
      .catch(() => onNotify("Não foi possível copiar o modelo CSV."));
  }

  const nfePreviewValid = Boolean(nfePreview && nfePreview.itemsCount > 0 && nfePreview.total > 0);
  const csvPreviewValid = Boolean(csvPreview && !csvPreview.missingNameColumn && csvPreview.validCount > 0);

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
        {role === "operator" && (
          <p className="muted">Ajustes de perfil do negócio são restritos a administradores e gerentes.</p>
        )}
        <div className="segment-preset-grid">
          {segments.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={!canManage}
              className={`segment-card ${profile.segment === s.id ? "active" : ""}`}
              onClick={() => applyPreset(s.id)}
            >
              <strong>{s.title}</strong>
              <span>{s.desc}</span>
            </button>
          ))}
        </div>

        <div className="universal-flags-grid">
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableWeightedScale} onChange={(e) => toggleFlag("enableWeightedScale", e.target.checked)} /> Balança EAN-13 (prefixo 2)</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableLotsExpiry} onChange={(e) => toggleFlag("enableLotsExpiry", e.target.checked)} /> Controle de Lote & Validade</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableWholesalePricing} onChange={(e) => toggleFlag("enableWholesalePricing", e.target.checked)} /> Preço de Atacarejo por Qtd.</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableTablesComandas} onChange={(e) => toggleFlag("enableTablesComandas", e.target.checked)} /> Mesas & Comandas (Food)</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableServiceOrders} onChange={(e) => toggleFlag("enableServiceOrders", e.target.checked)} /> Ordens de Serviço (OS)</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableReceivablesFiado} onChange={(e) => toggleFlag("enableReceivablesFiado", e.target.checked)} /> Crediário / Fiado</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableQuotes} onChange={(e) => toggleFlag("enableQuotes", e.target.checked)} /> Orçamentos / Pré-Venda</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableBlindCashClose} onChange={(e) => toggleFlag("enableBlindCashClose", e.target.checked)} /> Fechamento Cego de Caixa</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableProductPhotos} onChange={(e) => toggleFlag("enableProductPhotos", e.target.checked)} /> Fotos nos Cards do PDV</label>
          <label className="switch-label"><input type="checkbox" disabled={!canManage} checked={profile.enableCustomerDisplay} onChange={(e) => toggleFlag("enableCustomerDisplay", e.target.checked)} /> Segunda Tela do Cliente</label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, fontWeight: 650 }}>
            Modo balança:
            <select disabled={!canManage} value={profile.scaleBarcodeMode} onChange={(e) => toggleFlag("scaleBarcodeMode", e.target.value)} style={{ height: 32, width: "auto" }}>
              <option value="weight">Peso em gramas (kg)</option>
              <option value="price">Valor em centavos (R$)</option>
            </select>
          </label>
        </div>
      </div>

      {canManage && (
        <div className="dashboard-grid" style={{ marginBottom: 18 }}>
          <div className="panel" style={{ padding: 20 }}>
            <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><FileSpreadsheet size={17} /> Importação de Produtos via CSV</h3>
            <p className="muted">Colunas aceitas: nome (obrigatório), sku, barcode, preco, custo, estoque, categoria, unidade, tipo. Separador vírgula ou ponto e vírgula.</p>
            <div className="actions-cell" style={{ marginTop: 10, marginBottom: 10 }}>
              <button type="button" className="secondary sm" onClick={downloadCsvTemplate}><Download size={14} /> Baixar modelo CSV</button>
              <button type="button" className="secondary sm" onClick={copyCsvTemplate}><ClipboardList size={14} /> Copiar modelo</button>
            </div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>
              1. Conferir arquivo antes de gravar:
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} style={{ display: "block", marginTop: 6 }} />
            </label>
            {csvPreview && (
              <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 12, marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                  <strong>{csvPreview.fileName}</strong>
                  <span className="muted">{csvPreview.rowCount} linha(s) · {csvPreview.validCount} válida(s)</span>
                </div>
                {csvPreview.warnings.map((w) => (
                  <p key={w} className="warning" style={{ margin: "0 0 6px", fontSize: 12 }}>{w}</p>
                ))}
                <div className="table-wrap" style={{ maxHeight: 180, overflow: "auto" }}>
                  <table>
                    <thead><tr>{csvPreview.headers.map((h, i) => <th key={`${h}-${i}`}>{h || `Coluna ${i + 1}`}</th>)}</tr></thead>
                    <tbody>
                      {csvPreview.sample.map((row, ri) => (
                        <tr key={ri}>{csvPreview.headers.map((_, ci) => <td key={ci}>{row[ci] || ""}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>Prévia local das 5 primeiras linhas. A gravação ocorre na janela nativa selecionando este mesmo arquivo.</p>
                <button type="button" className="primary" disabled={!csvPreviewValid || importing !== null} onClick={() => void runCsvImport(true)}>
                  <Upload size={15} /> {importing === "csv" ? "Importando..." : "Confirmar e importar CSV conferido"}
                </button>
              </div>
            )}
            <button
              type="button"
              className="secondary"
              disabled={importing !== null}
              onClick={() => setConfirmState({
                title: "Importar CSV diretamente?",
                message: "A importação grava e atualiza produtos assim que o arquivo é escolhido na janela do sistema. Para conferir antes, use a prévia acima.",
                confirmLabel: "Escolher arquivo e importar",
                danger: false,
                onConfirm: () => { void runCsvImport(false); }
              })}
            >
              <FileSpreadsheet size={15} /> Importar CSV sem prévia (janela nativa)
            </button>
          </div>

          <div className="panel" style={{ padding: 20 }}>
            <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><FileText size={17} /> Importação de XML de NF-e (Compra)</h3>
            <p className="muted">Dá entrada no estoque, cria fornecedor/produtos e gera contas a pagar com as parcelas do XML. NF-e já importada é bloqueada.</p>
            <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "10px 0" }}>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Markup padrão (%):
                <input type="number" min="0" value={markupPct} onChange={(e) => setMarkupPct(e.target.value)} style={{ width: 76, height: 36, marginLeft: 6 }} />
              </label>
            </div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>
              1. Conferir XML antes de gravar:
              <input type="file" accept=".xml,text/xml,application/xml" onChange={handleNfeFile} style={{ display: "block", marginTop: 6 }} />
            </label>
            {nfePreview && (
              <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 12, marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                  <strong>NF-e {nfePreview.number || "s/nº"}{nfePreview.series ? ` / série ${nfePreview.series}` : ""}</strong>
                  <span className="tnum strong">{money(nfePreview.total)}</span>
                </div>
                <p className="muted" style={{ fontSize: 12, margin: "0 0 4px" }}>
                  {nfePreview.supplierName || "Fornecedor não identificado"}{nfePreview.supplierCnpj ? ` · CNPJ ${nfePreview.supplierCnpj}` : ""}
                </p>
                <p className="muted" style={{ fontSize: 12, margin: "0 0 4px" }}>
                  Emissão: {formatDateBr(nfePreview.issueDate) || "-"} · {nfePreview.itemsCount} item(ns) · {nfePreview.installments.length || 1} parcela(s)
                </p>
                <p className="muted" style={{ fontSize: 11, margin: "0 0 8px", wordBreak: "break-all" }}>
                  Chave: {nfePreview.accessKey || "não informada no XML"}
                </p>
                {nfePreview.warnings.map((w) => (
                  <p key={w} className="warning" style={{ margin: "0 0 6px", fontSize: 12 }}>{w}</p>
                ))}
                {nfePreview.items.length > 0 && (
                  <div className="table-wrap" style={{ maxHeight: 150, overflow: "auto", marginBottom: 8 }}>
                    <table>
                      <thead><tr><th>Produto</th><th className="right">Qtd.</th><th className="right">Custo unit.</th><th className="right">Total</th></tr></thead>
                      <tbody>
                        {nfePreview.items.map((it, idx) => (
                          <tr key={`${it.name}-${idx}`}>
                            <td>{it.name}</td>
                            <td className="right tnum">{formatQty(it.quantity)}</td>
                            <td className="right tnum">{money(it.unitCost)}</td>
                            <td className="right tnum">{money(it.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {nfePreview.installments.length > 0 && (
                  <p className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>
                    Parcelas: {nfePreview.installments.map((p) => `${p.number}º ${money(p.amount)} venc. ${formatDateBr(p.dueDate)}`).join(" · ")}
                  </p>
                )}
                <p className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>Prévia local do XML. A gravação ocorre na janela nativa selecionando este mesmo arquivo.</p>
                <button type="button" className="primary" disabled={!nfePreviewValid || importing !== null} onClick={() => void runNfeImport(true)}>
                  <Upload size={15} /> {importing === "nfe" ? "Importando..." : "Confirmar e importar NF-e conferida"}
                </button>
              </div>
            )}
            <button
              type="button"
              className="secondary"
              disabled={importing !== null}
              onClick={() => setConfirmState({
                title: "Importar NF-e diretamente?",
                message: "A importação lê o XML escolhido na janela e grava estoque, produtos e contas a pagar imediatamente. Para conferir antes, use a prévia acima.",
                confirmLabel: "Escolher arquivo e importar",
                danger: false,
                onConfirm: () => { void runNfeImport(false); }
              })}
            >
              <FileText size={15} /> Importar NF-e sem prévia (janela nativa)
            </button>
          </div>
        </div>
      )}

      <div className="dashboard-grid" style={{ marginBottom: 18 }}>
        <div className="panel" style={{ padding: 20 }}>
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><KeyRound size={17} /> Licença Comercial (Vitalício / Mensal)</h3>
          {license && (
            <div style={{ display: "grid", gap: 6, marginBottom: 12, fontSize: 12.5 }}>
              <div>Status: <span className={`pill ${license.valid ? "pill-ok" : "pill-warn"}`}>
                {license.status === "active" ? "Ativa" : license.status === "grace_period" ? "Em tolerância" : license.status === "expired" ? "Expirada" : license.status === "revoked" ? "Revogada" : "Não licenciada"}
              </span> {license.plan ? `· Plano ${license.plan === "lifetime" ? "Vitalício" : "Mensal"}` : ""}</div>
              <div className="muted">{license.message}</div>
              <div style={{ fontSize: 11.5, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span>ID do Terminal: <code>{license.deviceFingerprint}</code></span>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    navigator.clipboard.writeText(license.deviceFingerprint)
                      .then(() => onNotify("ID do terminal copiado!"))
                      .catch(() => onNotify("Não foi possível copiar o ID do terminal."));
                  }}
                >Copiar ID</button>
              </div>
            </div>
          )}
          {isAdmin ? (
            <div style={{ display: "grid", gap: 8 }}>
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
              <button type="button" className="secondary" onClick={async () => {
                try {
                  const res = await window.smkon.checkLicenseOnline();
                  if (res.activated && res.license) {
                    setLicense(res.license);
                    onNotify("Licença ativada automaticamente via PIX!");
                  } else {
                    onNotify(res.message || "Nenhuma licença paga encontrada para este terminal.");
                  }
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : "Falha ao consultar ativação online.");
                }
              }}>Verificar ativação automática (PIX)</button>
            </div>
          ) : (
            <p className="muted">Ativação de licença restrita ao administrador.</p>
          )}
        </div>

        <div className="panel" style={{ padding: 20 }}>
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}><ClipboardList size={16} /> Diagnóstico & Logs Técnicos</h3>
          <p className="muted">Verificação de integridade e histórico local para suporte técnico.</p>
          {isAdmin ? (
            <>
              <div className="actions-cell">
                <button type="button" className="secondary" onClick={async () => {
                  try {
                    const d = await window.smkon.readDiagnostics();
                    setDiagLogs(`Versão: ${d.version} · ${d.platform}\nBanco: ${d.databasePath}\n\n${d.logs}`);
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : "Erro ao ler logs.");
                  }
                }}><Receipt size={15} /> Ler logs recentes</button>
                <button type="button" className="primary" onClick={async () => {
                  try {
                    const res = await window.smkon.exportDiagnostics();
                    if (!res.canceled) onNotify(`Diagnóstico exportado em ${res.filePath}`);
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : "Erro ao exportar diagnóstico.");
                  }
                }}><Download size={15} /> Exportar diagnóstico</button>
              </div>
              {diagLogs && <pre className="diag-log-pre" style={{ marginTop: 12 }}>{diagLogs}</pre>}
            </>
          ) : (
            <p className="muted">Diagnóstico e logs técnicos são restritos ao administrador.</p>
          )}
        </div>
      </div>

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </section>
  );
}
