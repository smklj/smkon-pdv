import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Contrast, Moon, QrCode, Search, Sun, Tag, Trash2, X } from "lucide-react";
import type { Customer, Product, Sale } from "../../types";
import type { CartItem } from "../../utils/money";
import { calcLineGrossCents, fromCents, toCents } from "../../utils/money";
import { matchScaleProduct, resolveEffectiveUnitPrice } from "../../utils/scaleBarcode";
import { sanitizeBarcode, sanitizeSearchQuery } from "../../utils/sanitize";
import { playScanBeep, useBarcodeScanner } from "../../hooks/useBarcodeScanner";
import { ModalBackdrop } from "../ModalBackdrop";

export type PosFullscreenProps = {
  authUserName: string;
  storeName: string;
  cashOpen: boolean;
  themeMode: "light" | "dark" | "contrast";
  onToggleTheme: () => void;
  products: Product[];
  customers: Customer[];
  sales: Sale[];
  cart: CartItem[];
  cartCount: number;
  itemsSubtotal: number;
  cartTotal: number;
  cartTotalCents: number;
  saleDiscountType: "value" | "percent";
  saleDiscountInput: string;
  onSaleDiscountTypeChange: (type: "value" | "percent") => void;
  onSaleDiscountInputChange: (value: string) => void;
  selectedCustomerId: string;
  onSelectCustomer: (customerId: string) => void;
  payment: string;
  onSelectPayment: (method: string) => void;
  splitEnabled: boolean;
  secondPayment: string;
  firstAmount: string;
  onSplitChange: (enabled: boolean, second?: string) => void;
  onFirstAmountChange: (value: string) => void;
  cashReceivedInput: string;
  onCashReceivedChange: (value: string) => void;
  cashPaymentPortion: number;
  cashChangePreview: number;
  cashMissingAmount: number;
  cashInsufficient: boolean;
  pixPaymentPortion: number;
  usingMulti: boolean;
  multiValid: boolean;
  splitValid: boolean;
  enableReceivablesFiado: boolean;
  enableProductPhotos: boolean;
  enableWeightedScale: boolean;
  scaleBarcodeMode: "weight" | "price";
  scannerSound: boolean;
  nextSaleNumber: number;
  busy: boolean;
  shortcutsBlocked: boolean;
  onAddToCart: (product: Product, quantity?: number) => void;
  onChangeQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onUpdateItemDiscount: (productId: string, valueStr: string) => void;
  onCheckout: () => void;
  onRequestClearCart: () => void;
  onPixQr: (amountOverride?: number) => void;
  onNavigate: (page: string) => void;
  onOpenSale: (saleId: string) => void;
  onPrintSale: (saleId: string, paperWidth: 80 | 58) => void;
  onNotify: (message: string) => void;
};

const brl = (value: number) => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pad2 = (n: number) => String(n).padStart(2, "0");

function isOutOfStock(product: Product) {
  return product.item_type !== "service" && product.stock <= 0;
}

/** Aceita leituras no formato `2*SKU`, `2xSKU` ou `1,5*SKU` e devolve quantidade + código. */
function parseMultiplier(rawValue: string): { qty: number; code: string } {
  const raw = rawValue.trim();
  const match = raw.match(/^(\d+(?:[.,]\d+)?)[*x](.+)$/i);
  if (!match) return { qty: 1, code: raw };
  const parsedQty = Number(match[1].replace(",", "."));
  if (!Number.isFinite(parsedQty) || parsedQty <= 0) return { qty: 1, code: raw };
  return { qty: parsedQty, code: match[2].trim() };
}

function formatSaleDate(raw: string) {
  if (!raw) return "—";
  const s = String(raw).trim();
  const iso = /[zZ]|[+-]\d{2}:\d{2}$/.test(s) ? s : s.replace(" ", "T") + "Z";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("pt-BR");
}

function BoxIcon() {
  return (
    <svg viewBox="0 0 96 96" className="posx-box-icon" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round">
        <path d="M16 30 L48 13 L80 30 V66 L48 83 L16 66 Z" />
        <path d="M16 30 L48 47 L80 30" />
        <path d="M48 47 V83" />
        <path d="M28 61 H37 M28 68 H37" />
        <path d="M60 56 H70 M60 63 H70" />
      </g>
    </svg>
  );
}

