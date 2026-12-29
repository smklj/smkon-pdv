import Database from "better-sqlite3";
import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { ensureLabelSchema } from "./labels/schema";
import { createLabelService } from "./labels/service";
import {
  getOperatorEffectivePermissions,
  logAccessDenied,
  migrateOperatorsForThreeRoles,
  saveOperatorCustomPermissions,
  type OperatorSession,
  type UserRole
} from "./platform/rbac";
import { ensurePlatformSchema } from "./platform/schema";
import { createPlatformServices } from "./platform/services";
import { ensureUniversalSchema } from "./universal/schema";
import { createUniversalService } from "./universal/service";

/** Data local YYYY-MM-DD (evita virada de dia por UTC em fusos como UTC-3). */
function localDateIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type ProductInput = {
  id?: string; name: string; sku: string; barcode?: string; category?: string;
  size?: string; color?: string; reference?: string; brand?: string; description?: string;
  promo_price?: number | null; expiration_date?: string | null; price: number; cost?: number;
  stock?: number; ncm?: string; cfop?: string; csosn?: string; unit?: string; origin?: string;
  item_type?: "product" | "service" | "kit"; image_data?: string | null; is_weighted?: number;
  wholesale_min_qty?: number; wholesale_price?: number | null; lot_number?: string | null;
  track_serial?: number; warranty_days?: number; kitchen_sector?: string | null;
};
type SalePaymentInput = { method: string; amount: number; cardBrand?: string; installments?: number; nsu?: string; externalId?: string; provider?: string };
type SaleInput = {
  items: Array<{ productId: string; quantity: number; unitPrice: number; discountAmount?: number }>;
  paymentMethod?: string;
  payments?: SalePaymentInput[];
  customerId?: string;
  discountAmount?: number;
  cashReceived?: number;
  notes?: string;
  total: number;
  supervisorPin?: string;
  idempotencyKey?: string;
};
type StoreSettingsInput = {
  store_name: string;
  legal_name?: string;
  document?: string;
  phone?: string;
  address?: string;
  city?: string;
  pix_key?: string;
  receipt_footer?: string;
  low_stock_threshold?: number;
};
type HeldSaleInput = {
  label: string;
  customerId?: string;
  items: Array<{ productId: string; quantity: number; discountAmount?: number }>;
  discountAmount?: number;
  notes?: string;
};
type OperatorIdentity = { id:string; name:string; role:UserRole; unit_id?:string|null };

