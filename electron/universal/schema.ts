import type Database from "better-sqlite3";

export type BusinessSegment =
  | "retail"
  | "market"
  | "fashion"
  | "food"
  | "service"
  | "wholesale"
  | "all";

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

export const SEGMENT_PRESETS: Record<BusinessSegment, UniversalFeatureFlags> = {
  retail: {
    segment: "retail",
    enableWeightedScale: false,
    scaleBarcodeMode: "weight",
    enableLotsExpiry: false,
    enableWholesalePricing: true,
    enableVariantsMatrix: false,
    enableTablesComandas: false,
    tableServiceFeePercent: 0,
    enableServiceOrders: false,
    enableServicesCatalog: true,
    enableKitsCombos: true,
    enableReceivablesFiado: true,
    enableQuotes: true,
    enableBlindCashClose: false,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: true
  },
  market: {
    segment: "market",
    enableWeightedScale: true,
    scaleBarcodeMode: "weight",
    enableLotsExpiry: true,
    enableWholesalePricing: true,
    enableVariantsMatrix: false,
    enableTablesComandas: false,
    tableServiceFeePercent: 0,
    enableServiceOrders: false,
    enableServicesCatalog: false,
    enableKitsCombos: true,
    enableReceivablesFiado: true,
    enableQuotes: false,
    enableBlindCashClose: true,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: true
  },
  fashion: {
    segment: "fashion",
    enableWeightedScale: false,
    scaleBarcodeMode: "weight",
    enableLotsExpiry: false,
    enableWholesalePricing: true,
    enableVariantsMatrix: true,
    enableTablesComandas: false,
    tableServiceFeePercent: 0,
    enableServiceOrders: false,
    enableServicesCatalog: false,
    enableKitsCombos: true,
    enableReceivablesFiado: true,
    enableQuotes: true,
    enableBlindCashClose: false,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: true
  },
  food: {
    segment: "food",
    enableWeightedScale: true,
    scaleBarcodeMode: "price",
    enableLotsExpiry: true,
    enableWholesalePricing: false,
    enableVariantsMatrix: false,
    enableTablesComandas: true,
    tableServiceFeePercent: 10,
    enableServiceOrders: false,
    enableServicesCatalog: false,
    enableKitsCombos: true,
    enableReceivablesFiado: false,
    enableQuotes: false,
    enableBlindCashClose: true,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: true
  },
  service: {
    segment: "service",
    enableWeightedScale: false,
    scaleBarcodeMode: "weight",
    enableLotsExpiry: false,
    enableWholesalePricing: false,
    enableVariantsMatrix: false,
    enableTablesComandas: false,
    tableServiceFeePercent: 0,
    enableServiceOrders: true,
    enableServicesCatalog: true,
    enableKitsCombos: true,
    enableReceivablesFiado: true,
    enableQuotes: true,
    enableBlindCashClose: false,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: false
  },
  wholesale: {
    segment: "wholesale",
    enableWeightedScale: true,
    scaleBarcodeMode: "weight",
    enableLotsExpiry: true,
    enableWholesalePricing: true,
    enableVariantsMatrix: true,
    enableTablesComandas: false,
    tableServiceFeePercent: 0,
    enableServiceOrders: false,
    enableServicesCatalog: true,
    enableKitsCombos: true,
    enableReceivablesFiado: true,
    enableQuotes: true,
    enableBlindCashClose: true,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: true
  },
  all: {
    segment: "all",
    enableWeightedScale: true,
    scaleBarcodeMode: "weight",
    enableLotsExpiry: true,
    enableWholesalePricing: true,
    enableVariantsMatrix: true,
    enableTablesComandas: true,
    tableServiceFeePercent: 10,
    enableServiceOrders: true,
    enableServicesCatalog: true,
    enableKitsCombos: true,
    enableReceivablesFiado: true,
    enableQuotes: true,
    enableBlindCashClose: false,
    enableAutoBackupOnClose: true,
    enableProductPhotos: true,
    enableCustomerDisplay: true
  }
};

