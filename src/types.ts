export type Product = {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  category: string;
  size?: string | null;
  color?: string | null;
  price: number;
  cost: number;
  stock: number;
  active: number;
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
