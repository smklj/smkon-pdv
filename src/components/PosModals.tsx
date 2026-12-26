import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { X, Printer, Clock, CheckCircle2, QrCode, Copy, PauseCircle, Play, Trash2, RefreshCw, CreditCard, FileCheck2 } from "lucide-react";
import type { AuditLogEntry, Customer, FiscalDocument, HeldSale, Product, Sale, SaleItem, SalePayment, Supplier } from "../types";

export const money = (v: number) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const dateTime = (v: string) => new Date(v.replace(" ", "T") + "Z").toLocaleString("pt-BR");

export function CustomerModal({
  initial,
  onClose,
  onSaved
}: {
  initial?: Customer | null;
  onClose: () => void;
  onSaved: (customer: Customer) => void;
}) {
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const saved = await window.smkon.saveCustomer({
      id: initial?.id,
      name: String(data.get("name") || ""),
      document: String(data.get("document") || ""),
      phone: String(data.get("phone") || ""),
      email: String(data.get("email") || ""),
      credit_limit: Number(String(data.get("credit_limit") || "0").replace(",", ".")) || 0
    });
    onSaved(saved);
  };
  return (
    <div className="modal-backdrop">
      <form className="modal business-modal" onSubmit={handleSubmit}>
        <div className="modal-head">
          <div>
            <h2>{initial ? "Editar cliente" : "Novo cliente"}</h2>
            <p>Cadastre os dados do cliente para vincular às vendas e comprovantes.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <label>
          Nome completo
          <input name="name" required autoFocus maxLength={120} defaultValue={initial?.name || ""} placeholder="Ex.: Maria Oliveira" />
        </label>
        <div className="form-grid">
          <label>
            CPF / CNPJ
            <input name="document" maxLength={18} defaultValue={initial?.document || ""} placeholder="000.000.000-00" />
          </label>
          <label>
            Telefone / WhatsApp
            <input name="phone" maxLength={24} defaultValue={initial?.phone || ""} placeholder="(11) 99999-9999" />
          </label>
          <label>
            E-mail
            <input name="email" type="email" maxLength={160} defaultValue={initial?.email || ""} placeholder="cliente@email.com" />
          </label>
          <label>
            Limite de Crediário / Fiado (R$)
            <input name="credit_limit" type="number" min="0" step="0.01" defaultValue={initial?.credit_limit || 0} placeholder="0 = sem limite" />
          </label>
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" type="submit">Salvar cliente</button>
        </div>
      </form>
    </div>
  );
}

export function StockAdjustModal({
  product,
  onClose,
  onConfirm
}: {
  product: Product;
  onClose: () => void;
  onConfirm: (type: "entry" | "exit" | "adjustment", qty: number, reason: string) => Promise<void>;
}) {
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const type = String(data.get("type")) as "entry" | "exit" | "adjustment";
    const qty = Number(String(data.get("qty") || "").replace(",", "."));
    const reason = String(data.get("reason") || "");
    await onConfirm(type, qty, reason);
  };
  return (
    <div className="modal-backdrop">
      <form className="modal small-modal" onSubmit={handleSubmit}>
        <div className="modal-head">
          <div>
            <h2>Movimentar estoque</h2>
            <p>{product.name} · Saldo atual: <strong>{product.stock}</strong></p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <label>
          Tipo de movimentação
          <select name="type" defaultValue="entry">
            <option value="entry">Entrada (somar ao saldo)</option>
            <option value="exit">Saída / perda (subtrair do saldo)</option>
            <option value="adjustment">Ajuste de inventário (define novo saldo)</option>
          </select>
        </label>
        <label>
          Quantidade / novo saldo
          <input name="qty" required autoFocus type="number" min="0" step="0.001" defaultValue="1" />
        </label>
        <label>
          Motivo obrigatório
          <input name="reason" required maxLength={160} placeholder="Ex.: Contagem física, reposição manual, avaria" />
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" type="submit">Confirmar movimentação</button>
        </div>
      </form>
    </div>
  );
}