function ShortcutLegend({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="posx-legend">
      {items.map(([key, label]) => (
        <div className="posx-legend-row" key={key}>
          <b>{key}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

function FieldBox({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`posx-box ${className}`}>{children}</div>;
}

export function PosFullscreen(props: PosFullscreenProps) {
  const {
    authUserName,
    cashOpen,
    themeMode,
    onToggleTheme,
    products,
    customers,
    sales,
    cart,
    cartCount,
    cartTotal,
    cartTotalCents,
    saleDiscountType,
    saleDiscountInput,
    onSaleDiscountTypeChange,
    onSaleDiscountInputChange,
    selectedCustomerId,
    onSelectCustomer,
    payment,
    onSelectPayment,
    splitEnabled,
    secondPayment,
    firstAmount,
    onSplitChange,
    onFirstAmountChange,
    cashReceivedInput,
    onCashReceivedChange,
    cashPaymentPortion,
    cashChangePreview,
    cashMissingAmount,
    cashInsufficient,
    pixPaymentPortion,
    usingMulti,
    multiValid,
    splitValid,
    enableReceivablesFiado,
    enableProductPhotos,
    enableWeightedScale,
    scaleBarcodeMode,
    scannerSound,
    nextSaleNumber,
    busy,
    shortcutsBlocked,
    onAddToCart,
    onChangeQty,
    onRemoveItem,
    onUpdateItemDiscount,
    onCheckout,
    onRequestClearCart,
    onPixQr,
    onNavigate,
    onOpenSale,
    onPrintSale,
    onNotify
  } = props;

  const [now, setNow] = useState(() => new Date());
  const [qtyInput, setQtyInput] = useState("1");
  const [descInput, setDescInput] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountDraft, setDiscountDraft] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedQuery, setAdvancedQuery] = useState("");
  const [alterOpen, setAlterOpen] = useState(false);
  const [locateOpen, setLocateOpen] = useState(false);
  const [locateQuery, setLocateQuery] = useState("");

  const descRef = useRef<HTMLInputElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);
  const qtyRef = useRef<HTMLInputElement | null>(null);
  const pay1Ref = useRef<HTMLSelectElement | null>(null);
  const customerRef = useRef<HTMLSelectElement | null>(null);
  const discountRef = useRef<HTMLInputElement | null>(null);
  const previousTotalRef = useRef(cartTotalCents);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Sempre que o total muda com pagamento dividido ativo, mantém a primeira parcela válida.
  useEffect(() => {
    if (previousTotalRef.current === cartTotalCents) return;
    previousTotalRef.current = cartTotalCents;
    if (!splitEnabled || usingMulti) return;
    if (cartTotalCents <= 0) return;
    const firstCents = Math.max(0, toCents(firstAmount));
    if (firstCents <= 0 || firstCents >= cartTotalCents) {
      onFirstAmountChange(fromCents(Math.round(cartTotalCents / 2)).toFixed(2));
    }
  }, [cartTotalCents, splitEnabled, usingMulti, firstAmount, onFirstAmountChange]);

  const localModalOpen = discountOpen || advancedOpen || alterOpen || locateOpen;

  const dateTimeText = `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const clockText = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

  const descMatches = useMemo(() => {
    const term = descInput.trim().toLowerCase();
    if (!term) return [];
    const list = products.filter((p) =>
      `${p.name} ${p.sku} ${p.barcode || ""} ${p.size || ""} ${p.color || ""}`.toLowerCase().includes(term)
    );
    list.sort((a, b) => {
      const score = (p: Product) => {
        const name = p.name.toLowerCase();
        if (name === term || p.sku.toLowerCase() === term || (p.barcode || "").toLowerCase() === term) return 0;
        if (name.startsWith(term)) return 1;
        return 2;
      };
      return score(a) - score(b) || a.name.localeCompare(b.name);
    });
    return list.slice(0, 24);
  }, [products, descInput]);

  const previewProduct = useMemo(() => {
    if (selectedProductId) {
      const selected = products.find((p) => p.id === selectedProductId);
      if (selected) return selected;
    }
    if (descMatches.length) return descMatches[0];
    const term = codeInput.trim().toLowerCase();
    if (term) {
      const exact = products.find(
        (p) => (p.barcode || "").trim().toLowerCase() === term || p.sku.trim().toLowerCase() === term
      );
      if (exact) return exact;
    }
    return null;
  }, [products, selectedProductId, descMatches, codeInput]);

  const variantOptions = useMemo(() => {
    if (!previewProduct) return [];
    if (descMatches.length && (descInput.trim() || previewProduct.size || previewProduct.color)) {
      const withVariant = descMatches.filter((p) => p.size || p.color || p.id === previewProduct.id || p.name === previewProduct.name);
      if (withVariant.length > 1) return withVariant;
    }
    const sameName = products.filter((p) => p.name === previewProduct.name && (p.size || p.color || p.id === previewProduct.id));
    return sameName.length > 1 ? sameName : [];
  }, [descMatches, descInput, previewProduct, products]);

  const parsedQty = useMemo(() => {
    const parsed = Number(qtyInput.trim().replace(",", "."));
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 1000) / 1000 : 1;
  }, [qtyInput]);

  const previewUnitPrice = previewProduct ? resolveEffectiveUnitPrice(previewProduct, parsedQty) : 0;

  const grossTotal = useMemo(() => {
    const cents = cart.reduce((sum, item) => {
      const unit = resolveEffectiveUnitPrice(item.product, item.quantity);
      return sum + calcLineGrossCents(unit, item.quantity);
    }, 0);
    return fromCents(cents);
  }, [cart]);

  const lastCompletedSale = useMemo(() => {
    return sales
      .filter((s) => s.status === "completed")
      .slice()
      .sort((a, b) => (Number(b.number) || 0) - (Number(a.number) || 0))[0] || null;
  }, [sales]);

  const pay1Value = payment === "Dinheiro" ? "A VISTA" : payment;
  const paymentOptions = ["A VISTA", "PIX", "Débito", "Crédito"];
  if (enableReceivablesFiado) paymentOptions.push("Crediário");
  const secondPaymentOptions = ["PIX", "Dinheiro", "Débito", "Crédito"];
  if (enableReceivablesFiado) secondPaymentOptions.push("Crediário");

  const splitActive = splitEnabled && !usingMulti;
  const firstBoxValue = splitActive ? firstAmount : cartTotal.toFixed(2).replace(".", ",");
  const secondBoxValue = splitActive
    ? fromCents(Math.max(0, cartTotalCents - Math.max(0, toCents(firstAmount)))).toFixed(2).replace(".", ",")
    : "0,00";
  const hasCashPortion = cashPaymentPortion > 0;

  const checkoutDisabled =
    !cart.length ||
    busy ||
    cashInsufficient ||
    (usingMulti ? !multiValid : splitEnabled ? !splitValid : false);

  // ---------- Ações de produto ----------
  function focusDesc() {
    window.setTimeout(() => {
      descRef.current?.focus();
      descRef.current?.select();
    }, 0);
  }

  function submitProduct(product: Product, qty: number) {
    if (isOutOfStock(product)) {
      onNotify("Produto sem estoque disponível.");
      return false;
    }
    onAddToCart(product, qty);
    if (scannerSound) playScanBeep("ok");
    setQtyInput("1");
    setSelectedProductId(null);
    setShowSuggestions(false);
    return true;
  }

  function addFromDescription() {
    const term = descInput.trim();
    if (!term) {
      if (previewProduct) {
        if (submitProduct(previewProduct, parsedQty)) focusDesc();
      } else {
        focusDesc();
      }
      return;
    }
    let product = previewProduct;
    if (!product) {
      if (descMatches.length === 1) product = descMatches[0];
      else if (descMatches.length > 1) {
        onNotify("Vários produtos encontrados. Selecione um na lista.");
        setShowSuggestions(true);
        return;
      }
    }
    if (!product) {
      onNotify(`Nenhum produto encontrado para "${term}".`);
      return;
    }
    if (submitProduct(product, parsedQty)) {
      setDescInput("");
      focusDesc();
    }
  }

  function pickSuggestion(product: Product) {
    setSelectedProductId(product.id);
    setDescInput(product.name);
    setShowSuggestions(false);
    window.setTimeout(() => descRef.current?.focus(), 0);
  }

  function addFromBarcode() {
    if (!codeInput.trim()) {
      codeRef.current?.focus();
      return;
    }
    processBarcode(codeInput);
  }

  function processBarcode(rawInput: string) {
    const raw = sanitizeBarcode(rawInput);
    if (!raw) return;
    if (enableWeightedScale) {
      const scaleHit = matchScaleProduct(raw, products, scaleBarcodeMode);
      if (scaleHit) {
        if (submitProduct(scaleHit.product, scaleHit.quantity)) {
          setCodeInput("");
          onNotify(`Balança: ${scaleHit.product.name} (${scaleHit.quantity} ${scaleHit.product.unit || "KG"})`);
        }
        focusDesc();
        return;
      }
    }
    const parsed = parseMultiplier(raw);
    const term = parsed.code.toLocaleLowerCase();
    const exact = products.find((p) => (p.barcode || "").trim().toLocaleLowerCase() === term)
      || products.find((p) => (p.sku || "").trim().toLocaleLowerCase() === term);
    if (exact) {
      if (submitProduct(exact, parsed.qty)) {
        setCodeInput("");
        focusDesc();
      }
      return;
    }
    const matches = products.filter((p) => `${p.name} ${p.sku} ${p.barcode || ""}`.toLowerCase().includes(term));
    if (matches.length === 1) {
      if (submitProduct(matches[0], parsed.qty)) {
        setCodeInput("");
        focusDesc();
      }
      return;
    }
    if (scannerSound) playScanBeep("error");
    onNotify(matches.length > 1 ? "Leitura ambígua. Informe o código completo ou use a pesquisa por descrição." : `Código não encontrado: ${parsed.code}`);
    codeRef.current?.focus();
    codeRef.current?.select();
  }

  // Leitor global (HID): ativo quando nenhum modal está aberto e nenhum input está focado.
  useBarcodeScanner({
    enabled: !localModalOpen && !shortcutsBlocked,
    onScan: (rawCode) => processBarcode(rawCode)
  });

  // ---------- Ações gerais ----------
  function openDiscountModal() {
    setDiscountDraft(saleDiscountType === "percent" ? saleDiscountInput : "");
    setDiscountOpen(true);
    window.setTimeout(() => discountRef.current?.select(), 50);
  }

  function applyDiscount(e?: FormEvent) {
    e?.preventDefault();
    onSaleDiscountTypeChange("percent");
    onSaleDiscountInputChange(discountDraft.replace(",", "."));
    setDiscountOpen(false);
    onNotify(discountDraft.trim() ? "Desconto geral aplicado." : "Desconto geral removido.");
    focusDesc();
  }

  function clearDiscount() {
    onSaleDiscountTypeChange("value");
    onSaleDiscountInputChange("");
    setDiscountDraft("");
    setDiscountOpen(false);
    onNotify("Desconto geral removido.");
    focusDesc();
  }

  function startNewSale() {
    if (cart.length) {
      onRequestClearCart();
      return;
    }
    focusDesc();
  }

  function removeLastItem() {
    if (!cart.length) {
      onNotify("Nenhum item no carrinho para excluir.");
      return;
    }
    const last = cart[cart.length - 1];
    onRemoveItem(last.product.id);
    onNotify(`Item excluído: ${last.product.name}`);
    focusDesc();
  }

  function printSale(paperWidth: 80 | 58) {
    if (!lastCompletedSale) {
      onNotify("Nenhuma venda concluída disponível para imprimir.");
      return;
    }
    onPrintSale(lastCompletedSale.id, paperWidth);
  }

  function cancelSale() {
    if (!cart.length) {
      onNotify("Nenhuma venda em andamento para cancelar.");
      return;
    }
    onRequestClearCart();
  }

  function focusPayment() {
    pay1Ref.current?.focus();
  }

  function focusCustomer() {
    customerRef.current?.focus();
  }

  function handleDescKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      addFromDescription();
    } else if (e.key === "Escape" && descInput) {
      e.preventDefault();
      setDescInput("");
      setSelectedProductId(null);
      setShowSuggestions(false);
    } else if (e.key === "ArrowDown" && descMatches.length) {
      e.preventDefault();
      pickSuggestion(descMatches[0]);
    }
  }

  // ---------- Atalhos de teclado (mapa do mockup) ----------
  useEffect(() => {
    if (localModalOpen || shortcutsBlocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      const isEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target?.isContentEditable);

      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (!cart.length || busy) {
          if (!cart.length) onNotify("Adicione produtos para finalizar a venda.");
          return;
        }
        onCheckout();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      switch (e.key) {
        case "F1": e.preventDefault(); openDiscountModal(); return;
        case "F2": e.preventDefault(); startNewSale(); return;
        case "F3": e.preventDefault(); setAdvancedQuery(""); setAdvancedOpen(true); return;
        case "F4": e.preventDefault(); setAlterOpen(true); return;
        case "F5": e.preventDefault(); focusPayment(); return;
        case "F6": e.preventDefault(); removeLastItem(); return;
        case "F7": e.preventDefault(); printSale(80); return;
        case "F8": e.preventDefault(); printSale(58); return;
        case "F9": e.preventDefault(); setLocateQuery(""); setLocateOpen(true); return;
        case "F10": e.preventDefault(); focusCustomer(); return;
        case "F11": e.preventDefault(); cancelSale(); return;
        default: break;
      }

      if (e.key === "Escape") {
        if (isEditable && descInput) {
          setDescInput("");
          setSelectedProductId(null);
          setShowSuggestions(false);
        } else if (isEditable) {
          descRef.current?.focus();
        }
        return;
      }
      if (isEditable) return;
      const key = e.key.toLowerCase();
      if (key === "d") { e.preventDefault(); descRef.current?.focus(); descRef.current?.select(); }
      else if (key === "q") { e.preventDefault(); qtyRef.current?.focus(); qtyRef.current?.select(); }
      else if (key === "p") { e.preventDefault(); onNavigate("Produtos"); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localModalOpen, shortcutsBlocked, cart, cart.length, busy, descInput, saleDiscountType, saleDiscountInput, lastCompletedSale]);

  const advancedMatches = useMemo(() => {
    const term = advancedQuery.trim().toLowerCase();
    const list = term
      ? products.filter((p) => `${p.name} ${p.sku} ${p.barcode || ""} ${p.size || ""} ${p.color || ""}`.toLowerCase().includes(term))
      : products;
    return list.slice(0, 80);
  }, [products, advancedQuery]);

  const locateMatches = useMemo(() => {
    const term = locateQuery.trim().toLowerCase();
    const list = sales
      .slice()
      .sort((a, b) => (Number(b.number) || 0) - (Number(a.number) || 0))
      .filter((s) => !term || `#${s.number} ${s.customer_name || ""} ${s.operator_name || ""} ${s.payment_method}`.toLowerCase().includes(term));
    return list.slice(0, 60);
  }, [sales, locateQuery]);

  const discountPreviewCents = useMemo(() => {
    const pct = Number(discountDraft.trim().replace(",", "."));
    if (!Number.isFinite(pct) || pct <= 0) return 0;
    const clamped = Math.min(100, pct);
    return Math.round((Math.max(0, toCents(props.itemsSubtotal)) * clamped) / 100);
  }, [discountDraft, props.itemsSubtotal]);

  const logoSrc = themeMode === "dark" || themeMode === "contrast"
    ? "./branding/logo-vertical-dark.webp"
    : "./branding/logo-vertical-light.webp";

  return (
    <section className="posx-screen" aria-label="Frente de caixa em tela cheia">
      <header className="posx-header">
        <div className="posx-header-left">
          <h1 className="posx-status">
            {cart.length > 0 ? "VENDA EM ANDAMENTO" : "CAIXA LIVRE"}
            <span>
              {" - "}
              {cart.length > 0
                ? `Alt+F para finalizar · ${cartCount} item(ns)`
                : "Pressione F2 para iniciar a venda"}
            </span>
          </h1>
        </div>
        <div className="posx-header-right">
          <button
            type="button"
            className="posx-theme-btn"
            onClick={onToggleTheme}
            title={`Alternar tema (Atual: ${themeMode === "dark" ? "Escuro" : themeMode === "contrast" ? "Alto Contraste" : "Claro"})`}
            aria-label="Alternar tema"
          >
            {themeMode === "dark" ? <Moon size={15} /> : themeMode === "contrast" ? <Contrast size={15} /> : <Sun size={15} />}
          </button>
          <div className="posx-clock" aria-label={`Hora atual ${clockText}`}>{clockText}</div>
        </div>
      </header>

      <div className="posx-meta-row">
        <label className="posx-meta-field posx-meta-sale">
          <span>Nr. Venda:</span>
          <input readOnly value={String(nextSaleNumber)} aria-label="Número da venda" />
        </label>
        <label className="posx-meta-field posx-meta-date">
          <span>Data Venda:</span>
          <input readOnly value={dateTimeText} aria-label="Data e hora da venda" />
        </label>
        <label className="posx-meta-field posx-meta-customer">
          <span>Cliente:</span>
          <select
            ref={customerRef}
            value={selectedCustomerId}
            onChange={(e) => onSelectCustomer(e.target.value)}
            aria-label="Cliente da venda"
          >
            <option value="">CLIENTE PADRÃO</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.document ? ` · ${c.document}` : ""}</option>
            ))}
          </select>
        </label>
        {!cashOpen && (
          <span className="posx-cash-warning" role="status">Caixa fechado — abra o caixa para finalizar vendas.</span>
        )}
      </div>

      <div className="posx-entry-row">
        <label className="posx-entry-qty">
          <span>(Q) Qtd</span>
          <input
            ref={qtyRef}
            type="text"
            inputMode="decimal"
            value={qtyInput}
            onChange={(e) => setQtyInput(e.target.value.replace(/[^\d.,]/g, "").slice(0, 8))}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); descRef.current?.focus(); } }}
            aria-label="Quantidade"
          />
        </label>
        <div className="posx-entry-desc">
          <span className="posx-entry-label">Descrição</span>
          <div className="posx-desc-wrap">
            <input
              ref={descRef}
              autoFocus
              type="text"
              value={descInput}
              onChange={(e) => {
                setDescInput(sanitizeSearchQuery(e.target.value));
                setSelectedProductId(null);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => window.setTimeout(() => setShowSuggestions(false), 140)}
              onKeyDown={handleDescKeyDown}
              placeholder="Digite a descrição, SKU ou código do produto..."
              aria-label="Descrição do produto"
              autoComplete="off"
            />
            {showSuggestions && descMatches.length > 0 && (
              <div className="posx-suggestions" role="listbox" aria-label="Produtos encontrados">
                {descMatches.slice(0, 8).map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    role="option"
                    aria-selected={previewProduct?.id === p.id}
                    className={`posx-suggestion ${previewProduct?.id === p.id ? "active" : ""}`}
                    onMouseDown={(e) => { e.preventDefault(); pickSuggestion(p); }}
                  >
                    <span className="posx-suggestion-name">
                      {p.name}
                      {(p.size || p.color) ? ` · ${[p.size, p.color].filter(Boolean).join(" / ")}` : ""}
                    </span>
                    <span className="posx-suggestion-meta">
                      {p.sku} · {brl(resolveEffectiveUnitPrice(p, parsedQty))} · {p.item_type === "service" ? "Serviço" : `${p.stock} ${p.unit || "un."}`}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <label className="posx-entry-variant">
          <span>Grade/Variação</span>
          <select
            value={variantOptions.length ? previewProduct?.id || "" : ""}
            disabled={variantOptions.length === 0}
            onChange={(e) => {
              const product = products.find((p) => p.id === e.target.value);
              if (product) {
                setSelectedProductId(product.id);
                setDescInput(product.name);
              }
            }}
            aria-label="Grade ou variação"
          >
            {variantOptions.length === 0 && <option value="">—</option>}
            {variantOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.size, p.color].filter(Boolean).join(" · ") || p.sku || "Padrão"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="posx-main-grid">
        <div className="posx-left">
          <div className="posx-top-grid">
            <div className="posx-preview" aria-label="Pré-visualização do produto">
              {previewProduct && enableProductPhotos && previewProduct.image_data ? (
                <img src={previewProduct.image_data} alt={previewProduct.name} className="posx-preview-img" />
              ) : (
                <BoxIcon />
              )}
              {previewProduct && (
                <div className="posx-preview-caption">
                  <b>{previewProduct.name}</b>
                  <span>
                    {(previewProduct.size || previewProduct.color)
                      ? `${[previewProduct.size, previewProduct.color].filter(Boolean).join(" · ")} · `
                      : ""}
                    {previewProduct.item_type === "service" ? "Serviço" : `${previewProduct.stock} ${previewProduct.unit || "un."}`}
                  </span>
                </div>
              )}
            </div>
            <div className="posx-code-area">
              <label className="posx-field-label" htmlFor="posx-barcode-input">Código Barras</label>
              <small className="posx-hint">(D Pesquisa por descrição / F3 Pesquisa avançada)</small>
              <input
                id="posx-barcode-input"
                ref={codeRef}
                className="posx-input"
                value={codeInput}
                onChange={(e) => setCodeInput(sanitizeBarcode(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); addFromBarcode(); }
                }}
                placeholder="Bipe ou digite o código e pressione Enter"
                aria-label="Código de barras"
                autoComplete="off"
              />
              <label className="posx-field-label posx-unit-label" htmlFor="posx-unit-input">Valor Unitário</label>
              <input
                id="posx-unit-input"
                className="posx-input posx-unit-input"
                readOnly
                value={previewProduct ? brl(previewUnitPrice) : ""}
                placeholder=""
                aria-label="Valor unitário"
              />
            </div>
          </div>

          <div className="posx-pay-rows">
            <div className="posx-pay-row">
              <label htmlFor="posx-pay1">Forma Pgto (1):</label>
              <select
                id="posx-pay1"
                ref={pay1Ref}
                value={pay1Value}
                onChange={(e) => {
                  const v = e.target.value;
                  onSelectPayment(v === "A VISTA" ? "Dinheiro" : v);
                  if (v !== "Dinheiro" && v !== "A VISTA" && !splitEnabled) onCashReceivedChange("");
                }}
              >
                {paymentOptions.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <div className={`posx-amount-box ${splitActive ? "editable" : ""}`}>
                <span>R$</span>
                <input
                  value={firstBoxValue}
                  readOnly={!splitActive}
                  inputMode="decimal"
                  aria-label="Valor da forma de pagamento 1"
                  onChange={(e) => onFirstAmountChange(e.target.value.replace(/[^\d.,]/g, "").slice(0, 12))}
                />
              </div>
              <button
                type="button"
                className="posx-qr-btn"
                onClick={() => onPixQr(pixPaymentPortion > 0 ? undefined : cartTotal)}
                disabled={cartTotal <= 0}
                title="Gerar QR Code PIX"
                aria-label="Gerar QR Code PIX"
              >
                <QrCode size={18} />
              </button>
            </div>
            <div className="posx-pay-row">
              <label htmlFor="posx-pay2">Forma Pgto (2):</label>
              <select
                id="posx-pay2"
                value={splitActive ? secondPayment : ""}
                onChange={(e) => {
                  const value = e.target.value;
                  if (!value) {
                    onSplitChange(false);
                    return;
                  }
                  const half = cartTotalCents > 0 ? fromCents(Math.round(cartTotalCents / 2)).toFixed(2) : "";
                  onSplitChange(true, value);
                  if (!half) onFirstAmountChange("");
                }}
                aria-label="Segunda forma de pagamento"
              >
                <option value="">—</option>
                {secondPaymentOptions.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <div className="posx-amount-box">
                <span>R$</span>
                <input readOnly value={secondBoxValue} aria-label="Valor da forma de pagamento 2" />
              </div>
              <span className="posx-pay-spacer" aria-hidden="true" />
            </div>
          </div>

          <div className="posx-totals-row">
            <label className="posx-total-field">
              <span>Total Bruto:</span>
              <FieldBox>{brl(grossTotal)}</FieldBox>
            </label>
            <label className="posx-total-field posx-seller-field">
              <span>Vendedor:</span>
              <FieldBox>{authUserName}</FieldBox>
            </label>
            <label className="posx-total-field posx-items-field">
              <span>Qtd. Itens:</span>
              <FieldBox>{cartCount}</FieldBox>
            </label>
          </div>

          <div className="posx-bottom-left">
            <ShortcutLegend
              items={[
                ["F1", "Aplicar Desc. Geral %"],
                ["F2", "Nova Venda"],
                ["F3", "Localizar Prod."],
                ["F4", "Alterar Venda"],
                ["F5", "Forma Pgto"],
                ["F6", "Excluir Prod."],
                ["Q", "Alterar Qtd."]
              ]}
            />
            <ShortcutLegend
              items={[
                ["F7", "Imprimir Cupom 80mm"],
                ["F8", "Imprimir Cupom 58mm"],
                ["F9", "Localizar Venda"],
                ["F10", "Selecionar Cliente"],
                ["F11", "Cancelar / Excluir Venda"],
                ["ALT + F", "= Finalizar Venda"],
                ["P", "= Produtos"]
              ]}
            />
            <div className="posx-actions">
              <button type="button" className="posx-btn posx-btn-primary" onClick={startNewSale}>
                Nova Venda
              </button>
              <button
                type="button"
                className="posx-btn posx-btn-outline"
                onClick={onCheckout}
                disabled={checkoutDisabled}
                title="ALT + F"
              >
                {busy ? "Processando..." : "Finalizar Venda"}
              </button>
              <button type="button" className="posx-btn posx-btn-outline" onClick={() => onNavigate("Vendas")}>
                Tela vendas Completa
              </button>
              <button type="button" className="posx-btn posx-btn-danger" onClick={() => onNavigate("Visão geral")}>
                Sair
              </button>
            </div>
          </div>
        </div>

        <div className="posx-right">
          <div className={`posx-logo-card ${cart.length ? "with-cart" : ""}`}>
            {cart.length === 0 ? (
              <img className="posx-logo" src={logoSrc} alt="SMKON PDV" draggable={false} />
            ) : (
              <div className="posx-cart-panel">
                <div className="posx-cart-head">
                  <b>Itens da venda</b>
                  <span>{cartCount} item(ns) · F4 altera</span>
                </div>
                <div className="posx-cart-list">
                  {cart.map((item) => {
                    const unit = resolveEffectiveUnitPrice(item.product, item.quantity);
                    const gross = fromCents(calcLineGrossCents(unit, item.quantity));
                    const net = fromCents(
                      Math.max(0, calcLineGrossCents(unit, item.quantity) - Math.max(0, toCents(item.discountAmount)))
                    );
                    return (
                      <div className="posx-cart-item" key={item.product.id}>
                        <div className="posx-cart-info">
                          <b>
                            {item.product.name}
                            {(item.product.size || item.product.color) ? ` · ${[item.product.size, item.product.color].filter(Boolean).join("/")}` : ""}
                          </b>
                          <span>{brl(unit)} / {item.product.unit || "un."}{item.discountAmount > 0 ? ` · desc. ${brl(item.discountAmount)}` : ""}</span>
                        </div>
                        <div className="posx-cart-qty">
                          <button type="button" onClick={() => onChangeQty(item.product.id, -1)} aria-label={`Diminuir ${item.product.name}`}>−</button>
                          <strong>{item.quantity}</strong>
                          <button type="button" onClick={() => onChangeQty(item.product.id, 1)} aria-label={`Aumentar ${item.product.name}`}>+</button>
                        </div>
                        <div className="posx-cart-value">
                          <strong>{brl(net)}</strong>
                          {item.discountAmount > 0 && <small>{brl(gross)}</small>}
                        </div>
                        <button
                          type="button"
                          className="posx-cart-remove"
                          onClick={() => onRemoveItem(item.product.id)}
                          aria-label={`Excluir ${item.product.name}`}
                          title="Excluir produto"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="posx-total-card">
            <div className="posx-total-label">TOTAL LÍQUIDO</div>
            <div className="posx-total-value">{brl(cartTotal)}</div>
            <div className="posx-total-divider" />
            <div className="posx-paid-grid">
              <label className="posx-paid-field">
                <span>TOTAL PAGO</span>
                <div className={`posx-paid-box ${hasCashPortion ? "editable" : ""}`}>
                  <span>R$</span>
                  {hasCashPortion ? (
                    <input
                      value={cashReceivedInput}
                      onChange={(e) => onCashReceivedChange(e.target.value.replace(/[^\d.,]/g, "").slice(0, 12))}
                      inputMode="decimal"
                      placeholder="0,00"
                      aria-label="Total pago em dinheiro"
                    />
                  ) : (
                    <input readOnly value={cart.length ? cartTotal.toFixed(2).replace(".", ",") : "0,00"} aria-label="Total pago" />
                  )}
                </div>
              </label>
              <div className="posx-paid-field">
                <span>TROCO</span>
                <div className={`posx-paid-box ${cashInsufficient ? "warning" : ""}`}>
                  <span>R$</span>
                  <input
                    readOnly
                    value={
                      hasCashPortion
                        ? (cashInsufficient ? `-${cashMissingAmount.toFixed(2).replace(".", ",")}` : cashChangePreview.toFixed(2).replace(".", ","))
                        : "0,00"
                    }
                    aria-label="Troco"
                  />
                </div>
              </div>
            </div>
            {splitActive && (
              <div className={`posx-split-hint ${splitValid ? "" : "warning"}`}>
                {splitValid ? "Pagamento dividido em 2 formas." : "Informe um valor válido para a 1ª forma (menor que o total)."}
              </div>
            )}
            {usingMulti && !multiValid && <div className="posx-split-hint warning">Pagamento múltiplo pendente de conferência.</div>}
          </div>
        </div>
      </div>

      {/* Modal: desconto geral (%) — F1 */}
      {discountOpen && (
        <ModalBackdrop onClose={() => { setDiscountOpen(false); focusDesc(); }}>
          <form className="modal small-modal" onSubmit={applyDiscount}>
            <div className="modal-head">
              <div>
                <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><Tag size={18} /> Desconto geral (%)</h2>
                <p>Aplica o desconto percentual sobre o subtotal atual da venda ({brl(props.itemsSubtotal)}).</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => { setDiscountOpen(false); focusDesc(); }}><X size={18} /></button>
            </div>
            <label>
              Percentual de desconto (%)
              <input
                ref={discountRef}
                autoFocus
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={discountDraft}
                onChange={(e) => setDiscountDraft(e.target.value)}
                placeholder="0"
              />
            </label>
            <div className="posx-discount-preview">
              Desconto calculado: <b>-{brl(fromCents(discountPreviewCents))}</b>
            </div>
            <div className="modal-actions" style={{ justifyContent: "space-between" }}>
              <button type="button" className="secondary" onClick={clearDiscount}>Remover desconto</button>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="secondary" onClick={() => { setDiscountOpen(false); focusDesc(); }}>Cancelar</button>
                <button type="submit" className="primary">Aplicar desconto</button>
              </div>
            </div>
          </form>
        </ModalBackdrop>
      )}

      {/* Modal: pesquisa avançada de produtos — F3 */}
      {advancedOpen && (
        <ModalBackdrop onClose={() => { setAdvancedOpen(false); focusDesc(); }}>
          <div className="modal posx-search-modal">
            <div className="modal-head">
              <div>
                <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><Search size={18} /> Pesquisa avançada de produtos</h2>
                <p>Busque por descrição, SKU, código de barras, grade ou cor e adicione ao caixa.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => { setAdvancedOpen(false); focusDesc(); }}><X size={18} /></button>
            </div>
            <div className="searchbox compact">
              <Search size={16} />
              <input
                autoFocus
                value={advancedQuery}
                onChange={(e) => setAdvancedQuery(sanitizeSearchQuery(e.target.value))}
                placeholder="Pesquisar produtos..."
                aria-label="Pesquisar produtos"
              />
            </div>
            <div className="posx-search-list">
              {advancedMatches.length === 0 && <div className="posx-search-empty">Nenhum produto encontrado.</div>}
              {advancedMatches.map((p) => {
                const out = isOutOfStock(p);
                return (
                  <button
                    type="button"
                    key={p.id}
                    className="posx-search-item"
                    disabled={out}
                    onClick={() => {
                      if (submitProduct(p, 1)) {
                        onNotify(`Adicionado: ${p.name}`);
                        setAdvancedOpen(false);
                        focusDesc();
                      }
                    }}
                  >
                    <span className="posx-search-item-name">
                      {p.name}
                      {(p.size || p.color) ? ` · ${[p.size, p.color].filter(Boolean).join(" / ")}` : ""}
                    </span>
                    <span className="posx-search-item-meta">
                      {p.sku} · {brl(p.price)} · {p.item_type === "service" ? "Serviço" : out ? "Sem estoque" : `${p.stock} ${p.unit || "un."}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* Modal: alterar venda — F4 */}
      {alterOpen && (
        <ModalBackdrop onClose={() => { setAlterOpen(false); focusDesc(); }}>
          <div className="modal posx-alter-modal">
            <div className="modal-head">
              <div>
                <h2>Alterar venda</h2>
                <p>Ajuste quantidades, descontos por item ou remova produtos do carrinho atual.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => { setAlterOpen(false); focusDesc(); }}><X size={18} /></button>
            </div>
            {cart.length === 0 ? (
              <div className="posx-search-empty">Nenhum item no carrinho.</div>
            ) : (
              <div className="posx-alter-list">
                {cart.map((item) => {
                  const unit = resolveEffectiveUnitPrice(item.product, item.quantity);
                  const gross = fromCents(calcLineGrossCents(unit, item.quantity));
                  const net = fromCents(
                    Math.max(0, calcLineGrossCents(unit, item.quantity) - Math.max(0, toCents(item.discountAmount)))
                  );
                  return (
                    <div className="posx-alter-row" key={item.product.id}>
                      <div className="posx-alter-info">
                        <b>{item.product.name}</b>
                        <span>{brl(unit)} / {item.product.unit || "un."} · estoque {item.product.item_type === "service" ? "—" : item.product.stock}</span>
                        <label className="posx-alter-discount">
                          Desconto R$
                          <input
                            type="number"
                            min="0"
                            max={gross}
                            step="0.01"
                            value={item.discountAmount || ""}
                            placeholder="0,00"
                            onChange={(e) => onUpdateItemDiscount(item.product.id, e.target.value)}
                          />
                        </label>
                      </div>
                      <div className="posx-alter-right">
                        <div className="posx-cart-qty">
                          <button type="button" onClick={() => onChangeQty(item.product.id, -1)} aria-label={`Diminuir ${item.product.name}`}>−</button>
                          <strong>{item.quantity}</strong>
                          <button type="button" onClick={() => onChangeQty(item.product.id, 1)} aria-label={`Aumentar ${item.product.name}`}>+</button>
                        </div>
                        <strong className="posx-alter-total">{brl(net)}</strong>
                        <button type="button" className="posx-cart-remove" onClick={() => onRemoveItem(item.product.id)} aria-label={`Excluir ${item.product.name}`}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="posx-alter-summary">
              <span>Subtotal: <b>{brl(props.itemsSubtotal)}</b></span>
              <span>Desconto geral (%): <b>-{brl(fromCents(toCents(Math.max(0, props.itemsSubtotal - cartTotal))))}</b></span>
              <span>Total: <b>{brl(cartTotal)}</b></span>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => { setAlterOpen(false); focusDesc(); }}>Concluir alterações</button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* Modal: localizar venda — F9 */}
      {locateOpen && (
        <ModalBackdrop onClose={() => { setLocateOpen(false); focusDesc(); }}>
          <div className="modal posx-search-modal">
            <div className="modal-head">
              <div>
                <h2>Localizar venda</h2>
                <p>Consulte vendas recentes, abra os detalhes ou reimprima o cupom.</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => { setLocateOpen(false); focusDesc(); }}><X size={18} /></button>
            </div>
            <div className="searchbox compact">
              <Search size={16} />
              <input
                autoFocus
                value={locateQuery}
                onChange={(e) => setLocateQuery(sanitizeSearchQuery(e.target.value))}
                placeholder="Buscar por nº da venda, cliente, operador ou pagamento..."
                aria-label="Buscar venda"
              />
            </div>
            <div className="posx-search-list">
              {locateMatches.length === 0 && <div className="posx-search-empty">Nenhuma venda encontrada.</div>}
              {locateMatches.map((s) => (
                <div className="posx-sale-row" key={s.id}>
                  <button
                    type="button"
                    className="posx-sale-main"
                    onClick={() => {
                      setLocateOpen(false);
                      onOpenSale(s.id);
                    }}
                  >
                    <b>#{s.number} · {brl(s.total)}</b>
                    <span>
                      {formatSaleDate(s.created_at)} · {s.customer_name || "Cliente padrão"} · {s.operator_name || "Operador"} · {s.payment_method}
                      {s.status === "cancelled" ? " · CANCELADA" : ""}
                    </span>
                  </button>
                  {s.status === "completed" && (
                    <button
                      type="button"
                      className="secondary posx-sale-print"
                      onClick={() => onPrintSale(s.id, 80)}
                      title="Reimprimir cupom"
                    >
                      Reimprimir
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="modal-actions" style={{ justifyContent: "space-between" }}>
              <button type="button" className="secondary" onClick={() => { setLocateOpen(false); onNavigate("Vendas"); }}>
                Abrir tela de vendas completa
              </button>
              <button type="button" className="primary" onClick={() => { setLocateOpen(false); focusDesc(); }}>Fechar</button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* Estado oculto acessível: loja atual (mantém título da tela e leitor) */}
      <span className="sr-only">{props.storeName}</span>
    </section>
  );
}