export function openDatabase(filename: string) {
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  db.pragma("busy_timeout = 5000");
  db.pragma("temp_store = MEMORY");
  db.pragma("cache_size = -16000");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS operators (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, pin_hash TEXT NOT NULL, pin_salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','operator')), active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, sku TEXT NOT NULL UNIQUE,
      barcode TEXT, category TEXT NOT NULL DEFAULT 'Geral',
      price REAL NOT NULL CHECK(price >= 0), cost REAL NOT NULL DEFAULT 0,
      stock REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, size TEXT, color TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY, number INTEGER NOT NULL, total REAL NOT NULL,
      payment_method TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'completed',
      cancellation_reason TEXT, cancelled_at TEXT, operator_id TEXT, operator_name TEXT, cash_session_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sale_items (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id),
      product_id TEXT NOT NULL REFERENCES products(id), quantity REAL NOT NULL,
      unit_price REAL NOT NULL, line_total REAL NOT NULL, unit_cost REAL
    );
    CREATE TABLE IF NOT EXISTS sale_payments (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id),
      method TEXT NOT NULL, amount REAL NOT NULL CHECK(amount > 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      action TEXT NOT NULL, details TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, document TEXT, phone TEXT, email TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, document TEXT, phone TEXT, email TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id),
      movement_type TEXT NOT NULL CHECK(movement_type IN ('entry','exit','adjustment')),
      quantity REAL NOT NULL CHECK(quantity > 0), reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS cash_sessions (
      id TEXT PRIMARY KEY, opening_amount REAL NOT NULL,
      closing_amount REAL, status TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS cash_movements (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES cash_sessions(id),
      movement_type TEXT NOT NULL CHECK(movement_type IN ('supply','withdrawal')),
      amount REAL NOT NULL CHECK(amount > 0), reason TEXT NOT NULL, operator_id TEXT, operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL, total REAL NOT NULL CHECK(total >= 0),
      status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','cancelled')),
      operator_id TEXT, operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS purchase_items (
      id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL REFERENCES purchases(id),
      product_id TEXT NOT NULL REFERENCES products(id), product_name TEXT NOT NULL,
      quantity REAL NOT NULL CHECK(quantity > 0), unit_cost REAL NOT NULL CHECK(unit_cost >= 0),
      line_total REAL NOT NULL CHECK(line_total >= 0)
    );
    CREATE TABLE IF NOT EXISTS purchase_payables (
      id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL UNIQUE REFERENCES purchases(id),
      due_date TEXT NOT NULL, total_amount REAL NOT NULL CHECK(total_amount >= 0),
      paid_amount REAL NOT NULL DEFAULT 0 CHECK(paid_amount >= 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','partial','paid')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payable_payments (
      id TEXT PRIMARY KEY, payable_id TEXT NOT NULL REFERENCES purchase_payables(id),
      amount REAL NOT NULL CHECK(amount > 0), method TEXT NOT NULL,
      payment_date TEXT NOT NULL, operator_id TEXT, operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payable_installments (
      id TEXT PRIMARY KEY, payable_id TEXT NOT NULL REFERENCES purchase_payables(id),
      installment_number INTEGER NOT NULL CHECK(installment_number > 0),
      due_date TEXT NOT NULL, total_amount REAL NOT NULL CHECK(total_amount >= 0),
      paid_amount REAL NOT NULL DEFAULT 0 CHECK(paid_amount >= 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','partial','paid')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(payable_id,installment_number)
    );
    CREATE TABLE IF NOT EXISTS installment_payments (
      id TEXT PRIMARY KEY, installment_id TEXT NOT NULL REFERENCES payable_installments(id),
      payable_id TEXT NOT NULL REFERENCES purchase_payables(id),
      amount REAL NOT NULL CHECK(amount > 0), method TEXT NOT NULL,
      payment_date TEXT NOT NULL, operator_id TEXT, operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS store_settings (
      id TEXT PRIMARY KEY, store_name TEXT NOT NULL DEFAULT 'SMKON',
      legal_name TEXT, document TEXT, phone TEXT, address TEXT,
      city TEXT NOT NULL DEFAULT 'São Paulo', pix_key TEXT,
      receipt_footer TEXT NOT NULL DEFAULT 'Obrigado pela preferência! Documento sem validade fiscal.',
      low_stock_threshold INTEGER NOT NULL DEFAULT 5,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS held_sales (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, customer_id TEXT, customer_name TEXT,
      items_json TEXT NOT NULL, discount_amount REAL NOT NULL DEFAULT 0,
      notes TEXT, operator_id TEXT, operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS fiscal_settings (
      id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      environment INTEGER NOT NULL DEFAULT 2,
      uf TEXT NOT NULL DEFAULT 'SP',
      cnpj TEXT, ie TEXT, legal_name TEXT, trade_name TEXT,
      crt INTEGER NOT NULL DEFAULT 1,
      street TEXT, street_number TEXT, neighborhood TEXT, city_name TEXT, city_ibge TEXT, zip_code TEXT, phone TEXT,
      serie INTEGER NOT NULL DEFAULT 1, next_number INTEGER NOT NULL DEFAULT 1,
      csc_id TEXT, csc_token_enc TEXT,
      cert_path TEXT, cert_pass_enc TEXT, cert_subject TEXT, cert_valid_to TEXT,
      allow_contingency INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS fiscal_documents (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL REFERENCES sales(id),
      sale_number INTEGER NOT NULL,
      chave TEXT NOT NULL,
      serie INTEGER NOT NULL,
      number INTEGER NOT NULL,
      environment INTEGER NOT NULL,
      tp_emis INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('authorized','contingency','rejected','cancelled')),
      c_stat TEXT,
      x_motivo TEXT,
      protocol TEXT,
      qr_code_url TEXT,
      xml_content TEXT,
      cancel_protocol TEXT,
      cancel_reason TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payment_integrations (
      id TEXT PRIMARY KEY,
      pix_provider TEXT NOT NULL DEFAULT 'static',
      pix_token_enc TEXT,
      pix_sandbox INTEGER NOT NULL DEFAULT 0,
      tef_provider TEXT NOT NULL DEFAULT 'manual',
      tef_token_enc TEXT,
      tef_device_id TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS cloud_context (
      id TEXT PRIMARY KEY,
      supabase_url TEXT,
      supabase_anon_key TEXT,
      company_id TEXT,
      company_name TEXT,
      branch_id TEXT,
      branch_name TEXT,
      terminal_id TEXT,
      terminal_code TEXT,
      installation_id TEXT NOT NULL,
      sync_enabled INTEGER NOT NULL DEFAULT 0,
      last_sync_at TEXT,
      last_sync_error TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sync_outbox (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      terminal_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL CHECK(operation IN ('upsert','delete')),
      schema_version INTEGER NOT NULL DEFAULT 1,
      payload_json TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','synced','failed')),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      synced_at TEXT
    );
  `);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_sessions_single_open ON cash_sessions(status) WHERE status='open'");
  db.exec("CREATE INDEX IF NOT EXISTS idx_payable_installments_due_status ON payable_installments(status,due_date)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_installment_payments_installment_date ON installment_payments(installment_id,payment_date)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_next ON sync_outbox(status,next_attempt_at)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sale_payments_sale_id ON sale_payments(sale_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_cash_movements_session ON cash_movements(session_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_fiscal_documents_sale_id ON fiscal_documents(sale_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id)");
  db.exec(`INSERT OR IGNORE INTO purchase_payables (id,purchase_id,due_date,total_amount,paid_amount,status)
    SELECT lower(hex(randomblob(16))),id,date(created_at),total,0,'open' FROM purchases`);
  db.exec(`INSERT OR IGNORE INTO payable_installments
    (id,payable_id,installment_number,due_date,total_amount,paid_amount,status)
    SELECT lower(hex(randomblob(16))),pp.id,1,pp.due_date,pp.total_amount,pp.paid_amount,pp.status
    FROM purchase_payables pp`);
  // Only migrate truly legacy payable_payments rows (those not already mirrored in installment_payments)
  db.exec(`INSERT OR IGNORE INTO installment_payments
    (id,installment_id,payable_id,amount,method,payment_date,operator_id,operator_name,created_at)
    SELECT old.id,pi.id,old.payable_id,old.amount,old.method,old.payment_date,old.operator_id,old.operator_name,old.created_at
    FROM payable_payments old
    JOIN payable_installments pi ON pi.payable_id=old.payable_id AND pi.installment_number=1
    WHERE NOT EXISTS (
      SELECT 1 FROM installment_payments ip
      WHERE ip.payable_id=old.payable_id AND ip.amount=old.amount AND ip.payment_date=old.payment_date AND ip.method=old.method
    )`);

  // Lightweight, additive migration for databases created by earlier SMKON builds.
  const saleColumns = db.prepare("PRAGMA table_info(sales)").all() as Array<{ name: string }>;
  if (!saleColumns.some(column => column.name === "cancellation_reason")) {
    db.exec("ALTER TABLE sales ADD COLUMN cancellation_reason TEXT");
  }
  if (!saleColumns.some(column => column.name === "cancelled_at")) {
    db.exec("ALTER TABLE sales ADD COLUMN cancelled_at TEXT");
  }
  for (const [name, definition] of [
    ["operator_id","TEXT"],["operator_name","TEXT"],["cash_session_id","TEXT"],
    ["customer_id","TEXT"],["customer_name","TEXT"],["subtotal","REAL"],
    ["discount_amount","REAL NOT NULL DEFAULT 0"],["cash_received","REAL"],
    ["change_amount","REAL NOT NULL DEFAULT 0"],["notes","TEXT"],
    ["idempotency_key","TEXT"]
  ] as const) {
    if (!saleColumns.some(column => column.name === name)) db.exec(`ALTER TABLE sales ADD COLUMN ${name} ${definition}`);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_idempotency_key ON sales(idempotency_key) WHERE idempotency_key IS NOT NULL");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sales_cash_session ON sales(cash_session_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sales_customer_id ON sales(customer_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sales_created_status ON sales(status, created_at)");
  try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_number_unique ON sales(number)"); } catch { db.exec("CREATE INDEX IF NOT EXISTS idx_sales_number ON sales(number)"); }
  const cashSessionColumns = db.prepare("PRAGMA table_info(cash_sessions)").all() as Array<{ name:string }>;
  for (const [name, definition] of [["opened_by","TEXT"],["opened_by_name","TEXT"],["closed_by","TEXT"],["closed_by_name","TEXT"],["expected_amount","REAL"],["difference","REAL"]] as const) {
    if (!cashSessionColumns.some(column => column.name === name)) db.exec(`ALTER TABLE cash_sessions ADD COLUMN ${name} ${definition}`);
  }
  const cashMovementColumns = db.prepare("PRAGMA table_info(cash_movements)").all() as Array<{ name:string }>;
  for (const [name, definition] of [["operator_id","TEXT"],["operator_name","TEXT"]] as const) {
    if (!cashMovementColumns.some(column => column.name === name)) db.exec(`ALTER TABLE cash_movements ADD COLUMN ${name} ${definition}`);
  }

  const productColumns = db.prepare("PRAGMA table_info(products)").all() as Array<{ name: string }>;
  if (!productColumns.some(column => column.name === "size")) db.exec("ALTER TABLE products ADD COLUMN size TEXT");
  if (!productColumns.some(column => column.name === "color")) db.exec("ALTER TABLE products ADD COLUMN color TEXT");
  for (const [name, definition] of [
    ["ncm","TEXT NOT NULL DEFAULT '61091000'"],
    ["cfop","TEXT NOT NULL DEFAULT '5102'"],
    ["csosn","TEXT NOT NULL DEFAULT '102'"],
    ["unit","TEXT NOT NULL DEFAULT 'UN'"],
    ["origin","TEXT NOT NULL DEFAULT '0'"]
  ] as const) {
    if (!productColumns.some(column => column.name === name)) db.exec(`ALTER TABLE products ADD COLUMN ${name} ${definition}`);
  }
  const salePaymentColumns = db.prepare("PRAGMA table_info(sale_payments)").all() as Array<{ name: string }>;
  for (const [name, definition] of [
    ["card_brand","TEXT"], ["installments","INTEGER"], ["nsu","TEXT"], ["external_id","TEXT"], ["provider","TEXT"]
  ] as const) {
    if (!salePaymentColumns.some(column => column.name === name)) db.exec(`ALTER TABLE sale_payments ADD COLUMN ${name} ${definition}`);
  }
  db.prepare("INSERT OR IGNORE INTO fiscal_settings (id) VALUES ('default')").run();
  db.prepare("INSERT OR IGNORE INTO payment_integrations (id) VALUES ('default')").run();
  db.prepare("INSERT OR IGNORE INTO cloud_context (id, installation_id) VALUES ('default', ?)").run(randomUUID());

  // Additive nullable tenant columns; pre-existing rows stay NULL until explicit onboarding.
  for (const tbl of ["products", "customers", "suppliers", "sales", "cash_sessions", "purchases", "fiscal_documents"]) {
    const cols = db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>;
    for (const col of ["company_id", "branch_id", "terminal_id"]) {
      if (!cols.some(c => c.name === col)) db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col} TEXT`);
    }
  }
  const saleItemColumns = db.prepare("PRAGMA table_info(sale_items)").all() as Array<{ name:string }>;
  if (!saleItemColumns.some(column => column.name === "unit_cost")) {
    // Existing sales have no reliable historical cost. Keep NULL rather than inventing a past cost.
    db.exec("ALTER TABLE sale_items ADD COLUMN unit_cost REAL");
  }
  if (!saleItemColumns.some(column => column.name === "discount_amount")) {
    db.exec("ALTER TABLE sale_items ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0");
  }
  ensureLabelSchema(db);
  const labels = createLabelService(db);
  migrateOperatorsForThreeRoles(db);
  ensurePlatformSchema(db);
  const platform = createPlatformServices(db);
  ensureUniversalSchema(db);
  const universal = createUniversalService(db);
  if (!saleItemColumns.some(column => column.name === "original_unit_price")) {
    db.exec("ALTER TABLE sale_items ADD COLUMN original_unit_price REAL");
  }
  db.prepare(`INSERT OR IGNORE INTO store_settings (id,store_name,city,receipt_footer,low_stock_threshold)
    VALUES ('default','SMKON','São Paulo','Obrigado pela preferência! Documento sem validade fiscal.',5)`).run();

  const count = (db.prepare("SELECT COUNT(*) AS n FROM products").get() as {n:number}).n;
  if (count === 0) {
    const insert = db.prepare("INSERT INTO products (id,name,sku,barcode,category,price,cost,stock) VALUES (?,?,?,?,?,?,?,?)");
    const seed = [
      ["Camiseta básica","SMK-001","7890000000010","Vestuário",49.9,22,25],
      ["Calça jeans","SMK-002","7890000000027","Vestuário",129.9,65,12],
      ["Boné clássico","SMK-003","7890000000034","Acessórios",59.9,25,18],
      ["Meia cano médio","SMK-004","7890000000041","Acessórios",19.9,7,40]
    ];
    const tx = db.transaction(() => seed.forEach(p => insert.run(randomUUID(), ...p)));
    tx();
  }

  const pinDigest = (pin:string, salt:string) => scryptSync(pin, salt, 64).toString("hex");
  const validatePin = (pin:string) => /^\d{6,12}$/.test(pin);
  const pinAlreadyUsed = (pin:string, excludeId?:string) => (db.prepare("SELECT id,pin_hash,pin_salt FROM operators").all() as any[])
    .some(row => row.id!==excludeId && timingSafeEqual(Buffer.from(pinDigest(pin,row.pin_salt),"hex"),Buffer.from(row.pin_hash,"hex")));
  const publicOperator = (row:any) => row ? ({id:row.id,name:row.name,role:row.role,active:row.active,unit_id:row.unit_id ?? null,created_at:row.created_at}) : null;
  const supervisorAttempts = { count: 0, blockedUntil: 0 };
  const verifySupervisorPin = (pin: string, excludeOperatorId?: string) => {
    const now = Date.now();
    if (supervisorAttempts.blockedUntil > now) {
      throw new Error("Muitas tentativas de PIN de supervisor. Aguarde 60 segundos.");
    }
    if (!validatePin(pin)) return null;
    const rows = db.prepare("SELECT * FROM operators WHERE active=1 AND role IN ('admin','manager')").all() as any[];
    for (const row of rows) {
      if (excludeOperatorId && row.id === excludeOperatorId && row.role !== "admin") continue;
      const candidate = Buffer.from(pinDigest(pin, row.pin_salt), "hex");
      const expected = Buffer.from(row.pin_hash, "hex");
      if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
        supervisorAttempts.count = 0;
        supervisorAttempts.blockedUntil = 0;
        return publicOperator(row) as OperatorIdentity;
      }
    }
    supervisorAttempts.count += 1;
    if (supervisorAttempts.count >= 5) {
      supervisorAttempts.count = 0;
      supervisorAttempts.blockedUntil = now + 60_000;
    }
    return null;
  };

  const getBoundCloud = () => {
    const ctx = db.prepare("SELECT * FROM cloud_context WHERE id='default'").get() as any;
    if (!ctx || ctx.sync_enabled !== 1 || !ctx.company_id || !ctx.branch_id || !ctx.terminal_id) return null;
    return ctx as { company_id: string; branch_id: string; terminal_id: string };
  };

  const enqueueSyncEvent = (entityType: string, entityId: string, operation: "upsert" | "delete", payload: unknown) => {
    const bound = getBoundCloud();
    if (!bound) return;
    db.prepare(`INSERT INTO sync_outbox (id,company_id,branch_id,terminal_id,entity_type,entity_id,operation,schema_version,payload_json,occurred_at,status,next_attempt_at)
      VALUES (?,?,?,?,?,?,?,1,?,?, 'pending', datetime('now'))`)
      .run(
        randomUUID(),
        bound.company_id,
        bound.branch_id,
        bound.terminal_id,
        entityType,
        entityId,
        operation,
        JSON.stringify(payload),
        new Date().toISOString()
      );
  };

  return {
    close: () => db.close(),
    pragma: (statement:string) => db.pragma(statement),
    backup: (filename:string) => db.backup(filename),
    authStatus: () => ({ setupRequired: (db.prepare("SELECT COUNT(*) AS n FROM operators").get() as {n:number}).n === 0 }),
    createFirstAdmin: (name:string,pin:string) => {
      if ((db.prepare("SELECT COUNT(*) AS n FROM operators").get() as {n:number}).n !== 0) throw new Error("A configuração inicial já foi concluída.");
      if (!name?.trim() || !validatePin(pin)) throw new Error("Informe o nome e um PIN numérico de 6 a 12 dígitos.");
      if(pinAlreadyUsed(pin)) throw new Error("Este PIN já está em uso. Escolha outro.");
      const salt=randomBytes(16).toString("hex"), id=randomUUID();
      db.prepare("INSERT INTO operators (id,name,pin_hash,pin_salt,role) VALUES (?,?,?,?,?)").run(id,name.trim(),pinDigest(pin,salt),salt,"admin");
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,"operator.initial_admin",JSON.stringify({name:name.trim()}));
      return publicOperator(db.prepare("SELECT * FROM operators WHERE id=?").get(id));
    },
    authenticateOperator: (pin:string) => {
      if (!validatePin(pin)) throw new Error("PIN inválido.");
      const rows=db.prepare("SELECT * FROM operators WHERE active=1").all() as any[];
      for (const row of rows) {
        const candidate=Buffer.from(pinDigest(pin,row.pin_salt),"hex");
        const expected=Buffer.from(row.pin_hash,"hex");
        if(candidate.length===expected.length && timingSafeEqual(candidate,expected)) {
          db.prepare("UPDATE operators SET updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
          db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",row.id,"operator.login",JSON.stringify({role:row.role}));
          return publicOperator(row);
        }
      }
      throw new Error("PIN incorreto ou operador inativo.");
    },
    listOperators: () => db.prepare("SELECT id,name,role,active,created_at FROM operators ORDER BY role,name").all(),
    getOperatorSession: (id:string) => publicOperator(db.prepare("SELECT * FROM operators WHERE id=? AND active=1").get(id)),
    createOperator: (name:string,pin:string,role:UserRole,unitId?:string|null) => {
      if (!name?.trim() || !validatePin(pin) || !["admin","manager","operator"].includes(role)) throw new Error("Informe nome, PIN de 6 a 12 dígitos e perfil válido.");
      if(pinAlreadyUsed(pin)) throw new Error("Este PIN já está em uso. Escolha outro.");
      const salt=randomBytes(16).toString("hex"), id=randomUUID();
      db.prepare("INSERT INTO operators (id,name,pin_hash,pin_salt,role,unit_id) VALUES (?,?,?,?,?,?)").run(id,name.trim(),pinDigest(pin,salt),salt,role,unitId||null);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,"operator.created",JSON.stringify({name:name.trim(),role}));
      return publicOperator(db.prepare("SELECT * FROM operators WHERE id=?").get(id));
    },
    setOperatorActive: (id:string,active:boolean) => {
      const operator=db.prepare("SELECT id,role FROM operators WHERE id=?").get(id) as any;
      if(!operator) throw new Error("Operador não encontrado.");
      if(operator.role==="admin" && active===false && (db.prepare("SELECT COUNT(*) AS n FROM operators WHERE role='admin' AND active=1").get() as {n:number}).n<=1) throw new Error("Não é possível inativar o último administrador ativo.");
      db.prepare("UPDATE operators SET active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(active?1:0,id);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,active?"operator.activated":"operator.deactivated","{}");
      return {success:true,active};
    },
    changeOperatorPin: (id:string,pin:string) => {
      if(!validatePin(pin)) throw new Error("O PIN deve ter de 6 a 12 dígitos.");
      if(pinAlreadyUsed(pin,id)) throw new Error("Este PIN já está em uso. Escolha outro.");
      const salt=randomBytes(16).toString("hex");
      const result=db.prepare("UPDATE operators SET pin_hash=?,pin_salt=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(pinDigest(pin,salt),salt,id);
      if(!result.changes) throw new Error("Operador não encontrado.");
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,"operator.pin_changed","{}");
      return {success:true};
    },
    listProducts: (operator?: OperatorIdentity) => {
      const rows = db.prepare("SELECT * FROM products WHERE active=1 ORDER BY name").all() as any[];
      if (operator) {
        const perms = getOperatorEffectivePermissions(db, operator);
        if (!perms.can_view_costs) return rows.map((r) => ({ ...r, cost: 0 }));
      }
      return rows;
    },
    listAllProducts: (operator?: OperatorIdentity) => {
      const rows = db.prepare("SELECT * FROM products ORDER BY active DESC,name").all() as any[];
      if (operator) {
        const perms = getOperatorEffectivePermissions(db, operator);
        if (!perms.can_view_costs) return rows.map((r) => ({ ...r, cost: 0 }));
      }
      return rows;
    },
    listCustomers: () => db.prepare(`SELECT c.*,
      COALESCE(COUNT(CASE WHEN s.status='completed' THEN 1 END),0) AS sales_count,
      COALESCE(SUM(CASE WHEN s.status='completed' THEN s.total ELSE 0 END),0) AS total_spent
      FROM customers c LEFT JOIN sales s ON s.customer_id=c.id
      GROUP BY c.id ORDER BY c.name`).all(),
    saveCustomer: (person: {id?:string;name:string;document?:string;phone?:string;email?:string;credit_limit?:number}, operator?:OperatorIdentity) => {
      if (!person.name?.trim()) throw new Error("Informe o nome do cliente.");
      const id = person.id?.trim() || randomUUID();
      const creditLimit = Math.max(0, Number(person.credit_limit ?? 0) || 0);
      const existing = person.id ? db.prepare("SELECT id FROM customers WHERE id=?").get(id) : undefined;
      if (existing) {
        db.prepare("UPDATE customers SET name=?,document=?,phone=?,email=?,credit_limit=? WHERE id=?")
          .run(person.name.trim(), person.document?.trim() || null, person.phone?.trim() || null, person.email?.trim() || null, creditLimit, id);
      } else {
        db.prepare("INSERT INTO customers (id,name,document,phone,email,credit_limit) VALUES (?,?,?,?,?,?)")
          .run(id, person.name.trim(), person.document?.trim() || null, person.phone?.trim() || null, person.email?.trim() || null, creditLimit);
      }
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"customer",id,existing?"customer.updated":"customer.created",JSON.stringify({name:person.name.trim(),operator:operator?.name}));
      const saved = db.prepare("SELECT * FROM customers WHERE id=?").get(id) as any;
      enqueueSyncEvent("customer", id, "upsert", { id, name: saved.name, document: saved.document, phone: saved.phone, email: saved.email });
      return saved;
    },
    listSuppliers: () => db.prepare("SELECT * FROM suppliers ORDER BY name").all(),
    saveSupplier: (person: {id?:string;name:string;document?:string;phone?:string;email?:string}, operator?:OperatorIdentity) => {
      if (!person.name?.trim()) throw new Error("Informe o nome do fornecedor.");
      const id = person.id?.trim() || randomUUID();
      const existing = person.id ? db.prepare("SELECT id FROM suppliers WHERE id=?").get(id) : undefined;
      if (existing) {
        db.prepare("UPDATE suppliers SET name=?,document=?,phone=?,email=? WHERE id=?")
          .run(person.name.trim(), person.document?.trim() || null, person.phone?.trim() || null, person.email?.trim() || null, id);
      } else {
        db.prepare("INSERT INTO suppliers (id,name,document,phone,email) VALUES (?,?,?,?,?)")
          .run(id, person.name.trim(), person.document?.trim() || null, person.phone?.trim() || null, person.email?.trim() || null);
      }
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"supplier",id,existing?"supplier.updated":"supplier.created",JSON.stringify({name:person.name.trim(),operator:operator?.name}));
      const saved = db.prepare("SELECT * FROM suppliers WHERE id=?").get(id) as any;
      enqueueSyncEvent("supplier", id, "upsert", { id, name: saved.name, document: saved.document, phone: saved.phone, email: saved.email });
      return saved;
    },
    listPurchases: () => db.prepare(`SELECT id,number,supplier_id,supplier_name,total,status,operator_name,created_at
      FROM purchases ORDER BY number DESC LIMIT 300`).all(),
    createPurchase: (input:{supplierId:string;dueDate?:string;installments?:Array<{dueDate:string;amount:number}>;items:Array<{productId:string;quantity:number;unitCost:number}>}, operator:OperatorIdentity) => {
      if (!input?.supplierId || !Array.isArray(input.items) || input.items.length===0) {
        throw new Error("Selecione um fornecedor e ao menos um produto para a entrada.");
      }
      const installmentPlan:Array<{dueDate:string;amount:number}>=input.installments?.length?input.installments:[{dueDate:input.dueDate||"",amount:0}];
      if(!installmentPlan.length || installmentPlan.length>36 || installmentPlan.some(item=>!/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)||!Number.isFinite(item.amount)||item.amount<0)) {
        throw new Error("Informe um cronograma de parcelas válido.");
      }
      for(const installment of installmentPlan) {
        const dueDateValue=new Date(`${installment.dueDate}T00:00:00`);
        if(Number.isNaN(dueDateValue.getTime()) || dueDateValue.toISOString().slice(0,10)!==installment.dueDate) {
          throw new Error("Uma das datas de vencimento é inválida.");
        }
      }
      if (input.items.some(item => !item.productId || !Number.isFinite(item.quantity) || item.quantity<=0 ||
          !Number.isFinite(item.unitCost) || item.unitCost<0)) {
        throw new Error("Verifique os produtos, quantidades e custos informados.");
      }
      if (new Set(input.items.map(item=>item.productId)).size !== input.items.length) {
        throw new Error("Cada produto deve aparecer apenas uma vez na compra. Some as quantidades antes de confirmar.");
      }
      const supplier=db.prepare("SELECT id,name FROM suppliers WHERE id=?").get(input.supplierId) as {id:string;name:string}|undefined;
      if(!supplier) throw new Error("Fornecedor não encontrado.");
      const tx=db.transaction(()=>{
        const normalized=input.items.map(item=>{
          const product=db.prepare("SELECT id,name,stock,cost FROM products WHERE id=? AND active=1").get(item.productId) as any;
          if(!product) throw new Error("Um dos produtos não existe ou está inativo.");
          const quantity=Math.round(item.quantity*1000)/1000;
          const unitCost=Math.round(item.unitCost*100)/100;
          return {product,quantity,unitCost,lineTotal:Math.round(quantity*unitCost*100)/100};
        });
        const total=Math.round(normalized.reduce((sum,item)=>sum+item.lineTotal,0)*100)/100;
        const number=((db.prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM purchases").get() as {n:number}).n);
        const id=randomUUID();
        db.prepare(`INSERT INTO purchases (id,number,supplier_id,supplier_name,total,operator_id,operator_name)
          VALUES (?,?,?,?,?,?,?)`).run(id,number,supplier.id,supplier.name,total,operator.id,operator.name);
        const finalInstallmentPlan=input.installments?.length?installmentPlan:[{dueDate:input.dueDate!,amount:total}];
        const planTotal=Math.round(finalInstallmentPlan.reduce((sum,item)=>sum+Math.round(item.amount*100),0));
        if(planTotal!==Math.round(total*100)) throw new Error("A soma das parcelas precisa ser igual ao total da compra.");
        if(total>0 && finalInstallmentPlan.some(item=>Math.round(item.amount*100)<=0)) throw new Error("Cada parcela precisa ter um valor maior que zero.");
        const payableId=randomUUID();
        db.prepare(`INSERT INTO purchase_payables (id,purchase_id,due_date,total_amount,paid_amount,status)
          VALUES (?,?,?,?,0,?)`).run(payableId,id,finalInstallmentPlan[0].dueDate,total,total>0?"open":"paid");
        const insertInstallment=db.prepare(`INSERT INTO payable_installments
          (id,payable_id,installment_number,due_date,total_amount,paid_amount,status) VALUES (?,?,?,?,?,0,?)`);
        finalInstallmentPlan.forEach((installment,index)=>insertInstallment.run(randomUUID(),payableId,index+1,installment.dueDate,Math.round(installment.amount*100)/100,installment.amount===0?"paid":"open"));
        for(const item of normalized){
          const oldStock=Number(item.product.stock), newStock=oldStock+item.quantity;
          const weightedCost=newStock>0?((oldStock*Number(item.product.cost)+item.quantity*item.unitCost)/newStock):item.unitCost;
          db.prepare("UPDATE products SET stock=?,cost=? WHERE id=?").run(newStock,Math.round(weightedCost*100)/100,item.product.id);
          db.prepare(`INSERT INTO purchase_items (id,purchase_id,product_id,product_name,quantity,unit_cost,line_total)
            VALUES (?,?,?,?,?,?,?)`).run(randomUUID(),id,item.product.id,item.product.name,item.quantity,item.unitCost,item.lineTotal);
          db.prepare(`INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason)
            VALUES (?,?,?,?,?)`).run(randomUUID(),item.product.id,"entry",item.quantity,`Compra #${number} · ${supplier.name}`);
          db.prepare(`INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)`)
            .run(randomUUID(),"purchase",id,"purchase.received",JSON.stringify({number,supplierId:supplier.id,productId:item.product.id,quantity:item.quantity,unitCost:item.unitCost,previousStock:oldStock,newStock}));
          labels.processStockEvent({
            eventType: "STOCK_ENTRY_CONFIRMED",
            sourceType: "purchase",
            sourceId: id,
            productId: item.product.id,
            quantityReceived: item.quantity,
            reason: `Compra #${number} · ${supplier.name}`,
            userId: operator.id,
            userName: operator.name
          });
        }
        enqueueSyncEvent("purchase", id, "upsert", { id, number, supplierId: supplier.id, supplierName: supplier.name, total, itemsCount: normalized.length, operator: operator.name });
        return {id,number,total};
      });
      return tx();
    },
    listPurchaseItems: (purchaseId:string) => db.prepare("SELECT * FROM purchase_items WHERE purchase_id=? ORDER BY rowid").all(purchaseId),
    listStockMovements: () => db.prepare("SELECT sm.*,p.name AS product_name,p.sku FROM stock_movements sm JOIN products p ON p.id=sm.product_id ORDER BY datetime(sm.created_at) DESC LIMIT 300").all(),
    adjustStock: (productId:string, movementType:string, quantity:number, reason:string, operator?:OperatorIdentity) => {
      if (!["entry","exit","adjustment"].includes(movementType) || !Number.isFinite(quantity) || (movementType==="adjustment" ? quantity < 0 : quantity <= 0) || !reason?.trim()) {
        throw new Error("Informe tipo, quantidade válida e motivo da movimentação.");
      }
      const tx = db.transaction(() => {
        const product = db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(productId) as any;
        if (!product) throw new Error("Produto não encontrado.");
        const delta = movementType === "entry" ? quantity : -quantity;
        if (movementType === "exit" && product.stock < quantity) throw new Error("Estoque insuficiente para essa saída.");
        const newStock = movementType === "adjustment" ? quantity : product.stock + delta;
        const movementQty = movementType === "adjustment" ? Math.max(0.001, Math.abs(newStock - product.stock) || quantity) : quantity;
        db.prepare("UPDATE products SET stock=? WHERE id=?").run(newStock, productId);
        const id = randomUUID();
        db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
          .run(id, productId, movementType, movementQty, reason.trim());
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"product",productId,"stock.movement",JSON.stringify({movementType,quantity,reason:reason.trim(),before:product.stock,after:newStock,operator:operator?.name}));
        if (movementType === "entry" || (movementType === "adjustment" && newStock > product.stock)) {
          const addedQty = movementType === "entry" ? quantity : (newStock - product.stock);
          labels.processStockEvent({
            eventType: "STOCK_QUANTITY_INCREASED",
            sourceType: "stock_movement",
            sourceId: id,
            productId,
            quantityReceived: addedQty,
            reason: reason.trim(),
            userId: operator?.id || null,
            userName: operator?.name || null
          });
        }
        enqueueSyncEvent("stock_movement", id, "upsert", { id, productId, movementType, quantity: movementQty, reason: reason.trim(), newStock });
        return {success:true,stock:newStock};
      });
      return tx();
    },
    saveProduct: (p: ProductInput, operator?: OperatorIdentity) => {
      if (operator) {
        const perms = getOperatorEffectivePermissions(db, operator);
        if (!perms.can_manage_products) {
          logAccessDenied(db, operator, "products:save", "Usuário sem permissão para cadastrar/editar produtos.");
          throw new Error("Seu perfil não tem permissão para cadastrar ou editar produtos.");
        }
      }
      if (!p.name?.trim() || !p.sku?.trim() || !Number.isFinite(p.price) || p.price < 0 ||
          !Number.isFinite(p.cost ?? 0) || (p.cost ?? 0) < 0 || !Number.isFinite(p.stock ?? 0) || (p.stock ?? 0) < 0) {
        throw new Error("Informe nome, SKU, preço, custo e estoque válidos.");
      }
      const id = p.id || randomUUID();
      const existing = db.prepare("SELECT id,stock,price,cost,promo_price,wholesale_price,wholesale_min_qty,item_type,barcode,size,color FROM products WHERE id=?").get(id) as any;
      if (operator && operator.role !== "admin") {
        const perms = getOperatorEffectivePermissions(db, operator);
        if (!existing && !perms.can_edit_prices) {
          logAccessDenied(db, operator, "products:save", "Tentativa de criar produto sem permissão de preços.");
          throw new Error("Seu perfil não tem permissão para criar novos produtos.");
        }
        if (existing && !perms.can_edit_prices) {
          const priceChanged = Number(existing.price) !== Number(p.price);
          const costChanged = Number(existing.cost ?? 0) !== Number(p.cost ?? existing.cost ?? 0);
          const promoChanged = Number(existing.promo_price ?? 0) !== Number(p.promo_price ?? 0);
          const wholesaleChanged = Number(existing.wholesale_price ?? 0) !== Number(p.wholesale_price ?? 0) || Number(existing.wholesale_min_qty ?? 0) !== Number(p.wholesale_min_qty ?? 0);
          const typeChanged = String(existing.item_type || "product") !== String(p.item_type || existing.item_type || "product");
          if (priceChanged || costChanged || promoChanged || wholesaleChanged || typeChanged) {
            logAccessDenied(db, operator, "products:save", "Tentativa de alterar preço/custo/atacarejo/tipo sem permissão.");
            throw new Error("Seu perfil não tem permissão para alterar preços, custos, atacarejo ou tipo de produto.");
          }
        }
      }
      const values = { id, name:p.name.trim(), sku:p.sku.trim(), barcode:p.barcode?.trim() || null,
        category:p.category?.trim() || "Geral", size:p.size?.trim() || null, color:p.color?.trim() || null,
        reference:p.reference?.trim() || null, brand:p.brand?.trim() || null, description:p.description?.trim() || null,
        promo_price: p.promo_price !== undefined && p.promo_price !== null && Number.isFinite(Number(p.promo_price)) ? Number(p.promo_price) : null,
        expiration_date: p.expiration_date?.trim() || null,
        item_type: (p.item_type === "service" || p.item_type === "kit") ? p.item_type : "product",
        image_data: p.image_data ? String(p.image_data).slice(0, 350000) : null,
        is_weighted: p.is_weighted ? 1 : 0,
        wholesale_min_qty: Math.max(0, Number(p.wholesale_min_qty ?? 0) || 0),
        wholesale_price: p.wholesale_price !== undefined && p.wholesale_price !== null && Number(p.wholesale_price) > 0 ? Number(p.wholesale_price) : null,
        lot_number: p.lot_number?.trim().slice(0, 48) || null,
        track_serial: p.track_serial ? 1 : 0,
        warranty_days: Math.max(0, Math.floor(Number(p.warranty_days ?? 0) || 0)),
        kitchen_sector: p.kitchen_sector?.trim().slice(0, 32) || null,
        ncm:(p.ncm || "61091000").replace(/\D/g,"").padStart(8,"0").slice(0,8),
        cfop:(p.cfop || "5102").replace(/\D/g,"").padStart(4,"0").slice(0,4),
        csosn:(p.csosn || "102").replace(/\D/g,"").slice(0,3) || "102",
        unit:(p.unit || "UN").trim().toUpperCase().slice(0,6) || "UN",
        origin:(p.origin || "0").replace(/\D/g,"").slice(0,1) || "0",
        price:p.price, cost:p.cost ?? 0, stock:existing ? existing.stock : (p.stock ?? 0) };
      if (existing) {
        db.prepare(`UPDATE products SET name=@name,sku=@sku,barcode=@barcode,category=@category,size=@size,
          color=@color,reference=@reference,brand=@brand,description=@description,promo_price=@promo_price,expiration_date=@expiration_date,
          item_type=@item_type,image_data=@image_data,is_weighted=@is_weighted,wholesale_min_qty=@wholesale_min_qty,wholesale_price=@wholesale_price,
          lot_number=@lot_number,track_serial=@track_serial,warranty_days=@warranty_days,kitchen_sector=@kitchen_sector,
          ncm=@ncm,cfop=@cfop,csosn=@csosn,unit=@unit,origin=@origin,price=@price,cost=@cost,stock=@stock,updated_at=CURRENT_TIMESTAMP WHERE id=@id`).run(values);
      } else {
        db.prepare(`INSERT INTO products (id,name,sku,barcode,category,size,color,reference,brand,description,promo_price,expiration_date,item_type,image_data,is_weighted,wholesale_min_qty,wholesale_price,lot_number,track_serial,warranty_days,kitchen_sector,ncm,cfop,csosn,unit,origin,price,cost,stock)
          VALUES (@id,@name,@sku,@barcode,@category,@size,@color,@reference,@brand,@description,@promo_price,@expiration_date,@item_type,@image_data,@is_weighted,@wholesale_min_qty,@wholesale_price,@lot_number,@track_serial,@warranty_days,@kitchen_sector,@ncm,@cfop,@csosn,@unit,@origin,@price,@cost,@stock)`).run(values);
      }
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"product",id,existing?"product.updated":"product.created",JSON.stringify({sku:values.sku,name:values.name}));
      const saved = db.prepare("SELECT * FROM products WHERE id=?").get(id) as any;
      if (!existing) {
        labels.processStockEvent({
          eventType: (values.size || values.color) ? "PRODUCT_VARIANT_CREATED" : "PRODUCT_CREATED",
          sourceType: "product",
          sourceId: id,
          productId: id,
          quantityReceived: Math.max(1, Number(saved.stock || 1)),
          userId: operator?.id || null,
          userName: operator?.name || null
        });
      } else {
        if (Number(existing.price) !== Number(saved.price)) {
          labels.processStockEvent({
            eventType: "PRODUCT_PRICE_UPDATED",
            sourceType: "product",
            sourceId: `${id}:price:${Date.now()}`,
            productId: id,
            oldPrice: Number(existing.price),
            newPrice: Number(saved.price),
            userId: operator?.id || null,
            userName: operator?.name || null
          });
        }
        if ((existing.barcode || null) !== (saved.barcode || null) && saved.barcode) {
          labels.processStockEvent({
            eventType: "PRODUCT_BARCODE_UPDATED",
            sourceType: "product",
            sourceId: `${id}:barcode:${Date.now()}`,
            productId: id,
            quantityReceived: Math.max(1, Number(saved.stock || 1)),
            userId: operator?.id || null,
            userName: operator?.name || null
          });
        }
        if ((existing.size || null) !== (saved.size || null) || (existing.color || null) !== (saved.color || null)) {
          labels.processStockEvent({
            eventType: "PRODUCT_VARIANT_UPDATED",
            sourceType: "product",
            sourceId: `${id}:variant:${Date.now()}`,
            productId: id,
            quantityReceived: Math.max(1, Number(saved.stock || 1)),
            userId: operator?.id || null,
            userName: operator?.name || null
          });
        }
      }
      enqueueSyncEvent("product", id, "upsert", { id, name: saved.name, sku: saved.sku, barcode: saved.barcode, category: saved.category, price: saved.price, cost: saved.cost, stock: saved.stock, active: saved.active, ncm: saved.ncm, cfop: saved.cfop, csosn: saved.csosn });
      if (operator && operator.role === "operator") {
        const perms = getOperatorEffectivePermissions(db, operator);
        if (!perms.can_view_costs) {
          const { cost: _c, ...rest } = saved;
          return rest;
        }
      }
      return saved;
    },
    setProductActive: (id:string, active:boolean) => {
      const product = db.prepare("SELECT * FROM products WHERE id=?").get(id) as any;
      if (!product) throw new Error("Produto não encontrado.");
      db.prepare("UPDATE products SET active=? WHERE id=?").run(active?1:0,id);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"product",id,active?"product.activated":"product.deactivated",JSON.stringify({sku:product.sku,name:product.name}));
      enqueueSyncEvent("product", id, "upsert", { id, sku: product.sku, name: product.name, active: active ? 1 : 0 });
      return {success:true,active};
    },
    listSales: () => db.prepare("SELECT * FROM sales ORDER BY datetime(created_at) DESC LIMIT 200").all(),
    paymentTotals: () => db.prepare(`SELECT sp.method, SUM(sp.amount) AS total FROM sale_payments sp
      JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed' GROUP BY sp.method ORDER BY sp.method`).all(),
    cancelSale: (saleId: string, reason: string, operator?:OperatorIdentity, supervisorPin?: string) => {
      const cleanReason = String(reason || "").trim();
      if (!cleanReason) throw new Error("Informe o motivo do cancelamento.");
      const tx = db.transaction(() => {
        const sale = db.prepare("SELECT * FROM sales WHERE id=?").get(saleId) as any;
        if (!sale) throw new Error("Venda não encontrada.");
        if (sale.status !== "completed") throw new Error("Esta venda já foi cancelada ou não pode ser alterada.");
        let approvedBy: OperatorIdentity | null = null;
        if (operator && operator.role !== "admin") {
          const perms = getOperatorEffectivePermissions(db, operator);
          const ageMinutes = (Date.now() - new Date(String(sale.created_at).replace(" ", "T") + "Z").getTime()) / 60000;
          const withinLimit = perms.can_cancel_sales && Number(sale.total) <= perms.max_cancel_amount && ageMinutes <= perms.cancel_window_minutes;
          if (!withinLimit) {
            approvedBy = supervisorPin ? verifySupervisorPin(supervisorPin, operator.id) : null;
            if (!approvedBy) {
              logAccessDenied(db, operator, "sales:cancel", "Cancelamento fora do limite sem autorização de gerente/admin.");
              throw new Error("Cancelamento fora do limite do operador. Informe o PIN de um Gerente ou Administrador.");
            }
          }
        }
        const authorizedNfce = db.prepare("SELECT id, number, serie FROM fiscal_documents WHERE sale_id=? AND status='authorized' LIMIT 1").get(saleId) as { id: string; number: number; serie: number } | undefined;
        // Subtract any quantities already returned in completed sale_returns to prevent double restocking
        const returnedRows = db.prepare(`
          SELECT sri.product_id, COALESCE(SUM(sri.quantity), 0) AS qty
          FROM sale_return_items sri
          JOIN sale_returns sr ON sr.id = sri.return_id
          WHERE sr.sale_id = ? AND sr.status = 'completed' AND sri.condition_status = 'good'
          GROUP BY sri.product_id
        `).all(saleId) as Array<{ product_id: string; qty: number }>;
        const returnedMap = new Map<string, number>();
        for (const rr of returnedRows) returnedMap.set(rr.product_id, Number(rr.qty) || 0);

        const items = db.prepare("SELECT si.product_id, si.quantity, COALESCE(p.item_type, 'product') AS item_type FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=?").all(saleId) as Array<{product_id:string;quantity:number;item_type:string}>;
        for (const item of items) {
          const alreadyRet = returnedMap.get(item.product_id) || 0;
          const toRestock = Math.max(0, Math.round((item.quantity - alreadyRet) * 1000) / 1000);
          if (alreadyRet > 0) returnedMap.set(item.product_id, Math.max(0, alreadyRet - item.quantity));
          if (toRestock <= 0 || item.item_type === "service") continue;
          if (item.item_type === "kit") {
            const comps = db.prepare("SELECT component_product_id, quantity FROM product_kit_items WHERE kit_product_id=?").all(item.product_id) as Array<{ component_product_id: string; quantity: number }>;
            for (const c of comps) {
              const compQty = Math.round(c.quantity * toRestock * 1000) / 1000;
              db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(compQty, c.component_product_id);
              db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
                .run(randomUUID(), c.component_product_id, "entry", compQty, `Estorno kit venda #${sale.number}: ${cleanReason}`);
            }
          } else {
            db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(toRestock, item.product_id);
            db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
              .run(randomUUID(), item.product_id, "entry", toRestock, `Estorno venda #${sale.number}: ${cleanReason}`);
          }
        }
        // Cancel linked open/partial customer receivables (Crediário)
        db.prepare("UPDATE customer_receivables SET status='cancelled', notes=COALESCE(notes,'') || ' [Venda cancelada]', updated_at=CURRENT_TIMESTAMP WHERE sale_id=? AND status IN ('open','partial')").run(saleId);
        // Refund Crédito Loja used in this sale
        if (sale.customer_id) {
          const storeCreditPaid = (db.prepare("SELECT COALESCE(SUM(amount),0) AS total FROM sale_payments WHERE sale_id=? AND method='Crédito Loja'").get(saleId) as { total: number }).total;
          if (storeCreditPaid > 0) {
            db.prepare(`INSERT INTO customer_profiles (customer_id, store_credit) VALUES (?, ?)
              ON CONFLICT(customer_id) DO UPDATE SET store_credit=ROUND(store_credit+excluded.store_credit, 2), updated_at=CURRENT_TIMESTAMP`)
              .run(sale.customer_id, Math.round(storeCreditPaid * 100) / 100);
          }
          // Reverse loyalty points earned on this sale
          const loyaltyEarned = (db.prepare("SELECT COALESCE(SUM(points),0) AS pts FROM loyalty_transactions WHERE sale_id=? AND points > 0").get(saleId) as { pts: number }).pts;
          if (loyaltyEarned > 0) {
            db.prepare("UPDATE customer_profiles SET loyalty_points=MAX(0, loyalty_points-?), updated_at=CURRENT_TIMESTAMP WHERE customer_id=?").run(loyaltyEarned, sale.customer_id);
            db.prepare("INSERT INTO loyalty_transactions (id, customer_id, sale_id, points, reason) VALUES (?, ?, ?, ?, ?)")
              .run(randomUUID(), sale.customer_id, saleId, -loyaltyEarned, `Estorno venda #${sale.number}`);
          }
        }
        db.prepare("UPDATE sales SET status='cancelled', cancellation_reason=?, cancelled_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(cleanReason, saleId);
        db.prepare("UPDATE commission_entries SET status='cancelled' WHERE sale_id=?").run(saleId);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(), "sale", saleId, "sale.cancelled", JSON.stringify({ reason: cleanReason, saleNumber: sale.number, total: sale.total, itemsRestocked: items.length, hasAuthorizedNfce: Boolean(authorizedNfce), operator: operator?.name, approvedBy: approvedBy?.name || null }));
        enqueueSyncEvent("sale_cancellation", saleId, "upsert", { saleId, saleNumber: sale.number, total: sale.total, reason: cleanReason, operator: operator?.name || null });
        return { success: true, saleNumber: sale.number, hasAuthorizedNfce: Boolean(authorizedNfce), nfceNumber: authorizedNfce?.number ?? null };
      });
      return tx();
    },
    listSaleItems: (saleId: string) => db.prepare(
      "SELECT si.*, p.name AS product_name, p.sku FROM sale_items si JOIN products p ON p.id=si.product_id WHERE si.sale_id=?"
    ).all(saleId),
    listSalePayments: (saleId:string) => db.prepare("SELECT * FROM sale_payments WHERE sale_id=? ORDER BY created_at").all(saleId),
    getSaleDetails: (saleId:string) => {
      const sale = db.prepare("SELECT * FROM sales WHERE id=?").get(saleId) as any;
      if (!sale) throw new Error("Venda não encontrada.");
      const items = db.prepare("SELECT si.*, p.name AS product_name, p.sku, p.size, p.color FROM sale_items si JOIN products p ON p.id=si.product_id WHERE si.sale_id=?").all(saleId);
      const payments = db.prepare("SELECT * FROM sale_payments WHERE sale_id=? ORDER BY created_at").all(saleId);
      return { sale, items, payments };
    },
    createSale: (sale: SaleInput, operator:OperatorIdentity) => {
      const toCents = (val: number) => Math.round(Number(val) * 100);
      const fromCents = (cents: number) => Math.round(cents) / 100;
      const cleanIdempotencyKey = typeof sale.idempotencyKey === "string"
        ? sale.idempotencyKey.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80) || null
        : null;
      if (cleanIdempotencyKey) {
        const existingSale = db.prepare("SELECT id, number, total, change_amount FROM sales WHERE idempotency_key=?").get(cleanIdempotencyKey) as { id: string; number: number; total: number; change_amount: number } | undefined;
        if (existingSale) {
          return {
            id: existingSale.id,
            number: existingSale.number,
            total: existingSale.total,
            changeAmount: existingSale.change_amount ?? 0
          };
        }
      }
      if (!sale.items?.length) throw new Error("Adicione pelo menos um produto.");
      const allowedMethods = ["Dinheiro", "PIX", "Débito", "Crédito", "Crediário", "Crédito Loja"];
      const payments = sale.payments?.length ? sale.payments : [{ method: sale.paymentMethod || "", amount: sale.total }];
      const saleDiscountRaw = Number(sale.discountAmount ?? 0);
      if (!Number.isFinite(saleDiscountRaw) || saleDiscountRaw < 0) throw new Error("Desconto da venda inválido.");
      const saleDiscountCents = toCents(saleDiscountRaw);
      const saleDiscount = fromCents(saleDiscountCents);
      const expectedSaleTotalCents = toCents(sale.total);
      const paymentTotalCents = payments.reduce((sum, p) => sum + toCents(p.amount), 0);
      if (Math.abs(paymentTotalCents - expectedSaleTotalCents) > 0) throw new Error("A soma dos pagamentos não confere com o total da venda.");
      if (expectedSaleTotalCents > 0 && (!payments.length || payments.some(p => !allowedMethods.includes(p.method) || !Number.isFinite(p.amount) || toCents(p.amount) <= 0))) {
        throw new Error("Informe formas de pagamento e valores válidos.");
      }
      const cashPaymentCents = payments.filter(p => p.method === "Dinheiro").reduce((sum, p) => sum + toCents(p.amount), 0);
      const cashReceivedCents = sale.cashReceived !== undefined && sale.cashReceived !== null ? toCents(Number(sale.cashReceived)) : null;
      const cashReceived = cashReceivedCents !== null ? fromCents(cashReceivedCents) : null;
      if (cashReceivedCents !== null) {
        if (!Number.isFinite(Number(sale.cashReceived)) || cashReceivedCents < 0) throw new Error("Valor recebido em dinheiro inválido.");
        if (cashPaymentCents > 0 && cashReceivedCents < cashPaymentCents) {
          throw new Error("Valor recebido em dinheiro é menor que o pagamento em dinheiro.");
        }
      }
      const changeAmount = cashReceivedCents !== null && cashPaymentCents > 0 ? fromCents(Math.max(0, cashReceivedCents - cashPaymentCents)) : 0;
      const cleanNotes = sale.notes ? sale.notes.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 280) || null : null;
      const id = randomUUID();
      const tx = db.transaction(() => {
        if (cleanIdempotencyKey) {
          const existingInTx = db.prepare("SELECT id, number, total, change_amount FROM sales WHERE idempotency_key=?").get(cleanIdempotencyKey) as { id: string; number: number; total: number; change_amount: number } | undefined;
          if (existingInTx) {
            return {
              id: existingInTx.id,
              number: existingInTx.number,
              total: existingInTx.total,
              changeAmount: existingInTx.change_amount ?? 0
            };
          }
        }
        let customer: {id:string;name:string}|undefined;
        if (sale.customerId?.trim()) {
          customer = db.prepare("SELECT id,name FROM customers WHERE id=?").get(sale.customerId.trim()) as {id:string;name:string}|undefined;
          if (!customer) throw new Error("Cliente selecionado não encontrado.");
        }
        const number = (db.prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM sales").get() as {n:number}).n;
        let itemsSubtotalCents = 0;
        let totalItemDiscountsCents = 0;
        const requiredStockByProduct = new Map<string, { name: string; stock: number; needed: number }>();
        const normalizedItems: Array<{productId:string;itemType:string;quantity:number;effectiveUnitPrice:number;lineTotal:number;unitCost:number;clampedDiscount:number;originalPrice:number}> = [];
        for (const item of sale.items) {
          const product = db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(item.productId) as any;
          if (!product) throw new Error("Produto não encontrado.");
          if (!Number.isFinite(item.quantity) || item.quantity <= 0) throw new Error("Quantidade inválida.");
          const itemType = String(product.item_type || "product");
          if (itemType === "product") {
            const acc = requiredStockByProduct.get(product.id) || { name: product.name, stock: Number(product.stock), needed: 0 };
            acc.needed = Math.round((acc.needed + item.quantity) * 1000) / 1000;
            requiredStockByProduct.set(product.id, acc);
          } else if (itemType === "kit") {
            const components = db.prepare("SELECT k.component_product_id, k.quantity, p.name, p.stock FROM product_kit_items k JOIN products p ON p.id=k.component_product_id WHERE k.kit_product_id=?").all(product.id) as Array<{ component_product_id: string; quantity: number; name: string; stock: number }>;
            for (const comp of components) {
              const acc = requiredStockByProduct.get(comp.component_product_id) || { name: `${comp.name} (kit ${product.name})`, stock: Number(comp.stock), needed: 0 };
              acc.needed = Math.round((acc.needed + comp.quantity * item.quantity) * 1000) / 1000;
              requiredStockByProduct.set(comp.component_product_id, acc);
            }
          }
          const minWholesale = Number(product.wholesale_min_qty || 0);
          const wholesalePrice = product.wholesale_price !== null && product.wholesale_price !== undefined ? Number(product.wholesale_price) : null;
          const promoPrice = product.promo_price !== null && product.promo_price !== undefined && Number(product.promo_price) > 0 && Number(product.promo_price) < Number(product.price)
            ? Number(product.promo_price) : null;
          let activePrice = promoPrice ?? Number(product.price);
          if (minWholesale > 0 && wholesalePrice && wholesalePrice > 0 && item.quantity >= minWholesale) {
            activePrice = Math.min(activePrice, wholesalePrice);
          }
          const unitPriceCents = toCents(activePrice);
          const grossLineCents = Math.round(item.quantity * unitPriceCents);
          const itemDiscountCents = toCents(Number(item.discountAmount ?? 0));
          if (!Number.isFinite(Number(item.discountAmount ?? 0)) || itemDiscountCents < 0 || itemDiscountCents > grossLineCents + 1) {
            throw new Error(`Desconto inválido para o item ${product.name}.`);
          }
          const clampedDiscountCents = Math.min(grossLineCents, itemDiscountCents);
          const lineTotalCents = Math.max(0, grossLineCents - clampedDiscountCents);
          const lineTotal = fromCents(lineTotalCents);
          const effectiveUnitPrice = Math.round((lineTotal / item.quantity) * 10000) / 10000;
          itemsSubtotalCents += lineTotalCents;
          totalItemDiscountsCents += clampedDiscountCents;
          normalizedItems.push({
            productId: product.id,
            itemType,
            quantity: item.quantity,
            effectiveUnitPrice,
            lineTotal,
            unitCost: Number(product.cost) || 0,
            clampedDiscount: fromCents(clampedDiscountCents),
            originalPrice: activePrice
          });
        }
        for (const req of requiredStockByProduct.values()) {
          if (req.stock < req.needed - 0.0001) {
            throw new Error(`Estoque insuficiente: ${req.name} (disponível: ${req.stock}, necessário: ${req.needed}).`);
          }
        }
        const itemsSubtotal = fromCents(itemsSubtotalCents);
        if (saleDiscountCents > itemsSubtotalCents) throw new Error("O desconto geral não pode ser maior que o subtotal dos itens.");
        const totalDiscountsCents = saleDiscountCents + totalItemDiscountsCents;
        const grossTotalCents = itemsSubtotalCents + totalItemDiscountsCents;
        if (totalDiscountsCents > 0 && operator.role !== "admin") {
          const perms = getOperatorEffectivePermissions(db, operator);
          const discPct = grossTotalCents > 0 ? (totalDiscountsCents / grossTotalCents) * 100 : 0;
          if (discPct > perms.max_discount_percent + 0.01) {
            const sup = sale.supervisorPin ? verifySupervisorPin(sale.supervisorPin, operator.id) : null;
            if (!sup) {
              logAccessDenied(db, operator, "sales:create", `Desconto ${discPct.toFixed(1)}% excede limite de ${perms.max_discount_percent}%`);
              throw new Error(`Desconto de ${discPct.toFixed(1)}% excede seu limite (${perms.max_discount_percent}%). Informe o PIN de autorização.`);
            }
          }
        }
        const totalCents = Math.max(0, itemsSubtotalCents - saleDiscountCents);
        const total = fromCents(totalCents);
        if (Math.abs(totalCents - expectedSaleTotalCents) > 0) throw new Error("O total da venda não confere.");
        const paymentLabel = totalCents === 0
          ? "Desconto integral"
          : payments.map(p => p.method).filter((method, index, all) => all.indexOf(method) === index).join(" + ");
        const activeCash = db.prepare("SELECT id FROM cash_sessions WHERE status='open' ORDER BY opened_at DESC LIMIT 1").get() as {id:string}|undefined;
        if (!activeCash) throw new Error("Abra o caixa antes de registrar vendas.");
        db.prepare(`INSERT INTO sales (id,number,total,subtotal,discount_amount,payment_method,operator_id,operator_name,cash_session_id,customer_id,customer_name,cash_received,change_amount,notes,idempotency_key)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, number, total, itemsSubtotal, saleDiscount, paymentLabel, operator.id, operator.name, activeCash.id, customer?.id ?? null, customer?.name ?? null, cashReceived, changeAmount, cleanNotes, cleanIdempotencyKey);
        const updateStock = db.prepare("UPDATE products SET stock=stock-? WHERE id=?");
        const insertSaleItem = db.prepare("INSERT INTO sale_items (id,sale_id,product_id,quantity,unit_price,line_total,unit_cost,discount_amount,original_unit_price) VALUES (?,?,?,?,?,?,?,?,?)");
        for (const item of normalizedItems) {
          if (item.itemType === "product") {
            updateStock.run(item.quantity, item.productId);
          } else if (item.itemType === "kit") {
            const comps = db.prepare("SELECT component_product_id, quantity FROM product_kit_items WHERE kit_product_id=?").all(item.productId) as Array<{ component_product_id: string; quantity: number }>;
            for (const c of comps) {
              updateStock.run(c.quantity * item.quantity, c.component_product_id);
            }
          }
          insertSaleItem.run(randomUUID(), id, item.productId, item.quantity, item.effectiveUnitPrice, item.lineTotal, item.unitCost, item.clampedDiscount, item.originalPrice);
        }
        if (total > 0) {
          const insertPayment = db.prepare("INSERT INTO sale_payments (id,sale_id,method,amount,card_brand,installments,nsu,external_id,provider) VALUES (?,?,?,?,?,?,?,?,?)");
          for (const payment of payments) {
            const payAmt = fromCents(toCents(payment.amount));
            if (payment.method === "Crediário") {
              if (!customer) throw new Error("Selecione um cliente cadastrado para vender no Crediário / Fiado.");
              universal.createReceivable({
                customerId: customer.id,
                description: `Venda #${number} (Crediário)`,
                dueDate: localDateIso(30),
                totalAmount: payAmt,
                saleId: id,
                saleNumber: number
              }, operator);
            } else if (payment.method === "Crédito Loja") {
              if (!customer) throw new Error("Selecione um cliente para usar Crédito Loja.");
              const prof = db.prepare("SELECT store_credit FROM customer_profiles WHERE customer_id=?").get(customer.id) as { store_credit: number } | undefined;
              if (!prof || toCents(prof.store_credit) < toCents(payAmt)) {
                throw new Error(`Saldo de Crédito Loja insuficiente para ${customer.name}.`);
              }
              db.prepare("UPDATE customer_profiles SET store_credit = ROUND(MAX(0, store_credit - ?), 2), updated_at=CURRENT_TIMESTAMP WHERE customer_id=?").run(payAmt, customer.id);
            }
            insertPayment.run(
              randomUUID(), id, payment.method, payAmt,
              payment.cardBrand?.trim() || null,
              payment.installments ? Number(payment.installments) : null,
              payment.nsu?.trim() || null,
              payment.externalId?.trim() || null,
              payment.provider?.trim() || null
            );
          }
        }
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"sale",id,"sale.created",JSON.stringify({number,total,discountAmount:saleDiscount,paymentLabel,operator:operator.name,customer:customer?.name||null}));

        // Automatic Commission calculation
        const activeRules = db.prepare("SELECT * FROM commission_rules WHERE active=1").all() as any[];
        const matchedRule = activeRules.find((r) => r.operator_id === operator.id) || activeRules.find((r) => !r.operator_id && !r.category);
        if (matchedRule && total > 0) {
          const commAmt = matchedRule.rule_type === "fixed"
            ? Number(matchedRule.rate || 0)
            : Math.round((total * (Number(matchedRule.rate || 0) / 100)) * 100) / 100;
          if (commAmt > 0) {
            db.prepare("INSERT INTO commission_entries (id, sale_id, operator_id, operator_name, sale_total, commission_amount, status) VALUES (?, ?, ?, ?, ?, ?, 'earned')")
              .run(randomUUID(), id, operator.id, operator.name, total, commAmt);
          }
        }

        // Automatic Loyalty Points
        if (customer?.id && total > 0) {
          const rt = db.prepare("SELECT loyalty_points_per_brl FROM system_runtime_settings WHERE id='default'").get() as any;
          const pts = Math.floor(total * Number(rt?.loyalty_points_per_brl ?? 1));
          if (pts > 0) {
            db.prepare(`
              INSERT INTO customer_profiles (customer_id, points_balance) VALUES (?, ?)
              ON CONFLICT(customer_id) DO UPDATE SET points_balance=points_balance+excluded.points_balance, updated_at=CURRENT_TIMESTAMP
            `).run(customer.id, pts);
            db.prepare("INSERT INTO loyalty_transactions (id, customer_id, kind, points, reason, sale_id) VALUES (?, ?, 'earn', ?, ?, ?)")
              .run(randomUUID(), customer.id, pts, `Compra #${number}`, id);
          }
        }

        enqueueSyncEvent("sale", id, "upsert", {
          id, number, subtotal: itemsSubtotal, discountAmount: saleDiscount, total,
          paymentLabel, operator: operator.name, customerId: customer?.id || null,
          items: normalizedItems.map(i => ({ productId: i.productId, quantity: i.quantity, lineTotal: i.lineTotal })),
          payments: payments.map(p => ({ method: p.method, amount: p.amount, cardBrand: p.cardBrand || null, installments: p.installments || null, nsu: p.nsu || null }))
        });
        return { id, number, total, changeAmount };
      });
      return tx();
    },
    currentCash: () => db.prepare("SELECT * FROM cash_sessions WHERE status='open' ORDER BY opened_at DESC LIMIT 1").get() || null,
    listCashSessions: () => db.prepare("SELECT * FROM cash_sessions ORDER BY datetime(opened_at) DESC LIMIT 100").all(),
    listAuditLogs: (limit = 150) => db.prepare("SELECT * FROM audit_logs ORDER BY datetime(created_at) DESC, rowid DESC LIMIT ?").all(Math.min(500, Math.max(1, limit))),
    getStoreSettings: () => db.prepare("SELECT * FROM store_settings WHERE id='default'").get(),
    saveStoreSettings: (input:StoreSettingsInput, operator:OperatorIdentity) => {
      const storeName = input.store_name?.trim();
      if (!storeName) throw new Error("Informe o nome fantasia da loja.");
      const threshold = Number(input.low_stock_threshold ?? 5);
      if (!Number.isInteger(threshold) || threshold < 0 || threshold > 1000) {
        throw new Error("O alerta de estoque mínimo deve ser um número inteiro entre 0 e 1000.");
      }
      db.prepare(`UPDATE store_settings SET store_name=?,legal_name=?,document=?,phone=?,address=?,city=?,pix_key=?,receipt_footer=?,low_stock_threshold=?,updated_at=CURRENT_TIMESTAMP WHERE id='default'`)
        .run(
          storeName.slice(0,80),
          input.legal_name?.trim().slice(0,120) || null,
          input.document?.trim().slice(0,30) || null,
          input.phone?.trim().slice(0,30) || null,
          input.address?.trim().slice(0,160) || null,
          input.city?.trim().slice(0,60) || "São Paulo",
          input.pix_key?.trim().slice(0,77) || null,
          input.receipt_footer?.trim().slice(0,220) || "Obrigado pela preferência! Documento sem validade fiscal.",
          threshold
        );
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"store_settings","default","store.settings_updated",JSON.stringify({storeName,operator:operator.name}));
      return db.prepare("SELECT * FROM store_settings WHERE id='default'").get();
    },
    listHeldSales: () => db.prepare("SELECT * FROM held_sales ORDER BY datetime(created_at) DESC").all(),
    saveHeldSale: (input:HeldSaleInput, operator:OperatorIdentity) => {
      if (!input.items?.length) throw new Error("O carrinho está vazio.");
      const label = input.label?.trim() || "Venda em espera";
      let customerName: string | null = null;
      if (input.customerId?.trim()) {
        const c = db.prepare("SELECT name FROM customers WHERE id=?").get(input.customerId.trim()) as {name:string}|undefined;
        customerName = c?.name || null;
      }
      const id = randomUUID();
      db.prepare(`INSERT INTO held_sales (id,label,customer_id,customer_name,items_json,discount_amount,notes,operator_id,operator_name)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(
          id, label.slice(0,80), input.customerId?.trim() || null, customerName,
          JSON.stringify(input.items), Math.max(0, Number(input.discountAmount) || 0),
          input.notes?.trim() || null, operator.id, operator.name
        );
      return db.prepare("SELECT * FROM held_sales WHERE id=?").get(id);
    },
    deleteHeldSale: (id:string) => {
      db.prepare("DELETE FROM held_sales WHERE id=?").run(id);
      return { success: true };
    },
    getFiscalSettingsRaw: () => db.prepare("SELECT * FROM fiscal_settings WHERE id='default'").get() as any,
    saveFiscalSettingsRaw: (input: {
      enabled:boolean; environment:1|2; uf:string; cnpj?:string; ie?:string; legal_name?:string; trade_name?:string;
      crt:1|2|3; street?:string; street_number?:string; neighborhood?:string; city_name?:string; city_ibge?:string;
      zip_code?:string; phone?:string; serie:number; next_number:number; csc_id?:string; csc_token_enc?:string|null;
      cert_path?:string|null; cert_pass_enc?:string|null; cert_subject?:string|null; cert_valid_to?:string|null;
      allow_contingency:boolean;
    }, operator:OperatorIdentity) => {
      const current = db.prepare("SELECT * FROM fiscal_settings WHERE id='default'").get() as any;
      db.prepare(`UPDATE fiscal_settings SET
        enabled=?,environment=?,uf=?,cnpj=?,ie=?,legal_name=?,trade_name=?,crt=?,
        street=?,street_number=?,neighborhood=?,city_name=?,city_ibge=?,zip_code=?,phone=?,
        serie=?,next_number=?,csc_id=?,csc_token_enc=?,cert_path=?,cert_pass_enc=?,cert_subject=?,cert_valid_to=?,
        allow_contingency=?,updated_at=CURRENT_TIMESTAMP WHERE id='default'`).run(
        input.enabled ? 1 : 0,
        input.environment === 1 ? 1 : 2,
        (input.uf || "SP").toUpperCase().slice(0,2),
        input.cnpj?.replace(/\D/g,"").slice(0,14) || null,
        input.ie?.replace(/\D/g,"").slice(0,20) || null,
        input.legal_name?.trim().slice(0,120) || null,
        input.trade_name?.trim().slice(0,120) || null,
        [1,2,3].includes(Number(input.crt)) ? Number(input.crt) : 1,
        input.street?.trim().slice(0,100) || null,
        input.street_number?.trim().slice(0,20) || null,
        input.neighborhood?.trim().slice(0,80) || null,
        input.city_name?.trim().slice(0,80) || null,
        input.city_ibge?.replace(/\D/g,"").slice(0,7) || null,
        input.zip_code?.replace(/\D/g,"").slice(0,8) || null,
        input.phone?.replace(/\D/g,"").slice(0,15) || null,
        Math.max(1, Math.min(999, Number(input.serie) || 1)),
        Math.max(1, Number(input.next_number) || 1),
        input.csc_id?.trim().slice(0,10) || null,
        input.csc_token_enc !== undefined ? input.csc_token_enc : current.csc_token_enc,
        input.cert_path !== undefined ? input.cert_path : current.cert_path,
        input.cert_pass_enc !== undefined ? input.cert_pass_enc : current.cert_pass_enc,
        input.cert_subject !== undefined ? input.cert_subject : current.cert_subject,
        input.cert_valid_to !== undefined ? input.cert_valid_to : current.cert_valid_to,
        input.allow_contingency ? 1 : 0
      );
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"fiscal_settings","default","fiscal.settings_updated",JSON.stringify({enabled:input.enabled,environment:input.environment,uf:input.uf,operator:operator.name}));
      return db.prepare("SELECT * FROM fiscal_settings WHERE id='default'").get() as any;
    },
    allocateNextNfceNumber: () => {
      const tx = db.transaction(() => {
        const row = db.prepare("SELECT serie, next_number FROM fiscal_settings WHERE id='default'").get() as {serie:number;next_number:number};
        const nNF = Number(row?.next_number || 1);
        db.prepare("UPDATE fiscal_settings SET next_number=? WHERE id='default'").run(nNF + 1);
        return { serie: Number(row?.serie || 1), number: nNF };
      });
      return tx();
    },
    listFiscalDocuments: () => db.prepare(`SELECT id,sale_id,sale_number,chave,serie,number,environment,tp_emis,status,c_stat,x_motivo,protocol,qr_code_url,cancel_protocol,cancel_reason,created_at,updated_at
      FROM fiscal_documents ORDER BY datetime(created_at) DESC LIMIT 200`).all(),
    listContingencyFiscalDocuments: () => db.prepare(`SELECT * FROM fiscal_documents WHERE status='contingency' ORDER BY datetime(created_at) ASC LIMIT 20`).all() as any[],
    listFiscalDocumentsForExport: (monthYm?: string) => {
      const target = monthYm && /^\d{4}-\d{2}$/.test(monthYm)
        ? monthYm
        : (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
      return db.prepare(`SELECT id, chave, serie, number, status, xml_content, created_at
        FROM fiscal_documents
        WHERE xml_content IS NOT NULL AND strftime('%Y-%m', created_at, 'localtime') = ?
        ORDER BY datetime(created_at) ASC`).all(target) as Array<{ id: string; chave: string; serie: number; number: number; status: string; xml_content: string; created_at: string }>;
    },
    getFiscalDocumentById: (id:string) => db.prepare("SELECT * FROM fiscal_documents WHERE id=?").get(id) as any,
    getFiscalDocumentBySale: (saleId:string) => db.prepare("SELECT * FROM fiscal_documents WHERE sale_id=? ORDER BY datetime(created_at) DESC LIMIT 1").get(saleId) as any,
    saveFiscalDocument: (doc: {
      id?:string; sale_id:string; sale_number:number; chave:string; serie:number; number:number;
      environment:number; tp_emis:number; status:"authorized"|"contingency"|"rejected"|"cancelled";
      c_stat?:string|null; x_motivo?:string|null; protocol?:string|null; qr_code_url?:string|null; xml_content?:string|null;
    }) => {
      const id = doc.id || randomUUID();
      const existing = doc.id ? db.prepare("SELECT id FROM fiscal_documents WHERE id=?").get(id) : null;
      if (existing) {
        db.prepare(`UPDATE fiscal_documents SET tp_emis=?,status=?,c_stat=?,x_motivo=?,protocol=?,qr_code_url=?,xml_content=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
          .run(doc.tp_emis, doc.status, doc.c_stat || null, doc.x_motivo || null, doc.protocol || null, doc.qr_code_url || null, doc.xml_content || null, id);
      } else {
        db.prepare(`INSERT INTO fiscal_documents (id,sale_id,sale_number,chave,serie,number,environment,tp_emis,status,c_stat,x_motivo,protocol,qr_code_url,xml_content)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
            id, doc.sale_id, doc.sale_number, doc.chave, doc.serie, doc.number, doc.environment, doc.tp_emis,
            doc.status, doc.c_stat || null, doc.x_motivo || null, doc.protocol || null, doc.qr_code_url || null, doc.xml_content || null
          );
      }
      const saved = db.prepare("SELECT * FROM fiscal_documents WHERE id=?").get(id) as any;
      enqueueSyncEvent("fiscal_document", id, "upsert", {
        id, saleId: saved.sale_id, saleNumber: saved.sale_number, chave: saved.chave,
        serie: saved.serie, number: saved.number, environment: saved.environment,
        status: saved.status, cStat: saved.c_stat, protocol: saved.protocol
      });
      return saved;
    },
    markFiscalDocumentCancelled: (id:string, cancelProtocol:string|null, reason:string, operator:OperatorIdentity) => {
      db.prepare("UPDATE fiscal_documents SET status='cancelled',cancel_protocol=?,cancel_reason=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(cancelProtocol, reason.trim(), id);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"fiscal_document",id,"fiscal.cancelled",JSON.stringify({cancelProtocol,reason:reason.trim(),operator:operator.name}));
      const saved = db.prepare("SELECT * FROM fiscal_documents WHERE id=?").get(id) as any;
      enqueueSyncEvent("fiscal_document_cancellation", id, "upsert", { id, chave: saved.chave, cancelProtocol, reason: reason.trim() });
      return saved;
    },
    getSaleForFiscal: (saleId:string) => {
      const sale = db.prepare("SELECT * FROM sales WHERE id=?").get(saleId) as any;
      if (!sale) throw new Error("Venda não encontrada.");
      const items = db.prepare(`SELECT si.*, p.name AS product_name, p.sku, p.barcode, p.ncm, p.cfop, p.csosn, p.unit, p.origin
        FROM sale_items si JOIN products p ON p.id=si.product_id WHERE si.sale_id=?`).all(saleId) as any[];
      const payments = db.prepare("SELECT * FROM sale_payments WHERE sale_id=?").all(saleId) as any[];
      const customer = sale.customer_id ? db.prepare("SELECT * FROM customers WHERE id=?").get(sale.customer_id) as any : null;
      return { sale, items, payments, customer };
    },
    getPaymentIntegrationsRaw: () => db.prepare("SELECT * FROM payment_integrations WHERE id='default'").get() as any,
    savePaymentIntegrationsRaw: (input: {
      pix_provider:"static"|"mercadopago"|"asaas"; pix_token_enc?:string|null; pix_sandbox:boolean;
      tef_provider:"manual"|"mercadopago_point"; tef_token_enc?:string|null; tef_device_id?:string|null;
    }, operator:OperatorIdentity) => {
      const current = db.prepare("SELECT * FROM payment_integrations WHERE id='default'").get() as any;
      db.prepare(`UPDATE payment_integrations SET pix_provider=?,pix_token_enc=?,pix_sandbox=?,tef_provider=?,tef_token_enc=?,tef_device_id=?,updated_at=CURRENT_TIMESTAMP WHERE id='default'`)
        .run(
          input.pix_provider,
          input.pix_token_enc !== undefined ? input.pix_token_enc : current.pix_token_enc,
          input.pix_sandbox ? 1 : 0,
          input.tef_provider,
          input.tef_token_enc !== undefined ? input.tef_token_enc : current.tef_token_enc,
          input.tef_device_id !== undefined ? (input.tef_device_id?.trim() || null) : current.tef_device_id
        );
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"payment_integrations","default","payments.integrations_updated",JSON.stringify({pix_provider:input.pix_provider,tef_provider:input.tef_provider,operator:operator.name}));
      return db.prepare("SELECT * FROM payment_integrations WHERE id='default'").get();
    },
    recordAudit: (entityType:string, entityId:string, action:string, details:unknown) => {
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(), entityType, entityId, action, JSON.stringify(details));
    },
    openCash: (amount: number, operator:OperatorIdentity) => {
      if (!Number.isFinite(amount) || amount < 0) throw new Error("Valor de abertura inválido.");
      if (db.prepare("SELECT id FROM cash_sessions WHERE status='open'").get()) throw new Error("Já existe um caixa aberto.");
      const id = randomUUID();
      const tx=db.transaction(()=>{
        db.prepare("INSERT INTO cash_sessions (id,opening_amount,opened_by,opened_by_name) VALUES (?,?,?,?)").run(id, amount, operator.id, operator.name);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"cash_session",id,"cash.opened",JSON.stringify({openingAmount:amount,operator:operator.name}));
        enqueueSyncEvent("cash_session", id, "upsert", { id, status: "open", openingAmount: amount, operator: operator.name });
        return db.prepare("SELECT * FROM cash_sessions WHERE id=?").get(id);
      });
      return tx();
    },
    listCashMovements: () => db.prepare("SELECT * FROM cash_movements ORDER BY datetime(created_at) DESC LIMIT 300").all(),
    cashSummary: (operator?: OperatorIdentity) => {
      const session = db.prepare("SELECT * FROM cash_sessions WHERE status='open' ORDER BY opened_at DESC LIMIT 1").get() as any;
      if (!session) return null;
      const cashSales = (db.prepare(`SELECT COALESCE(SUM(sp.amount),0) AS total FROM sale_payments sp
        JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed' AND sp.method='Dinheiro'
        AND s.cash_session_id=?`).get(session.id) as any).total;
      const movements = db.prepare("SELECT movement_type,COALESCE(SUM(amount),0) AS total FROM cash_movements WHERE session_id=? GROUP BY movement_type").all(session.id) as Array<any>;
      const supply = movements.find(m=>m.movement_type==="supply")?.total || 0;
      const withdrawal = movements.find(m=>m.movement_type==="withdrawal")?.total || 0;
      const expected = Math.round((session.opening_amount+cashSales+supply-withdrawal)*100)/100;
      const profile = universal.getBusinessProfile();
      if (profile.enableBlindCashClose && operator && operator.role === "operator") {
        return { ...session, cash_sales: null, supplies: supply, withdrawals: withdrawal, expected_amount: null, blind_mode: true };
      }
      return {...session,cash_sales:cashSales,supplies:supply,withdrawals:withdrawal,expected_amount:expected,blind_mode:false};
    },
    cashMovement: (movementType:string, amount:number, reason:string, operator:OperatorIdentity) => {
      if (!["supply","withdrawal"].includes(movementType) || !Number.isFinite(amount) || amount<=0 || !reason?.trim()) {
        throw new Error("Informe tipo, valor positivo e motivo.");
      }
      const tx=db.transaction(()=>{
        const session=db.prepare("SELECT * FROM cash_sessions WHERE status='open'").get() as any;
        if(!session) throw new Error("Abra o caixa antes de registrar movimentações.");
        if(movementType==="withdrawal"){
          const summary = (db.prepare("SELECT COALESCE(SUM(sp.amount),0) AS total FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed' AND sp.method='Dinheiro' AND s.cash_session_id=?").get(session.id) as any).total;
          const mov=db.prepare("SELECT movement_type,COALESCE(SUM(amount),0) AS total FROM cash_movements WHERE session_id=? GROUP BY movement_type").all(session.id) as any[];
          const supply=mov.find(m=>m.movement_type==="supply")?.total||0;
          const withdrawal=mov.find(m=>m.movement_type==="withdrawal")?.total||0;
          const availableCents = Math.round((session.opening_amount + summary + supply - withdrawal) * 100);
          const reqCents = Math.round(amount * 100);
          if(availableCents < reqCents) throw new Error("Saldo de caixa insuficiente para essa sangria.");
        }
        db.prepare("INSERT INTO cash_movements (id,session_id,movement_type,amount,reason,operator_id,operator_name) VALUES (?,?,?,?,?,?,?)")
          .run(randomUUID(),session.id,movementType,Math.round(amount*100)/100,reason.trim(),operator.id,operator.name);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"cash_session",session.id,`cash.${movementType}`,JSON.stringify({amount,reason:reason.trim(),operator:operator.name}));
        return {success:true};
      });
      return tx();
    },
    closeCash: (amount: number, operator:OperatorIdentity) => {
      if (!Number.isFinite(amount) || amount < 0) throw new Error("Valor de fechamento inválido.");
      const tx=db.transaction(()=>{
        const current = db.prepare("SELECT * FROM cash_sessions WHERE status='open'").get() as any;
        if (!current) throw new Error("Não existe caixa aberto.");
        const cashSales = (db.prepare(`SELECT COALESCE(SUM(sp.amount),0) AS total FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id
          WHERE s.status='completed' AND sp.method='Dinheiro' AND s.cash_session_id=?`).get(current.id) as any).total;
        const movements = db.prepare("SELECT movement_type,COALESCE(SUM(amount),0) AS total FROM cash_movements WHERE session_id=? GROUP BY movement_type").all(current.id) as any[];
        const supply=movements.find(m=>m.movement_type==="supply")?.total||0;
        const withdrawal=movements.find(m=>m.movement_type==="withdrawal")?.total||0;
        const expected=Math.round((current.opening_amount+cashSales+supply-withdrawal)*100)/100;
        const counted=Math.round(amount*100)/100;
        const difference=Math.round((counted-expected)*100)/100;
        db.prepare("UPDATE cash_sessions SET closing_amount=?,expected_amount=?,difference=?,closed_by=?,closed_by_name=?,status='closed',closed_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(counted,expected,difference,operator.id,operator.name,current.id);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"cash_session",current.id,"cash.closed",JSON.stringify({counted,expected,difference,operator:operator.name}));
        enqueueSyncEvent("cash_session", current.id, "upsert", { id: current.id, status: "closed", counted, expected, difference, operator: operator.name });
        return { success:true, expected_amount:expected, closing_amount:counted, difference };
      });
      return tx();
    },

    listPayables: () => db.prepare(`SELECT pi.id,pi.payable_id,pp.purchase_id,p.number AS purchase_number,p.supplier_name,
      pi.installment_number,pi.due_date,pi.total_amount,pi.paid_amount,
      ROUND(pi.total_amount-pi.paid_amount,2) AS balance,pi.status,pi.created_at
      FROM payable_installments pi JOIN purchase_payables pp ON pp.id=pi.payable_id
      JOIN purchases p ON p.id=pp.purchase_id
      ORDER BY CASE pi.status WHEN 'paid' THEN 1 ELSE 0 END,pi.due_date ASC,p.number DESC,pi.installment_number ASC LIMIT 1000`).all(),
    listPayablePayments: (installmentId:string) => db.prepare(`SELECT id,amount,method,payment_date,operator_name,created_at
      FROM installment_payments WHERE installment_id=? ORDER BY payment_date DESC,created_at DESC`).all(installmentId),
    registerPayablePayment: (input:{installmentId:string;amount:number;method:string;paymentDate:string},operator:OperatorIdentity) => {
      if(!input?.installmentId || !Number.isFinite(input.amount) || input.amount<=0 ||
        !input.method?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) {
        throw new Error("Informe valor, forma e data válidos para o pagamento.");
      }
      const paymentDateValue=new Date(`${input.paymentDate}T00:00:00Z`);
      if(Number.isNaN(paymentDateValue.getTime()) || paymentDateValue.toISOString().slice(0,10)!==input.paymentDate) {
        throw new Error("Informe uma data de pagamento válida.");
      }
      const tx=db.transaction(()=>{
        const installment=db.prepare("SELECT * FROM payable_installments WHERE id=?").get(input.installmentId) as any;
        if(!installment) throw new Error("Parcela não encontrada.");
        const balance=Math.round((Number(installment.total_amount)-Number(installment.paid_amount))*100)/100;
        const amount=Math.round(input.amount*100)/100;
        if(amount<=0) throw new Error("O valor do pagamento precisa ser de pelo menos R$ 0,01.");
        if(amount>balance+0.001) throw new Error("O pagamento não pode ser maior que o saldo desta parcela.");
        const paymentId = randomUUID();
        db.prepare(`INSERT INTO installment_payments (id,installment_id,payable_id,amount,method,payment_date,operator_id,operator_name)
          VALUES (?,?,?,?,?,?,?,?)`).run(paymentId,input.installmentId,installment.payable_id,amount,input.method.trim(),input.paymentDate,operator.id,operator.name);
        // Mirror with the SAME UUID so startup migration never duplicates this row
        db.prepare(`INSERT OR IGNORE INTO payable_payments (id,payable_id,amount,method,payment_date,operator_id,operator_name)
          VALUES (?,?,?,?,?,?,?)`).run(paymentId,installment.payable_id,amount,input.method.trim(),input.paymentDate,operator.id,operator.name);
        const installmentPaid=Math.round((Number(installment.paid_amount)+amount)*100)/100;
        const installmentStatus=installmentPaid>=Number(installment.total_amount)-0.001?"paid":"partial";
        db.prepare("UPDATE payable_installments SET paid_amount=?,status=? WHERE id=?").run(installmentPaid,installmentStatus,input.installmentId);
        const parent=db.prepare("SELECT total_amount FROM purchase_payables WHERE id=?").get(installment.payable_id) as {total_amount:number};
        const aggregate=db.prepare("SELECT COALESCE(SUM(paid_amount),0) AS paid FROM payable_installments WHERE payable_id=?").get(installment.payable_id) as {paid:number};
        const parentPaid=Math.round(Number(aggregate.paid)*100)/100;
        const parentStatus=parentPaid>=Number(parent.total_amount)-0.001?"paid":parentPaid>0?"partial":"open";
        db.prepare("UPDATE purchase_payables SET paid_amount=?,status=? WHERE id=?").run(parentPaid,parentStatus,installment.payable_id);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"purchase_payable",installment.payable_id,"payable.installment.payment",JSON.stringify({installmentId:input.installmentId,amount,method:input.method,paymentDate:input.paymentDate,balanceBefore:balance,balanceAfter:Math.round((balance-amount)*100)/100,operator:operator.name}));
        return {paidAmount:installmentPaid,balance:Math.round((Number(installment.total_amount)-installmentPaid)*100)/100,status:installmentStatus};
      });
      return tx();
    },
    inventoryInsights: (asOfDate:string) => {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) throw new Error("Data de referência inválida.");
      const parsed=new Date(`${asOfDate}T00:00:00Z`);
      if(Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10)!==asOfDate) throw new Error("Data de referência inválida.");
      const rows=db.prepare(`SELECT p.id,p.name,p.sku,p.category,p.stock,p.cost,p.price,
        COALESCE(s.sold_30,0) AS sold_30,s.last_sale_date,
        CASE WHEN COALESCE(s.sold_30,0)>0 THEN ROUND(COALESCE(s.sold_30,0)/30.0,3) ELSE 0 END AS avg_daily,
        CASE WHEN COALESCE(s.sold_30,0)>0 THEN ROUND(p.stock/(s.sold_30/30.0),1) ELSE NULL END AS days_cover,
        CASE WHEN COALESCE(s.sold_30,0)>0 THEN MAX(0,CAST(((s.sold_30/30.0)*14-p.stock)+0.999999 AS INTEGER)) ELSE 0 END AS suggested_purchase,
        ph.last_purchase_date,ph.last_supplier,ph.last_supplier_cost,ph.min_supplier_cost,ph.max_supplier_cost
        FROM products p
        LEFT JOIN (
          SELECT si.product_id,SUM(si.quantity) AS sold_30,MAX(date(sa.created_at,'localtime')) AS last_sale_date
          FROM sale_items si JOIN sales sa ON sa.id=si.sale_id
          WHERE sa.status='completed' AND date(sa.created_at,'localtime') BETWEEN date(?,'-29 day') AND ?
          GROUP BY si.product_id
        ) s ON s.product_id=p.id
        LEFT JOIN (
          SELECT pi.product_id,
            (SELECT date(p2.created_at) FROM purchase_items pi2 JOIN purchases p2 ON p2.id=pi2.purchase_id
              WHERE pi2.product_id=pi.product_id AND p2.status='received'
              ORDER BY datetime(p2.created_at) DESC LIMIT 1) AS last_purchase_date,
            (SELECT p2.supplier_name FROM purchase_items pi2 JOIN purchases p2 ON p2.id=pi2.purchase_id
              WHERE pi2.product_id=pi.product_id AND p2.status='received'
              ORDER BY datetime(p2.created_at) DESC LIMIT 1) AS last_supplier,
            (SELECT pi2.unit_cost FROM purchase_items pi2 JOIN purchases p2 ON p2.id=pi2.purchase_id
              WHERE pi2.product_id=pi.product_id AND p2.status='received'
              ORDER BY datetime(p2.created_at) DESC LIMIT 1) AS last_supplier_cost,
            MIN(pi.unit_cost) AS min_supplier_cost,MAX(pi.unit_cost) AS max_supplier_cost
          FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id
          WHERE p.status='received' GROUP BY pi.product_id
        ) ph ON ph.product_id=p.id
        WHERE p.active=1 ORDER BY
          CASE WHEN COALESCE(s.sold_30,0)=0 AND p.stock>0 THEN 0
               WHEN COALESCE(s.sold_30,0)>0 AND p.stock<=((s.sold_30/30.0)*7) THEN 1 ELSE 2 END,
          COALESCE(s.sold_30,0) DESC,p.name COLLATE NOCASE`).all(asOfDate,asOfDate) as Array<any>;
      return {asOfDate,products:rows.map(row=>({
        ...row,
        stock:Number(row.stock)||0,current_cost:Number(row.cost)||0,sale_price:Number(row.price)||0,
        sold_30:Number(row.sold_30)||0,avg_daily:Number(row.avg_daily)||0,
        days_cover:row.days_cover===null?null:Number(row.days_cover),
        suggested_purchase:Number(row.suggested_purchase)||0,
        last_supplier_cost:row.last_supplier_cost===null?null:Number(row.last_supplier_cost),
        min_supplier_cost:row.min_supplier_cost===null?null:Number(row.min_supplier_cost),
        max_supplier_cost:row.max_supplier_cost===null?null:Number(row.max_supplier_cost)
      }))};
    },
    managementReport: (fromDate:string,toDate:string) => {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate>toDate) {
        throw new Error("Período do relatório inválido.");
      }
      const totals = db.prepare(`SELECT COUNT(*) AS sales_count, COALESCE(SUM(total),0) AS revenue
        FROM sales WHERE status='completed' AND date(created_at,'localtime') BETWEEN ? AND ?`).get(fromDate,toDate) as any;
      const items = db.prepare(`SELECT COALESCE(SUM(si.quantity),0) AS units,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity ELSE 0 END),0) AS units_with_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NULL THEN si.quantity ELSE 0 END),0) AS units_without_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.line_total ELSE 0 END),0) AS revenue_with_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity * si.unit_cost ELSE 0 END),0) AS historical_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.line_total - si.quantity * si.unit_cost ELSE 0 END),0) AS historical_profit
        FROM sale_items si JOIN sales s ON s.id=si.sale_id
        WHERE s.status='completed' AND date(s.created_at,'localtime') BETWEEN ? AND ?`).get(fromDate,toDate) as any;
      const topProducts = db.prepare(`SELECT si.product_id, p.name, p.sku,
        SUM(si.quantity) AS quantity, SUM(si.line_total) AS revenue,
        SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity * si.unit_cost ELSE 0 END) AS historical_cost,
        SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.line_total - si.quantity * si.unit_cost ELSE 0 END) AS historical_profit,
        SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity ELSE 0 END) AS units_with_cost,
        SUM(CASE WHEN si.unit_cost IS NULL THEN si.quantity ELSE 0 END) AS units_without_cost
        FROM sale_items si JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id
        WHERE s.status='completed' AND date(s.created_at,'localtime') BETWEEN ? AND ?
        GROUP BY si.product_id,p.name,p.sku ORDER BY quantity DESC,revenue DESC LIMIT 10`).all(fromDate,toDate).map((row:any)=>({
          ...row,
          historical_cost:Math.round(Number(row.historical_cost||0)*100)/100,
          historical_profit:Math.round(Number(row.historical_profit||0)*100)/100,
          historical_margin: Number(row.revenue)>0 && Number(row.units_without_cost)===0
            ? Math.round(Number(row.historical_profit)/Number(row.revenue)*10000)/100 : null
        }));
      const daily = db.prepare(`SELECT date(created_at,'localtime') AS day, COUNT(*) AS sales_count,
        SUM(total) AS revenue FROM sales WHERE status='completed'
        AND date(created_at,'localtime') BETWEEN ? AND ? GROUP BY date(created_at,'localtime') ORDER BY day`).all(fromDate,toDate);
      const methods = db.prepare(`SELECT sp.method, SUM(sp.amount) AS total FROM sale_payments sp
        JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed'
        AND date(s.created_at,'localtime') BETWEEN ? AND ? GROUP BY sp.method ORDER BY total DESC`).all(fromDate,toDate);
      const settings = db.prepare("SELECT low_stock_threshold FROM store_settings WHERE id='default'").get() as {low_stock_threshold?:number}|undefined;
      const lowStockThreshold = Number(settings?.low_stock_threshold ?? 5);
      const lowStock = db.prepare(`SELECT id,name,sku,stock,cost,price FROM products
        WHERE active=1 AND stock<=? ORDER BY stock ASC,name COLLATE NOCASE LIMIT 30`).all(lowStockThreshold);
      const salesCount=Number(totals.sales_count)||0;
      const revenue=Math.round((Number(totals.revenue)||0)*100)/100;
      const historicalCost=Math.round((Number(items.historical_cost)||0)*100)/100;
      const historicalProfit=Math.round((Number(items.historical_profit)||0)*100)/100;
      const revenueWithHistoricalCost=Math.round((Number(items.revenue_with_cost)||0)*100)/100;
      const unitsWithHistoricalCost=Number(items.units_with_cost)||0;
      const unitsWithoutHistoricalCost=Number(items.units_without_cost)||0;
      return {fromDate,toDate,salesCount,revenue,averageTicket:salesCount?Math.round(revenue/salesCount*100)/100:0,
        unitsSold:Number(items.units)||0,historicalCost,historicalProfit,
        historicalMargin:revenueWithHistoricalCost?Math.round(historicalProfit/revenueWithHistoricalCost*10000)/100:0,
        revenueWithHistoricalCost,unitsWithHistoricalCost,unitsWithoutHistoricalCost,lowStockThreshold,
        topProducts,daily,methods,lowStock};
    },
    getCloudContext: () => db.prepare("SELECT * FROM cloud_context WHERE id='default'").get() as any,
    saveCloudContext: (patch: {
      supabase_url?: string | null;
      supabase_anon_key?: string | null;
      company_id?: string | null;
      company_name?: string | null;
      branch_id?: string | null;
      branch_name?: string | null;
      terminal_id?: string | null;
      terminal_code?: string | null;
      sync_enabled?: boolean;
      last_sync_at?: string | null;
      last_sync_error?: string | null;
    }) => {
      const current = db.prepare("SELECT * FROM cloud_context WHERE id='default'").get() as any;
      db.prepare(`UPDATE cloud_context SET
        supabase_url=?,supabase_anon_key=?,company_id=?,company_name=?,branch_id=?,branch_name=?,
        terminal_id=?,terminal_code=?,sync_enabled=?,last_sync_at=?,last_sync_error=?,updated_at=CURRENT_TIMESTAMP
        WHERE id='default'`).run(
        patch.supabase_url !== undefined ? (patch.supabase_url?.trim() || null) : current.supabase_url,
        patch.supabase_anon_key !== undefined ? (patch.supabase_anon_key?.trim() || null) : current.supabase_anon_key,
        patch.company_id !== undefined ? (patch.company_id || null) : current.company_id,
        patch.company_name !== undefined ? (patch.company_name || null) : current.company_name,
        patch.branch_id !== undefined ? (patch.branch_id || null) : current.branch_id,
        patch.branch_name !== undefined ? (patch.branch_name || null) : current.branch_name,
        patch.terminal_id !== undefined ? (patch.terminal_id || null) : current.terminal_id,
        patch.terminal_code !== undefined ? (patch.terminal_code || null) : current.terminal_code,
        patch.sync_enabled !== undefined ? (patch.sync_enabled ? 1 : 0) : current.sync_enabled,
        patch.last_sync_at !== undefined ? patch.last_sync_at : current.last_sync_at,
        patch.last_sync_error !== undefined ? patch.last_sync_error : current.last_sync_error
      );
      return db.prepare("SELECT * FROM cloud_context WHERE id='default'").get() as any;
    },
    getOutboxStats: () => {
      const rows = db.prepare("SELECT status, COUNT(*) AS n FROM sync_outbox GROUP BY status").all() as Array<{ status: string; n: number }>;
      const getCount = (s: string) => rows.find(r => r.status === s)?.n || 0;
      const pending = getCount("pending") + getCount("processing");
      const failed = getCount("failed");
      const synced = getCount("synced");
      return { pending, failed, synced, total: pending + failed + synced };
    },
    listSyncOutbox: (limit = 50) => db.prepare("SELECT * FROM sync_outbox ORDER BY datetime(created_at) DESC, rowid DESC LIMIT ?").all(Math.min(200, Math.max(1, limit))),
    claimPendingOutboxEvents: (limit = 25) => {
      const tx = db.transaction(() => {
        const rows = db.prepare(`SELECT * FROM sync_outbox
          WHERE status IN ('pending','processing') AND datetime(next_attempt_at) <= datetime('now')
          ORDER BY datetime(created_at) ASC, rowid ASC LIMIT ?`).all(limit) as any[];
        if (rows.length) {
          const mark = db.prepare("UPDATE sync_outbox SET status='processing' WHERE id=?");
          for (const row of rows) mark.run(row.id);
        }
        return rows;
      });
      return tx();
    },
    markOutboxSynced: (ids: string[]) => {
      if (!ids.length) return;
      const tx = db.transaction(() => {
        const stmt = db.prepare("UPDATE sync_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL WHERE id=?");
        for (const id of ids) stmt.run(id);
      });
      tx();
    },
    markOutboxRetry: (id: string, errorMessage: string, delaySeconds: number, fatal = false) => {
      const row = db.prepare("SELECT attempt_count FROM sync_outbox WHERE id=?").get(id) as { attempt_count: number } | undefined;
      const attempts = (row?.attempt_count || 0) + 1;
      const nextStatus = fatal || attempts >= 12 ? "failed" : "pending";
      db.prepare(`UPDATE sync_outbox SET status=?,attempt_count=?,next_attempt_at=datetime('now', '+' || ? || ' seconds'),last_error=? WHERE id=?`)
        .run(nextStatus, attempts, Math.max(5, Math.round(delaySeconds)), errorMessage.slice(0, 500), id);
    },
    retryFailedOutboxEvents: () => {
      const res = db.prepare("UPDATE sync_outbox SET status='pending',attempt_count=0,next_attempt_at=datetime('now'),last_error=NULL WHERE status='failed'").run();
      return { requeued: res.changes };
    },
    applyRemoteSyncEvent: (entityType: string, entityId: string, data: Record<string, any>) => {
      if (!entityId || !data || typeof data !== "object") return false;
      if (entityType === "product") {
        const name = String(data.name || "").trim();
        const sku = String(data.sku || "").trim();
        if (!name || !sku) return false;
        const price = Number(data.price);
        if (!Number.isFinite(price) || price < 0) return false;
        const existing = db.prepare("SELECT id FROM products WHERE id=? OR sku=?").get(entityId, sku) as { id: string } | undefined;
        if (existing) {
          db.prepare(`UPDATE products SET name=?, category=?, price=?, cost=?, barcode=?, active=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(
              name,
              String(data.category || "Geral"),
              Math.round(price * 100) / 100,
              Number.isFinite(Number(data.cost)) ? Math.round(Number(data.cost) * 100) / 100 : 0,
              data.barcode ? String(data.barcode) : null,
              data.active === false || data.active === 0 ? 0 : 1,
              existing.id
            );
        } else {
          db.prepare(`INSERT INTO products (id, name, sku, barcode, category, price, cost, stock, min_stock, active)
            VALUES (?,?,?,?,?,?,?,?,?,?)`)
            .run(
              entityId,
              name,
              sku,
              data.barcode ? String(data.barcode) : null,
              String(data.category || "Geral"),
              Math.round(price * 100) / 100,
              Number.isFinite(Number(data.cost)) ? Math.round(Number(data.cost) * 100) / 100 : 0,
              Number.isFinite(Number(data.stock)) ? Number(data.stock) : 0,
              Number.isFinite(Number(data.min_stock)) ? Number(data.min_stock) : 5,
              data.active === false || data.active === 0 ? 0 : 1
            );
        }
        return true;
      }
      if (entityType === "customer") {
        const name = String(data.name || "").trim();
        if (!name) return false;
        const existing = db.prepare("SELECT id FROM customers WHERE id=?").get(entityId) as { id: string } | undefined;
        if (existing) {
          db.prepare(`UPDATE customers SET name=?, document=?, phone=?, email=? WHERE id=?`)
            .run(name, data.document ? String(data.document) : null, data.phone ? String(data.phone) : null, data.email ? String(data.email) : null, existing.id);
        } else {
          db.prepare(`INSERT INTO customers (id, name, document, phone, email) VALUES (?,?,?,?,?)`)
            .run(entityId, name, data.document ? String(data.document) : null, data.phone ? String(data.phone) : null, data.email ? String(data.email) : null);
        }
        return true;
      }
      return false;
    },
    financialOverview: (fromDate:string,toDate:string) => {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate>toDate) {
        throw new Error("Período financeiro inválido.");
      }
      const income=db.prepare(`SELECT date(s.created_at,'localtime') AS day, SUM(sp.amount) AS amount
        FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id
        WHERE s.status='completed' AND sp.method != 'Crediário' AND date(s.created_at,'localtime') BETWEEN ? AND ?
        GROUP BY date(s.created_at,'localtime')`).all(fromDate,toDate) as Array<{day:string;amount:number}>;
      const expenses=db.prepare(`SELECT payment_date AS day, SUM(amount) AS amount
        FROM payable_payments WHERE payment_date BETWEEN ? AND ?
        GROUP BY payment_date`).all(fromDate,toDate) as Array<{day:string;amount:number}>;
      const byDay=new Map<string,{day:string;income:number;expenses:number;balance:number}>();
      for(const row of income){const item=byDay.get(row.day)||{day:row.day,income:0,expenses:0,balance:0};item.income=Number(row.amount)||0;byDay.set(row.day,item);}
      for(const row of expenses){const item=byDay.get(row.day)||{day:row.day,income:0,expenses:0,balance:0};item.expenses=Number(row.amount)||0;byDay.set(row.day,item);}
      const rows=[...byDay.values()].sort((a,b)=>a.day.localeCompare(b.day)).map(row=>({...row,balance:Math.round((row.income-row.expenses)*100)/100}));
      const totalIncome=rows.reduce((sum,row)=>sum+row.income,0);
      const totalExpenses=rows.reduce((sum,row)=>sum+row.expenses,0);
      const outstanding=db.prepare("SELECT COALESCE(SUM(total_amount-paid_amount),0) AS total FROM purchase_payables WHERE status!='paid'").get() as {total:number};
      return {fromDate,toDate,totalIncome:Math.round(totalIncome*100)/100,totalExpenses:Math.round(totalExpenses*100)/100,
        net:Math.round((totalIncome-totalExpenses)*100)/100,outstanding:Number(outstanding.total)||0,rows};
    },
    labels,
    platform,
    universal,
    verifySupervisorPin,
    getOperatorEffectivePermissions: (op: OperatorSession) => getOperatorEffectivePermissions(db, op),
    saveOperatorCustomPermissions: (operatorId: string, input: any, actor: OperatorSession) => saveOperatorCustomPermissions(db, operatorId, input, actor),
    logAccessDenied: (op: OperatorSession | undefined, channel: string, reason: string) => logAccessDenied(db, op, channel, reason)
  };
}
