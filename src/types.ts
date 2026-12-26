export type Product = {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  category: string;
  size?: string | null;
  color?: string | null;
  ncm?: string;
  cfop?: string;
  csosn?: string;
  unit?: string;
  origin?: string;
  price: number;
  cost: number;
  stock: number;
  active: number;
  item_type?: "product" | "service" | "kit";
  image_data?: string | null;
  is_weighted?: number;
  wholesale_min_qty?: number;
  wholesale_price?: number | null;
  lot_number?: string | null;
  expiration_date?: string | null;
  track_serial?: number;
  warranty_days?: number;
  kitchen_sector?: string | null;
};

export type Sale = {
  id: string;
  number: number;
  total: number;
  subtotal?: number | null;
  discount_amount?: number;
  payment_method: string;
  status: string;
  cancellation_reason: string | null;
  cancelled_at: string | null;
  operator_id?: string | null;
  operator_name?: string | null;
  cash_session_id?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  cash_received?: number | null;
  change_amount?: number | null;
  notes?: string | null;
  created_at: string;
};

export type SaleItem = {
  id: string;
  sale_id: string;
  product_id: string;
  product_name: string;
  sku: string;
  size?: string | null;
  color?: string | null;
  quantity: number;
  unit_price: number;
  original_unit_price?: number | null;
  discount_amount?: number;
  line_total: number;
};

export type SalePayment = {
  id: string;
  sale_id: string;
  method: string;
  amount: number;
  card_brand?: string | null;
  installments?: number | null;
  nsu?: string | null;
  external_id?: string | null;
  provider?: string | null;
  created_at: string;
};

export type CashSession = {
  id: string;
  opening_amount: number;
  closing_amount: number | null;
  expected_amount?: number | null;
  difference?: number | null;
  opened_by_name?: string | null;
  closed_by_name?: string | null;
  status: string;
  opened_at: string;
  closed_at: string | null;
};

export type Customer = {
  id: string;
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
  credit_limit?: number;
  sales_count?: number;
  total_spent?: number;
};

export type Supplier = {
  id: string;
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
};

export type StoreSettings = {
  id: string;
  store_name: string;
  legal_name: string | null;
  document: string | null;
  phone: string | null;
  address: string | null;
  city: string;
  pix_key: string | null;
  receipt_footer: string;
  low_stock_threshold: number;
};

export type PrinterSettings = {
  printerName: string;
  paperWidth: 58 | 80;
  directPrint: boolean;
  autoOpenDrawer: boolean;
  drawerPin: 0 | 1;
  rawEscPosPrint: boolean;
};

export type FiscalSettings = {
  enabled: boolean;
  environment: 1 | 2;
  uf: string;
  cnpj: string;
  ie: string;
  legal_name: string;
  trade_name: string;
  crt: 1 | 2 | 3;
  street: string;
  street_number: string;
  neighborhood: string;
  city_name: string;
  city_ibge: string;
  zip_code: string;
  phone: string;
  serie: number;
  next_number: number;
  csc_id: string;
  hasCscToken: boolean;
  cert_path: string;
  hasCertPassword: boolean;
  cert_subject: string;
  cert_valid_to: string;
  allow_contingency: boolean;
};