export function CashMovementModal({
  onClose,
  onConfirm
}: {
  onClose: () => void;
  onConfirm: (type: "supply" | "withdrawal", amount: number, reason: string) => Promise<void>;
}) {
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const type = String(data.get("type")) as "supply" | "withdrawal";
    const amount = Number(String(data.get("amount") || "").replace(",", "."));
    const reason = String(data.get("reason") || "");
    await onConfirm(type, amount, reason);
  };
  return (
    <div className="modal-backdrop">
      <form className="modal small-modal" onSubmit={handleSubmit}>
        <div className="modal-head">
          <div>
            <h2>Movimentação de caixa</h2>
            <p>Registre suprimentos (entradas) ou sangrias (retiradas) do caixa aberto.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <label>
          Operação
          <select name="type" defaultValue="withdrawal">
            <option value="withdrawal">Sangria (retirada de dinheiro)</option>
            <option value="supply">Suprimento (reforço de troco)</option>
          </select>
        </label>
        <label>
          Valor (R$)
          <input name="amount" required autoFocus type="number" min="0.01" step="0.01" placeholder="0,00" />
        </label>
        <label>
          Motivo obrigatório
          <input name="reason" required maxLength={160} placeholder="Ex.: Pagamento motoboy, reforço de moedas" />
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" type="submit">Registrar</button>
        </div>
      </form>
    </div>
  );
}

export function CancelSaleModal({
  sale,
  onClose,
  onConfirm
}: {
  sale: Sale;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await onConfirm(String(data.get("reason") || ""));
  };
  return (
    <div className="modal-backdrop">
      <form className="modal small-modal" onSubmit={handleSubmit}>
        <div className="modal-head">
          <div>
            <h2>Cancelar venda #{sale.number}</h2>
            <p>Total {money(sale.total)} · O estoque dos itens será estornado automaticamente.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <label>
          Motivo do cancelamento
          <input name="reason" required autoFocus maxLength={200} placeholder="Ex.: Desistência do cliente, erro no lançamento" />
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Voltar</button>
          <button className="primary danger-btn" type="submit">Confirmar cancelamento</button>
        </div>
      </form>
    </div>
  );
}