export function ensureUniversalSchema(db: Database.Database) {
  // Colunas aditivas em products para suportar TODO tipo de comércio
  const prodCols = db.prepare("PRAGMA table_info(products)").all() as Array<{ name: string }>;
  const addProdCol = (name: string, def: string) => {
    if (!prodCols.some((c) => c.name === name)) {
      db.exec(`ALTER TABLE products ADD COLUMN ${name} ${def}`);
    }
  };

  addProdCol("item_type", "TEXT NOT NULL DEFAULT 'product'"); // product | service | kit
  addProdCol("image_data", "TEXT");
  addProdCol("is_weighted", "INTEGER NOT NULL DEFAULT 0");
  addProdCol("wholesale_min_qty", "REAL NOT NULL DEFAULT 0");
  addProdCol("wholesale_price", "REAL");
  addProdCol("lot_number", "TEXT");
  addProdCol("track_serial", "INTEGER NOT NULL DEFAULT 0");
  addProdCol("warranty_days", "INTEGER NOT NULL DEFAULT 0");
  addProdCol("kitchen_sector", "TEXT"); // cozinha | bar | copa

  // Coluna aditiva de limite de crédito em customers (para Fiado/Crediário)
  const custCols = db.prepare("PRAGMA table_info(customers)").all() as Array<{ name: string }>;
  if (!custCols.some((c) => c.name === "credit_limit")) {
    db.exec("ALTER TABLE customers ADD COLUMN credit_limit REAL NOT NULL DEFAULT 0");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS business_profile (
      id TEXT PRIMARY KEY,
      segment TEXT NOT NULL DEFAULT 'all',
      flags_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS product_kit_items (
      id TEXT PRIMARY KEY,
      kit_product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      component_product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      quantity REAL NOT NULL CHECK(quantity > 0),
      UNIQUE(kit_product_id, component_product_id)
    );

    CREATE TABLE IF NOT EXISTS customer_receivables (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      customer_name TEXT NOT NULL,
      sale_id TEXT REFERENCES sales(id),
      sale_number INTEGER,
      description TEXT NOT NULL,
      due_date TEXT NOT NULL,
      total_amount REAL NOT NULL CHECK(total_amount >= 0),
      paid_amount REAL NOT NULL DEFAULT 0 CHECK(paid_amount >= 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','partial','paid','cancelled')),
      operator_id TEXT,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS receivable_payments (
      id TEXT PRIMARY KEY,
      receivable_id TEXT NOT NULL REFERENCES customer_receivables(id) ON DELETE CASCADE,
      amount REAL NOT NULL CHECK(amount > 0),
      method TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      notes TEXT,
      operator_id TEXT,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS quotes (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      customer_id TEXT,
      customer_name TEXT,
      customer_phone TEXT,
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      valid_until TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','approved','converted','expired','cancelled')),
      notes TEXT,
      converted_sale_id TEXT,
      operator_id TEXT,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS pos_tables (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      label TEXT NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'free' CHECK(status IN ('free','occupied','bill_requested')),
      customer_name TEXT,
      waiter_name TEXT,
      opened_at TEXT,
      service_fee_enabled INTEGER NOT NULL DEFAULT 1,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS table_order_items (
      id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL REFERENCES pos_tables(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity REAL NOT NULL CHECK(quantity > 0),
      notes TEXT,
      kitchen_status TEXT NOT NULL DEFAULT 'pending' CHECK(kitchen_status IN ('pending','preparing','ready','served')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS service_orders (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      customer_id TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT,
      device_label TEXT NOT NULL,
      serial_imei TEXT,
      reported_issue TEXT NOT NULL,
      technical_notes TEXT,
      items_json TEXT NOT NULL DEFAULT '[]',
      labor_amount REAL NOT NULL DEFAULT 0,
      parts_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      warranty_days INTEGER NOT NULL DEFAULT 90,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','waiting_parts','ready','delivered','cancelled')),
      technician_name TEXT,
      converted_sale_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS operating_expenses (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL CHECK(amount > 0),
      expense_date TEXT NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'PIX',
      paid INTEGER NOT NULL DEFAULT 1,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS card_fee_rates (
      id TEXT PRIMARY KEY,
      method TEXT NOT NULL UNIQUE,
      fee_percent REAL NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_receivables_customer_status ON customer_receivables(customer_id, status);
    CREATE INDEX IF NOT EXISTS idx_receivables_due ON customer_receivables(due_date, status);
    CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_service_orders_status ON service_orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_operating_expenses_date ON operating_expenses(expense_date);
  `);

  // Seed inicial de perfil universal, mesas padrão (1..12) e taxas de cartão padrão
  db.prepare("INSERT OR IGNORE INTO business_profile (id, segment, flags_json) VALUES ('default', 'all', ?)")
    .run(JSON.stringify(SEGMENT_PRESETS.all));

  const tableCount = (db.prepare("SELECT COUNT(*) AS n FROM pos_tables").get() as { n: number }).n;
  if (tableCount === 0) {
    const insertTable = db.prepare("INSERT INTO pos_tables (id, number, label, capacity, status) VALUES (?, ?, ?, ?, 'free')");
    const tx = db.transaction(() => {
      for (let i = 1; i <= 12; i++) {
        insertTable.run(`table-${i}`, i, `Mesa ${String(i).padStart(2, "0")}`, i <= 8 ? 4 : 6);
      }
    });
    tx();
  }

  const defaultFees: Array<[string, string, number]> = [
    ["fee-pix", "PIX", 0],
    ["fee-dinheiro", "Dinheiro", 0],
    ["fee-debito", "Débito", 1.49],
    ["fee-credito", "Crédito", 3.19],
    ["fee-crediario", "Crediário", 0]
  ];
  const insertFee = db.prepare("INSERT OR IGNORE INTO card_fee_rates (id, method, fee_percent) VALUES (?, ?, ?)");
  for (const [id, method, pct] of defaultFees) {
    insertFee.run(id, method, pct);
  }
}
