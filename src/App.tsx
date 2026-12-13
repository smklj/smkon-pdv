import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Activity, AlertTriangle, RefreshCw, Barcode, Boxes, ChartNoAxesCombined, Cloud,
  CircleDollarSign, ClipboardList, CreditCard, LayoutDashboard, Package,
  Plus, Search, Settings, ShoppingCart, Store, Wallet, X, Check, LogOut,
  Clock, CheckCircle2, PauseCircle, QrCode, Eye, Tag, UserPlus, FileCheck2
} from "lucide-react";
import JsBarcode from "jsbarcode";
import SaaSOnboardingPanel from "./components/SaaSOnboardingPanel";
import SyncInboxPanel from "./components/SyncInboxPanel";
import type {
  AuditLogEntry, CashSession, Customer, FiscalDocument, FiscalSettings, HeldSale,
  PaymentIntegrations, PrinterSettings, Product, Sale, SaleItem, SalePayment,
  StoreSettings, Supplier
} from "./types";
import {
  AuditLogModal, CancelSaleModal, CashMovementModal, CustomerModal,
  HeldSalesModal, HoldPromptModal, PayablePaymentsModal, PixQrModal,
  PointOrderModal, PurchaseDetailModal, SaleDetailModal, SaleSuccessModal,
  StockAdjustModal, SupplierModal, dateTime, money
} from "./components/PosModals";
import { FiscalDocumentsView, SettingsView } from "./components/FiscalAndConfigViews";

type BrandProps = { className?: string };

function BrandMark({ className = "" }: BrandProps) {
  return <img className={className} src="./branding/simbolo.webp" alt="Símbolo SMKON" />;
}

function BrandLogo({ className = "" }: BrandProps) {
  return <img className={className} src="./branding/logo_principal.webp" alt="SMKON — Plataforma de Operação Digital" />;
}

const operatorPermissionOptions = [
  { key: "products", label: "Produtos", description: "Cadastrar, editar e inativar produtos." },
  { key: "stock", label: "Estoque", description: "Consultar análises e realizar ajustes de estoque." },
  { key: "suppliers", label: "Fornecedores", description: "Cadastrar e editar fornecedores." },
  { key: "purchases", label: "Compras", description: "Registrar recebimentos e consultar compras." },
  { key: "finance", label: "Financeiro", description: "Consultar contas a pagar e registrar pagamentos." },
  { key: "reports", label: "Relatórios", description: "Consultar relatórios gerenciais." },
  { key: "fiscal", label: "Fiscal avançado", description: "Alterar configurações fiscais e cancelar documentos." }
] as const;

type CartItem = { product: Product; quantity: number; discountAmount: number };

function BarcodeGraphic({ value }: { value: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    if (!svgRef.current || !value.trim()) { setInvalid(true); return; }
    try {
      JsBarcode(svgRef.current, value.trim(), {
        format: "CODE128", lineColor: "#111", background: "#fff",
        width: 1.45, height: 38, displayValue: true, font: "Arial", fontSize: 10, textMargin: 3, margin: 2
      });
      setInvalid(false);
    } catch { setInvalid(true); }
  }, [value]);
  return invalid
    ? <small className="barcode-fallback">Código não compatível com CODE128: {value}</small>
    : <svg ref={svgRef} className="label-barcode" aria-label={`Código de barras ${value}`} />;
}

function buildInstallmentPlan(total: number, count: number, firstDueDate: string) {
  if (!Number.isInteger(count) || count < 1 || count > 36 || !/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate)) return [];
  const cents = Math.round(total * 100), base = Math.floor(cents / count), remainder = cents - base * count;
  const [year, month, day] = firstDueDate.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const first = new Date(year, month - 1 + index, 1);
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const due = new Date(first.getFullYear(), first.getMonth(), Math.min(day, lastDay));
    const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
    return { number: index + 1, dueDate, amount: (base + (index < remainder ? 1 : 0)) / 100 };
  });
}

function localDateIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function App() {
  const [page, setPage] = useState("Visão geral");
  const [authReady, setAuthReady] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [authUser, setAuthUser] = useState<{ id: string; name: string; role: "admin" | "operator"; permissions?:string[]|null } | null>(null);
  const [authPin, setAuthPin] = useState("");
  const [cloudStatus, setCloudStatus] = useState<{configured:boolean;authenticated:boolean;user:{id:string;email:string|null}|null}>({configured:false,authenticated:false,user:null});
  const [cloudEmail, setCloudEmail] = useState("");
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [syncContext, setSyncContext] = useState<{company_id:string|null;branch_id:string|null;terminal_id:string|null;installation_id:string|null;updated_at:string}|null>(null);
  const [syncStats, setSyncStats] = useState<{pending:number|null;synced:number|null}>({pending:null,synced:null});
  const [syncBusy, setSyncBusy] = useState(false);
  const [setupName, setSetupName] = useState("");
  const [setupPin, setSetupPin] = useState("");
  const [setupPinConfirm, setSetupPinConfirm] = useState("");
  const [authError, setAuthError] = useState("");

  const [operators, setOperators] = useState<Array<{ id: string; name: string; role: "admin" | "operator"; active: number; created_at: string; last_login_at:string|null; permissions:string[]|null }>>([]);
  const [showOperatorForm, setShowOperatorForm] = useState(false);
  const [editingOperatorId, setEditingOperatorId] = useState<string|null>(null);
  const [operatorForm, setOperatorForm] = useState({ name: "", pin: "", role: "operator" as "admin" | "operator", permissions: [] as string[] });
  const [pinResetTarget, setPinResetTarget] = useState<{ id: string; name: string } | null>(null);
  const [newOperatorPin, setNewOperatorPin] = useState("");

  const [products, setProducts] = useState<Product[]>([]);
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [movements, setMovements] = useState<Array<{ id: string; product_id: string; product_name: string; sku: string; movement_type: string; quantity: number; reason: string; created_at: string }>>([]);
  const [inventoryInsights, setInventoryInsights] = useState<Awaited<ReturnType<typeof window.smkon.inventoryInsights>> | null>(null);
  const [purchases, setPurchases] = useState<Array<{ id: string; number: number; supplier_id: string; supplier_name: string; total: number; status: string; operator_name: string | null; created_at: string }>>([]);
  const [payables, setPayables] = useState<Array<{ id: string; payable_id: string; purchase_id: string; purchase_number: number; supplier_name: string; installment_number: number; due_date: string; total_amount: number; paid_amount: number; balance: number; status: string; created_at: string }>>([]);
  const [paymentTarget, setPaymentTarget] = useState<{ id: string; purchase_number: number; supplier_name: string; installment_number: number; balance: number } | null>(null);
  const [paymentForm, setPaymentForm] = useState({ amount: "", method: "PIX", paymentDate: "" });
  const [paymentError, setPaymentError] = useState("");
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [financialReport, setFinancialReport] = useState<Awaited<ReturnType<typeof window.smkon.financialOverview>> | null>(null);
  const [managementReport, setManagementReport] = useState<Awaited<ReturnType<typeof window.smkon.managementReport>> | null>(null);
  const [reportFrom, setReportFrom] = useState(() => localDateIso(-29));
  const [reportTo, setReportTo] = useState(() => localDateIso());

  const [cashSummary, setCashSummary] = useState<any>(null);
  const [cashMovements, setCashMovements] = useState<Array<{ id: string; movement_type: string; amount: number; reason: string; operator_id?: string | null; operator_name?: string | null; created_at: string }>>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [cash, setCash] = useState<CashSession | null>(null);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [storeForm, setStoreForm] = useState({
    store_name: "SMKON", legal_name: "", document: "", phone: "",
    address: "", city: "São Paulo", pix_key: "", receipt_footer: "", low_stock_threshold: "5"
  });
  const [storeBusy, setStoreBusy] = useState(false);

  // POS state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState("");
  const [posCategory, setPosCategory] = useState("Todas");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [saleDiscountType, setSaleDiscountType] = useState<"value" | "percent">("value");
  const [saleDiscountInput, setSaleDiscountInput] = useState("");
  const [saleNotes, setSaleNotes] = useState("");
  const [payment, setPayment] = useState("PIX");
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [secondPayment, setSecondPayment] = useState("Dinheiro");
  const [firstAmount, setFirstAmount] = useState("");
  const [cashReceivedInput, setCashReceivedInput] = useState("");
  const [heldSales, setHeldSales] = useState<HeldSale[]>([]);
  const [editingCartItemId, setEditingCartItemId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const discountInputRef = useRef<HTMLInputElement | null>(null);

  // Modals & UI feedback
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showProduct, setShowProduct] = useState(false);
  const [labelProduct, setLabelProduct] = useState<Product | null>(null);
  const [labelCopies, setLabelCopies] = useState("1");
  const [printerSettings, setPrinterSettings] = useState<PrinterSettings>({
    printerName: "", paperWidth: 80, directPrint: false, autoOpenDrawer: false, drawerPin: 0, rawEscPosPrint: false
  });
  const [availablePrinters, setAvailablePrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean; status: number }>>([]);
  const [printerBusy, setPrinterBusy] = useState(false);

  const [fiscalSettings, setFiscalSettings] = useState<FiscalSettings>({
    enabled: false, environment: 2, uf: "SP", cnpj: "", ie: "", legal_name: "", trade_name: "", crt: 1,
    street: "", street_number: "", neighborhood: "", city_name: "", city_ibge: "", zip_code: "", phone: "",
    serie: 1, next_number: 1, csc_id: "", hasCscToken: false, cert_path: "", hasCertPassword: false,
    cert_subject: "", cert_valid_to: "", allow_contingency: true
  });
  const [fiscalSecrets, setFiscalSecrets] = useState({ csc_token: "", cert_password: "" });
  const [fiscalBusy, setFiscalBusy] = useState(false);
  const [fiscalDocuments, setFiscalDocuments] = useState<FiscalDocument[]>([]);

  const [payIntegrations, setPayIntegrations] = useState<PaymentIntegrations>({
    pix_provider: "static", pix_sandbox: false, hasPixToken: false, tef_provider: "manual", tef_device_id: "", hasTefToken: false
  });
  const [payTokens, setPayTokens] = useState({ pix_token: "", tef_token: "" });
  const [payBusy, setPayBusy] = useState(false);

  const [cardBrand, setCardBrand] = useState("");
  const [cardInstallments, setCardInstallments] = useState("1");
  const [cardNsu, setCardNsu] = useState("");
  const [pointOrderModal, setPointOrderModal] = useState<{ orderId: string; amount: number; method: "Débito" | "Crédito" } | null>(null);

  const [showCash, setShowCash] = useState(false);
  const [cashAmount, setCashAmount] = useState("0");

  const [customerModal, setCustomerModal] = useState<{ open: boolean; target?: Customer | null; linkToCart?: boolean }>({ open: false });
  const [supplierModal, setSupplierModal] = useState<{ open: boolean; target?: Supplier | null }>({ open: false });
  const [supplierError, setSupplierError] = useState("");
  const [stockAdjustTarget, setStockAdjustTarget] = useState<Product | null>(null);
  const [showCashMovementModal, setShowCashMovementModal] = useState(false);
  const [cancelSaleTarget, setCancelSaleTarget] = useState<Sale | null>(null);
  const [saleDetailData, setSaleDetailData] = useState<{ sale: Sale; items: SaleItem[]; payments: SalePayment[] } | null>(null);
  const [purchaseDetailData, setPurchaseDetailData] = useState<{ purchase: any; items: Array<{ id: string; product_name: string; quantity: number; unit_cost: number; line_total: number }> } | null>(null);
  const [payableHistoryData, setPayableHistoryData] = useState<{ target: any; payments: any[] } | null>(null);
  const [showHoldPrompt, setShowHoldPrompt] = useState(false);
  const [showHeldList, setShowHeldList] = useState(false);
  const [pixQrModal, setPixQrModal] = useState<{ mode: "static" | "dynamic"; provider: string; chargeId?: string; payload: string; svg: string; pixKey?: string; amount: number } | null>(null);
  const [saleSuccessModal, setSaleSuccessModal] = useState<{ id: string; number: number; total: number; changeAmount?: number; fiscalDoc?: FiscalDocument | null } | null>(null);
  const [auditLogsModal, setAuditLogsModal] = useState<AuditLogEntry[] | null>(null);

  const [salesSearch, setSalesSearch] = useState("");
  const [salesStatusFilter, setSalesStatusFilter] = useState<"all" | "completed" | "cancelled">("all");
  const [directorySearch, setDirectorySearch] = useState("");

  const [showPurchaseForm, setShowPurchaseForm] = useState(false);
  const [purchaseSupplierId, setPurchaseSupplierId] = useState("");
  const [purchaseDueDate, setPurchaseDueDate] = useState(() => localDateIso());
  const [purchaseInstallmentCount, setPurchaseInstallmentCount] = useState("1");
  const [purchaseItems, setPurchaseItems] = useState<Array<{ productId: string; quantity: string; unitCost: string }>>([]);
  const [purchaseBusy, setPurchaseBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState("");

  const emptyProductForm = { name: "", sku: "", barcode: "", category: "Geral", size: "", color: "", ncm: "61091000", cfop: "5102", csosn: "102", unit: "UN", origin: "0", price: "", cost: "", stock: "" };
  const [productForm, setProductForm] = useState(emptyProductForm);

  async function refreshCloudPanel() {
    const [status, context, stats] = await Promise.all([window.smkon.cloudAuthStatus(), window.smkon.getSyncContext(), window.smkon.getSyncOutboxStats()]);
    setCloudStatus(status); setSyncContext(context); setSyncStats(stats);
  }

  async function signInCloud(e: FormEvent) {
    e.preventDefault(); setCloudBusy(true); setCloudError("");
    try { await window.smkon.cloudSignIn(cloudEmail.trim(), cloudPassword); setCloudPassword(""); await refreshCloudPanel(); setNotice("Conta SMKON conectada à nuvem."); }
    catch (error) { setCloudError(error instanceof Error ? error.message : "Não foi possível conectar à nuvem."); }
    finally { setCloudBusy(false); }
  }

  async function signOutCloud() {
    setCloudBusy(true); setCloudError("");
    try { await window.smkon.cloudSignOut(); await refreshCloudPanel(); setNotice("Conta desconectada. Os dados locais continuam disponíveis."); }
    catch (error) { setCloudError(error instanceof Error ? error.message : "Não foi possível desconectar."); }
    finally { setCloudBusy(false); }
  }

  async function runCloudSync() {
    setSyncBusy(true); setCloudError("");
    try { const result = await window.smkon.runCloudSyncNow(); await refreshCloudPanel(); setNotice(result.skipped ? `Sincronização não executada: ${result.skipped}` : `Sincronização concluída: ${result.accepted} evento(s) aceito(s), ${result.failed} falha(s).`); }
    catch (error) { setCloudError(error instanceof Error ? error.message : "Falha na sincronização."); }
    finally { setSyncBusy(false); }
  }

  async function refresh() {
    if (!authUser) return;
    const admin = authUser.role === "admin";
    const productsAccess = admin || authUser.permissions?.includes("products") === true;
    const purchasesAccess = admin || authUser.permissions?.includes("purchases") === true;
    const financeAccess = admin || authUser.permissions?.includes("finance") === true;
    const [p, ap, s, c, cu, su, mv, cs, cm, css, hs, ss, fs, fd, pi, pu, pa] = await Promise.all([
      window.smkon.listProducts(),
      productsAccess ? window.smkon.listAllProducts() : window.smkon.listProducts(),
      window.smkon.listSales(),
      window.smkon.currentCash(),
      window.smkon.listCustomers(),
      window.smkon.listSuppliers(),
      window.smkon.listStockMovements(),
      window.smkon.cashSummary(),
      window.smkon.listCashMovements(),
      window.smkon.listCashSessions(),
      window.smkon.listHeldSales(),
      window.smkon.getStoreSettings(),
      window.smkon.getFiscalSettings(),
      window.smkon.listFiscalDocuments(),
      window.smkon.getPaymentIntegrations(),
      purchasesAccess ? window.smkon.listPurchases() : Promise.resolve([]),
      financeAccess ? window.smkon.listPayables() : Promise.resolve([])
    ]);
    setProducts(p); setAllProducts(ap); setSales(s); setCash(c);
    setCustomers(cu); setSuppliers(su); setMovements(mv);
    setCashSummary(cs); setCashMovements(cm); setCashSessions(css);
    setHeldSales(hs); setStoreSettings(ss);
    setFiscalSettings(fs); setFiscalDocuments(fd); setPayIntegrations(pi);
    setStoreForm({
      store_name: ss.store_name || "SMKON",
      legal_name: ss.legal_name || "",
      document: ss.document || "",
      phone: ss.phone || "",
      address: ss.address || "",
      city: ss.city || "São Paulo",
      pix_key: ss.pix_key || "",
      receipt_footer: ss.receipt_footer || "",
      low_stock_threshold: String(ss.low_stock_threshold ?? 5)
    });
    setPurchases(pu); setPayables(pa);
  }

  useEffect(() => {
    Promise.all([window.smkon.authStatus(), window.smkon.authCurrent()]).then(([status, current]) => {
      setSetupRequired(status.setupRequired);
      if (current) setAuthUser(current);
      setAuthReady(true);
    }).catch((e) => { setAuthError(e.message || "Falha ao iniciar autenticação."); setAuthReady(true); });
  }, []);

  useEffect(() => { if (authUser) refresh().catch((e) => setNotice(e.message)); }, [authUser]);
  useEffect(() => { if (authUser?.role === "admin") refreshCloudPanel().catch((e) => setCloudError(e instanceof Error ? e.message : "Falha ao consultar a nuvem.")); }, [authUser]);
  useEffect(() => { if (authUser?.role === "admin" && page === "Operadores") window.smkon.listOperators().then(setOperators).catch((e) => setNotice(e.message)); }, [authUser, page]);
  useEffect(() => { if (authUser?.role === "admin" && page === "Financeiro") loadFinancialReport(); }, [authUser, page]);
  useEffect(() => { if (authUser && (authUser.role === "admin" || authUser.permissions?.includes("reports")) && page === "Relatórios") loadManagementReport(); }, [authUser, page]);
  useEffect(() => { if (authUser && (authUser.role === "admin" || authUser.permissions?.includes("stock")) && page === "Estoque") loadInventoryInsights(); }, [authUser, page]);
  useEffect(() => { if (authUser?.role === "admin" && page === "Configurações") loadPrinterConfiguration(); }, [authUser, page]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(""), 4500); return () => clearTimeout(t); }, [notice]);

  // Derived POS calculations
  const categories = useMemo(() => {
    const set = new Set(products.map((p) => (p.category || "Geral").trim() || "Geral"));
    return ["Todas", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [products]);

  const filteredPosProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((p) => {
      const catOk = posCategory === "Todas" || (p.category || "Geral") === posCategory;
      if (!catOk) return false;
      if (!term) return true;
      return `${p.name} ${p.sku} ${p.barcode || ""} ${p.size || ""} ${p.color || ""}`.toLowerCase().includes(term);
    });
  }, [products, search, posCategory]);

  const itemsSubtotal = useMemo(() => {
    return Math.round(cart.reduce((sum, item) => {
      const gross = Math.round(item.product.price * item.quantity * 100) / 100;
      return sum + Math.max(0, gross - item.discountAmount);
    }, 0) * 100) / 100;
  }, [cart]);

  const cartDiscountAmount = useMemo(() => {
    const raw = Number(saleDiscountInput.replace(",", ".")) || 0;
    if (raw <= 0 || itemsSubtotal <= 0) return 0;
    const disc = saleDiscountType === "percent" ? (itemsSubtotal * Math.min(100, raw)) / 100 : raw;
    return Math.min(itemsSubtotal, Math.round(disc * 100) / 100);
  }, [saleDiscountInput, saleDiscountType, itemsSubtotal]);

  const cartTotal = Math.round(Math.max(0, itemsSubtotal - cartDiscountAmount) * 100) / 100;
  const cartCount = cart.reduce((sum, i) => sum + i.quantity, 0);

  const cashPaymentPortion = useMemo(() => {
    if (cartTotal <= 0) return 0;
    if (!splitEnabled) return payment === "Dinheiro" ? cartTotal : 0;
    const firstVal = Math.round((Number(firstAmount.replace(",", ".")) || 0) * 100) / 100;
    const secondVal = Math.round(Math.max(0, cartTotal - firstVal) * 100) / 100;
    return (payment === "Dinheiro" ? firstVal : 0) + (secondPayment === "Dinheiro" ? secondVal : 0);
  }, [cartTotal, splitEnabled, payment, secondPayment, firstAmount]);

  const pixPaymentPortion = useMemo(() => {
    if (cartTotal <= 0) return 0;
    if (!splitEnabled) return payment === "PIX" ? cartTotal : 0;
    const firstVal = Math.round((Number(firstAmount.replace(",", ".")) || 0) * 100) / 100;
    const secondVal = Math.round(Math.max(0, cartTotal - firstVal) * 100) / 100;
    return (payment === "PIX" ? firstVal : 0) + (secondPayment === "PIX" ? secondVal : 0);
  }, [cartTotal, splitEnabled, payment, secondPayment, firstAmount]);

  const parsedCashReceived = cashReceivedInput.trim() === "" ? null : Number(cashReceivedInput.replace(",", "."));
  const cashChangePreview = cashPaymentPortion > 0 && parsedCashReceived !== null && Number.isFinite(parsedCashReceived)
    ? Math.round(Math.max(0, parsedCashReceived - cashPaymentPortion) * 100) / 100
    : 0;
  const cashInsufficient = cashPaymentPortion > 0 && parsedCashReceived !== null && (!Number.isFinite(parsedCashReceived) || parsedCashReceived < cashPaymentPortion - 0.001);

  const anyModalOpen = !!(
    showProduct || labelProduct || showCash || showOperatorForm || pinResetTarget ||
    paymentTarget || showPurchaseForm || customerModal.open || supplierModal.open ||
    stockAdjustTarget || showCashMovementModal || cancelSaleTarget || saleDetailData ||
    purchaseDetailData || payableHistoryData || showHoldPrompt || showHeldList ||
    pixQrModal || pointOrderModal || saleSuccessModal || auditLogsModal
  );

  // Global keyboard shortcuts for Frente de caixa
  useEffect(() => {
    if (!authUser || page !== "Frente de caixa") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (saleSuccessModal) { setSaleSuccessModal(null); return; }
        if (pixQrModal) { setPixQrModal(null); return; }
        if (showHoldPrompt) { setShowHoldPrompt(false); return; }
        if (showHeldList) { setShowHeldList(false); return; }
        if (search) { setSearch(""); searchInputRef.current?.focus(); }
        return;
      }
      if (anyModalOpen) return;
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "F4") {
        e.preventDefault();
        if (cart.length && !busy) checkout();
      } else if (e.key === "F8") {
        e.preventDefault();
        discountInputRef.current?.focus();
        discountInputRef.current?.select();
      } else if (e.key === "F9") {
        e.preventDefault();
        if (cart.length) setShowHoldPrompt(true);
        else setShowHeldList(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authUser, page, anyModalOpen, cart.length, busy, search, saleSuccessModal, pixQrModal, showHoldPrompt, showHeldList]);

  async function loadPrinterConfiguration() {
    setPrinterBusy(true);
    try {
      const [settings, printers] = await Promise.all([window.smkon.getPrinterSettings(), window.smkon.listPrinters()]);
      setPrinterSettings(settings); setAvailablePrinters(printers);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível carregar as impressoras."); }
    finally { setPrinterBusy(false); }
  }

  async function savePrinterConfiguration() {
    setPrinterBusy(true);
    try {
      const saved = await window.smkon.savePrinterSettings(printerSettings);
      setPrinterSettings(saved); setNotice("Configuração da impressora e gaveta salva neste computador.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível salvar a configuração."); }
    finally { setPrinterBusy(false); }
  }

  async function handleOpenCashDrawer(reason = "Abertura manual de gaveta") {
    try {
      const res = await window.smkon.openCashDrawer(reason);
      setNotice(`Pulso de abertura enviado para ${res.printerName}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível abrir a gaveta.");
    }
  }

  async function handleSelectFiscalCert() {
    const res = await window.smkon.selectFiscalCertificate();
    if (!res.canceled && res.filePath) {
      setFiscalSettings({ ...fiscalSettings, cert_path: res.filePath });
    }
  }

  async function handleTestFiscalCert() {
    try {
      const res = await window.smkon.testFiscalCertificate(fiscalSettings.cert_path, fiscalSecrets.cert_password);
      setFiscalSettings({ ...fiscalSettings, cert_subject: res.subjectCN, cert_valid_to: res.validTo });
      setNotice(`Certificado válido: ${res.subjectCN} (até ${new Date(res.validTo).toLocaleDateString("pt-BR")}).`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao validar certificado A1.");
    }
  }

  async function saveFiscalConfiguration(e: FormEvent) {
    e.preventDefault();
    setFiscalBusy(true);
    try {
      const res = await window.smkon.saveFiscalSettings({ ...fiscalSettings, ...fiscalSecrets });
      setFiscalSecrets({ csc_token: "", cert_password: "" });
      await refresh();
      setNotice(res.cert_subject ? `Configuração fiscal salva. Certificado: ${res.cert_subject}` : "Configuração fiscal salva com sucesso.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao salvar configuração fiscal.");
    } finally { setFiscalBusy(false); }
  }

  async function savePaymentIntegrationsConfig(e: FormEvent) {
    e.preventDefault();
    setPayBusy(true);
    try {
      await window.smkon.savePaymentIntegrations({ ...payIntegrations, ...payTokens });
      setPayTokens({ pix_token: "", tef_token: "" });
      await refresh();
      setNotice("Integrações de pagamento salvas com criptografia local.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao salvar integrações.");
    } finally { setPayBusy(false); }
  }

  async function saveStoreConfiguration(e: FormEvent) {
    e.preventDefault();
    setStoreBusy(true);
    try {
      const saved = await window.smkon.saveStoreSettings({
        store_name: storeForm.store_name,
        legal_name: storeForm.legal_name,
        document: storeForm.document,
        phone: storeForm.phone,
        address: storeForm.address,
        city: storeForm.city,
        pix_key: storeForm.pix_key,
        receipt_footer: storeForm.receipt_footer,
        low_stock_threshold: Number(storeForm.low_stock_threshold)
      });
      setStoreSettings(saved);
      setNotice("Dados da loja e parâmetros salvos com sucesso.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível salvar os dados da loja.");
    } finally { setStoreBusy(false); }
  }

  async function submitLogin(e: FormEvent) {
    e.preventDefault(); setAuthError("");
    try { const user = await window.smkon.login(authPin); setAuthUser(user); setAuthPin(""); setPage("Visão geral"); }
    catch (error) { setAuthError(error instanceof Error ? error.message : "Não foi possível entrar."); }
  }

  async function submitFirstAdmin(e: FormEvent) {
    e.preventDefault(); setAuthError("");
    if (setupPin !== setupPinConfirm) { setAuthError("Os PINs não coincidem."); return; }
    try { const user = await window.smkon.setupAdmin(setupName, setupPin); setAuthUser(user); setSetupRequired(false); setSetupPin(""); setSetupPinConfirm(""); }
    catch (error) { setAuthError(error instanceof Error ? error.message : "Não foi possível configurar o administrador."); }
  }

  async function logout() {
    await window.smkon.logout(); setAuthUser(null); setPage("Visão geral"); setCart([]); setAuthPin("");
  }

  function addOperator() {
    setEditingOperatorId(null);
    setOperatorForm({ name: "", pin: "", role: "operator", permissions: [] });
    setShowOperatorForm(true);
  }

  function editOperator(operator: typeof operators[number]) {
    setEditingOperatorId(operator.id);
    setOperatorForm({ name: operator.name, pin: "", role: operator.role, permissions: operator.permissions || [] });
    setShowOperatorForm(true);
  }

  function toggleOperatorPermission(permission: string) {
    setOperatorForm(current => ({
      ...current,
      permissions: current.permissions.includes(permission)
        ? current.permissions.filter(item => item !== permission)
        : [...current.permissions, permission]
    }));
  }

  async function saveOperator(e: FormEvent) {
    e.preventDefault();
    try {
      if (editingOperatorId) {
        await window.smkon.updateOperator(editingOperatorId, {
          name: operatorForm.name, role: operatorForm.role,
          permissions: operatorForm.role === "operator" ? operatorForm.permissions : []
        });
        setNotice("Perfil e permissões atualizados. As novas regras serão aplicadas às próximas operações.");
      } else {
        await window.smkon.createOperator(operatorForm.name, operatorForm.pin, operatorForm.role,
          operatorForm.role === "operator" ? operatorForm.permissions : []);
        setNotice("Usuário criado. Entregue o PIN diretamente ao operador.");
      }
      setShowOperatorForm(false); setEditingOperatorId(null);
      setOperatorForm({ name: "", pin: "", role: "operator", permissions: [] });
      setOperators(await window.smkon.listOperators());
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível salvar o usuário."); }
  }

  async function toggleOperator(operator: { id: string; name: string; active: number }) {
    const active = operator.active !== 1;
    if (!active && !window.confirm(`Inativar ${operator.name}?`)) return;
    try { await window.smkon.setOperatorActive(operator.id, active); setOperators(await window.smkon.listOperators()); setNotice(active ? "Operador reativado." : "Operador inativado."); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao alterar operador."); }
  }

  function resetOperatorPin(operator: { id: string; name: string }) {
    setPinResetTarget(operator); setNewOperatorPin("");
  }

  async function saveResetPin(e: FormEvent) {
    e.preventDefault();
    if (!pinResetTarget) return;
    try {
      await window.smkon.changeOperatorPin(pinResetTarget.id, newOperatorPin);
      setPinResetTarget(null); setNewOperatorPin(""); setNotice("PIN alterado com sucesso.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao alterar PIN."); }
  }

  const lowStockThreshold = Number(storeSettings?.low_stock_threshold ?? 5);
  const todayKey = new Date().toLocaleDateString("pt-BR");
  const todaySales = sales.filter((s) => s.status === "completed" && new Date(s.created_at.replace(" ", "T") + "Z").toLocaleDateString("pt-BR") === todayKey);
  const totalToday = todaySales.reduce((sum, s) => sum + s.total, 0);
  const avgTicketToday = todaySales.length ? totalToday / todaySales.length : 0;

  // Last 7 days bar chart data for dashboard
  const last7DaysChart = useMemo(() => {
    const map = new Map<string, { label: string; total: number }>();
    for (let i = 6; i >= 0; i--) {
      const iso = localDateIso(-i);
      const [, mm, dd] = iso.split("-");
      map.set(iso, { label: `${dd}/${mm}`, total: 0 });
    }
    for (const s of sales) {
      if (s.status !== "completed") continue;
      const d = new Date(s.created_at.replace(" ", "T") + "Z");
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const bucket = map.get(iso);
      if (bucket) bucket.total += s.total;
    }
    const items = Array.from(map.values());
    const max = Math.max(1, ...items.map((i) => i.total));
    return items.map((i) => ({ ...i, pct: Math.round((i.total / max) * 100) }));
  }, [sales]);

  function addToCart(p: Product, qtyToAdd = 1) {
    if (p.stock <= 0) { setNotice("Produto sem estoque disponível."); return; }
    setCart((prev) => {
      const found = prev.find((i) => i.product.id === p.id);
      const currentQty = found ? found.quantity : 0;
      if (currentQty + qtyToAdd > p.stock) {
        setNotice(`Estoque disponível de "${p.name}": ${p.stock} un.`);
        return prev;
      }
      return found
        ? prev.map((i) => i.product.id === p.id ? { ...i, quantity: Math.round((i.quantity + qtyToAdd) * 1000) / 1000 } : i)
        : [...prev, { product: p, quantity: qtyToAdd, discountAmount: 0 }];
    });
  }

  function changeQty(id: string, delta: number) {
    setCart((prev) => prev.map((i) => {
      if (i.product.id !== id) return i;
      const nextQty = Math.round((i.quantity + delta) * 1000) / 1000;
      if (delta > 0 && nextQty > i.product.stock) {
        setNotice(`Estoque máximo atingido (${i.product.stock} un.).`);
        return i;
      }
      const maxDisc = Math.round(i.product.price * Math.max(0, nextQty) * 100) / 100;
      return { ...i, quantity: nextQty, discountAmount: Math.min(i.discountAmount, maxDisc) };
    }).filter((i) => i.quantity > 0));
  }

  function updateItemDiscount(id: string, valueStr: string) {
    const val = Math.max(0, Number(valueStr.replace(",", ".")) || 0);
    setCart((prev) => prev.map((i) => {
      if (i.product.id !== id) return i;
      const maxDisc = Math.round(i.product.price * i.quantity * 100) / 100;
      return { ...i, discountAmount: Math.min(maxDisc, Math.round(val * 100) / 100) };
    }));
  }

  function handleBarcodeOrSearchEnter() {
    let raw = search.trim();
    if (!raw) return;
    let qty = 1;
    const multMatch = raw.match(/^(\d+(?:[.,]\d+)?)[*x](.+)$/i);
    if (multMatch) {
      const parsedQty = Number(multMatch[1].replace(",", "."));
      if (Number.isFinite(parsedQty) && parsedQty > 0) {
        qty = parsedQty;
        raw = multMatch[2].trim();
      }
    }
    const term = raw.toLocaleLowerCase();
    if (!term) return;
    const exact = products.find((p) => (p.barcode || "").trim().toLocaleLowerCase() === term)
      || products.find((p) => (p.sku || "").trim().toLocaleLowerCase() === term);
    if (exact) {
      addToCart(exact, qty);
      setSearch("");
      return;
    }
    const matches = products.filter((p) => `${p.name} ${p.sku} ${p.barcode || ""}`.toLowerCase().includes(term));
    if (matches.length === 1) {
      addToCart(matches[0], qty);
      setSearch("");
      return;
    }
    setNotice(matches.length ? "Leitura ambígua. Informe o código completo ou selecione o produto." : "Nenhum produto encontrado para este código.");
  }

  async function showPixQr() {
    if (pixPaymentPortion <= 0) return;
    try {
      const res = await window.smkon.createDynamicPix(pixPaymentPortion, `Venda ${storeSettings?.store_name || "SMKON"}`, selectedCustomerId || undefined);
      if (!res.configured || !res.svg || !res.payload) {
        setNotice("Cadastre a chave PIX ou token API em Configurações para gerar QR Code.");
        return;
      }
      setPixQrModal({
        mode: res.mode,
        provider: res.provider,
        chargeId: res.chargeId,
        payload: res.payload,
        svg: res.svg,
        pixKey: res.pixKey,
        amount: pixPaymentPortion
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível gerar o QR Code PIX.");
    }
  }

  async function startPointCheckout() {
    if (!cash) { setNotice("Abra o caixa antes de registrar vendas."); setShowCash(true); return; }
    const cardMethod = (payment === "Débito" || payment === "Crédito") ? payment : null;
    if (!cardMethod || splitEnabled) {
      setNotice("Selecione Débito ou Crédito (sem divisão) para enviar para a maquininha Point.");
      return;
    }
    try {
      const order = await window.smkon.createPointOrder(
        cartTotal,
        cardMethod,
        cardMethod === "Crédito" ? Math.max(1, Number(cardInstallments) || 1) : 1,
        `SMKON-${Date.now()}`
      );
      setPointOrderModal({ orderId: order.orderId, amount: cartTotal, method: cardMethod });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao enviar cobrança para a maquininha Point.");
    }
  }

  async function checkout(overrideMeta?: { externalId?: string; provider?: string; nsu?: string | null }) {
    if (!cash) { setNotice("Abra o caixa antes de registrar vendas."); setShowCash(true); return; }
    if (!cart.length) return;
    if (cashInsufficient) { setNotice("O valor recebido em dinheiro é menor que o valor cobrado em dinheiro."); return; }
    setBusy(true);
    try {
      const firstVal = Math.round((Number(firstAmount.replace(",", ".")) || 0) * 100) / 100;
      const attachCardMeta = (m: string) => (m === "Débito" || m === "Crédito")
        ? {
            cardBrand: cardBrand || undefined,
            installments: m === "Crédito" ? Math.max(1, Number(cardInstallments) || 1) : 1,
            nsu: overrideMeta?.nsu || cardNsu || undefined,
            externalId: overrideMeta?.externalId,
            provider: overrideMeta?.provider
          }
        : (m === "PIX" && overrideMeta?.externalId ? { externalId: overrideMeta.externalId, provider: overrideMeta.provider } : {});
      const payments = cartTotal === 0
        ? []
        : splitEnabled
          ? [
              { method: payment, amount: firstVal, ...attachCardMeta(payment) },
              { method: secondPayment, amount: Math.round((cartTotal - firstVal) * 100) / 100, ...attachCardMeta(secondPayment) }
            ]
          : [{ method: payment, amount: cartTotal, ...attachCardMeta(payment) }];
      const result = await window.smkon.createSale({
        items: cart.map((i) => ({ productId: i.product.id, quantity: i.quantity, unitPrice: i.product.price, discountAmount: i.discountAmount })),
        payments,
        customerId: selectedCustomerId || undefined,
        discountAmount: cartDiscountAmount,
        cashReceived: cashPaymentPortion > 0 && parsedCashReceived !== null && Number.isFinite(parsedCashReceived) ? parsedCashReceived : undefined,
        notes: saleNotes.trim() || undefined,
        total: cartTotal
      });
      setCart([]); setSplitEnabled(false); setFirstAmount(""); setCashReceivedInput("");
      setSaleDiscountInput(""); setSelectedCustomerId(""); setSaleNotes(""); setEditingCartItemId(null);
      setCardBrand(""); setCardInstallments("1"); setCardNsu("");

      let emittedDoc: FiscalDocument | null = null;
      if (fiscalSettings.enabled) {
        try {
          emittedDoc = await window.smkon.emitNfce(result.id);
        } catch (fiscalErr) {
          setNotice(`Venda #${result.number} salva, mas NFC-e não emitida: ${fiscalErr instanceof Error ? fiscalErr.message : "erro fiscal"}`);
        }
      }

      await refresh();
      setSaleSuccessModal({ ...result, fiscalDoc: emittedDoc });

      if (emittedDoc && (emittedDoc.status === "authorized" || emittedDoc.status === "contingency")) {
        try { await window.smkon.printDanfe(emittedDoc.id); } catch { /* fallback handled by user */ }
      } else {
        try { await window.smkon.printReceipt(result.id); } catch (printError) {
          setNotice(`Venda #${result.number} registrada. Impressão não concluída: ${printError instanceof Error ? printError.message : "erro de impressão"}`);
        }
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Não foi possível concluir a venda.");
    } finally { setBusy(false); }
  }

  async function confirmHoldSale(label: string, notes: string) {
    try {
      await window.smkon.saveHeldSale({
        label,
        customerId: selectedCustomerId || undefined,
        items: cart.map((i) => ({ productId: i.product.id, quantity: i.quantity, discountAmount: i.discountAmount })),
        discountAmount: cartDiscountAmount,
        notes: notes || saleNotes
      });
      setCart([]); setSelectedCustomerId(""); setSaleDiscountInput(""); setSaleNotes(""); setCashReceivedInput("");
      setShowHoldPrompt(false);
      await refresh();
      setNotice(`Atendimento "${label}" colocado em espera.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível pausar a venda.");
    }
  }

  async function resumeHeldSale(held: HeldSale) {
    try {
      const parsed = JSON.parse(held.items_json) as Array<{ productId: string; quantity: number; discountAmount?: number }>;
      const restored: CartItem[] = [];
      let skipped = 0;
      for (const line of parsed) {
        const prod = products.find((p) => p.id === line.productId);
        if (!prod || prod.stock <= 0) { skipped++; continue; }
        const qty = Math.min(prod.stock, Number(line.quantity) || 1);
        restored.push({ product: prod, quantity: qty, discountAmount: Number(line.discountAmount || 0) });
      }
      if (!restored.length) {
        setNotice("Os produtos desta venda em espera não estão mais disponíveis em estoque.");
        return;
      }
      setCart(restored);
      setSelectedCustomerId(held.customer_id || "");
      setSaleDiscountType("value");
      setSaleDiscountInput(held.discount_amount > 0 ? String(held.discount_amount) : "");
      setSaleNotes(held.notes || "");
      await window.smkon.deleteHeldSale(held.id);
      setShowHeldList(false);
      await refresh();
      setNotice(skipped ? `Venda "${held.label}" retomada (${skipped} item(ns) indisponíveis).` : `Venda "${held.label}" retomada no caixa.`);
    } catch {
      setNotice("Não foi possível retomar esta venda.");
    }
  }

  async function saveProduct(e: FormEvent) {
    e.preventDefault();
    try {
      await window.smkon.saveProduct({
        id: editingProductId || undefined, name: productForm.name, sku: productForm.sku,
        barcode: productForm.barcode, category: productForm.category, size: productForm.size,
        color: productForm.color, ncm: productForm.ncm, cfop: productForm.cfop,
        csosn: productForm.csosn, unit: productForm.unit, origin: productForm.origin,
        price: Number(productForm.price), cost: Number(productForm.cost || 0), stock: Number(productForm.stock || 0)
      });
      setShowProduct(false); setEditingProductId(null); setProductForm(emptyProductForm);
      await refresh(); setNotice("Produto salvo e operação auditada.");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Erro ao salvar produto."); }
  }

  function openProductEditor(product?: Product) {
    setEditingProductId(product?.id || null);
    setProductForm(product ? {
      name: product.name, sku: product.sku, barcode: product.barcode || "",
      category: product.category || "Geral", size: product.size || "",
      color: product.color || "", ncm: product.ncm || "61091000",
      cfop: product.cfop || "5102", csosn: product.csosn || "102",
      unit: product.unit || "UN", origin: product.origin || "0",
      price: String(product.price), cost: String(product.cost), stock: String(product.stock)
    } : emptyProductForm);
    setShowProduct(true);
  }

  async function toggleProduct(product: Product) {
    const next = product.active !== 1;
    if (!next && !window.confirm(`Inativar "${product.name}"? O histórico de vendas será preservado.`)) return;
    try { await window.smkon.setProductActive(product.id, next); await refresh(); setNotice(next ? "Produto reativado." : "Produto inativado; histórico preservado."); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Não foi possível alterar o produto."); }
  }

  async function confirmCancelSale(reason: string) {
    if (!cancelSaleTarget) return;
    try {
      const result = await window.smkon.cancelSale(cancelSaleTarget.id, reason);
      setCancelSaleTarget(null);
      await refresh();
      setNotice(`Venda #${result.saleNumber} cancelada. Estoque restaurado e operação auditada.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Não foi possível cancelar a venda.");
    }
  }

  async function openSaleDetails(saleId: string) {
    try {
      setSaleDetailData(await window.smkon.getSaleDetails(saleId));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Não foi possível carregar os detalhes da venda.");
    }
  }

  async function openPurchaseDetails(purchase: any) {
    try {
      const items = await window.smkon.listPurchaseItems(purchase.id);
      setPurchaseDetailData({ purchase, items });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Não foi possível carregar os itens da compra.");
    }
  }

  async function saveSupplierData(data: { id?: string; name: string; document: string; phone: string; email: string }) {
    setSupplierError("");
    try {
      await window.smkon.saveSupplier(data);
      setSupplierModal({ open: false });
      await refresh();
      setNotice(data.id ? "Fornecedor atualizado." : "Fornecedor cadastrado com sucesso.");
    } catch (error) {
      setSupplierError(error instanceof Error ? error.message : "Não foi possível salvar o fornecedor.");
    }
  }

  function registerPurchase() {
    if (!suppliers.length) { setNotice("Cadastre um fornecedor antes de registrar uma compra."); setPage("Fornecedores"); return; }
    if (!products.length) { setNotice("Cadastre produtos antes de registrar uma compra."); setPage("Produtos"); return; }
    setPurchaseSupplierId(suppliers[0].id);
    setPurchaseDueDate(localDateIso());
    setPurchaseInstallmentCount("1");
    setPurchaseItems([{ productId: products[0].id, quantity: "1", unitCost: String(products[0].cost || 0) }]);
    setPurchaseError("");
    setShowPurchaseForm(true);
  }

  function addPurchaseItem() {
    const used = new Set(purchaseItems.map((item) => item.productId));
    const next = products.find((product) => !used.has(product.id)) || products[0];
    setPurchaseItems((prev) => [...prev, { productId: next.id, quantity: "1", unitCost: String(next.cost || 0) }]);
  }

  function updatePurchaseItem(index: number, field: "productId" | "quantity" | "unitCost", value: string) {
    setPurchaseItems((prev) => prev.map((item, i) => {
      if (i !== index) return item;
      if (field === "productId") {
        const selected = products.find((product) => product.id === value);
        return { ...item, productId: value, unitCost: String(selected?.cost || 0) };
      }
      return { ...item, [field]: value };
    }));
  }

  async function submitPurchase(e: FormEvent) {
    e.preventDefault();
    setPurchaseError("");
    const normalized = purchaseItems.map((item) => ({ productId: item.productId, quantity: Number(item.quantity), unitCost: Number(item.unitCost.replace(",", ".")) }));
    if (!purchaseSupplierId) { setPurchaseError("Selecione um fornecedor."); return; }
    const count = Number(purchaseInstallmentCount);
    if (!purchaseDueDate) { setPurchaseError("Informe o primeiro vencimento."); return; }
    if (!Number.isInteger(count) || count < 1 || count > 36) { setPurchaseError("Escolha entre 1 e 36 parcelas."); return; }
    if (!normalized.length || normalized.some((item) => !item.productId || !Number.isFinite(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.unitCost) || item.unitCost < 0)) {
      setPurchaseError("Revise os produtos, as quantidades e os custos. A quantidade deve ser maior que zero."); return;
    }
    if (new Set(normalized.map((item) => item.productId)).size !== normalized.length) {
      setPurchaseError("Cada produto deve aparecer apenas uma vez. Ajuste a quantidade na linha existente."); return;
    }
    const total = normalized.reduce((sum, item) => sum + Math.round(item.quantity * item.unitCost * 100) / 100, 0);
    if (total > 0 && Math.round(total * 100) < count) { setPurchaseError("A quantidade de parcelas não pode superar o total em centavos."); return; }
    setPurchaseBusy(true);
    try {
      const plan = buildInstallmentPlan(total, count, purchaseDueDate).map((item) => ({ dueDate: item.dueDate, amount: item.amount }));
      const result = await window.smkon.createPurchase({ supplierId: purchaseSupplierId, installments: plan, items: normalized });
      setShowPurchaseForm(false); setPurchaseItems([]); await refresh();
      setNotice(`Compra #${result.number} recebida. Total ${money(result.total)} · estoque atualizado.`);
    } catch (error) {
      setPurchaseError(error instanceof Error ? error.message : "Não foi possível registrar a compra.");
    } finally { setPurchaseBusy(false); }
  }

  async function loadFinancialReport() {
    try { setFinancialReport(await window.smkon.financialOverview(reportFrom, reportTo)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível gerar o relatório financeiro."); }
  }

  async function loadInventoryInsights() {
    try { setInventoryInsights(await window.smkon.inventoryInsights(localDateIso())); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível analisar o estoque."); }
  }

  async function loadManagementReport() {
    try { setManagementReport(await window.smkon.managementReport(reportFrom, reportTo)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível gerar os relatórios."); }
  }

  function exportManagementCsv() {
    if (!managementReport) return;
    const rows = [
      ["Relatório SMKON PDV", `${managementReport.fromDate} a ${managementReport.toDate}`],
      ["Indicador", "Valor"],
      ["Faturamento", managementReport.revenue.toFixed(2)],
      ["Vendas", String(managementReport.salesCount)],
      ["Ticket médio", managementReport.averageTicket.toFixed(2)],
      ["Unidades vendidas", String(managementReport.unitsSold)],
      ["Custo histórico conhecido", managementReport.historicalCost.toFixed(2)],
      ["Lucro bruto calculado (somente itens com custo histórico)", managementReport.historicalProfit.toFixed(2)],
      ["Margem sobre faturamento com custo histórico (%)", managementReport.historicalMargin.toFixed(2)],
      [],
      ["Produtos mais vendidos", "SKU", "Quantidade", "Faturamento", "Custo histórico", "Lucro histórico", "Margem histórica (%)"],
      ...managementReport.topProducts.map((item) => [item.name, item.sku, String(item.quantity), item.revenue.toFixed(2), item.historical_cost.toFixed(2), item.historical_profit.toFixed(2), item.historical_margin === null ? "N/D" : item.historical_margin.toFixed(2)]),
      [],
      ["Vendas por dia", "Quantidade de vendas", "Faturamento"],
      ...managementReport.daily.map((item) => [item.day, String(item.sales_count), item.revenue.toFixed(2)]),
      [],
      ["Estoque baixo", "SKU", "Saldo", "Custo unitário"],
      ...managementReport.lowStock.map((item) => [item.name, item.sku, String(item.stock), item.cost.toFixed(2)])
    ];
    const csv = "\uFEFF" + rows.map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `SMKON-relatorio-${managementReport.fromDate}-${managementReport.toDate}.csv`; link.click(); URL.revokeObjectURL(url);
  }

  function registerPayablePayment(payable: { id: string; purchase_number: number; supplier_name: string; installment_number: number; balance: number }) {
    setPaymentTarget(payable);
    setPaymentForm({ amount: payable.balance.toFixed(2), method: "PIX", paymentDate: localDateIso() });
    setPaymentError("");
  }

  async function submitPayablePayment(e: FormEvent) {
    e.preventDefault();
    if (!paymentTarget) return;
    const amount = Number(paymentForm.amount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) { setPaymentError("Informe um valor maior que zero."); return; }
    setPaymentBusy(true); setPaymentError("");
    try {
      const result = await window.smkon.registerPayablePayment({ installmentId: paymentTarget.id, amount, method: paymentForm.method, paymentDate: paymentForm.paymentDate });
      setPaymentTarget(null); await refresh();
      setNotice(result.balance === 0 ? "Parcela quitada com sucesso." : `Pagamento registrado. Saldo da parcela: ${money(result.balance)}.`);
    } catch (error) { setPaymentError(error instanceof Error ? error.message : "Não foi possível registrar o pagamento."); }
    finally { setPaymentBusy(false); }
  }

  async function showPayablePayments(payable: { id: string; purchase_number: number; installment_number: number; supplier_name: string }) {
    try {
      const payments = await window.smkon.listPayablePayments(payable.id);
      setPayableHistoryData({ target: payable, payments });
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível consultar os pagamentos."); }
  }

  async function toggleCash() {
    try {
      if (cash) {
        const result = await window.smkon.closeCash(Number(cashAmount));
        setNotice(`Caixa fechado. Previsto ${money(result.expected_amount)} · diferença ${money(result.difference)}.`);
      } else {
        await window.smkon.openCash(Number(cashAmount));
        setNotice("Caixa aberto e vinculado ao operador.");
      }
      setShowCash(false); setCashAmount("0"); await refresh();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Erro na operação de caixa."); }
  }

  async function openActivityModal() {
    if (authUser?.role === "admin") {
      try { setAuditLogsModal(await window.smkon.listAuditLogs(150)); }
      catch (e) { setNotice(e instanceof Error ? e.message : "Não foi possível carregar a auditoria."); }
    } else {
      setPage("Vendas");
    }
  }

  const nav = [
    { name: "Visão geral", icon: LayoutDashboard },
    { name: "Frente de caixa", icon: ShoppingCart },
    { name: "Produtos", icon: Package },
    { name: "Estoque", icon: Boxes },
    { name: "Clientes", icon: Store },
    { name: "Fornecedores", icon: Package },
    { name: "Compras", icon: ClipboardList },
    { name: "Vendas", icon: ClipboardList },
    { name: "Notas Fiscais", icon: FileCheck2 },
    { name: "Financeiro", icon: Wallet },
    { name: "Relatórios", icon: ChartNoAxesCombined },
    { name: "Operadores", icon: Settings },
    { name: "Configurações", icon: Settings },
    { name: "SaaS & Nuvem", icon: Cloud }
  ];

  if (!authReady) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <BrandLogo className="auth-logo" />
          <h1>SMKON PDV</h1>
          <p>Inicializando ambiente seguro...</p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="auth-screen">
        <form className="auth-card" onSubmit={setupRequired ? submitFirstAdmin : submitLogin}>
          <BrandLogo className="auth-logo" />
          <h1>SMKON PDV</h1>
          <p>{setupRequired ? "Configure o administrador principal para proteger este terminal." : "Entre com seu PIN de operador para acessar o caixa."}</p>
          {setupRequired ? (
            <>
              <label>Nome do administrador<input autoFocus required value={setupName} onChange={(e) => setSetupName(e.target.value)} placeholder="Seu nome" /></label>
              <label>PIN de acesso<input required inputMode="numeric" type="password" minLength={6} maxLength={12} value={setupPin} onChange={(e) => setSetupPin(e.target.value.replace(/\D/g, ""))} placeholder="6 a 12 números" /></label>
              <label>Confirmar PIN<input required inputMode="numeric" type="password" minLength={6} maxLength={12} value={setupPinConfirm} onChange={(e) => setSetupPinConfirm(e.target.value.replace(/\D/g, ""))} placeholder="Repita o PIN" /></label>
              <button className="primary" type="submit">Criar administrador</button>
            </>
          ) : (
            <>
              <label>PIN de acesso<input autoFocus required inputMode="numeric" type="password" maxLength={12} value={authPin} onChange={(e) => setAuthPin(e.target.value.replace(/\D/g, ""))} placeholder="Digite seu PIN" /></label>
              <button className="primary" type="submit">Entrar no sistema</button>
            </>
          )}
          {authError && <div className="auth-error">{authError}</div>}
          <small>PIN protegido por hash criptográfico. Não compartilhe seu código.</small>
        </form>
      </div>
    );
  }

  const operatorNavPermission:Record<string,string> = {
    "Produtos":"products", "Estoque":"stock", "Fornecedores":"suppliers",
    "Compras":"purchases", "Relatórios":"reports", "Notas Fiscais":"fiscal"
  };
  const visibleNav = nav.filter((item) => {
    if (authUser.role === "admin") return true;
    const base = ["Visão geral", "Frente de caixa", "Clientes", "Vendas", "Notas Fiscais", "Financeiro"];
    const extra = operatorNavPermission[item.name];
    return base.includes(item.name) || (!!extra && !!authUser.permissions?.includes(extra));
  });
  const filteredSales = sales.filter((s) => {
    if (salesStatusFilter !== "all" && s.status !== salesStatusFilter) return false;
    const term = salesSearch.trim().toLowerCase();
    if (!term) return true;
    return `#${s.number} ${s.customer_name || ""} ${s.operator_name || ""} ${s.payment_method}`.toLowerCase().includes(term);
  });
  const filteredCustomers = customers.filter((c) => `${c.name} ${c.document || ""} ${c.phone || ""} ${c.email || ""}`.toLowerCase().includes(directorySearch.toLowerCase()));
  const filteredSuppliers = suppliers.filter((s) => `${s.name} ${s.document || ""} ${s.phone || ""} ${s.email || ""}`.toLowerCase().includes(directorySearch.toLowerCase()));

  const quickCashBills = cashPaymentPortion > 0
    ? [cashPaymentPortion, ...[10, 20, 50, 100, 200].filter((b) => b > cashPaymentPortion)].slice(0, 5)
    : [];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark className="brand-logo" />
          <div><b>{storeSettings?.store_name || "SMKON"}</b><span>PDV · RETAIL SYSTEM</span></div>
        </div>
        <div className="store-chip">
          <Store size={16} />
          <div><b>{storeSettings?.store_name || "Minha loja"}</b><span>{storeSettings?.city || "Ambiente local"}</span></div>
          <span className="online-dot" />
        </div>
        <div className="nav-label">MENU PRINCIPAL</div>
        <nav>
          {visibleNav.map((n) => (
            <button key={n.name} className={`nav-item ${page === n.name ? "active" : ""}`} onClick={() => setPage(n.name)}>
              <n.icon size={18} />
              <span>{n.name}</span>
              {n.name === "Frente de caixa" && cartCount > 0 && <em>{cartCount}</em>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="version">SMKON PDV <span>v2.8.2</span></div>
          <div className="user">
            <div className="avatar">{authUser.name.slice(0, 2).toUpperCase()}</div>
            <div><b>{authUser.name}</b><span>{authUser.role === "admin" ? "Administrador" : "Operador de caixa"}</span></div>
            <button className="logout-btn" title="Sair" onClick={logout}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div><span className="eyebrow">OPERAÇÃO COMERCIAL</span><h1>{page}</h1></div>
          <div className="top-actions">
            <button type="button" className="secondary" onClick={() => handleOpenCashDrawer("Abertura manual via barra superior")} title="Enviar pulso ESC/POS para abrir a gaveta de dinheiro">
              <Wallet size={14} /> Abrir gaveta
            </button>
            <div className="status"><span className={`online-dot ${cash ? "" : "offline-dot"}`} />{cash ? `Caixa aberto · ${money(cashSummary?.expected_amount ?? cash.opening_amount)}` : "Caixa fechado"}</div>
            <button className="icon-btn" title={authUser.role === "admin" ? "Trilha de auditoria" : "Histórico de vendas"} onClick={openActivityModal}><Activity size={18} /></button>
            <div className="avatar">{authUser.name.slice(0, 2).toUpperCase()}</div>
          </div>
        </header>

        {notice && <div className="toast"><Check size={16} />{notice}<button onClick={() => setNotice("")}><X size={15} /></button></div>}

        {page === "Visão geral" && (
          <section className="content">
            <div className="welcome">
              <div><span className="eyebrow">PAINEL DE CONTROLE</span><h2>Bom dia, {authUser.name}. Vamos vender?</h2><p>Acompanhe a operação da sua loja em um só lugar.</p></div>
              <button className="primary" onClick={() => setPage("Frente de caixa")}><ShoppingCart size={17} /> Abrir frente de caixa</button>
            </div>
            <div className="stats">
              <Stat icon={<CircleDollarSign />} label="Faturamento hoje" value={money(totalToday)} hint={`${todaySales.length} venda(s) concluída(s) hoje`} />
              <Stat icon={<ShoppingCart />} label="Ticket médio hoje" value={money(avgTicketToday)} hint={`${sales.length} operações no histórico`} />
              <Stat icon={<Package />} label="Produtos cadastrados" value={String(products.length)} hint={`${products.filter((p) => p.stock <= lowStockThreshold).length} abaixo do mínimo (${lowStockThreshold})`} />
              <Stat icon={<Wallet />} label="Saldo esperado do caixa" value={cash ? money(cashSummary?.expected_amount ?? cash.opening_amount) : "Fechado"} hint={cash ? `Abertura ${money(cash.opening_amount)}` : "Abra o caixa para vender"} />
            </div>
            <div className="dashboard-grid">
              <div className="panel">
                <div className="panel-head"><div><h3>Vendas recentes</h3><p>Clique em uma venda para visualizar detalhes</p></div><button className="text-btn" onClick={() => setPage("Vendas")}>Ver todas</button></div>
                {sales.length === 0 ? <Empty text="Nenhuma venda registrada ainda." /> : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>VENDA</th><th>DATA</th><th>PAGAMENTO</th><th className="right">TOTAL</th></tr></thead>
                      <tbody>
                        {sales.slice(0, 6).map((s) => (
                          <tr key={s.id} className="clickable-row" onClick={() => openSaleDetails(s.id)}>
                            <td className="strong">#{s.number} {s.status === "cancelled" && <span className="pill pill-warn">Cancelada</span>}</td>
                            <td>{dateTime(s.created_at)}</td>
                            <td>{s.payment_method}</td>
                            <td className="right strong">{money(s.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="panel">
                <div className="panel-head"><div><h3>Faturamento dos últimos 7 dias</h3><p>Evolução diária de vendas concluídas</p></div></div>
                <div className="chart-bars">
                  {last7DaysChart.map((d) => (
                    <div key={d.label} className="chart-bar-col" title={`${d.label}: ${money(d.total)}`}>
                      <div className="chart-bar-track"><div className="chart-bar-fill" style={{ height: `${Math.max(4, d.pct)}%` }} /></div>
                      <span>{d.label}</span>
                    </div>
                  ))}
                </div>
                <div className="stock-summary">
                  <div><span>Unidades em estoque</span><b>{products.reduce((a, p) => a + p.stock, 0)}</b></div>
                  <div><span>Estoque baixo (≤ {lowStockThreshold})</span><b className="warning">{products.filter((p) => p.stock <= lowStockThreshold).length}</b></div>
                  <div><span>Valor de venda estimado</span><b>{money(products.reduce((a, p) => a + p.stock * p.price, 0))}</b></div>
                </div>
              </div>
            </div>
          </section>
        )}

        {page === "SaaS & Nuvem" && authUser.role === "admin" && (
          <section className="content saas-page">
            <div className="saas-intro">
              <div><span className="eyebrow">SMKON CLOUD PLATFORM</span><h2>Seu negócio conectado.</h2><p>Gerencie a conexão da conta, acompanhe a fila de sincronização e mantenha o PDV local operando mesmo sem internet.</p></div>
              <div className={`saas-status ${cloudStatus.authenticated ? "is-connected" : "is-disconnected"}`}><span className="online-dot" />{cloudStatus.authenticated ? "Conta conectada" : "Conta desconectada"}</div>
            </div>
            <SaaSOnboardingPanel />
            <div className="saas-metrics">
              <div className="saas-metric"><span>Eventos pendentes</span><b>{syncStats.pending ?? "—"}</b><small>Aguardando envio à nuvem</small></div>
              <div className="saas-metric"><span>Eventos sincronizados</span><b>{syncStats.synced ?? "—"}</b><small>Confirmados pelo servidor</small></div>
              <div className="saas-metric"><span>Autenticação</span><b>{cloudStatus.authenticated ? "Ativa" : "Inativa"}</b><small>{cloudStatus.configured ? "Supabase configurado" : "Credenciais não configuradas"}</small></div>
            </div>
            <div className="saas-columns">
              <div className="panel saas-panel">
                <div className="panel-head"><div><h3>Conta SMKON</h3><p>Acesso seguro à plataforma em nuvem</p></div><Cloud size={20} /></div>
                <div className="saas-panel-body">
                  {cloudStatus.authenticated ? <>
                    <div className="saas-account"><div className="saas-account-avatar">{(cloudStatus.user?.email || "SM").slice(0,2).toUpperCase()}</div><div><b>{cloudStatus.user?.email || "Usuário autenticado"}</b><span>Identidade Supabase Auth</span></div><CheckCircle2 size={19} /></div>
                    <button className="secondary" disabled={cloudBusy} onClick={signOutCloud}>Desconectar conta</button>
                  </> : <form className="saas-login" onSubmit={signInCloud}>
                    <p>Entre com o usuário criado no ambiente SMKON. O login do PDV local continua independente.</p>
                    <label>E-mail corporativo<input type="email" required autoComplete="username" value={cloudEmail} onChange={(e) => setCloudEmail(e.target.value)} placeholder="voce@empresa.com.br" /></label>
                    <label>Senha<input type="password" required autoComplete="current-password" value={cloudPassword} onChange={(e) => setCloudPassword(e.target.value)} placeholder="Sua senha da conta" /></label>
                    <button className="primary" type="submit" disabled={cloudBusy || !cloudStatus.configured}>{cloudBusy ? "Conectando..." : "Conectar à SMKON Cloud"}</button>
                    {!cloudStatus.configured && <small>As credenciais do Supabase ainda não estão configuradas neste terminal.</small>}
                  </form>}
                  {cloudError && <div className="auth-error">{cloudError}</div>}
                </div>
              </div>
              <div className="panel saas-panel">
                <div className="panel-head"><div><h3>Sincronização e dispositivo</h3><p>Estado local da instalação e fila de eventos</p></div><RefreshCw size={19} /></div>
                <div className="saas-panel-body">
                  <div className="saas-detail"><span>Empresa vinculada</span><b>{syncContext?.company_id || "Não vinculada"}</b></div>
                  <div className="saas-detail"><span>Filial</span><b>{syncContext?.branch_id || "Não vinculada"}</b></div>
                  <div className="saas-detail"><span>Terminal</span><b>{syncContext?.terminal_id || "Não vinculado"}</b></div>
                  <div className="saas-detail"><span>ID desta instalação</span><b>{syncContext?.installation_id || "Não definido"}</b></div>
                  <div className="saas-actions"><button className="secondary" onClick={() => refreshCloudPanel().catch((e) => setCloudError(e.message))} disabled={cloudBusy || syncBusy}><RefreshCw size={15}/> Atualizar status</button><button className="primary" onClick={runCloudSync} disabled={!cloudStatus.authenticated || syncBusy}>{syncBusy ? "Sincronizando..." : "Sincronizar agora"}</button></div>
                  <small className="saas-footnote">A sincronização só envia eventos quando a empresa, filial e terminal estiverem vinculados. Os dados locais permanecem disponíveis durante indisponibilidade da internet.</small>
                </div>
              </div>
            </div>
            <div className="saas-notice"><CheckCircle2 size={18}/><div><b>Arquitetura local-first</b><p>Vendas, estoque e operação continuam no SQLite deste computador. A conexão em nuvem é complementar; esta tela não altera nem migra automaticamente os dados históricos locais.</p></div></div>
            <SyncInboxPanel />
          </section>
        )}

        {page === "Frente de caixa" && (
          <section className="content pos-layout">
            <div className="pos-products">
              <div className="section-head">
                <div><h2>Selecionar produtos</h2><p>Busque pelo nome, SKU ou bipe com leitor (suporta <code>QTD*Código</code>).</p></div>
                <div className="pos-head-actions">
                  {heldSales.length > 0 && (
                    <button className="secondary" onClick={() => setShowHeldList(true)}>
                      <PauseCircle size={15} /> Em espera ({heldSales.length})
                    </button>
                  )}
                  <span className="count-pill">{filteredPosProducts.length} produtos</span>
                </div>
              </div>
              <div className="shortcut-bar">
                <span><kbd>F2</kbd> Buscar</span>
                <span><kbd>F4</kbd> Finalizar</span>
                <span><kbd>F8</kbd> Desconto</span>
                <span><kbd>F9</kbd> {cart.length ? "Pausar venda" : "Ver espera"}</span>
                <span><kbd>2*SKU</kbd> Multiplicador</span>
              </div>
              <div className="searchbox">
                <Search size={18} />
                <input
                  ref={searchInputRef}
                  autoFocus
                  placeholder="Buscar produto, bipar código ou digitar 2*código..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleBarcodeOrSearchEnter(); } }}
                />
                {search && <button type="button" className="icon-btn" onClick={() => setSearch("")}><X size={15} /></button>}
              </div>
              <div className="category-pills">
                {categories.map((cat) => (
                  <button key={cat} type="button" className={`cat-pill ${posCategory === cat ? "active" : ""}`} onClick={() => setPosCategory(cat)}>
                    {cat}
                  </button>
                ))}
              </div>
              <div className="product-grid">
                {filteredPosProducts.map((p) => (
                  <button key={p.id} className="product-card" onClick={() => addToCart(p)} disabled={p.stock <= 0}>
                    <div className="product-card-top">
                      <div className="product-icon"><Barcode size={20} /></div>
                      {(p.size || p.color) && <span className="variant-chip">{[p.size, p.color].filter(Boolean).join(" · ")}</span>}
                    </div>
                    <b>{p.name}</b>
                    <span>{p.sku}</span>
                    <div>
                      <strong>{money(p.price)}</strong>
                      <small className={p.stock <= lowStockThreshold ? "warning" : ""}>{p.stock} un.</small>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="cart-panel">
              <div className="cart-title">
                <div><h2>Venda atual</h2><p>{cartCount} item(ns)</p></div>
                <div className="actions-cell">
                  <button className="icon-btn" disabled={!cart.length} onClick={() => setShowHoldPrompt(true)} title="Pausar venda (F9)"><PauseCircle size={17} /></button>
                  <button className="icon-btn" disabled={!cart.length} onClick={() => { setCart([]); setSaleDiscountInput(""); setCashReceivedInput(""); }} title="Limpar carrinho"><X size={18} /></button>
                </div>
              </div>

              <div className="cart-customer-row">
                <select value={selectedCustomerId} onChange={(e) => setSelectedCustomerId(e.target.value)}>
                  <option value="">Cliente avulso (não identificado)</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.document ? ` · ${c.document}` : ""}</option>)}
                </select>
                <button type="button" className="icon-btn" title="Cadastrar cliente rápido" onClick={() => setCustomerModal({ open: true, linkToCart: true })}>
                  <UserPlus size={16} />
                </button>
              </div>

              <div className="cart-items">
                {cart.length === 0 ? <Empty text="Adicione produtos para iniciar a venda." /> : cart.map((i) => {
                  const gross = Math.round(i.product.price * i.quantity * 100) / 100;
                  const net = Math.max(0, gross - i.discountAmount);
                  const isEditingDisc = editingCartItemId === i.product.id;
                  return (
                    <div className="cart-row" key={i.product.id}>
                      <div className="cart-product">
                        <b>{i.product.name}</b>
                        <span>{money(i.product.price)} / un.{(i.product.size || i.product.color) ? ` · ${[i.product.size, i.product.color].filter(Boolean).join("/")}` : ""}</span>
                        <div className="qty">
                          <button onClick={() => changeQty(i.product.id, -1)}>−</button>
                          <b>{i.quantity}</b>
                          <button onClick={() => changeQty(i.product.id, 1)}>+</button>
                          <button
                            type="button"
                            className={`disc-chip ${i.discountAmount > 0 ? "active" : ""}`}
                            onClick={() => setEditingCartItemId(isEditingDisc ? null : i.product.id)}
                            title="Desconto no item"
                          >
                            <Tag size={11} /> {i.discountAmount > 0 ? `-${money(i.discountAmount)}` : "Desc."}
                          </button>
                        </div>
                        {isEditingDisc && (
                          <div className="inline-item-discount">
                            <input
                              type="number"
                              min="0"
                              max={gross}
                              step="0.01"
                              value={i.discountAmount || ""}
                              placeholder="Desconto R$"
                              onChange={(e) => updateItemDiscount(i.product.id, e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                      <div className="cart-row-right">
                        <strong>{money(net)}</strong>
                        {i.discountAmount > 0 && <small className="strike">{money(gross)}</small>}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="cart-footer">
                <div className="discount-bar">
                  <div className="discount-type-toggle">
                    <button type="button" className={saleDiscountType === "value" ? "active" : ""} onClick={() => setSaleDiscountType("value")}>R$</button>
                    <button type="button" className={saleDiscountType === "percent" ? "active" : ""} onClick={() => setSaleDiscountType("percent")}>%</button>
                  </div>
                  <input
                    ref={discountInputRef}
                    type="number"
                    min="0"
                    step="0.01"
                    value={saleDiscountInput}
                    onChange={(e) => setSaleDiscountInput(e.target.value)}
                    placeholder={saleDiscountType === "percent" ? "Desconto % (F8)" : "Desconto R$ (F8)"}
                  />
                  {cartDiscountAmount > 0 && <span className="discount-preview">-{money(cartDiscountAmount)}</span>}
                </div>

                <div className="payment-methods-grid">
                  {["PIX", "Dinheiro", "Débito", "Crédito"].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`pay-pill ${payment === m ? "active" : ""}`}
                      onClick={() => { setPayment(m); if (m !== "Dinheiro" && !splitEnabled) setCashReceivedInput(""); }}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <label className="split-toggle">
                  <input type="checkbox" checked={splitEnabled} onChange={(e) => setSplitEnabled(e.target.checked)} />
                  Dividir pagamento em duas formas
                </label>

                {splitEnabled && (
                  <div className="split-fields">
                    <label>
                      Valor em {payment} (R$)
                      <input type="number" min="0.01" step="0.01" max={cartTotal} value={firstAmount} onChange={(e) => setFirstAmount(e.target.value)} placeholder="Ex.: 50,00" />
                    </label>
                    <label>
                      Segunda forma
                      <select value={secondPayment} onChange={(e) => setSecondPayment(e.target.value)}>
                        <option>Dinheiro</option><option>PIX</option><option>Débito</option><option>Crédito</option>
                      </select>
                    </label>
                    <div className="change-line"><span>Restante</span><b>{money(Math.max(0, cartTotal - (Number(firstAmount) || 0)))}</b></div>
                  </div>
                )}

                {cashPaymentPortion > 0 && (
                  <div className="cash-tender-box">
                    <label>
                      Valor recebido em dinheiro (R$)
                      <input
                        type="number"
                        min={cashPaymentPortion}
                        step="0.01"
                        value={cashReceivedInput}
                        onChange={(e) => setCashReceivedInput(e.target.value)}
                        placeholder={cashPaymentPortion.toFixed(2)}
                      />
                    </label>
                    <div className="quick-bills">
                      {quickCashBills.map((bill, idx) => (
                        <button key={bill} type="button" onClick={() => setCashReceivedInput(bill.toFixed(2))}>
                          {idx === 0 ? "Exato" : `R$ ${bill}`}
                        </button>
                      ))}
                    </div>
                    {parsedCashReceived !== null && (
                      <div className={`change-line ${cashInsufficient ? "warning" : ""}`}>
                        <span>{cashInsufficient ? "Falta" : "Troco"}</span>
                        <b>{cashInsufficient ? money(cashPaymentPortion - (parsedCashReceived || 0)) : money(cashChangePreview)}</b>
                      </div>
                    )}
                  </div>
                )}

                {pixPaymentPortion > 0 && (
                  <button type="button" className="secondary pix-trigger" onClick={showPixQr}>
                    <QrCode size={15} /> {payIntegrations.pix_provider !== "static"
                      ? `Cobrar PIX Dinâmico (${money(pixPaymentPortion)})`
                      : storeSettings?.pix_key
                        ? `Gerar QR Code PIX (${money(pixPaymentPortion)})`
                        : "Configurar chave PIX para QR Code"}
                  </button>
                )}

                {(payment === "Débito" || payment === "Crédito" || (splitEnabled && (secondPayment === "Débito" || secondPayment === "Crédito"))) && cartTotal > 0 && (
                  <div className="cash-tender-box">
                    <div className="form-grid" style={{ gap: 7 }}>
                      <label>Bandeira
                        <select value={cardBrand} onChange={(e) => setCardBrand(e.target.value)}>
                          <option value="">Opcional</option>
                          <option value="Visa">Visa</option>
                          <option value="Mastercard">Mastercard</option>
                          <option value="Elo">Elo</option>
                          <option value="Amex">Amex</option>
                          <option value="Hipercard">Hipercard</option>
                        </select>
                      </label>
                      {(payment === "Crédito" || (splitEnabled && secondPayment === "Crédito")) ? (
                        <label>Parcelas
                          <select value={cardInstallments} onChange={(e) => setCardInstallments(e.target.value)}>
                            {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}x</option>)}
                          </select>
                        </label>
                      ) : (
                        <label>NSU / Aut.
                          <input value={cardNsu} onChange={(e) => setCardNsu(e.target.value)} placeholder="Opcional" />
                        </label>
                      )}
                    </div>
                    {(payment === "Crédito" || (splitEnabled && secondPayment === "Crédito")) && (
                      <label>NSU / Código de autorização
                        <input value={cardNsu} onChange={(e) => setCardNsu(e.target.value)} placeholder="Opcional (comprovante maquininha)" />
                      </label>
                    )}
                    {payIntegrations.tef_provider === "mercadopago_point" && !splitEnabled && (payment === "Débito" || payment === "Crédito") && (
                      <button type="button" className="secondary pix-trigger" style={{ marginTop: 2 }} onClick={startPointCheckout}>
                        <CreditCard size={14} /> Enviar p/ Maquininha Point ({money(cartTotal)})
                      </button>
                    )}
                  </div>
                )}

                <div className="total-line">
                  <div>
                    <span>Total{cartDiscountAmount > 0 ? ` (desc. ${money(cartDiscountAmount)})` : ""}</span>
                  </div>
                  <b>{money(cartTotal)}</b>
                </div>

                <button
                  className="primary checkout"
                  disabled={!cart.length || busy || cashInsufficient || (splitEnabled && (!(Number(firstAmount) > 0) || Number(firstAmount) >= cartTotal))}
                  onClick={() => checkout()}
                >
                  <CreditCard size={18} />{busy ? "Processando..." : "Finalizar venda (F4)"}
                </button>
                {!cash && <p className="helper warning">Abra o caixa antes de finalizar uma venda.</p>}
              </div>
            </div>
          </section>
        )}

        {page === "Produtos" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Catálogo de produtos</h2><p>Cadastre e gerencie os itens vendidos na loja.</p></div>
              <button className="primary" onClick={() => openProductEditor()}><Plus size={17} /> Novo produto</button>
            </div>
            <div className="searchbox compact"><Search size={18} /><input placeholder="Buscar produto..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <div className="panel table-wrap">
              <table>
                <thead><tr><th>PRODUTO</th><th>SKU</th><th>CATEGORIA / VARIAÇÃO</th><th>ESTOQUE</th><th>PREÇO</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {allProducts.filter((p) => `${p.name} ${p.sku} ${p.barcode || ""}`.toLowerCase().includes(search.toLowerCase())).map((p) => (
                    <tr key={p.id}>
                      <td className="strong">{p.name}</td>
                      <td>{p.sku}</td>
                      <td>{p.category}<small>{[p.size, p.color].filter(Boolean).join(" · ") || "—"}</small></td>
                      <td><span className={p.stock <= lowStockThreshold ? "warning" : ""}>{p.stock}</span></td>
                      <td className="strong">{money(p.price)}</td>
                      <td><span className={`pill ${p.active === 1 ? "pill-ok" : "pill-warn"}`}>{p.active === 1 ? "Ativo" : "Inativo"}</span></td>
                      <td className="actions-cell">
                        <button className="table-action print-action" onClick={() => { setLabelProduct(p); setLabelCopies("1"); }}>Etiqueta</button>
                        <button className="table-action print-action" onClick={() => openProductEditor(p)}>Editar</button>
                        <button className="table-action" onClick={() => toggleProduct(p)}>{p.active === 1 ? "Inativar" : "Reativar"}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {page === "Estoque" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Controle inteligente de estoque</h2><p>Reposição sugerida com base nas vendas dos últimos 30 dias e histórico de compras.</p></div>
              <button className="secondary" onClick={loadInventoryInsights}><RefreshCw size={16} /> Atualizar análise</button>
            </div>
            {inventoryInsights && (
              <>
                <div className="stats">
                  <Stat icon={<Package />} label="Produtos ativos" value={String(inventoryInsights.products.length)} hint="Itens monitorados" />
                  <Stat icon={<AlertTriangle />} label="Sem vendas em 30 dias" value={String(inventoryInsights.products.filter((p) => p.stock > 0 && p.sold_30 === 0).length)} hint="Possíveis produtos parados" />
                  <Stat icon={<ShoppingCart />} label="Reposição sugerida" value={String(inventoryInsights.products.filter((p) => p.suggested_purchase > 0).length)} hint="Produtos abaixo da cobertura de 14 dias" />
                  <Stat icon={<Boxes />} label="Unidades sugeridas" value={String(inventoryInsights.products.reduce((sum, p) => sum + p.suggested_purchase, 0))} hint="Para atingir até 14 dias de cobertura" />
                </div>
                <div className="panel table-wrap">
                  <div className="panel-head"><div><h3>Reposição e giro de produtos</h3><p>Estimativa baseada na média diária de vendas dos últimos 30 dias.</p></div></div>
                  <table>
                    <thead><tr><th>PRODUTO</th><th className="right">ESTOQUE</th><th className="right">VENDAS 30D</th><th className="right">COBERTURA</th><th className="right">REPOR</th><th>ÚLTIMA VENDA</th></tr></thead>
                    <tbody>
                      {inventoryInsights.products.filter((p) => p.suggested_purchase > 0 || (p.sold_30 === 0 && p.stock > 0)).map((p) => (
                        <tr key={p.id}>
                          <td className="strong">{p.name}<small>{p.sku}</small></td>
                          <td className="right">{p.stock}</td>
                          <td className="right">{p.sold_30}</td>
                          <td className="right">{p.days_cover === null ? "Sem giro" : `${p.days_cover} dias`}</td>
                          <td className="right">{p.suggested_purchase > 0 ? <span className="pill pill-warn">{p.suggested_purchase} un.</span> : "—"}</td>
                          <td>{p.last_sale_date || "Sem venda registrada"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!inventoryInsights.products.some((p) => p.suggested_purchase > 0 || (p.sold_30 === 0 && p.stock > 0)) && <Empty text="Nenhum alerta de reposição ou produto parado neste momento." />}
                </div>
                <div className="panel table-wrap movement-panel">
                  <div className="panel-head"><div><h3>Histórico de custo dos fornecedores</h3><p>Comparação entre custo atual e compras anteriores registradas.</p></div></div>
                  <table>
                    <thead><tr><th>PRODUTO</th><th>FORNECEDOR RECENTE</th><th>ÚLTIMA COMPRA</th><th className="right">ÚLTIMO CUSTO</th><th className="right">MENOR CUSTO</th><th className="right">MAIOR CUSTO</th></tr></thead>
                    <tbody>
                      {inventoryInsights.products.filter((p) => p.last_supplier_cost !== null).map((p) => (
                        <tr key={p.id}>
                          <td className="strong">{p.name}<small>{p.sku}</small></td>
                          <td>{p.last_supplier || "—"}</td>
                          <td>{p.last_purchase_date || "—"}</td>
                          <td className="right">{money(p.last_supplier_cost!)}</td>
                          <td className="right">{money(p.min_supplier_cost!)}</td>
                          <td className="right">{money(p.max_supplier_cost!)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!inventoryInsights.products.some((p) => p.last_supplier_cost !== null) && <Empty text="Ainda não há compras com custos registrados." />}
                </div>
              </>
            )}
            <div className="panel table-wrap movement-panel">
              <div className="panel-head"><div><h3>Saldo atual</h3><p>Valor de estoque calculado pelo custo médio cadastrado.</p></div></div>
              <table>
                <thead><tr><th>PRODUTO</th><th>SKU</th><th>ESTOQUE ATUAL</th><th>VALOR EM ESTOQUE</th><th>MOVIMENTAR</th></tr></thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td className="strong">{p.name}</td>
                      <td>{p.sku}</td>
                      <td><span className={p.stock <= lowStockThreshold ? "warning" : ""}>{p.stock}</span></td>
                      <td>{money(p.stock * p.cost)}</td>
                      <td className="actions-cell">
                        <button className="secondary label-action" onClick={() => { setLabelProduct(p); setLabelCopies("1"); }}>Etiqueta</button>
                        <button className="table-action print-action" onClick={() => setStockAdjustTarget(p)}>Movimentar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="panel table-wrap movement-panel">
              <div className="panel-head"><div><h3>Últimas movimentações</h3><p>Histórico de entradas, saídas e ajustes.</p></div></div>
              <table>
                <thead><tr><th>DATA</th><th>PRODUTO</th><th>TIPO</th><th>QUANTIDADE</th><th>MOTIVO</th></tr></thead>
                <tbody>
                  {movements.slice(0, 30).map((m) => (
                    <tr key={m.id}>
                      <td>{dateTime(m.created_at)}</td>
                      <td>{m.product_name}</td>
                      <td>{m.movement_type === "entry" ? "Entrada" : m.movement_type === "exit" ? "Saída" : "Ajuste"}</td>
                      <td>{m.quantity}</td>
                      <td>{m.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {page === "Clientes" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Cadastro de clientes</h2><p>Base local de clientes com histórico de compras.</p></div>
              <button className="primary" onClick={() => setCustomerModal({ open: true })}><Plus size={17} /> Novo cliente</button>
            </div>
            <div className="searchbox compact"><Search size={18} /><input placeholder="Buscar por nome, CPF/CNPJ ou telefone..." value={directorySearch} onChange={(e) => setDirectorySearch(e.target.value)} /></div>
            <div className="panel table-wrap">
              <table>
                <thead><tr><th>NOME</th><th>CPF/CNPJ</th><th>TELEFONE</th><th>E-MAIL</th><th className="right">COMPRAS</th><th className="right">TOTAL GASTO</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {filteredCustomers.map((c) => (
                    <tr key={c.id}>
                      <td className="strong">{c.name}</td>
                      <td>{c.document || "—"}</td>
                      <td>{c.phone || "—"}</td>
                      <td>{c.email || "—"}</td>
                      <td className="right">{c.sales_count ?? 0}</td>
                      <td className="right strong">{money(c.total_spent ?? 0)}</td>
                      <td className="actions-cell"><button className="table-action print-action" onClick={() => setCustomerModal({ open: true, target: c })}>Editar</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredCustomers.length && <Empty text="Nenhum cliente encontrado." />}
            </div>
          </section>
        )}

        {page === "Fornecedores" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Cadastro de fornecedores</h2><p>Contatos comerciais e dados básicos de fornecimento.</p></div>
              <button className="primary" onClick={() => { setSupplierError(""); setSupplierModal({ open: true }); }}><Plus size={17} /> Novo fornecedor</button>
            </div>
            <div className="searchbox compact"><Search size={18} /><input placeholder="Buscar fornecedor..." value={directorySearch} onChange={(e) => setDirectorySearch(e.target.value)} /></div>
            <div className="panel table-wrap">
              <table>
                <thead><tr><th>NOME</th><th>CPF/CNPJ</th><th>TELEFONE</th><th>E-MAIL</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {filteredSuppliers.map((c) => (
                    <tr key={c.id}>
                      <td className="strong">{c.name}</td>
                      <td>{c.document || "—"}</td>
                      <td>{c.phone || "—"}</td>
                      <td>{c.email || "—"}</td>
                      <td className="actions-cell"><button className="table-action print-action" onClick={() => { setSupplierError(""); setSupplierModal({ open: true, target: c }); }}>Editar</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredSuppliers.length && <Empty text="Nenhum fornecedor encontrado." />}
            </div>
          </section>
        )}

        {page === "Financeiro" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Financeiro do caixa</h2><p>Conferência de dinheiro físico, sangrias, suprimentos e fechamentos.</p></div>
              <button className="secondary" disabled={!cash} onClick={() => setShowCashMovementModal(true)}><Plus size={17} /> Sangria / suprimento</button>
            </div>
            {cashSummary ? (
              <div className="stats">
                <Stat icon={<Wallet />} label="Fundo inicial" value={money(cashSummary.opening_amount)} hint="Abertura do caixa" />
                <Stat icon={<CircleDollarSign />} label="Vendas em dinheiro" value={money(cashSummary.cash_sales)} hint="Desde a abertura" />
                <Stat icon={<Plus />} label="Suprimentos" value={money(cashSummary.supplies)} hint="Entradas manuais" />
                <Stat icon={<Activity />} label="Saldo esperado" value={money(cashSummary.expected_amount)} hint={`Sangrias: ${money(cashSummary.withdrawals)}`} />
              </div>
            ) : <div className="panel"><Empty text="Abra o caixa para visualizar a conferência financeira em tempo real." /></div>}

            <div className="panel table-wrap movement-panel">
              <div className="panel-head"><div><h3>Movimentações de caixa</h3><p>Registro local de sangrias e suprimentos.</p></div></div>
              <table>
                <thead><tr><th>DATA</th><th>TIPO</th><th>VALOR</th><th>OPERADOR</th><th>MOTIVO</th></tr></thead>
                <tbody>
                  {cashMovements.map((m) => (
                    <tr key={m.id}>
                      <td>{dateTime(m.created_at)}</td>
                      <td><span className={`pill ${m.movement_type === "supply" ? "pill-ok" : "pill-warn"}`}>{m.movement_type === "supply" ? "Suprimento" : "Sangria"}</span></td>
                      <td className="strong">{money(m.amount)}</td>
                      <td>{m.operator_name || "—"}</td>
                      <td>{m.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!cashMovements.length && <Empty text="Nenhuma sangria ou suprimento registrado." />}
            </div>

            <div className="panel table-wrap movement-panel">
              <div className="panel-head"><div><h3>Histórico de sessões de caixa</h3><p>Aberturas, fechamentos e diferenças apuradas por turno.</p></div></div>
              <table>
                <thead><tr><th>ABERTURA</th><th>FECHAMENTO</th><th>ABERTO POR</th><th>FECHADO POR</th><th className="right">INICIAL</th><th className="right">ESPERADO</th><th className="right">CONTADO</th><th className="right">DIFERENÇA</th></tr></thead>
                <tbody>
                  {cashSessions.map((cs) => (
                    <tr key={cs.id}>
                      <td>{dateTime(cs.opened_at)}</td>
                      <td>{cs.closed_at ? dateTime(cs.closed_at) : <span className="pill pill-ok">Aberto</span>}</td>
                      <td>{cs.opened_by_name || "—"}</td>
                      <td>{cs.closed_by_name || "—"}</td>
                      <td className="right">{money(cs.opening_amount)}</td>
                      <td className="right">{cs.expected_amount !== null && cs.expected_amount !== undefined ? money(cs.expected_amount) : "—"}</td>
                      <td className="right strong">{cs.closing_amount !== null && cs.closing_amount !== undefined ? money(cs.closing_amount) : "—"}</td>
                      <td className="right">
                        {cs.difference !== null && cs.difference !== undefined ? (
                          <span className={`pill ${Math.abs(cs.difference) < 0.01 ? "pill-ok" : "pill-warn"}`}>
                            {cs.difference > 0 ? `+${money(cs.difference)}` : money(cs.difference)}
                          </span>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!cashSessions.length && <Empty text="Nenhuma sessão de caixa registrada." />}
            </div>

            {(authUser.role === "admin" || authUser.permissions?.includes("finance")) && (
              <div className="panel finance-report movement-panel">
                <div className="panel-head"><div><h3>Fluxo financeiro consolidado</h3><p>Entradas de vendas e saídas de pagamentos a fornecedores no período selecionado.</p></div><button className="secondary" onClick={loadFinancialReport}>Atualizar relatório</button></div>
                <div className="report-filters"><label>De <input type="date" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} /></label><label>Até <input type="date" value={reportTo} onChange={(e) => setReportTo(e.target.value)} /></label></div>
                {financialReport && (
                  <>
                    <div className="stats">
                      <Stat icon={<CircleDollarSign />} label="Entradas" value={money(financialReport.totalIncome)} hint="Vendas concluídas" />
                      <Stat icon={<Wallet />} label="Saídas" value={money(financialReport.totalExpenses)} hint="Pagamentos a fornecedores" />
                      <Stat icon={<ChartNoAxesCombined />} label="Resultado" value={money(financialReport.net)} hint="Entradas menos saídas" />
                      <Stat icon={<Clock />} label="A pagar" value={money(financialReport.outstanding)} hint="Saldo de fornecedores" />
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>DATA</th><th className="right">ENTRADAS</th><th className="right">SAÍDAS</th><th className="right">RESULTADO DO DIA</th></tr></thead>
                        <tbody>{financialReport.rows.map((r) => <tr key={r.day}><td>{r.day}</td><td className="right">{money(r.income)}</td><td className="right">{money(r.expenses)}</td><td className="right strong">{money(r.balance)}</td></tr>)}</tbody>
                      </table>
                      {!financialReport.rows.length && <Empty text="Não há movimentações financeiras neste período." />}
                    </div>
                  </>
                )}
              </div>
            )}

            {(authUser.role === "admin" || authUser.permissions?.includes("finance")) && (
              <div className="panel table-wrap movement-panel">
                <div className="panel-head"><div><h3>Contas a pagar · fornecedores</h3><p>Parcelas geradas no recebimento das compras, com vencimentos e pagamentos independentes.</p></div></div>
                <div className="stats" style={{ padding: "16px 16px 0" }}>
                  <Stat icon={<Wallet />} label="Em aberto" value={money(payables.filter((p) => p.status !== "paid").reduce((sum, p) => sum + p.balance, 0))} hint="Saldo pendente total" />
                  <Stat icon={<Clock />} label="Parcelas vencidas" value={String(payables.filter((p) => p.status !== "paid" && p.due_date < localDateIso()).length)} hint="Parcelas após o vencimento" />
                  <Stat icon={<CheckCircle2 />} label="Parcelas quitadas" value={String(payables.filter((p) => p.status === "paid").length)} hint="Parcelas totalmente pagas" />
                  <Stat icon={<ClipboardList />} label="Total de parcelas" value={String(payables.length)} hint="Histórico de títulos" />
                </div>
                <table>
                  <thead><tr><th>COMPRA</th><th>PARCELA</th><th>FORNECEDOR</th><th>VENCIMENTO</th><th className="right">VALOR</th><th className="right">PAGO</th><th className="right">SALDO</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
                  <tbody>
                    {payables.map((p) => (
                      <tr key={p.id}>
                        <td className="strong">#{p.purchase_number}</td><td>{p.installment_number}ª</td><td>{p.supplier_name}</td><td>{p.due_date}</td>
                        <td className="right">{money(p.total_amount)}</td><td className="right">{money(p.paid_amount)}</td><td className="right strong">{money(p.balance)}</td>
                        <td><span className={`pill ${p.status === "paid" ? "pill-ok" : p.due_date < localDateIso() ? "pill-warn" : "pill-neutral"}`}>{p.status === "paid" ? "Quitada" : p.status === "partial" ? "Parcial" : p.due_date < localDateIso() ? "Vencida" : "Em aberto"}</span></td>
                        <td className="actions-cell">{p.status !== "paid" && <button className="table-action print-action" onClick={() => registerPayablePayment(p)}>Pagar</button>}<button className="table-action print-action" onClick={() => showPayablePayments(p)}>Histórico</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!payables.length && <Empty text="Nenhuma conta a pagar. Ao registrar uma compra, o título será criado automaticamente." />}
              </div>
            )}

            {authUser.role === "admin" && (
              <div className="panel backup-panel">
                <div><h3>Backup do banco local</h3><p>Gere uma cópia consistente do banco SQLite para guardar em local seguro.</p></div>
                <div className="actions-cell">
                  <button className="secondary" onClick={async () => { try { const result = await window.smkon.backupDatabase(); setNotice(result.canceled ? "Backup cancelado." : "Backup salvo com sucesso."); } catch (e) { setNotice(e instanceof Error ? e.message : "Falha no backup."); } }}><ClipboardList size={16} /> Exportar backup</button>
                  <button className="secondary" onClick={async () => { if (!window.confirm("Restaurar um backup substitui os dados atuais. Será criada uma cópia de segurança automática antes da troca. Continuar?")) return; try { await window.smkon.restoreDatabase(); } catch (e) { setNotice(e instanceof Error ? e.message : "Falha ao restaurar backup."); } }}><ClipboardList size={16} /> Restaurar backup</button>
                </div>
              </div>
            )}
          </section>
        )}

        {page === "Notas Fiscais" && (
          <FiscalDocumentsView
            documents={fiscalDocuments}
            fiscalSettings={fiscalSettings}
            onRefresh={refresh}
            onNotice={setNotice}
          />
        )}

        {page === "Configurações" && authUser.role === "admin" && (
          <SettingsView
            storeForm={storeForm}
            setStoreForm={setStoreForm}
            storeBusy={storeBusy}
            onSaveStore={saveStoreConfiguration}
            printerSettings={printerSettings}
            setPrinterSettings={setPrinterSettings}
            availablePrinters={availablePrinters}
            printerBusy={printerBusy}
            onSavePrinter={savePrinterConfiguration}
            onRefreshPrinters={loadPrinterConfiguration}
            onTestDrawer={() => handleOpenCashDrawer("Teste de gaveta nas Configurações")}
            fiscalForm={fiscalSettings}
            setFiscalForm={setFiscalSettings}
            fiscalSecrets={fiscalSecrets}
            setFiscalSecrets={setFiscalSecrets}
            fiscalBusy={fiscalBusy}
            onSelectCert={handleSelectFiscalCert}
            onTestCert={handleTestFiscalCert}
            onSaveFiscal={saveFiscalConfiguration}
            payIntegrations={payIntegrations}
            setPayIntegrations={setPayIntegrations}
            payTokens={payTokens}
            setPayTokens={setPayTokens}
            payBusy={payBusy}
            onSavePayIntegrations={savePaymentIntegrationsConfig}
          />
        )}

        {page === "Operadores" && authUser.role === "admin" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Usuários e permissões</h2><p>Gerencie quem pode acessar este terminal e operar o caixa.</p></div>
              <button className="primary" onClick={addOperator}><Plus size={17} /> Novo usuário</button>
            </div>
            <div className="panel table-wrap">
              <table>
                <thead><tr><th>USUÁRIO</th><th>PERFIL</th><th>STATUS</th><th>ÚLTIMO ACESSO</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {operators.map((operator) => (
                    <tr key={operator.id}>
                      <td className="strong">{operator.name}</td>
                      <td>{operator.role === "admin" ? "Administrador" : "Operador de caixa"}</td>
                      <td><span className={`pill ${operator.active === 1 ? "pill-ok" : "pill-warn"}`}>{operator.active === 1 ? "Ativo" : "Inativo"}</span></td>
                      <td>{operator.last_login_at ? dateTime(operator.last_login_at) : "Nunca acessou"}</td>
                      <td className="actions-cell"><button className="table-action print-action" onClick={() => editOperator(operator)}>Editar</button><button className="table-action print-action" onClick={() => resetOperatorPin(operator)}>Redefinir PIN</button><button className="table-action" onClick={() => toggleOperator(operator)}>{operator.active === 1 ? "Inativar" : "Reativar"}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!operators.length && <Empty text="Nenhum usuário cadastrado." />}
            </div>
            <div className="panel permission-note"><b>Controle de acesso</b><p><strong>Administrador:</strong> acesso total ao sistema e à gestão de usuários.</p><p><strong>Operador:</strong> mantém as permissões padrão de caixa. O administrador pode liberar módulos adicionais individualmente; as verificações são feitas no processo principal, não apenas na interface.</p></div>
          </section>
        )}

        {page === "Relatórios" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Relatórios gerenciais</h2><p>Desempenho de vendas, produtos e alertas operacionais do período.</p></div>
              <button className="secondary" onClick={exportManagementCsv} disabled={!managementReport}><ClipboardList size={16} /> Exportar CSV</button>
            </div>
            <div className="panel report-filters">
              <label>De <input type="date" value={reportFrom} max={reportTo} onChange={(e) => setReportFrom(e.target.value)} /></label>
              <label>Até <input type="date" value={reportTo} min={reportFrom} onChange={(e) => setReportTo(e.target.value)} /></label>
              <button className="primary" onClick={loadManagementReport}><Activity size={16} /> Gerar relatório</button>
            </div>
            {managementReport && (
              <>
                <div className="stats">
                  <Stat icon={<CircleDollarSign />} label="Faturamento" value={money(managementReport.revenue)} hint={`${managementReport.salesCount} vendas concluídas`} />
                  <Stat icon={<ShoppingCart />} label="Ticket médio" value={money(managementReport.averageTicket)} hint="Faturamento ÷ vendas" />
                  <Stat icon={<Boxes />} label="Unidades vendidas" value={String(managementReport.unitsSold)} hint="Itens em vendas concluídas" />
                  <Stat icon={<Activity />} label="Lucro bruto histórico" value={money(managementReport.historicalProfit)} hint={`Margem: ${managementReport.historicalMargin.toFixed(1)}% sobre itens com custo conhecido`} />
                </div>
                <div className="report-grid">
                  <div className="panel table-wrap">
                    <div className="panel-head"><div><h3>Produtos mais vendidos</h3><p>Ordenados pela quantidade comercializada.</p></div></div>
                    <table>
                      <thead><tr><th>PRODUTO</th><th>SKU</th><th className="right">QTD.</th><th className="right">FATURAMENTO</th><th className="right">CUSTO</th><th className="right">LUCRO</th><th className="right">MARGEM</th></tr></thead>
                      <tbody>{managementReport.topProducts.map((item) => <tr key={item.product_id}><td className="strong">{item.name}</td><td>{item.sku}</td><td className="right">{item.quantity}</td><td className="right strong">{money(item.revenue)}</td><td className="right">{money(item.historical_cost)}</td><td className="right">{money(item.historical_profit)}</td><td className="right">{item.historical_margin === null ? "N/D" : `${item.historical_margin.toFixed(1)}%`}</td></tr>)}</tbody>
                    </table>
                    {!managementReport.topProducts.length && <Empty text="Sem vendas no período selecionado." />}
                  </div>
                  <div className="panel">
                    <div className="panel-head"><div><h3>Formas de pagamento</h3><p>Distribuição visual do faturamento.</p></div></div>
                    <div className="hbars">
                      {(() => {
                        const maxMethod = Math.max(1, ...managementReport.methods.map((m) => m.total));
                        return managementReport.methods.map((item) => (
                          <div key={item.method} className="hbar-row">
                            <div className="hbar-label"><span>{item.method}</span><b>{money(item.total)}</b></div>
                            <div className="hbar-track"><div className="hbar-fill" style={{ width: `${Math.round((item.total / maxMethod) * 100)}%` }} /></div>
                          </div>
                        ));
                      })()}
                      {!managementReport.methods.length && <Empty text="Sem pagamentos no período." />}
                    </div>
                  </div>
                </div>
                <div className="panel table-wrap">
                  <div className="panel-head"><div><h3>Desempenho diário</h3><p>Faturamento e quantidade de vendas por dia.</p></div></div>
                  <table>
                    <thead><tr><th>DATA</th><th className="right">VENDAS</th><th className="right">FATURAMENTO</th></tr></thead>
                    <tbody>{managementReport.daily.map((item) => <tr key={item.day}><td>{item.day}</td><td className="right">{item.sales_count}</td><td className="right strong">{money(item.revenue)}</td></tr>)}</tbody>
                  </table>
                  {!managementReport.daily.length && <Empty text="Nenhuma movimentação no período." />}
                </div>
                <div className="panel table-wrap movement-panel">
                  <div className="panel-head"><div><h3>Alerta de estoque baixo</h3><p>Produtos ativos com saldo igual ou inferior a {managementReport.lowStockThreshold ?? lowStockThreshold} unidades.</p></div></div>
                  <table>
                    <thead><tr><th>PRODUTO</th><th>SKU</th><th className="right">ESTOQUE</th><th className="right">CUSTO CADASTRADO</th></tr></thead>
                    <tbody>{managementReport.lowStock.map((item) => <tr key={item.id}><td className="strong">{item.name}</td><td>{item.sku}</td><td className="right"><span className={`pill ${item.stock <= 0 ? "pill-warn" : "pill-neutral"}`}>{item.stock}</span></td><td className="right">{money(item.cost)}</td></tr>)}</tbody>
                  </table>
                  {!managementReport.lowStock.length && <Empty text="Nenhum produto com estoque baixo." />}
                </div>
              </>
            )}
          </section>
        )}

        {page === "Compras" && authUser.role === "admin" && (
          <section className="content">
            <div className="section-head">
              <div><h2>Entrada de mercadorias</h2><p>Registre compras recebidas, atualize o estoque e mantenha o custo médio dos produtos.</p></div>
              <button className="primary" onClick={registerPurchase}><Plus size={17} /> Registrar compra</button>
            </div>
            <div className="stats">
              <Stat icon={<ClipboardList />} label="Compras registradas" value={String(purchases.length)} hint="Histórico deste terminal" />
              <Stat icon={<CircleDollarSign />} label="Total de compras" value={money(purchases.reduce((sum, p) => sum + p.total, 0))} hint="Soma das entradas registradas" />
              <Stat icon={<Package />} label="Fornecedores" value={String(suppliers.length)} hint="Cadastros disponíveis" />
              <Stat icon={<Boxes />} label="Itens no catálogo" value={String(products.length)} hint="Produtos ativos" />
            </div>
            <div className="panel table-wrap">
              <div className="panel-head"><div><h3>Histórico de compras recebidas</h3><p>Clique em "Ver itens" para conferir os produtos recebidos.</p></div></div>
              <table>
                <thead><tr><th>COMPRA</th><th>DATA</th><th>FORNECEDOR</th><th>OPERADOR</th><th className="right">TOTAL</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="strong">#{p.number}</td><td>{dateTime(p.created_at)}</td><td>{p.supplier_name}</td><td>{p.operator_name || "—"}</td>
                      <td className="right strong">{money(p.total)}</td><td><span className="pill pill-ok">Recebida</span></td>
                      <td className="actions-cell"><button className="table-action print-action" onClick={() => openPurchaseDetails(p)}><Eye size={13} /> Ver itens</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!purchases.length && <Empty text="Nenhuma compra registrada. Use “Registrar compra” para lançar a primeira entrada de mercadorias." />}
            </div>
          </section>
        )}

        {page === "Vendas" && (
          <section className="content">
            <div className="section-head"><div><h2>Histórico de vendas</h2><p>Consulte itens, reimprima comprovantes ou realize cancelamentos.</p></div></div>
            <div className="sales-toolbar">
              <div className="searchbox compact"><Search size={18} /><input placeholder="Buscar por #número, cliente ou operador..." value={salesSearch} onChange={(e) => setSalesSearch(e.target.value)} /></div>
              <div className="category-pills">
                {(["all", "completed", "cancelled"] as const).map((st) => (
                  <button key={st} type="button" className={`cat-pill ${salesStatusFilter === st ? "active" : ""}`} onClick={() => setSalesStatusFilter(st)}>
                    {st === "all" ? "Todas" : st === "completed" ? "Concluídas" : "Canceladas"}
                  </button>
                ))}
              </div>
            </div>
            <div className="panel table-wrap">
              <table>
                <thead><tr><th>NÚMERO</th><th>DATA</th><th>CLIENTE</th><th>PAGAMENTO</th><th>OPERADOR</th><th>SITUAÇÃO</th><th className="right">TOTAL</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {filteredSales.map((s) => (
                    <tr key={s.id}>
                      <td className="strong">#{s.number}</td>
                      <td>{dateTime(s.created_at)}</td>
                      <td>{s.customer_name || "Avulso"}</td>
                      <td>{s.payment_method}</td>
                      <td>{s.operator_name || "—"}</td>
                      <td><span className={`pill ${s.status === "completed" ? "pill-ok" : "pill-warn"}`}>{s.status === "completed" ? "Concluída" : "Cancelada"}</span></td>
                      <td className="right strong">{money(s.total)}</td>
                      <td className="actions-cell">
                        <button className="table-action print-action" onClick={() => openSaleDetails(s.id)}>Detalhes</button>
                        {s.status === "completed" && (
                          <>
                            <button className="table-action print-action" onClick={() => window.smkon.printReceipt(s.id).then(() => setNotice("Comprovante enviado para impressão.")).catch((e) => setNotice(e.message))}>Imprimir</button>
                            {(() => {
                              const fdoc = fiscalDocuments.find((d) => d.sale_id === s.id && (d.status === "authorized" || d.status === "contingency"));
                              return fdoc
                                ? <button className="table-action print-action" onClick={() => window.smkon.printDanfe(fdoc.id).then(() => setNotice("DANFE NFC-e enviado.")).catch((e) => setNotice(e.message))}>DANFE</button>
                                : <button className="table-action print-action" onClick={async () => { try { const doc = await window.smkon.emitNfce(s.id); await refresh(); setNotice(doc.status === "authorized" ? `NFC-e #${doc.number} autorizada!` : `NFC-e #${doc.number}: ${doc.x_motivo}`); } catch (e) { setNotice(e instanceof Error ? e.message : "Erro ao emitir NFC-e."); } }}>NFC-e</button>;
                            })()}
                            {authUser.role === "admin" && <button className="table-action" onClick={() => setCancelSaleTarget(s)}>Cancelar</button>}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredSales.length && <Empty text="Nenhuma venda encontrada para o filtro informado." />}
            </div>
          </section>
        )}
      </main>

      {customerModal.open && (
        <CustomerModal
          initial={customerModal.target}
          onClose={() => setCustomerModal({ open: false })}
          onSaved={async (saved) => {
            const link = customerModal.linkToCart;
            setCustomerModal({ open: false });
            await refresh();
            if (link) setSelectedCustomerId(saved.id);
            setNotice(customerModal.target ? "Cliente atualizado." : "Cliente cadastrado com sucesso.");
          }}
        />
      )}

      {supplierModal.open && (
        <SupplierModal
          initial={supplierModal.target}
          error={supplierError}
          onClose={() => setSupplierModal({ open: false })}
          onSave={saveSupplierData}
        />
      )}

      {stockAdjustTarget && (
        <StockAdjustModal
          product={stockAdjustTarget}
          onClose={() => setStockAdjustTarget(null)}
          onConfirm={async (type, qty, reason) => {
            try {
              await window.smkon.adjustStock(stockAdjustTarget.id, type, qty, reason);
              setStockAdjustTarget(null);
              await refresh();
              if (page === "Estoque") await loadInventoryInsights();
              setNotice("Estoque atualizado e movimentação auditada.");
            } catch (e) { setNotice(e instanceof Error ? e.message : "Falha ao movimentar estoque."); }
          }}
        />
      )}

      {showCashMovementModal && (
        <CashMovementModal
          onClose={() => setShowCashMovementModal(false)}
          onConfirm={async (type, amount, reason) => {
            try {
              await window.smkon.cashMovement(type, amount, reason);
              setShowCashMovementModal(false);
              await refresh();
              setNotice("Movimentação de caixa registrada e auditada.");
            } catch (e) { setNotice(e instanceof Error ? e.message : "Falha na movimentação."); }
          }}
        />
      )}

      {cancelSaleTarget && (
        <CancelSaleModal
          sale={cancelSaleTarget}
          onClose={() => setCancelSaleTarget(null)}
          onConfirm={confirmCancelSale}
        />
      )}

      {saleDetailData && (
        <SaleDetailModal
          details={saleDetailData}
          onClose={() => setSaleDetailData(null)}
          onPrint={async (saleId) => {
            try {
              await window.smkon.printReceipt(saleId);
              setNotice("Comprovante enviado para impressão.");
            } catch (e) { setNotice(e instanceof Error ? e.message : "Erro ao imprimir comprovante."); }
          }}
        />
      )}

      {purchaseDetailData && (
        <PurchaseDetailModal
          purchase={purchaseDetailData.purchase}
          items={purchaseDetailData.items}
          onClose={() => setPurchaseDetailData(null)}
        />
      )}

      {payableHistoryData && (
        <PayablePaymentsModal
          target={payableHistoryData.target}
          payments={payableHistoryData.payments}
          onClose={() => setPayableHistoryData(null)}
        />
      )}

      {showHoldPrompt && (
        <HoldPromptModal
          defaultLabel={customers.find((c) => c.id === selectedCustomerId)?.name || `Atendimento ${heldSales.length + 1}`}
          onClose={() => setShowHoldPrompt(false)}
          onConfirm={confirmHoldSale}
        />
      )}

      {showHeldList && (
        <HeldSalesModal
          heldSales={heldSales}
          onClose={() => setShowHeldList(false)}
          onResume={resumeHeldSale}
          onDelete={async (id) => { await window.smkon.deleteHeldSale(id); await refresh(); }}
        />
      )}

      {pixQrModal && (
        <PixQrModal
          qr={pixQrModal}
          amount={pixQrModal.amount}
          onClose={() => setPixQrModal(null)}
          onCopy={async () => {
            await navigator.clipboard.writeText(pixQrModal.payload);
            setNotice("Código PIX Copia e Cola copiado!");
          }}
          onDynamicApproved={(chargeId, provider) => {
            setPixQrModal(null);
            checkout({ externalId: chargeId, provider });
          }}
        />
      )}

      {pointOrderModal && (
        <PointOrderModal
          order={pointOrderModal}
          amount={pointOrderModal.amount}
          method={pointOrderModal.method}
          onClose={() => setPointOrderModal(null)}
          onApproved={(orderId, nsu) => {
            setPointOrderModal(null);
            checkout({ externalId: orderId, provider: "mercadopago_point", nsu });
          }}
        />
      )}

      {saleSuccessModal && (
        <SaleSuccessModal
          result={saleSuccessModal}
          fiscalDoc={saleSuccessModal.fiscalDoc}
          fiscalBusy={fiscalBusy}
          onEmitNfce={async () => {
            setFiscalBusy(true);
            try {
              const doc = await window.smkon.emitNfce(saleSuccessModal.id);
              await refresh();
              setSaleSuccessModal({ ...saleSuccessModal, fiscalDoc: doc });
              setNotice(doc.status === "authorized" ? `NFC-e #${doc.number} autorizada pela SEFAZ!` : `NFC-e #${doc.number}: ${doc.x_motivo}`);
            } catch (e) {
              setNotice(e instanceof Error ? e.message : "Erro ao emitir NFC-e.");
            } finally { setFiscalBusy(false); }
          }}
          onPrintDanfe={(docId) => window.smkon.printDanfe(docId).catch((e) => setNotice(e.message))}
          onClose={() => { setSaleSuccessModal(null); searchInputRef.current?.focus(); }}
          onPrint={() => window.smkon.printReceipt(saleSuccessModal.id).catch((e) => setNotice(e.message))}
        />
      )}

      {auditLogsModal && <AuditLogModal logs={auditLogsModal} onClose={() => setAuditLogsModal(null)} />}

      {paymentTarget && (
        <div className="modal-backdrop">
          <form className="modal small-modal" onSubmit={submitPayablePayment}>
            <div className="modal-head"><div><h2>Registrar pagamento</h2><p>Compra #{paymentTarget.purchase_number} · parcela {paymentTarget.installment_number} · {paymentTarget.supplier_name}</p></div><button type="button" className="icon-btn" onClick={() => setPaymentTarget(null)}><X /></button></div>
            <div className="payment-balance"><span>Saldo desta parcela</span><b>{money(paymentTarget.balance)}</b></div>
            <label>Valor pago (R$)<input required autoFocus type="number" min="0.01" max={paymentTarget.balance} step="0.01" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} /></label>
            <div className="form-grid"><label>Forma de pagamento<select value={paymentForm.method} onChange={(e) => setPaymentForm({ ...paymentForm, method: e.target.value })}><option>PIX</option><option>Dinheiro</option><option>Cartão</option><option>Transferência</option><option>Boleto</option><option>Outro</option></select></label><label>Data do pagamento<input required type="date" value={paymentForm.paymentDate} onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })} /></label></div>
            {paymentError && <div className="form-error">{paymentError}</div>}
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setPaymentTarget(null)} disabled={paymentBusy}>Cancelar</button><button className="primary" disabled={paymentBusy}>{paymentBusy ? "Salvando..." : "Confirmar pagamento"}</button></div>
          </form>
        </div>
      )}

      {showPurchaseForm && (
        <div className="modal-backdrop">
          <form className="modal purchase-modal" onSubmit={submitPurchase}>
            <div className="modal-head"><div><h2>Registrar compra</h2><p>Informe o fornecedor, os produtos recebidos e o vencimento.</p></div><button type="button" className="icon-btn" onClick={() => setShowPurchaseForm(false)}><X /></button></div>
            <div className="form-grid"><label>Fornecedor<select required value={purchaseSupplierId} onChange={(e) => setPurchaseSupplierId(e.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Quantidade de parcelas<select value={purchaseInstallmentCount} onChange={(e) => setPurchaseInstallmentCount(e.target.value)}>{Array.from({ length: 36 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}x</option>)}</select></label><label className="full-field">Primeiro vencimento<input required type="date" value={purchaseDueDate} onChange={(e) => setPurchaseDueDate(e.target.value)} /></label></div>
            <div className="purchase-lines-head"><div><b>Produtos recebidos</b><span>{purchaseItems.length} linha(s)</span></div><button type="button" className="secondary" onClick={addPurchaseItem} disabled={purchaseItems.length >= products.length}><Plus size={15} /> Adicionar produto</button></div>
            <div className="purchase-lines">
              {purchaseItems.map((item, index) => {
                const lineTotal = (Number(item.quantity) || 0) * (Number(item.unitCost.replace(",", ".")) || 0);
                return (
                  <div className="purchase-line" key={`${index}-${item.productId}`}>
                    <label className="purchase-product">Produto<select required value={item.productId} onChange={(e) => updatePurchaseItem(index, "productId", e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
                    <label>Qtd.<input required type="number" min="0.001" step="0.001" value={item.quantity} onChange={(e) => updatePurchaseItem(index, "quantity", e.target.value)} /></label>
                    <label>Custo unit. (R$)<input required type="number" min="0" step="0.01" value={item.unitCost} onChange={(e) => updatePurchaseItem(index, "unitCost", e.target.value)} /></label>
                    <div className="purchase-line-total"><span>Total</span><b>{money(lineTotal)}</b></div>
                    <button type="button" className="remove-line" title="Remover produto" disabled={purchaseItems.length === 1} onClick={() => setPurchaseItems((prev) => prev.filter((_, i) => i !== index))}><X size={16} /></button>
                  </div>
                );
              })}
            </div>
            <div className="purchase-total"><span>Total da compra</span><b>{money(purchaseItems.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitCost.replace(",", ".")) || 0), 0))}</b></div>
            <div className="installment-preview"><div className="installment-preview-head"><b>Previsão das parcelas</b><span>Valores divididos em centavos</span></div><div className="installment-preview-list">{buildInstallmentPlan(purchaseItems.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitCost.replace(",", ".")) || 0), 0), Number(purchaseInstallmentCount), purchaseDueDate).map((part) => <div key={part.number}><span>Parcela {part.number}/{purchaseInstallmentCount}</span><time>{part.dueDate}</time><b>{money(part.amount)}</b></div>)}</div></div>
            {purchaseError && <div className="form-error">{purchaseError}</div>}
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowPurchaseForm(false)} disabled={purchaseBusy}>Cancelar</button><button className="primary" disabled={purchaseBusy || !purchaseItems.length}>{purchaseBusy ? "Registrando..." : "Confirmar recebimento"}</button></div>
          </form>
        </div>
      )}

      {showOperatorForm && (
        <div className="modal-backdrop">
          <form className="modal small-modal" onSubmit={saveOperator}>
            <div className="modal-head"><div><h2>{editingOperatorId ? "Editar usuário" : "Novo usuário"}</h2><p>{editingOperatorId ? "Atualize o perfil e os acessos deste usuário." : "Crie um acesso individual para este terminal."}</p></div><button type="button" className="icon-btn" onClick={() => { setShowOperatorForm(false); setEditingOperatorId(null); }}><X /></button></div>
            <label>Nome<input required autoFocus value={operatorForm.name} onChange={(e) => setOperatorForm({ ...operatorForm, name: e.target.value })} /></label>
            {!editingOperatorId && <label>PIN numérico (6 a 12 dígitos)<input required type="password" inputMode="numeric" minLength={6} maxLength={12} value={operatorForm.pin} onChange={(e) => setOperatorForm({ ...operatorForm, pin: e.target.value.replace(/\D/g, "") })} /></label>}
            <label>Perfil<select value={operatorForm.role} onChange={(e) => setOperatorForm({ ...operatorForm, role: e.target.value as "admin" | "operator" })}><option value="operator">Operador de caixa</option><option value="admin">Administrador</option></select></label>
            {operatorForm.role === "operator" && <div className="permission-editor"><b>Permissões adicionais</b><p>O operador mantém o acesso padrão ao caixa. Marque os módulos que ele também poderá administrar.</p>{operatorPermissionOptions.map(option => <label className="permission-option" key={option.key}><input type="checkbox" checked={operatorForm.permissions.includes(option.key)} onChange={() => toggleOperatorPermission(option.key)} /><span><strong>{option.label}</strong><small>{option.description}</small></span></label>)}</div>}
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => { setShowOperatorForm(false); setEditingOperatorId(null); }}>Cancelar</button><button className="primary">{editingOperatorId ? "Salvar alterações" : "Criar usuário"}</button></div>
          </form>
        </div>
      )}

      {pinResetTarget && (
        <div className="modal-backdrop">
          <form className="modal small-modal" onSubmit={saveResetPin}>
            <div className="modal-head"><div><h2>Redefinir PIN</h2><p>Novo código de acesso para {pinResetTarget.name}.</p></div><button type="button" className="icon-btn" onClick={() => setPinResetTarget(null)}><X /></button></div>
            <label>Novo PIN (6 a 12 dígitos)<input required autoFocus type="password" inputMode="numeric" minLength={6} maxLength={12} value={newOperatorPin} onChange={(e) => setNewOperatorPin(e.target.value.replace(/\D/g, ""))} /></label>
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => setPinResetTarget(null)}>Cancelar</button><button className="primary">Salvar novo PIN</button></div>
          </form>
        </div>
      )}

      {showProduct && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={saveProduct}>
            <div className="modal-head"><div><h2>{editingProductId ? "Editar produto" : "Novo produto"}</h2><p>Atualize cadastro, preço, estoque e variações.</p></div><button type="button" className="icon-btn" onClick={() => { setShowProduct(false); setEditingProductId(null); }}><X /></button></div>
            <label>Nome do produto<input required value={productForm.name} onChange={(e) => setProductForm({ ...productForm, name: e.target.value })} /></label>
            <div className="form-grid">
              <label>SKU<input required value={productForm.sku} onChange={(e) => setProductForm({ ...productForm, sku: e.target.value })} /></label>
              <label>Código de barras<input value={productForm.barcode} onChange={(e) => setProductForm({ ...productForm, barcode: e.target.value })} /></label>
              <label>Categoria<input value={productForm.category} onChange={(e) => setProductForm({ ...productForm, category: e.target.value })} /></label>
              <label>Tamanho / modelo<input value={productForm.size} onChange={(e) => setProductForm({ ...productForm, size: e.target.value })} placeholder="Ex.: M, 42, 500 ml" /></label>
              <label>Cor<input value={productForm.color} onChange={(e) => setProductForm({ ...productForm, color: e.target.value })} placeholder="Ex.: Preto" /></label>
              <label>Preço de venda<input required type="number" min="0" step="0.01" value={productForm.price} onChange={(e) => setProductForm({ ...productForm, price: e.target.value })} /></label>
              <label>Custo<input type="number" min="0" step="0.01" value={productForm.cost} onChange={(e) => setProductForm({ ...productForm, cost: e.target.value })} /></label>
              <label>{editingProductId ? "Estoque atual (gerenciado em Estoque)" : "Estoque inicial"}<input disabled={!!editingProductId} type="number" min="0" step="1" value={productForm.stock} onChange={(e) => setProductForm({ ...productForm, stock: e.target.value })} /></label>
              <label>NCM (8 dígitos · Fiscal)<input maxLength={8} value={productForm.ncm} onChange={(e) => setProductForm({ ...productForm, ncm: e.target.value.replace(/\D/g, "") })} placeholder="61091000" /></label>
              <label>CFOP (4 dígitos · Fiscal)<input maxLength={4} value={productForm.cfop} onChange={(e) => setProductForm({ ...productForm, cfop: e.target.value.replace(/\D/g, "") })} placeholder="5102" /></label>
              <label>CSOSN / CST<input maxLength={3} value={productForm.csosn} onChange={(e) => setProductForm({ ...productForm, csosn: e.target.value.replace(/\D/g, "") })} placeholder="102" /></label>
              <label>Unidade<input maxLength={6} value={productForm.unit} onChange={(e) => setProductForm({ ...productForm, unit: e.target.value.toUpperCase() })} placeholder="UN" /></label>
            </div>
            <div className="modal-actions"><button type="button" className="secondary" onClick={() => { setShowProduct(false); setEditingProductId(null); }}>Cancelar</button><button className="primary">Salvar produto</button></div>
          </form>
        </div>
      )}

      {labelProduct && (
        <div className="modal-backdrop label-modal-backdrop">
          <div className="modal label-modal">
            <div className="modal-head no-print"><div><h2>Imprimir etiqueta</h2><p>Etiqueta de identificação e preço para o produto selecionado.</p></div><button className="icon-btn" onClick={() => setLabelProduct(null)}><X /></button></div>
            <div className="label-controls no-print"><label>Quantidade de etiquetas<input type="number" min="1" max="200" value={labelCopies} onChange={(e) => setLabelCopies(e.target.value)} /></label><p>Código CODE128 gerado para leitura por scanners compatíveis.</p><button className="primary" onClick={() => window.print()}>Imprimir etiquetas</button></div>
            <div className="label-print-area">
              {Array.from({ length: Math.min(200, Math.max(1, Number(labelCopies) || 1)) }, (_, i) => (
                <div className="product-label" key={i}>
                  <b>{storeSettings?.store_name || "SMKON"}</b>
                  <strong>{labelProduct.name}</strong>
                  <span>{labelProduct.size || labelProduct.color ? `${labelProduct.size || ""} ${labelProduct.color || ""}`.trim() : labelProduct.category}</span>
                  <em>{money(labelProduct.price)}</em>
                  <small>SKU: {labelProduct.sku}</small>
                  <BarcodeGraphic value={labelProduct.barcode || labelProduct.sku} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showCash && (
        <div className="modal-backdrop">
          <div className="modal small-modal">
            <div className="modal-head"><div><h2>{cash ? "Fechar caixa" : "Abrir caixa"}</h2><p>{cash ? `Esperado em dinheiro: ${money(cashSummary?.expected_amount ?? cash.opening_amount)}` : "Informe o valor inicial em dinheiro."}</p></div><button className="icon-btn" onClick={() => setShowCash(false)}><X /></button></div>
            <label>{cash ? "Valor contado (R$)" : "Fundo de caixa (R$)"}<input autoFocus type="number" min="0" step="0.01" value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} /></label>
            <div className="modal-actions"><button className="secondary" onClick={() => setShowCash(false)}>Cancelar</button><button className="primary" onClick={toggleCash}>{cash ? "Fechar caixa" : "Abrir caixa"}</button></div>
          </div>
        </div>
      )}

      <button className="cash-fab" onClick={() => { setCashAmount(cash ? String(cashSummary?.expected_amount ?? cash.opening_amount) : "0"); setShowCash(true); }}>
        <Wallet size={17} />{cash ? "Fechar caixa" : "Abrir caixa"}
      </button>
    </div>
  );
}

function Stat({ icon, label, value, hint }: { icon: ReactNode; label: string; value: string; hint: string }) {
  return <div className="stat-card"><div className="stat-icon">{icon}</div><span>{label}</span><b>{value}</b><small>{hint}</small></div>;
}

function Empty({ text }: { text: string }) {
  return <div className="empty"><ShoppingCart size={22} /><span>{text}</span></div>;
}