export function SaleDetailModal({
  details,
  onClose,
  onPrint
}: {
  details: { sale: Sale; items: SaleItem[]; payments: SalePayment[] };
  onClose: () => void;
  onPrint: (saleId: string) => Promise<void>;
}) {
  const { sale, items, payments } = details;
  return (
    <div className="modal-backdrop">
      <div className="modal purchase-modal">
        <div className="modal-head">
          <div>
            <h2>Venda #{sale.number}</h2>
            <p>{dateTime(sale.created_at)} · Operador: {sale.operator_name || "—"}{sale.customer_name ? ` · Cliente: ${sale.customer_name}` : ""}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <div className="detail-badges">
          <span className={`pill ${sale.status === "completed" ? "pill-ok" : "pill-warn"}`}>
            {sale.status === "completed" ? "Concluída" : "Cancelada"}
          </span>
          <span className="pill pill-neutral">{sale.payment_method}</span>
          {sale.notes && <span className="pill pill-neutral">Obs.: {sale.notes}</span>}
        </div>
        {sale.status === "cancelled" && sale.cancellation_reason && (
          <div className="form-error">
            <strong>Motivo do cancelamento:</strong> {sale.cancellation_reason}
            {sale.cancelled_at ? ` (${dateTime(sale.cancelled_at)})` : ""}
          </div>
        )}
        <div className="table-wrap detail-table">
          <table>
            <thead>
              <tr>
                <th>PRODUTO</th>
                <th>SKU</th>
                <th className="right">QTD.</th>
                <th className="right">UNIT.</th>
                <th className="right">DESC.</th>
                <th className="right">TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="strong">
                    {item.product_name}
                    {(item.size || item.color) && <small>{[item.size, item.color].filter(Boolean).join(" · ")}</small>}
                  </td>
                  <td>{item.sku}</td>
                  <td className="right">{item.quantity}</td>
                  <td className="right">{money(Number(item.original_unit_price || item.unit_price))}</td>
                  <td className="right">{Number(item.discount_amount || 0) > 0 ? `-${money(Number(item.discount_amount))}` : "—"}</td>
                  <td className="right strong">{money(item.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="sale-detail-summary">
          <div>
            <h4>Pagamentos</h4>
            {payments.length ? payments.map((p) => (
              <div key={p.id} className="summary-row">
                <span>
                  {p.method}
                  {p.card_brand ? ` (${p.card_brand}${p.installments && p.installments > 1 ? ` ${p.installments}x` : ""})` : ""}
                  {p.nsu ? ` · NSU ${p.nsu}` : ""}
                </span>
                <b>{money(p.amount)}</b>
              </div>
            )) : <div className="summary-row"><span>{sale.payment_method}</span><b>{money(sale.total)}</b></div>}
            {sale.cash_received !== null && sale.cash_received !== undefined && (
              <>
                <div className="summary-row"><span>Recebido em dinheiro</span><b>{money(sale.cash_received)}</b></div>
                <div className="summary-row"><span>Troco devolvido</span><b>{money(sale.change_amount || 0)}</b></div>
              </>
            )}
          </div>
          <div>
            <h4>Totais</h4>
            <div className="summary-row"><span>Subtotal</span><b>{money(sale.subtotal ?? (sale.total + Number(sale.discount_amount || 0)))}</b></div>
            <div className="summary-row"><span>Desconto geral</span><b>-{money(Number(sale.discount_amount || 0))}</b></div>
            <div className="summary-row total-highlight"><span>Total final</span><b>{money(sale.total)}</b></div>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Fechar</button>
          {sale.status === "completed" && (
            <button type="button" className="primary" onClick={() => onPrint(sale.id)}>
              <Printer size={15} /> Imprimir comprovante
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function PurchaseDetailModal({
  purchase,
  items,
  onClose
}: {
  purchase: { number: number; supplier_name: string; total: number; created_at: string; operator_name: string | null };
  items: Array<{ id: string; product_name: string; quantity: number; unit_cost: number; line_total: number }>;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal business-modal">
        <div className="modal-head">
          <div>
            <h2>Compra #{purchase.number}</h2>
            <p>{purchase.supplier_name} · {dateTime(purchase.created_at)} · {purchase.operator_name || "—"}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <div className="table-wrap detail-table">
          <table>
            <thead><tr><th>PRODUTO</th><th className="right">QTD.</th><th className="right">CUSTO UNIT.</th><th className="right">TOTAL</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="strong">{item.product_name}</td>
                  <td className="right">{item.quantity}</td>
                  <td className="right">{money(item.unit_cost)}</td>
                  <td className="right strong">{money(item.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="purchase-total"><span>Total da entrada</span><b>{money(purchase.total)}</b></div>
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}

export function PayablePaymentsModal({
  target,
  payments,
  onClose
}: {
  target: { purchase_number: number; installment_number: number; supplier_name: string };
  payments: Array<{ id: string; amount: number; method: string; payment_date: string; operator_name: string | null }>;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal business-modal">
        <div className="modal-head">
          <div>
            <h2>Histórico de pagamentos</h2>
            <p>Compra #{target.purchase_number} · Parcela {target.installment_number} · {target.supplier_name}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        {payments.length === 0 ? (
          <div className="empty"><Clock size={22} /><span>Nenhum pagamento registrado para esta parcela.</span></div>
        ) : (
          <div className="table-wrap detail-table">
            <table>
              <thead><tr><th>DATA</th><th>FORMA</th><th>OPERADOR</th><th className="right">VALOR</th></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td>{p.payment_date}</td>
                    <td>{p.method}</td>
                    <td>{p.operator_name || "—"}</td>
                    <td className="right strong">{money(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}

export function HeldSalesModal({
  heldSales,
  onClose,
  onResume,
  onDelete
}: {
  heldSales: HeldSale[];
  onClose: () => void;
  onResume: (held: HeldSale) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal business-modal">
        <div className="modal-head">
          <div>
            <h2>Vendas em espera</h2>
            <p>Retome um atendimento pausado ou remova carrinhos antigos.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        {heldSales.length === 0 ? (
          <div className="empty"><PauseCircle size={24} /><span>Nenhuma venda pausada no momento.</span></div>
        ) : (
          <div className="held-list">
            {heldSales.map((h) => {
              let count = 0;
              try {
                const parsed = JSON.parse(h.items_json) as Array<{ quantity: number }>;
                count = parsed.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
              } catch { count = 0; }
              return (
                <div key={h.id} className="held-card">
                  <div>
                    <strong>{h.label}</strong>
                    <span>{count} item(ns){h.customer_name ? ` · ${h.customer_name}` : ""} · {dateTime(h.created_at)}</span>
                  </div>
                  <div className="actions-cell">
                    <button type="button" className="primary" onClick={() => onResume(h)}><Play size={14} /> Retomar</button>
                    <button type="button" className="table-action" onClick={() => onDelete(h.id)} title="Excluir"><Trash2 size={14} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}

export function PixQrModal({
  qr,
  amount,
  onClose,
  onCopy,
  onDynamicApproved
}: {
  qr: { mode: "static" | "dynamic"; provider: string; chargeId?: string; payload: string; svg: string; pixKey?: string };
  amount: number;
  onClose: () => void;
  onCopy: () => void;
  onDynamicApproved?: (chargeId: string, provider: string) => void;
}) {
  const [pollStatus, setPollStatus] = useState<"pending" | "approved" | "cancelled" | "expired">("pending");
  const [pollError, setPollError] = useState("");

  useEffect(() => {
    if (qr.mode !== "dynamic" || !qr.chargeId) return;
    let active = true;
    const check = async () => {
      try {
        const res = await window.smkon.checkDynamicPixStatus(qr.chargeId!);
        if (!active) return;
        setPollError("");
        setPollStatus(res.status);
        if (res.status === "approved") {
          onDynamicApproved?.(qr.chargeId!, qr.provider);
        }
      } catch (e) {
        if (active) setPollError(e instanceof Error ? e.message : "Erro ao consultar banco.");
      }
    };
    const timer = setInterval(check, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [qr.mode, qr.chargeId, qr.provider]);

  return (
    <div className="modal-backdrop">
      <div className="modal small-modal pix-modal">
        <div className="modal-head">
          <div>
            <h2>{qr.mode === "dynamic" ? `PIX Dinâmico (${qr.provider})` : "Pagamento via PIX"}</h2>
            <p>{qr.mode === "dynamic" ? "Aguardando confirmação automática do banco..." : "Mostre o QR Code ao cliente para pagamento exato."}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <div className="pix-amount">{money(amount)}</div>
        <div className="pix-qr-box" dangerouslySetInnerHTML={{ __html: qr.svg }} />
        {qr.mode === "dynamic" ? (
          <div className="pix-key-note">
            <RefreshCw size={14} className={pollStatus === "pending" ? "spin" : ""} />
            <span>
              {pollStatus === "approved"
                ? "Pagamento confirmado!"
                : pollStatus === "cancelled" || pollStatus === "expired"
                  ? "Cobrança expirada ou cancelada."
                  : `Consultando banco automaticamente... (ID ${qr.chargeId})`}
            </span>
          </div>
        ) : (
          <div className="pix-key-note"><QrCode size={14} /> Chave: <strong>{qr.pixKey}</strong></div>
        )}
        {pollError && <div className="form-error">{pollError}</div>}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onCopy}><Copy size={14} /> Copiar código</button>
          <button type="button" className="primary" onClick={onClose}>{qr.mode === "dynamic" ? "Fechar" : "Concluir"}</button>
        </div>
      </div>
    </div>
  );
}

export function PointOrderModal({
  order,
  amount,
  method,
  onClose,
  onApproved
}: {
  order: { orderId: string };
  amount: number;
  method: "Débito" | "Crédito";
  onClose: () => void;
  onApproved: (orderId: string, nsu?: string | null) => void;
}) {
  const [statusText, setStatusText] = useState("Aguardando pagamento na maquininha Point...");
  const [errorText, setErrorText] = useState("");

  useEffect(() => {
    let active = true;
    const timer = setInterval(async () => {
      try {
        const res = await window.smkon.checkPointOrder(order.orderId);
        if (!active) return;
        if (res.status === "approved") {
          setStatusText("Pagamento aprovado na maquininha!");
          onApproved(order.orderId, res.nsu);
        } else if (res.status === "cancelled") {
          setErrorText(`Operação não concluída (${res.rawStatus}).`);
        } else {
          setStatusText(`Aguardando cliente na Point (${res.rawStatus})...`);
        }
      } catch (e) {
        if (active) setErrorText(e instanceof Error ? e.message : "Erro ao consultar terminal Point.");
      }
    }, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [order.orderId]);

  return (
    <div className="modal-backdrop">
      <div className="modal small-modal pix-modal">
        <div className="modal-head">
          <div>
            <h2>Maquininha Point SmartPOS</h2>
            <p>{method} · Pedido {order.orderId}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <div className="pix-amount">{money(amount)}</div>
        <div className="pix-key-note"><CreditCard size={16} /> <span>{statusText}</span></div>
        {errorText && <div className="form-error">{errorText}</div>}
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Cancelar espera</button></div>
      </div>
    </div>
  );
}

export function SaleSuccessModal({
  result,
  storeName,
  fiscalDoc,
  fiscalBusy,
  onEmitNfce,
  onPrintDanfe,
  onClose,
  onPrint
}: {
  result: { id: string; number: number; total: number; changeAmount?: number };
  storeName?: string;
  fiscalDoc?: FiscalDocument | null;
  fiscalBusy?: boolean;
  onEmitNfce?: () => void;
  onPrintDanfe?: (docId: string) => void;
  onClose: () => void;
  onPrint: () => void;
}) {
  const shareWhatsAppReceipt = () => {
    const msg = [
      `*${storeName || "SMKON PDV"}*`,
      `Comprovante de compra · Venda #${result.number}`,
      `Total pago: *${money(result.total)}*`,
      Number(result.changeAmount || 0) > 0 ? `Troco: ${money(result.changeAmount || 0)}` : "",
      "Obrigado pela preferência!"
    ].filter(Boolean).join("\n");
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
  };

  const printGiftReceipt = () => {
    const win = window.open("", "_blank", "width=340,height=480");
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>Vale-Troca #${result.number}</title><style>
      body{font-family:monospace;padding:14px;text-align:center}
      h2{margin:0 0 6px;font-size:16px}
      hr{border:0;border-top:1px dashed #333;margin:10px 0}
      p{margin:4px 0;font-size:12px}
    </style></head><body>
      <h2>${storeName || "SMKON"}</h2>
      <p><strong>VALE-TROCA / PRESENTE</strong></p>
      <hr/>
      <p>Venda: #${result.number}</p>
      <p>Data: ${new Date().toLocaleDateString("pt-BR")}</p>
      <p>Sem exibição de valores</p>
      <hr/>
      <p>Apresente este cupom na loja para efetuar a troca.</p>
    </body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal small-modal success-modal">
        <div className="success-icon"><CheckCircle2 size={38} /></div>
        <h2>Venda #{result.number} concluída!</h2>
        <p>Total cobrado: <strong>{money(result.total)}</strong></p>
        {Number(result.changeAmount || 0) > 0 && (
          <div className="change-callout">
            <span>Troco para o cliente</span>
            <strong>{money(result.changeAmount || 0)}</strong>
          </div>
        )}
        {fiscalDoc && (
          <div className={`fiscal-status-box ${fiscalDoc.status === "authorized" ? "ok" : "warn"}`}>
            <strong>
              NFC-e #{fiscalDoc.number}: {fiscalDoc.status === "authorized" ? "Autorizada SEFAZ" : fiscalDoc.status === "contingency" ? "Contingência offline" : "Rejeitada"}
            </strong>
            <small>{fiscalDoc.c_stat} {fiscalDoc.x_motivo ? `· ${fiscalDoc.x_motivo}` : ""}</small>
          </div>
        )}
        <div className="modal-actions center-actions" style={{ flexWrap: "wrap" }}>
          <button type="button" className="secondary" onClick={onPrint}><Printer size={15} /> Recibo</button>
          <button type="button" className="secondary" onClick={printGiftReceipt}><Printer size={15} /> Vale-Troca</button>
          <button type="button" className="secondary" onClick={shareWhatsAppReceipt}>WhatsApp</button>
          {(!fiscalDoc || fiscalDoc.status === "rejected") && onEmitNfce && (
            <button type="button" className="secondary" disabled={fiscalBusy} onClick={onEmitNfce}>
              <FileCheck2 size={15} /> {fiscalBusy ? "Emitindo..." : "Emitir NFC-e"}
            </button>
          )}
          {(fiscalDoc?.status === "authorized" || fiscalDoc?.status === "contingency") && onPrintDanfe && (
            <button type="button" className="secondary" onClick={() => onPrintDanfe(fiscalDoc.id)}>
              <Printer size={15} /> DANFE NFC-e
            </button>
          )}
          <button type="button" className="primary" autoFocus onClick={onClose}>Nova venda (Enter)</button>
        </div>
      </div>
    </div>
  );
}

export function AuditLogModal({
  logs,
  onClose
}: {
  logs: AuditLogEntry[];
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal purchase-modal">
        <div className="modal-head">
          <div>
            <h2>Trilha de auditoria</h2>
            <p>Últimos eventos críticos registrados no banco local.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <div className="table-wrap detail-table">
          <table>
            <thead><tr><th>DATA</th><th>AÇÃO</th><th>ENTIDADE</th><th>DETALHES</th></tr></thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td>{dateTime(log.created_at)}</td>
                  <td className="strong">{log.action}</td>
                  <td>{log.entity_type}</td>
                  <td className="audit-details">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {logs.length === 0 && <div className="empty"><span>Nenhum evento registrado ainda.</span></div>}
        </div>
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}

export function SupplierModal({
  initial,
  error,
  onClose,
  onSave
}: {
  initial?: Supplier | null;
  error: string;
  onClose: () => void;
  onSave: (data: { id?: string; name: string; document: string; phone: string; email: string }) => Promise<void>;
}) {
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await onSave({
      id: initial?.id,
      name: String(form.get("name") || "").trim(),
      document: String(form.get("document") || "").trim(),
      phone: String(form.get("phone") || "").trim(),
      email: String(form.get("email") || "").trim()
    });
  };
  return (
    <div className="modal-backdrop">
      <form className="modal business-modal" onSubmit={handleSubmit}>
        <div className="modal-head">
          <div>
            <h2>{initial ? "Editar fornecedor" : "Novo fornecedor"}</h2>
            <p>Cadastre os dados comerciais para vincular às entradas de mercadorias.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <label>
          Nome / razão social
          <input name="name" required autoFocus maxLength={120} defaultValue={initial?.name || ""} placeholder="Ex.: Distribuidora São Paulo" />
        </label>
        <div className="form-grid">
          <label>CPF / CNPJ<input name="document" maxLength={18} defaultValue={initial?.document || ""} placeholder="Documento (opcional)" /></label>
          <label>Telefone<input name="phone" maxLength={24} defaultValue={initial?.phone || ""} placeholder="(11) 00000-0000" /></label>
          <label className="full-field">E-mail<input name="email" type="email" maxLength={160} defaultValue={initial?.email || ""} placeholder="compras@fornecedor.com.br" /></label>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" type="submit">Salvar fornecedor</button>
        </div>
      </form>
    </div>
  );
}

export function HoldPromptModal({
  defaultLabel,
  onClose,
  onConfirm
}: {
  defaultLabel: string;
  onClose: () => void;
  onConfirm: (label: string, notes: string) => Promise<void>;
}) {
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await onConfirm(String(form.get("label") || "").trim(), String(form.get("notes") || "").trim());
  };
  return (
    <div className="modal-backdrop">
      <form className="modal small-modal" onSubmit={handleSubmit}>
        <div className="modal-head">
          <div>
            <h2>Pausar venda atual</h2>
            <p>O carrinho ficará salvo na fila de espera para retomada rápida.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}><X /></button>
        </div>
        <label>
          Identificação do atendimento
          <input name="label" required autoFocus maxLength={80} defaultValue={defaultLabel} placeholder="Ex.: Cliente balcão, Maria" />
        </label>
        <label>
          Observação (opcional)
          <input name="notes" maxLength={160} placeholder="Ex.: Foi buscar outro tamanho" />
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" type="submit">Colocar em espera</button>
        </div>
      </form>
    </div>
  );
}