export type FiscalDocument = {
  id: string;
  sale_id: string;
  sale_number: number;
  chave: string;
  serie: number;
  number: number;
  environment: number;
  tp_emis: number;
  status: "authorized" | "contingency" | "rejected" | "cancelled";
  c_stat: string | null;
  x_motivo: string | null;
  protocol: string | null;
  qr_code_url: string | null;
  cancel_protocol: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type PaymentIntegrations = {
  pix_provider: "static" | "mercadopago" | "asaas";
  pix_sandbox: boolean;
  hasPixToken: boolean;
  tef_provider: "manual" | "mercadopago_point";
  tef_device_id: string;
  hasTefToken: boolean;
};

export type HeldSale = {
  id: string;
  label: string;
  customer_id: string | null;
  customer_name: string | null;
  items_json: string;
  discount_amount: number;
  notes: string | null;
  operator_id: string | null;
  operator_name: string | null;
  created_at: string;
};

export type AuditLogEntry = {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  details: string;
  created_at: string;
};

export type CloudStatus = {
  configured: boolean;
  supabaseUrl: string;
  hasAnonKey: boolean;
  authenticated: boolean;
  userEmail: string;
  companyId: string | null;
  companyName: string | null;
  branchId: string | null;
  branchName: string | null;
  terminalId: string | null;
  terminalCode: string | null;
  installationId: string;
  syncEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  outbox: { pending: number; failed: number; synced: number; total: number };
};

export type CloudTenant = {
  id: string;
  legal_name: string;
  trade_name: string;
  tax_document: string | null;
  status: string;
  role: string;
  branches: Array<{ id: string; company_id: string; code: string; name: string; status: string }>;
};

export type SyncOutboxItem = {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  status: "pending" | "processing" | "synced" | "failed";
  attempt_count: number;
  last_error: string | null;
  occurred_at: string;
  synced_at: string | null;
};

export type BusinessSegment = "retail" | "market" | "fashion" | "food" | "service" | "wholesale" | "all";

export type UniversalFeatureFlags = {
  segment: BusinessSegment;
  enableWeightedScale: boolean;
  scaleBarcodeMode: "weight" | "price";
  enableLotsExpiry: boolean;
  enableWholesalePricing: boolean;
  enableVariantsMatrix: boolean;
  enableTablesComandas: boolean;
  tableServiceFeePercent: number;
  enableServiceOrders: boolean;
  enableServicesCatalog: boolean;
  enableKitsCombos: boolean;
  enableReceivablesFiado: boolean;
  enableQuotes: boolean;
  enableBlindCashClose: boolean;
  enableAutoBackupOnClose: boolean;
  enableProductPhotos: boolean;
  enableCustomerDisplay: boolean;
};

export type CustomerReceivable = {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_phone?: string | null;
  credit_limit?: number;
  sale_id: string | null;
  sale_number: number | null;
  description: string;
  due_date: string;
  total_amount: number;
  paid_amount: number;
  balance: number;
  status: "open" | "partial" | "paid" | "cancelled";
  created_at: string;
};

export type QuoteRecord = {
  id: string;
  number: number;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  items_json: string;
  subtotal: number;
  discount_amount: number;
  total: number;
  valid_until: string;
  status: "open" | "approved" | "converted" | "expired" | "cancelled";
  notes: string | null;
  created_at: string;
};

export type PosTableRecord = {
  id: string;
  number: number;
  label: string;
  capacity: number;
  status: "free" | "occupied" | "bill_requested";
  customer_name: string | null;
  waiter_name: string | null;
  opened_at: string | null;
  subtotal: number;
  items: Array<{
    id: string;
    table_id: string;
    product_id: string;
    product_name: string;
    unit_price: number;
    quantity: number;
    notes: string | null;
    kitchen_status: "pending" | "preparing" | "ready" | "served";
    created_at: string;
  }>;
};

export type ServiceOrderRecord = {
  id: string;
  number: number;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  device_label: string;
  serial_imei: string | null;
  reported_issue: string;
  technical_notes: string | null;
  items_json: string;
  labor_amount: number;
  parts_amount: number;
  discount_amount: number;
  total_amount: number;
  warranty_days: number;
  status: "open" | "in_progress" | "waiting_parts" | "ready" | "delivered" | "cancelled";
  technician_name: string | null;
  created_at: string;
};

export type DreReport = {
  fromDate: string;
  toDate: string;
  salesCount: number;
  grossRevenue: number;
  discounts: number;
  netRevenue: number;
  cmv: number;
  grossProfit: number;
  cardFees: number;
  operatingExpenses: number;
  netProfit: number;
  netMarginPct: number;
  expensesByCategory: Array<{ category: string; total: number }>;
};

export type LicenseState = {
  deviceFingerprint: string;
  licenseId: string | null;
  expiresAt: string | null;
  valid: boolean;
  status: "active" | "grace_period" | "expired" | "revoked" | "unlicensed";
  plan: "lifetime" | "monthly" | null;
  canOperatePos: boolean;
  daysRemaining: number | null;
  message: string;
};
