import Database from "better-sqlite3";
import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

type ProductInput = { id?: string; name: string; sku: string; barcode?: string; category?: string; size?: string; color?: string; price: number; cost?: number; stock?: number; ncm?: string; cfop?: string; csosn?: string; unit?: string; origin?: string };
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
type OperatorIdentity = { id:string; name:string; role:"admin"|"operator"; permissions?:string[]|null };

export function openDatabase(filename: string) {
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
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
  `);
  const operatorColumns = db.prepare("PRAGMA table_info(operators)").all() as Array<{name:string}>;
  if (!operatorColumns.some(column => column.name === "permissions_json")) db.exec("ALTER TABLE operators ADD COLUMN permissions_json TEXT");
  if (!operatorColumns.some(column => column.name === "last_login_at")) db.exec("ALTER TABLE operators ADD COLUMN last_login_at TEXT");

  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_context (
      id INTEGER PRIMARY KEY CHECK(id=1),
      company_id TEXT,
      branch_id TEXT,
      terminal_id TEXT,
      installation_id TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT OR IGNORE INTO sync_context (id) VALUES (1);
    CREATE TABLE IF NOT EXISTS sync_outbox (
      id TEXT PRIMARY KEY,
      client_event_id TEXT NOT NULL UNIQUE,
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      terminal_id TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL CHECK(operation IN ('upsert','delete')),
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_error TEXT,
      synced_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending
      ON sync_outbox(synced_at,next_attempt_at,created_at);
    CREATE TABLE IF NOT EXISTS sync_inbox (
      server_event_id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      terminal_id TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL CHECK(operation IN ('upsert','delete')),
      payload_json TEXT NOT NULL,
      client_event_id TEXT NOT NULL,
      client_created_at TEXT NOT NULL,
      server_received_at TEXT NOT NULL,
      received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_sync_inbox_tenant_received
      ON sync_inbox(company_id,branch_id,server_received_at,server_event_id);
    CREATE TABLE IF NOT EXISTS sync_pull_cursors (
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      last_server_received_at TEXT NOT NULL,
      last_server_event_id TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(company_id,branch_id)
    );
    CREATE TABLE IF NOT EXISTS sync_reconciliation (
      server_event_id TEXT PRIMARY KEY REFERENCES sync_inbox(server_event_id) ON DELETE CASCADE,
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('aligned','remote_only','divergent','delete_review','absent','unsupported')),
      local_snapshot_json TEXT,
      remote_snapshot_json TEXT NOT NULL,
      compared_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_sync_reconciliation_scope
      ON sync_reconciliation(company_id,branch_id,outcome,compared_at);
    CREATE TABLE IF NOT EXISTS sync_reconciliation_history (
      id TEXT PRIMARY KEY,
      server_event_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      local_snapshot_json TEXT,
      remote_snapshot_json TEXT NOT NULL,
      compared_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_sync_reconciliation_history_event
      ON sync_reconciliation_history(company_id,branch_id,server_event_id,compared_at);
    CREATE TABLE IF NOT EXISTS sync_conflict_decisions (
      id TEXT PRIMARY KEY,
      server_event_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      decision TEXT NOT NULL CHECK(decision IN ('keep_local','accept_remote','manual_merge')),
      before_snapshot_json TEXT,
      remote_snapshot_json TEXT NOT NULL,
      applied_snapshot_json TEXT,
      actor_id TEXT,
      actor_name TEXT,
      decided_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(company_id,branch_id,server_event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_conflict_decisions_scope
      ON sync_conflict_decisions(company_id,branch_id,decided_at);
  `);
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_sessions_single_open ON cash_sessions(status) WHERE status='open'");
  db.exec("CREATE INDEX IF NOT EXISTS idx_payable_installments_due_status ON payable_installments(status,due_date)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_installment_payments_installment_date ON installment_payments(installment_id,payment_date)");
  db.exec(`INSERT OR IGNORE INTO purchase_payables (id,purchase_id,due_date,total_amount,paid_amount,status)
    SELECT lower(hex(randomblob(16))),id,date(created_at),total,0,'open' FROM purchases`);
  db.exec(`INSERT OR IGNORE INTO payable_installments
    (id,payable_id,installment_number,due_date,total_amount,paid_amount,status)
    SELECT lower(hex(randomblob(16))),pp.id,1,pp.due_date,pp.total_amount,pp.paid_amount,pp.status
    FROM purchase_payables pp`);
  db.exec(`INSERT OR IGNORE INTO installment_payments
    (id,installment_id,payable_id,amount,method,payment_date,operator_id,operator_name,created_at)
    SELECT old.id,pi.id,old.payable_id,old.amount,old.method,old.payment_date,old.operator_id,old.operator_name,old.created_at
    FROM payable_payments old JOIN payable_installments pi ON pi.payable_id=old.payable_id AND pi.installment_number=1`);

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
    ["change_amount","REAL NOT NULL DEFAULT 0"],["notes","TEXT"]
  ] as const) {
    if (!saleColumns.some(column => column.name === name)) db.exec(`ALTER TABLE sales ADD COLUMN ${name} ${definition}`);
  }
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
  const saleItemColumns = db.prepare("PRAGMA table_info(sale_items)").all() as Array<{ name:string }>;
  if (!saleItemColumns.some(column => column.name === "unit_cost")) {
    // Existing sales have no reliable historical cost. Keep NULL rather than inventing a past cost.
    db.exec("ALTER TABLE sale_items ADD COLUMN unit_cost REAL");
  }
  if (!saleItemColumns.some(column => column.name === "discount_amount")) {
    db.exec("ALTER TABLE sale_items ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0");
  }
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
  const allowedOperatorPermissions = new Set(["products","stock","suppliers","purchases","finance","reports","fiscal","settings","audit","backup","cloud"]);
  const normalizeOperatorPermissions = (value:unknown):string[]|null => {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value)) throw new Error("Permissões inválidas.");
    return [...new Set(value.filter((item):item is string => typeof item === "string" && allowedOperatorPermissions.has(item)))];
  };
  const publicOperator = (row:any) => row ? ({
    id:row.id,name:row.name,role:row.role,active:row.active,created_at:row.created_at,
    last_login_at:row.last_login_at ?? null,
    permissions:row.permissions_json ? JSON.parse(row.permissions_json) as string[] : null
  }) : null;
  const enqueueForCurrentTenant = (entityType:string,entityId:string,payload:unknown,operation:"upsert"|"delete"="upsert") => {
    const context=db.prepare("SELECT company_id,branch_id,terminal_id FROM sync_context WHERE id=1").get() as
      {company_id:string|null;branch_id:string|null;terminal_id:string|null}|undefined;
    // Local-only operation until this installation is explicitly bound to a tenant.
    if(!context?.company_id || !context.branch_id || !context.terminal_id) return null;
    const clientEventId=randomUUID();
    db.prepare(`INSERT INTO sync_outbox
      (id,client_event_id,company_id,branch_id,terminal_id,entity_type,entity_id,operation,payload_json)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(randomUUID(),clientEventId,context.company_id,context.branch_id,
        context.terminal_id,entityType,entityId,operation,JSON.stringify(payload??{}));
    return clientEventId;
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
          db.prepare("UPDATE operators SET last_login_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
          db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",row.id,"operator.login",JSON.stringify({role:row.role}));
          return publicOperator(row);
        }
      }
      throw new Error("PIN incorreto ou operador inativo.");
    },
    listOperators: () => (db.prepare("SELECT id,name,role,active,created_at,last_login_at,permissions_json FROM operators ORDER BY role,name").all() as any[]).map(publicOperator),
    getOperatorSession: (id:string) => publicOperator(db.prepare("SELECT * FROM operators WHERE id=? AND active=1").get(id)),
    createOperator: (name:string,pin:string,role:"admin"|"operator",permissions?:string[],actor?:OperatorIdentity) => {
      if (!name?.trim() || !validatePin(pin) || !["admin","operator"].includes(role)) throw new Error("Informe nome, PIN de 6 a 12 dígitos e perfil válido.");
      if(pinAlreadyUsed(pin)) throw new Error("Este PIN já está em uso. Escolha outro.");
      const normalizedPermissions=role==="admin"?null:normalizeOperatorPermissions(permissions);
      const salt=randomBytes(16).toString("hex"), id=randomUUID();
      db.prepare("INSERT INTO operators (id,name,pin_hash,pin_salt,role,permissions_json) VALUES (?,?,?,?,?,?)")
        .run(id,name.trim(),pinDigest(pin,salt),salt,role,normalizedPermissions===null?null:JSON.stringify(normalizedPermissions));
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,"operator.created",JSON.stringify({name:name.trim(),role,actor:actor?{id:actor.id,name:actor.name}:null}));
      return publicOperator(db.prepare("SELECT * FROM operators WHERE id=?").get(id));
    },
    updateOperator: (id:string,input:{name:string;role:"admin"|"operator";permissions?:string[]},actor?:OperatorIdentity) => {
      if (!id || !input.name?.trim() || !["admin","operator"].includes(input.role)) throw new Error("Informe nome e perfil válidos.");
      const existing=db.prepare("SELECT id,role FROM operators WHERE id=?").get(id) as {id:string;role:string}|undefined;
      if(!existing) throw new Error("Usuário não encontrado.");
      if(existing.role==="admin" && input.role==="operator" &&
        (db.prepare("SELECT COUNT(*) AS n FROM operators WHERE role='admin' AND active=1").get() as {n:number}).n<=1) {
        throw new Error("Não é possível rebaixar o último administrador ativo.");
      }
      const permissions=input.role==="admin"?null:normalizeOperatorPermissions(input.permissions);
      db.prepare("UPDATE operators SET name=?,role=?,permissions_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(input.name.trim(),input.role,permissions===null?null:JSON.stringify(permissions),id);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(),"operator",id,"operator.updated",JSON.stringify({name:input.name.trim(),role:input.role,permissions,actor:actor?{id:actor.id,name:actor.name}:null}));
      return publicOperator(db.prepare("SELECT * FROM operators WHERE id=?").get(id));
    },
    setOperatorActive: (id:string,active:boolean,actor?:OperatorIdentity) => {
      if(typeof active!=="boolean") throw new Error("Status inválido.");
      const operator=db.prepare("SELECT id,role FROM operators WHERE id=?").get(id) as any;
      if(!operator) throw new Error("Operador não encontrado.");
      if(operator.role==="admin" && active===false && (db.prepare("SELECT COUNT(*) AS n FROM operators WHERE role='admin' AND active=1").get() as {n:number}).n<=1) throw new Error("Não é possível inativar o último administrador ativo.");
      db.prepare("UPDATE operators SET active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(active?1:0,id);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,active?"operator.activated":"operator.deactivated",JSON.stringify({actor:actor?{id:actor.id,name:actor.name}:null}));
      return {success:true,active};
    },
    changeOperatorPin: (id:string,pin:string,actor?:OperatorIdentity) => {
      if(!validatePin(pin)) throw new Error("O PIN deve ter de 6 a 12 dígitos.");
      if(pinAlreadyUsed(pin,id)) throw new Error("Este PIN já está em uso. Escolha outro.");
      const salt=randomBytes(16).toString("hex");
      const result=db.prepare("UPDATE operators SET pin_hash=?,pin_salt=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(pinDigest(pin,salt),salt,id);
      if(!result.changes) throw new Error("Operador não encontrado.");
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)").run(randomUUID(),"operator",id,"operator.pin_changed",JSON.stringify({actor:actor?{id:actor.id,name:actor.name}:null}));
      return {success:true};
    },
    listProducts: () => db.prepare("SELECT * FROM products WHERE active=1 ORDER BY name").all(),
    listAllProducts: () => db.prepare("SELECT * FROM products ORDER BY active DESC,name").all(),
    listCustomers: () => db.prepare(`SELECT c.*,
      COALESCE(COUNT(CASE WHEN s.status='completed' THEN 1 END),0) AS sales_count,
      COALESCE(SUM(CASE WHEN s.status='completed' THEN s.total ELSE 0 END),0) AS total_spent
      FROM customers c LEFT JOIN sales s ON s.customer_id=c.id
      GROUP BY c.id ORDER BY c.name`).all(),
    saveCustomer: (person: {id?:string;name:string;document?:string;phone?:string;email?:string}, operator?:OperatorIdentity) => {
      if (!person.name?.trim()) throw new Error("Informe o nome do cliente.");
      const id = person.id?.trim() || randomUUID();
      const tx = db.transaction(() => {
        const existing = person.id ? db.prepare("SELECT id FROM customers WHERE id=?").get(id) : undefined;
        const values = { name:person.name.trim(), document:person.document?.trim() || null,
          phone:person.phone?.trim() || null, email:person.email?.trim() || null };
        if (existing) {
          db.prepare("UPDATE customers SET name=?,document=?,phone=?,email=? WHERE id=?")
            .run(values.name,values.document,values.phone,values.email,id);
        } else {
          db.prepare("INSERT INTO customers (id,name,document,phone,email) VALUES (?,?,?,?,?)")
            .run(id,values.name,values.document,values.phone,values.email);
        }
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"customer",id,existing?"customer.updated":"customer.created",JSON.stringify({name:values.name,operator:operator?.name}));
        enqueueForCurrentTenant("customer",id,{id,...values});
        return db.prepare("SELECT * FROM customers WHERE id=?").get(id);
      });
      return tx();
    },
    listSuppliers: () => db.prepare("SELECT * FROM suppliers ORDER BY name").all(),
    saveSupplier: (person: {id?:string;name:string;document?:string;phone?:string;email?:string}, operator?:OperatorIdentity) => {
      if (!person.name?.trim()) throw new Error("Informe o nome do fornecedor.");
      const id = person.id?.trim() || randomUUID();
      const tx = db.transaction(() => {
        const existing = person.id ? db.prepare("SELECT id FROM suppliers WHERE id=?").get(id) : undefined;
        const values = { name:person.name.trim(), document:person.document?.trim() || null,
          phone:person.phone?.trim() || null, email:person.email?.trim() || null };
        if (existing) {
          db.prepare("UPDATE suppliers SET name=?,document=?,phone=?,email=? WHERE id=?")
            .run(values.name,values.document,values.phone,values.email,id);
        } else {
          db.prepare("INSERT INTO suppliers (id,name,document,phone,email) VALUES (?,?,?,?,?)")
            .run(id,values.name,values.document,values.phone,values.email);
        }
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"supplier",id,existing?"supplier.updated":"supplier.created",JSON.stringify({name:values.name,operator:operator?.name}));
        enqueueForCurrentTenant("supplier",id,{id,...values});
        return db.prepare("SELECT * FROM suppliers WHERE id=?").get(id);
      });
      return tx();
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
        }
        enqueueForCurrentTenant("purchase",id,{id,number,total,supplierId:supplier.id,supplierName:supplier.name,
          items:normalized.map(item=>({productId:item.product.id,productName:item.product.name,quantity:item.quantity,unitCost:item.unitCost,lineTotal:item.lineTotal})),
          installments:finalInstallmentPlan,operator:{id:operator.id,name:operator.name}});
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
        enqueueForCurrentTenant("stock_movement",id,{id,productId,movementType,quantity:movementQty,reason:reason.trim(),before:product.stock,after:newStock,
          operator:operator?{id:operator.id,name:operator.name}:null});
        return {success:true,stock:newStock};
      });
      return tx();
    },
    saveProduct: (p: ProductInput) => {
      if (!p.name?.trim() || !p.sku?.trim() || !Number.isFinite(p.price) || p.price < 0 ||
          !Number.isFinite(p.cost ?? 0) || (p.cost ?? 0) < 0 || !Number.isFinite(p.stock ?? 0) || (p.stock ?? 0) < 0) {
        throw new Error("Informe nome, SKU, preço, custo e estoque válidos.");
      }
      const id = p.id || randomUUID();
      const tx = db.transaction(() => {
        const existing = db.prepare("SELECT id,stock FROM products WHERE id=?").get(id) as {id:string;stock:number}|undefined;
        const values = { id, name:p.name.trim(), sku:p.sku.trim(), barcode:p.barcode?.trim() || null,
          category:p.category?.trim() || "Geral", size:p.size?.trim() || null, color:p.color?.trim() || null,
          ncm:(p.ncm || "61091000").replace(/\D/g,"").padStart(8,"0").slice(0,8),
          cfop:(p.cfop || "5102").replace(/\D/g,"").padStart(4,"0").slice(0,4),
          csosn:(p.csosn || "102").replace(/\D/g,"").slice(0,3) || "102",
          unit:(p.unit || "UN").trim().toUpperCase().slice(0,6) || "UN",
          origin:(p.origin || "0").replace(/\D/g,"").slice(0,1) || "0",
          price:p.price, cost:p.cost ?? 0, stock:existing ? existing.stock : (p.stock ?? 0) };
        if (existing) {
          db.prepare(`UPDATE products SET name=@name,sku=@sku,barcode=@barcode,category=@category,size=@size,
            color=@color,ncm=@ncm,cfop=@cfop,csosn=@csosn,unit=@unit,origin=@origin,price=@price,cost=@cost,stock=@stock WHERE id=@id`).run(values);
        } else {
          db.prepare(`INSERT INTO products (id,name,sku,barcode,category,size,color,ncm,cfop,csosn,unit,origin,price,cost,stock)
            VALUES (@id,@name,@sku,@barcode,@category,@size,@color,@ncm,@cfop,@csosn,@unit,@origin,@price,@cost,@stock)`).run(values);
        }
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"product",id,existing?"product.updated":"product.created",JSON.stringify({sku:values.sku,name:values.name}));
        const product = db.prepare("SELECT * FROM products WHERE id=?").get(id);
        enqueueForCurrentTenant("product",id,product);
        return product;
      });
      return tx();
    },
    setProductActive: (id:string, active:boolean) => {
      const tx=db.transaction(() => {
        const product = db.prepare("SELECT * FROM products WHERE id=?").get(id) as any;
        if (!product) throw new Error("Produto não encontrado.");
        db.prepare("UPDATE products SET active=? WHERE id=?").run(active?1:0,id);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"product",id,active?"product.activated":"product.deactivated",JSON.stringify({sku:product.sku,name:product.name}));
        enqueueForCurrentTenant("product",id,{...product,active:active?1:0});
        return {success:true,active};
      });
      return tx();
    },
    listSales: () => db.prepare("SELECT * FROM sales ORDER BY datetime(created_at) DESC LIMIT 200").all(),
    paymentTotals: () => db.prepare(`SELECT sp.method, SUM(sp.amount) AS total FROM sale_payments sp
      JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed' GROUP BY sp.method ORDER BY sp.method`).all(),
    cancelSale: (saleId: string, reason: string, operator?:OperatorIdentity) => {
      const cleanReason = String(reason || "").trim();
      if (!cleanReason) throw new Error("Informe o motivo do cancelamento.");
      const tx = db.transaction(() => {
        const sale = db.prepare("SELECT * FROM sales WHERE id=?").get(saleId) as any;
        if (!sale) throw new Error("Venda não encontrada.");
        if (sale.status !== "completed") throw new Error("Esta venda já foi cancelada ou não pode ser alterada.");
        const items = db.prepare("SELECT product_id, quantity FROM sale_items WHERE sale_id=?").all(saleId) as Array<{product_id:string;quantity:number}>;
        for (const item of items) {
          db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(item.quantity, item.product_id);
          db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
            .run(randomUUID(), item.product_id, "entry", item.quantity, `Estorno venda #${sale.number}: ${cleanReason}`);
        }
        db.prepare("UPDATE sales SET status='cancelled', cancellation_reason=?, cancelled_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(cleanReason, saleId);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(), "sale", saleId, "sale.cancelled", JSON.stringify({ reason: cleanReason, saleNumber: sale.number, total: sale.total, itemsRestocked: items.length, operator: operator?.name }));
        enqueueForCurrentTenant("sale",saleId,{event:"sale.cancelled",saleId,saleNumber:sale.number,reason:cleanReason,
          total:sale.total,items:items.map(item=>({productId:item.product_id,quantity:item.quantity})),operator:operator?{id:operator.id,name:operator.name}:null});
        return { success: true, saleNumber: sale.number };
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
      if (!sale.items?.length) throw new Error("Adicione pelo menos um produto.");
      const allowedMethods = ["Dinheiro", "PIX", "Débito", "Crédito"];
      const payments = sale.payments?.length ? sale.payments : [{ method: sale.paymentMethod || "", amount: sale.total }];
      const saleDiscountRaw = Number(sale.discountAmount ?? 0);
      if (!Number.isFinite(saleDiscountRaw) || saleDiscountRaw < 0) throw new Error("Desconto da venda inválido.");
      const saleDiscount = Math.round(saleDiscountRaw * 100) / 100;
      const paymentTotal = Math.round(payments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
      if (Math.abs(paymentTotal - sale.total) > 0.02) throw new Error("A soma dos pagamentos não confere com o total da venda.");
      if (sale.total > 0 && (!payments.length || payments.some(p => !allowedMethods.includes(p.method) || !Number.isFinite(p.amount) || p.amount <= 0))) {
        throw new Error("Informe formas de pagamento e valores válidos.");
      }
      const cashPaymentAmount = Math.round(payments.filter(p => p.method === "Dinheiro").reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
      const cashReceived = sale.cashReceived !== undefined && sale.cashReceived !== null ? Math.round(Number(sale.cashReceived) * 100) / 100 : null;
      if (cashReceived !== null) {
        if (!Number.isFinite(cashReceived) || cashReceived < 0) throw new Error("Valor recebido em dinheiro inválido.");
        if (cashPaymentAmount > 0 && cashReceived < cashPaymentAmount - 0.001) {
          throw new Error("Valor recebido em dinheiro é menor que o pagamento em dinheiro.");
        }
      }
      const changeAmount = cashReceived !== null && cashPaymentAmount > 0 ? Math.round(Math.max(0, cashReceived - cashPaymentAmount) * 100) / 100 : 0;
      const id = randomUUID();
      const tx = db.transaction(() => {
        let customer: {id:string;name:string}|undefined;
        if (sale.customerId?.trim()) {
          customer = db.prepare("SELECT id,name FROM customers WHERE id=?").get(sale.customerId.trim()) as {id:string;name:string}|undefined;
          if (!customer) throw new Error("Cliente selecionado não encontrado.");
        }
        const number = (db.prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM sales").get() as {n:number}).n;
        let itemsSubtotal = 0;
        const normalizedItems: Array<{productId:string;quantity:number;effectiveUnitPrice:number;lineTotal:number;unitCost:number;clampedDiscount:number;originalPrice:number}> = [];
        for (const item of sale.items) {
          const product = db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(item.productId) as any;
          if (!product) throw new Error("Produto não encontrado.");
          if (!Number.isFinite(item.quantity) || item.quantity <= 0) throw new Error("Quantidade inválida.");
          if (product.stock < item.quantity) throw new Error(`Estoque insuficiente: ${product.name}.`);
          const grossLine = Math.round(item.quantity * product.price * 100) / 100;
          const itemDiscount = Math.round(Number(item.discountAmount ?? 0) * 100) / 100;
          if (!Number.isFinite(itemDiscount) || itemDiscount < 0 || itemDiscount > grossLine + 0.001) {
            throw new Error(`Desconto inválido para o item ${product.name}.`);
          }
          const clampedDiscount = Math.min(grossLine, itemDiscount);
          const lineTotal = Math.round((grossLine - clampedDiscount) * 100) / 100;
          const effectiveUnitPrice = Math.round((lineTotal / item.quantity) * 10000) / 10000;
          itemsSubtotal += lineTotal;
          normalizedItems.push({
            productId: product.id,
            quantity: item.quantity,
            effectiveUnitPrice,
            lineTotal,
            unitCost: Number(product.cost) || 0,
            clampedDiscount,
            originalPrice: Number(product.price)
          });
        }
        itemsSubtotal = Math.round(itemsSubtotal * 100) / 100;
        if (saleDiscount > itemsSubtotal + 0.001) throw new Error("O desconto geral não pode ser maior que o subtotal dos itens.");
        const total = Math.round(Math.max(0, itemsSubtotal - saleDiscount) * 100) / 100;
        if (Math.abs(total - sale.total) > 0.02) throw new Error("O total da venda não confere.");
        const paymentLabel = total === 0
          ? "Desconto integral"
          : payments.map(p => p.method).filter((method, index, all) => all.indexOf(method) === index).join(" + ");
        const activeCash = db.prepare("SELECT id FROM cash_sessions WHERE status='open' ORDER BY opened_at DESC LIMIT 1").get() as {id:string}|undefined;
        if (!activeCash) throw new Error("Abra o caixa antes de registrar vendas.");
        db.prepare(`INSERT INTO sales (id,number,total,subtotal,discount_amount,payment_method,operator_id,operator_name,cash_session_id,customer_id,customer_name,cash_received,change_amount,notes)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, number, total, itemsSubtotal, saleDiscount, paymentLabel, operator.id, operator.name, activeCash.id, customer?.id ?? null, customer?.name ?? null, cashReceived, changeAmount, sale.notes?.trim() || null);
        const updateStock = db.prepare("UPDATE products SET stock=stock-? WHERE id=?");
        const insertSaleItem = db.prepare("INSERT INTO sale_items (id,sale_id,product_id,quantity,unit_price,line_total,unit_cost,discount_amount,original_unit_price) VALUES (?,?,?,?,?,?,?,?,?)");
        for (const item of normalizedItems) {
          updateStock.run(item.quantity, item.productId);
          insertSaleItem.run(randomUUID(), id, item.productId, item.quantity, item.effectiveUnitPrice, item.lineTotal, item.unitCost, item.clampedDiscount, item.originalPrice);
        }
        if (total > 0) {
          const insertPayment = db.prepare("INSERT INTO sale_payments (id,sale_id,method,amount,card_brand,installments,nsu,external_id,provider) VALUES (?,?,?,?,?,?,?,?,?)");
          for (const payment of payments) {
            insertPayment.run(
              randomUUID(), id, payment.method, Math.round(payment.amount * 100) / 100,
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
        const saleItems=normalizedItems.map(item=>({productId:item.productId,quantity:item.quantity,unitPrice:item.effectiveUnitPrice,
          lineTotal:item.lineTotal,unitCost:item.unitCost,discountAmount:item.clampedDiscount,originalUnitPrice:item.originalPrice}));
        enqueueForCurrentTenant("sale",id,{id,number,total,subtotal:itemsSubtotal,discountAmount:saleDiscount,paymentMethod:paymentLabel,
          customerId:customer?.id??null,customerName:customer?.name??null,cashSessionId:activeCash.id,cashReceived,changeAmount,
          items:saleItems,payments:payments.map(payment=>({method:payment.method,amount:payment.amount,cardBrand:payment.cardBrand??null,
            installments:payment.installments??null,nsu:payment.nsu??null,externalId:payment.externalId??null,provider:payment.provider??null})),
          operator:{id:operator.id,name:operator.name}});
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
    getFiscalDocumentById: (id:string) => db.prepare("SELECT * FROM fiscal_documents WHERE id=?").get(id) as any,
    getFiscalDocumentBySale: (saleId:string) => db.prepare("SELECT * FROM fiscal_documents WHERE sale_id=? ORDER BY datetime(created_at) DESC LIMIT 1").get(saleId) as any,
    saveFiscalDocument: (doc: {
      id?:string; sale_id:string; sale_number:number; chave:string; serie:number; number:number;
      environment:number; tp_emis:number; status:"authorized"|"contingency"|"rejected"|"cancelled";
      c_stat?:string|null; x_motivo?:string|null; protocol?:string|null; qr_code_url?:string|null; xml_content?:string|null;
    }) => {
      const id = doc.id || randomUUID();
      const tx=db.transaction(() => {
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
        // Fiscal records are append-only at the cloud event layer; status corrections
        // are represented as a new upsert snapshot while SQLite remains authoritative.
        enqueueForCurrentTenant("fiscal_document",id,{id,saleId:doc.sale_id,saleNumber:doc.sale_number,
          chave:doc.chave,serie:doc.serie,number:doc.number,environment:doc.environment,tpEmis:doc.tp_emis,
          status:doc.status,cStat:doc.c_stat??null,motivo:doc.x_motivo??null,protocol:doc.protocol??null,
          qrCodeUrl:doc.qr_code_url??null,xmlContent:doc.xml_content??null});
        return saved;
      });
      return tx();
    },
    markFiscalDocumentCancelled: (id:string, cancelProtocol:string|null, reason:string, operator:OperatorIdentity) => {
      const tx=db.transaction(() => {
        db.prepare("UPDATE fiscal_documents SET status='cancelled',cancel_protocol=?,cancel_reason=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(cancelProtocol, reason.trim(), id);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"fiscal_document",id,"fiscal.cancelled",JSON.stringify({cancelProtocol,reason:reason.trim(),operator:operator.name}));
        const saved=db.prepare("SELECT * FROM fiscal_documents WHERE id=?").get(id) as any;
        if(!saved) throw new Error("Documento fiscal não encontrado.");
        enqueueForCurrentTenant("fiscal_document",id,{id,saleId:saved.sale_id,saleNumber:saved.sale_number,
          chave:saved.chave,serie:saved.serie,number:saved.number,environment:saved.environment,tpEmis:saved.tp_emis,
          status:saved.status,cStat:saved.c_stat??null,motivo:saved.x_motivo??null,protocol:saved.protocol??null,
          cancelProtocol:saved.cancel_protocol??null,cancelReason:saved.cancel_reason??null,
          qrCodeUrl:saved.qr_code_url??null,xmlContent:saved.xml_content??null});
        return saved;
      });
      return tx();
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
        const session=db.prepare("SELECT * FROM cash_sessions WHERE id=?").get(id);
        enqueueForCurrentTenant("cash_session",id,{event:"cash.opened",session,operator:{id:operator.id,name:operator.name}});
        return session;
      });
      return tx();
    },
    listCashMovements: () => db.prepare("SELECT * FROM cash_movements ORDER BY datetime(created_at) DESC LIMIT 300").all(),
    cashSummary: () => {
      const session = db.prepare("SELECT * FROM cash_sessions WHERE status='open' ORDER BY opened_at DESC LIMIT 1").get() as any;
      if (!session) return null;
      const cashSales = (db.prepare(`SELECT COALESCE(SUM(sp.amount),0) AS total FROM sale_payments sp
        JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed' AND sp.method='Dinheiro'
        AND s.cash_session_id=?`).get(session.id) as any).total;
      const movements = db.prepare("SELECT movement_type,COALESCE(SUM(amount),0) AS total FROM cash_movements WHERE session_id=? GROUP BY movement_type").all(session.id) as Array<any>;
      const supply = movements.find(m=>m.movement_type==="supply")?.total || 0;
      const withdrawal = movements.find(m=>m.movement_type==="withdrawal")?.total || 0;
      return {...session,cash_sales:cashSales,supplies:supply,withdrawals:withdrawal,expected_amount:Math.round((session.opening_amount+cashSales+supply-withdrawal)*100)/100};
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
          if(session.opening_amount+summary+supply-withdrawal<amount) throw new Error("Saldo de caixa insuficiente para essa sangria.");
        }
        db.prepare("INSERT INTO cash_movements (id,session_id,movement_type,amount,reason,operator_id,operator_name) VALUES (?,?,?,?,?,?,?)")
          .run(randomUUID(),session.id,movementType,Math.round(amount*100)/100,reason.trim(),operator.id,operator.name);
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),"cash_session",session.id,`cash.${movementType}`,JSON.stringify({amount,reason:reason.trim(),operator:operator.name}));
        const movementId=(db.prepare("SELECT id FROM cash_movements WHERE session_id=? ORDER BY rowid DESC LIMIT 1").get(session.id) as {id:string}).id;
        enqueueForCurrentTenant("cash_movement",movementId,{id:movementId,sessionId:session.id,movementType,amount:Math.round(amount*100)/100,
          reason:reason.trim(),operator:{id:operator.id,name:operator.name}});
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
        enqueueForCurrentTenant("cash_session",current.id,{event:"cash.closed",sessionId:current.id,openingAmount:current.opening_amount,
          expectedAmount:expected,closingAmount:counted,difference,operator:{id:operator.id,name:operator.name}});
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
      const paymentDateValue=new Date(`${input.paymentDate}T00:00:00`);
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
        db.prepare(`INSERT INTO installment_payments (id,installment_id,payable_id,amount,method,payment_date,operator_id,operator_name)
          VALUES (?,?,?,?,?,?,?,?)`).run(randomUUID(),input.installmentId,installment.payable_id,amount,input.method.trim(),input.paymentDate,operator.id,operator.name);
        // Keep the legacy payment ledger populated for the existing financial overview.
        db.prepare(`INSERT INTO payable_payments (id,payable_id,amount,method,payment_date,operator_id,operator_name)
          VALUES (?,?,?,?,?,?,?)`).run(randomUUID(),installment.payable_id,amount,input.method.trim(),input.paymentDate,operator.id,operator.name);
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
        const paymentId=(db.prepare("SELECT id FROM installment_payments WHERE installment_id=? ORDER BY rowid DESC LIMIT 1").get(input.installmentId) as {id:string}).id;
        enqueueForCurrentTenant("payable_payment",paymentId,{id:paymentId,installmentId:input.installmentId,payableId:installment.payable_id,
          amount,method:input.method.trim(),paymentDate:input.paymentDate,paidAmount:installmentPaid,status:installmentStatus,
          operator:{id:operator.id,name:operator.name}});
        return {paidAmount:installmentPaid,balance:Math.round((Number(installment.total_amount)-installmentPaid)*100)/100,status:installmentStatus};
      });
      return tx();
    },
    inventoryInsights: (asOfDate:string) => {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) throw new Error("Data de referência inválida.");
      const parsed=new Date(`${asOfDate}T00:00:00`);
      if(Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10)!==asOfDate) throw new Error("Data de referência inválida.");
      const rows=db.prepare(`SELECT p.id,p.name,p.sku,p.category,p.stock,p.cost,p.price,
        COALESCE(s.sold_30,0) AS sold_30,s.last_sale_date,
        CASE WHEN COALESCE(s.sold_30,0)>0 THEN ROUND(COALESCE(s.sold_30,0)/30.0,3) ELSE 0 END AS avg_daily,
        CASE WHEN COALESCE(s.sold_30,0)>0 THEN ROUND(p.stock/(s.sold_30/30.0),1) ELSE NULL END AS days_cover,
        CASE WHEN COALESCE(s.sold_30,0)>0 THEN MAX(0,CAST(((s.sold_30/30.0)*14-p.stock)+0.999999 AS INTEGER)) ELSE 0 END AS suggested_purchase,
        ph.last_purchase_date,ph.last_supplier,ph.last_supplier_cost,ph.min_supplier_cost,ph.max_supplier_cost
        FROM products p
        LEFT JOIN (
          SELECT si.product_id,SUM(si.quantity) AS sold_30,MAX(date(sa.created_at)) AS last_sale_date
          FROM sale_items si JOIN sales sa ON sa.id=si.sale_id
          WHERE sa.status='completed' AND date(sa.created_at) BETWEEN date(?,'-29 day') AND ?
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
        FROM sales WHERE status='completed' AND date(created_at) BETWEEN ? AND ?`).get(fromDate,toDate) as any;
      const items = db.prepare(`SELECT COALESCE(SUM(si.quantity),0) AS units,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity ELSE 0 END),0) AS units_with_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NULL THEN si.quantity ELSE 0 END),0) AS units_without_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.line_total ELSE 0 END),0) AS revenue_with_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity * si.unit_cost ELSE 0 END),0) AS historical_cost,
        COALESCE(SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.line_total - si.quantity * si.unit_cost ELSE 0 END),0) AS historical_profit
        FROM sale_items si JOIN sales s ON s.id=si.sale_id
        WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?`).get(fromDate,toDate) as any;
      const topProducts = db.prepare(`SELECT si.product_id, p.name, p.sku,
        SUM(si.quantity) AS quantity, SUM(si.line_total) AS revenue,
        SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity * si.unit_cost ELSE 0 END) AS historical_cost,
        SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.line_total - si.quantity * si.unit_cost ELSE 0 END) AS historical_profit,
        SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity ELSE 0 END) AS units_with_cost,
        SUM(CASE WHEN si.unit_cost IS NULL THEN si.quantity ELSE 0 END) AS units_without_cost
        FROM sale_items si JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id
        WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?
        GROUP BY si.product_id,p.name,p.sku ORDER BY quantity DESC,revenue DESC LIMIT 10`).all(fromDate,toDate).map((row:any)=>({
          ...row,
          historical_cost:Math.round(Number(row.historical_cost||0)*100)/100,
          historical_profit:Math.round(Number(row.historical_profit||0)*100)/100,
          historical_margin: Number(row.revenue)>0 && Number(row.units_without_cost)===0
            ? Math.round(Number(row.historical_profit)/Number(row.revenue)*10000)/100 : null
        }));
      const daily = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS sales_count,
        SUM(total) AS revenue FROM sales WHERE status='completed'
        AND date(created_at) BETWEEN ? AND ? GROUP BY date(created_at) ORDER BY day`).all(fromDate,toDate);
      const methods = db.prepare(`SELECT sp.method, SUM(sp.amount) AS total FROM sale_payments sp
        JOIN sales s ON s.id=sp.sale_id WHERE s.status='completed'
        AND date(s.created_at) BETWEEN ? AND ? GROUP BY sp.method ORDER BY total DESC`).all(fromDate,toDate);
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
    financialOverview: (fromDate:string,toDate:string) => {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate>toDate) {
        throw new Error("Período financeiro inválido.");
      }
      const income=db.prepare(`SELECT date(s.created_at) AS day, SUM(sp.amount) AS amount
        FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id
        WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?
        GROUP BY date(s.created_at)`).all(fromDate,toDate) as Array<{day:string;amount:number}>;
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

    getSyncContext: () => db.prepare("SELECT company_id,branch_id,terminal_id,installation_id,updated_at FROM sync_context WHERE id=1").get(),
    setSyncContext: (context:{companyId:string;branchId:string;terminalId:string;installationId:string}) => {
      if(!context?.companyId || !context.branchId || !context.terminalId || !context.installationId) {
        throw new Error("Vínculo da empresa, filial e terminal incompleto.");
      }
      db.prepare(`UPDATE sync_context SET company_id=?,branch_id=?,terminal_id=?,installation_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=1`)
        .run(context.companyId,context.branchId,context.terminalId,context.installationId);
      return {success:true};
    },
    enqueueSyncEvent: (event:{companyId:string;branchId:string;terminalId?:string;entityType:string;entityId:string;operation:"upsert"|"delete";payload:unknown;clientEventId?:string}) => {
      if(!event?.companyId || !event.branchId || !event.entityType || !event.entityId ||
         !["upsert","delete"].includes(event.operation)) throw new Error("Evento de sincronização inválido.");
      const id=randomUUID(), clientEventId=event.clientEventId||randomUUID();
      db.prepare(`INSERT OR IGNORE INTO sync_outbox
        (id,client_event_id,company_id,branch_id,terminal_id,entity_type,entity_id,operation,payload_json)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(id,clientEventId,event.companyId,event.branchId,event.terminalId||null,
          event.entityType,event.entityId,event.operation,JSON.stringify(event.payload??{}));
      return {clientEventId};
    },
    listPendingSyncEvents: (limit=100,companyId?:string,branchId?:string,terminalId?:string) => {
      if(!companyId || !branchId || !terminalId) return [];
      return db.prepare(`SELECT id,client_event_id,company_id,branch_id,terminal_id,
        entity_type,entity_id,operation,payload_json,created_at,attempts
        FROM sync_outbox WHERE synced_at IS NULL AND next_attempt_at<=CURRENT_TIMESTAMP
          AND company_id=? AND branch_id=? AND terminal_id=?
        ORDER BY created_at,id LIMIT ?`).all(companyId,branchId,terminalId,Math.max(1,Math.min(500,Math.trunc(limit)||100)));
    },
    markSyncEventsSynced: (ids:string[]) => {
      if(!Array.isArray(ids) || ids.length===0) return {updated:0};
      const update=db.prepare("UPDATE sync_outbox SET synced_at=CURRENT_TIMESTAMP,last_error=NULL WHERE id=? AND synced_at IS NULL");
      const tx=db.transaction((items:string[])=>items.reduce((count,id)=>count+update.run(id).changes,0));
      return {updated:tx(ids.slice(0,500))};
    },
    markSyncEventFailed: (id:string,errorMessage:string) => {
      if(!id) throw new Error("Identificador do evento ausente.");
      db.prepare(`UPDATE sync_outbox SET attempts=attempts+1,
        next_attempt_at=datetime('now', '+' || MIN(3600, 15 * (1 << MIN(attempts,8))) || ' seconds'),
        last_error=? WHERE id=? AND synced_at IS NULL`).run(String(errorMessage||"Falha de sincronização").slice(0,1000),id);
      return {success:true};
    },
    getSyncPullCursor: (companyId:string,branchId:string) => {
      if(!companyId || !branchId) return null;
      return db.prepare(`SELECT last_server_received_at,last_server_event_id
        FROM sync_pull_cursors WHERE company_id=? AND branch_id=?`).get(companyId,branchId) || null;
    },
    persistRemoteSyncPage: (companyId:string,branchId:string,events:Array<{
      id:string;company_id:string;branch_id:string;terminal_id:string|null;entity_type:string;entity_id:string;
      operation:"upsert"|"delete";payload:unknown;client_event_id:string;client_created_at:string;server_received_at:string;
    }>,nextCursor:{server_received_at:string;id:string}|null) => {
      if(!companyId || !branchId || !Array.isArray(events)) throw new Error("Página remota de sincronização inválida.");
      const context=db.prepare("SELECT company_id,branch_id FROM sync_context WHERE id=1").get() as
        {company_id:string|null;branch_id:string|null}|undefined;
      if(context?.company_id!==companyId || context?.branch_id!==branchId) {
        throw new Error("O vínculo da empresa ou filial mudou durante a sincronização.");
      }
      const insert=db.prepare(`INSERT OR IGNORE INTO sync_inbox
        (server_event_id,company_id,branch_id,terminal_id,entity_type,entity_id,operation,payload_json,
         client_event_id,client_created_at,server_received_at)
        VALUES (@id,@company_id,@branch_id,@terminal_id,@entity_type,@entity_id,@operation,@payload_json,
         @client_event_id,@client_created_at,@server_received_at)`);
      const updateCursor=db.prepare(`INSERT INTO sync_pull_cursors
        (company_id,branch_id,last_server_received_at,last_server_event_id,updated_at)
        VALUES (?,?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(company_id,branch_id) DO UPDATE SET
          last_server_received_at=excluded.last_server_received_at,
          last_server_event_id=excluded.last_server_event_id,
          updated_at=CURRENT_TIMESTAMP
        WHERE excluded.last_server_received_at>sync_pull_cursors.last_server_received_at
          OR (excluded.last_server_received_at=sync_pull_cursors.last_server_received_at
              AND excluded.last_server_event_id>sync_pull_cursors.last_server_event_id)`);
      const tx=db.transaction(()=>{
        let inserted=0;
        for(const event of events) {
          if(!event?.id || event.company_id!==companyId || event.branch_id!==branchId ||
             !event.entity_type || !event.entity_id || !event.client_event_id ||
             !["upsert","delete"].includes(event.operation) || !event.server_received_at || !event.client_created_at) {
            throw new Error("O servidor retornou um evento incompleto ou fora do escopo.");
          }
          const result=insert.run({id:event.id,company_id:event.company_id,branch_id:event.branch_id,terminal_id:event.terminal_id,entity_type:event.entity_type,entity_id:event.entity_id,operation:event.operation,payload_json:JSON.stringify(event.payload??{}),client_event_id:event.client_event_id,client_created_at:event.client_created_at,server_received_at:event.server_received_at});
          inserted+=result.changes;
        }
        if(nextCursor) updateCursor.run(companyId,branchId,nextCursor.server_received_at,nextCursor.id);
        return inserted;
      });
      return {inserted:tx()};
    },
    listRemoteSyncInbox: (limit=100) => {
      const context=db.prepare("SELECT company_id,branch_id FROM sync_context WHERE id=1").get() as
        {company_id:string|null;branch_id:string|null}|undefined;
      if(!context?.company_id || !context.branch_id) return [];
      return db.prepare(`SELECT server_event_id,entity_type,entity_id,operation,payload_json,
        client_event_id,client_created_at,server_received_at,received_at
        FROM sync_inbox WHERE company_id=? AND branch_id=?
        ORDER BY server_received_at DESC,server_event_id DESC LIMIT ?`)
        .all(context.company_id,context.branch_id,Math.max(1,Math.min(500,Math.trunc(limit)||100)));
    },
    getSyncInboxStats: () => {
      const context=db.prepare("SELECT company_id,branch_id FROM sync_context WHERE id=1").get() as
        {company_id:string|null;branch_id:string|null}|undefined;
      if(!context?.company_id || !context.branch_id) return {received:0};
      return db.prepare("SELECT COUNT(*) AS received FROM sync_inbox WHERE company_id=? AND branch_id=?")
        .get(context.company_id,context.branch_id);
    },
    reconcileRemoteSyncInbox: (limit=200) => {
      const context=db.prepare("SELECT company_id,branch_id FROM sync_context WHERE id=1").get() as
        {company_id:string|null;branch_id:string|null}|undefined;
      if(!context?.company_id || !context.branch_id) return {compared:0,results:[]};
      const scope={companyId:context.company_id,branchId:context.branch_id};
      const entityTables:Record<string,string>={product:"products",customer:"customers",supplier:"suppliers"};
      const events=db.prepare(`SELECT server_event_id,company_id,branch_id,entity_type,entity_id,operation,payload_json
        FROM sync_inbox WHERE company_id=? AND branch_id=?
        ORDER BY server_received_at DESC,server_event_id DESC LIMIT ?`)
        .all(scope.companyId,scope.branchId,Math.max(1,Math.min(500,Math.trunc(limit)||200))) as Array<{
          server_event_id:string;company_id:string;branch_id:string;entity_type:string;entity_id:string;
          operation:"upsert"|"delete";payload_json:string;
        }>;
      const latestHistory=db.prepare(`SELECT outcome,local_snapshot_json,remote_snapshot_json
        FROM sync_reconciliation_history WHERE company_id=? AND branch_id=? AND server_event_id=?
        ORDER BY compared_at DESC,id DESC LIMIT 1`);
      const saveHistory=db.prepare(`INSERT INTO sync_reconciliation_history
        (id,server_event_id,company_id,branch_id,outcome,local_snapshot_json,remote_snapshot_json,compared_at)
        VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`);
      const save=db.prepare(`INSERT INTO sync_reconciliation
        (server_event_id,company_id,branch_id,entity_type,entity_id,outcome,local_snapshot_json,remote_snapshot_json,compared_at)
        VALUES (@server_event_id,@company_id,@branch_id,@entity_type,@entity_id,@outcome,@local_snapshot_json,@remote_snapshot_json,CURRENT_TIMESTAMP)
        ON CONFLICT(server_event_id) DO UPDATE SET outcome=excluded.outcome,
          local_snapshot_json=excluded.local_snapshot_json,remote_snapshot_json=excluded.remote_snapshot_json,
          compared_at=CURRENT_TIMESTAMP`);
      const tx=db.transaction((items:typeof events)=>{
        let compared=0;
        for(const event of items) {
          if(event.company_id!==scope.companyId || event.branch_id!==scope.branchId) continue;
          const table=entityTables[event.entity_type];
          let outcome:"aligned"|"remote_only"|"divergent"|"delete_review"|"absent"|"unsupported"="unsupported";
          let local:Record<string,unknown>|null=null;
          let remote:Record<string,unknown>={};
          try {
            const parsed=JSON.parse(event.payload_json);
            if(parsed && typeof parsed==="object" && !Array.isArray(parsed)) remote=parsed as Record<string,unknown>;
          } catch { /* malformed remote payload remains unsupported */ }
          if(table) {
            local=(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(event.entity_id) as Record<string,unknown>|undefined)??null;
            if(event.operation==="delete") outcome=local?"delete_review":"absent";
            else if(!local) outcome="remote_only";
            else {
              const localFields=Object.keys(local).filter((key)=>key!=="id").sort();
              const remoteFields=Object.keys(remote).filter((key)=>key!=="id").sort();
              const completeSnapshot=remote.id===event.entity_id
                && localFields.length===remoteFields.length
                && localFields.every((key,index)=>key===remoteFields[index]);
              if(!completeSnapshot) outcome="unsupported";
              else {
                const matches=localFields.every((key)=>
                  JSON.stringify(local![key]??null)===JSON.stringify(remote[key]??null));
                outcome=matches?"aligned":"divergent";
              }
            }
          }
          const localSnapshot=local?JSON.stringify(local):null;
          const remoteSnapshot=JSON.stringify(remote);
          const previous=latestHistory.get(scope.companyId,scope.branchId,event.server_event_id) as
            {outcome:string;local_snapshot_json:string|null;remote_snapshot_json:string}|undefined;
          if(!previous || previous.outcome!==outcome || previous.local_snapshot_json!==localSnapshot
            || previous.remote_snapshot_json!==remoteSnapshot) {
            saveHistory.run(randomUUID(),event.server_event_id,scope.companyId,scope.branchId,outcome,
              localSnapshot,remoteSnapshot);
          }
          save.run({server_event_id:event.server_event_id,company_id:scope.companyId,branch_id:scope.branchId,
            entity_type:event.entity_type,entity_id:event.entity_id,outcome,
            local_snapshot_json:localSnapshot,remote_snapshot_json:remoteSnapshot});
          compared++;
        }
        return compared;
      });
      const compared=tx(events);
      const results=db.prepare(`SELECT server_event_id,entity_type,entity_id,outcome,compared_at,
        local_snapshot_json,remote_snapshot_json,
        (SELECT decision FROM sync_conflict_decisions d WHERE d.server_event_id=sync_reconciliation.server_event_id
          AND d.company_id=sync_reconciliation.company_id AND d.branch_id=sync_reconciliation.branch_id) AS decision,
        (SELECT COUNT(*) FROM sync_reconciliation_history h WHERE h.server_event_id=sync_reconciliation.server_event_id
          AND h.company_id=sync_reconciliation.company_id AND h.branch_id=sync_reconciliation.branch_id) AS history_count
        FROM sync_reconciliation
        WHERE company_id=? AND branch_id=? ORDER BY compared_at DESC,server_event_id DESC LIMIT ?`)
        .all(scope.companyId,scope.branchId,Math.max(1,Math.min(500,Math.trunc(limit)||200)));
      return {compared,results};
    },
    decideSyncInboxConflict: (input:{serverEventId:string;decision:"keep_local"|"accept_remote"|"manual_merge";manualSnapshot?:Record<string,unknown>},actor?:OperatorIdentity) => {
      if(!input?.serverEventId || !["keep_local","accept_remote","manual_merge"].includes(input.decision)) {
        throw new Error("Decisão de conflito inválida.");
      }
      const tx=db.transaction(()=>{
        const context=db.prepare("SELECT company_id,branch_id FROM sync_context WHERE id=1").get() as
          {company_id:string|null;branch_id:string|null}|undefined;
        if(!context?.company_id || !context.branch_id) throw new Error("Vincule uma empresa e filial antes de resolver conflitos.");
        const event=db.prepare(`SELECT server_event_id,company_id,branch_id,entity_type,entity_id,operation,payload_json
          FROM sync_inbox WHERE server_event_id=? AND company_id=? AND branch_id=?`)
          .get(input.serverEventId,context.company_id,context.branch_id) as any;
        if(!event) throw new Error("Evento não encontrado no vínculo ativo.");
        const tableByType:Record<string,string>={product:"products",customer:"customers",supplier:"suppliers"};
        const table=tableByType[event.entity_type];
        if(!table || event.operation!=="upsert") throw new Error("Este tipo de evento não pode ser aplicado por esta central. Exclusões e dados financeiros/fiscais continuam bloqueados.");
        const analysis=db.prepare(`SELECT outcome,local_snapshot_json,remote_snapshot_json FROM sync_reconciliation
          WHERE server_event_id=? AND company_id=? AND branch_id=?`)
          .get(input.serverEventId,context.company_id,context.branch_id) as any;
        if(!analysis || !["divergent","remote_only"].includes(analysis.outcome)) {
          throw new Error("Somente eventos divergentes ou existentes apenas na nuvem podem receber uma decisão.");
        }
        const prior=db.prepare(`SELECT decision FROM sync_conflict_decisions
          WHERE company_id=? AND branch_id=? AND server_event_id=?`)
          .get(context.company_id,context.branch_id,input.serverEventId) as {decision:string}|undefined;
        if(prior) throw new Error("Este evento já possui uma decisão registrada. Não é permitido sobrescrever a auditoria.");
        const current=(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(event.entity_id) as Record<string,unknown>|undefined)??null;
        const currentJson=current?JSON.stringify(current):null;
        if(currentJson!==analysis.local_snapshot_json) throw new Error("O cadastro local mudou desde a análise. Atualize a reconciliação antes de decidir (conflito desatualizado).");
        let remote:Record<string,unknown>;
        try { remote=JSON.parse(analysis.remote_snapshot_json); } catch { throw new Error("Snapshot remoto inválido."); }
        if(!remote || typeof remote!=="object" || Array.isArray(remote) || remote.id!==event.entity_id) {
          throw new Error("Snapshot remoto não corresponde ao cadastro esperado.");
        }
        let applied:Record<string,unknown>|null=current;
        if(input.decision!=="keep_local") {
          const candidate=input.decision==="manual_merge"?input.manualSnapshot:remote;
          if(!candidate || typeof candidate!=="object" || Array.isArray(candidate) || candidate.id!==event.entity_id) {
            throw new Error("Informe um cadastro mesclado válido com o mesmo identificador.");
          }
          const columns=db.prepare(`PRAGMA table_info(${table})`).all() as Array<{name:string}>;
          const names=columns.map(column=>column.name).sort();
          const candidateNames=Object.keys(candidate).sort();
          if(names.length!==candidateNames.length || names.some((name,index)=>name!==candidateNames[index])) {
            throw new Error("O cadastro recebido está incompleto ou contém campos não suportados.");
          }
          for(const column of columns) {
            const value=candidate[column.name];
            if(value===undefined || (value!==null && !["string","number"].includes(typeof value))) {
              throw new Error("O cadastro contém campo com tipo inválido.");
            }
            if(typeof value==="number" && !Number.isFinite(value)) throw new Error("O cadastro contém número inválido.");
          }
          if(current) {
            const assignments=columns.filter(column=>column.name!=="id").map(column=>`${column.name}=?`).join(",");
            const updateValues=columns.filter(column=>column.name!=="id").map(column=>candidate[column.name]);
            db.prepare(`UPDATE ${table} SET ${assignments} WHERE id=?`).run(...updateValues,event.entity_id);
          } else {
            db.prepare(`INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(()=>"?").join(",")})`).run(...names.map(name=>candidate[name]));
          }
          applied=(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(event.entity_id) as Record<string,unknown>)??null;
        }
        const appliedJson=applied?JSON.stringify(applied):null;
        db.prepare(`INSERT INTO sync_conflict_decisions
          (id,server_event_id,company_id,branch_id,entity_type,entity_id,decision,before_snapshot_json,
           remote_snapshot_json,applied_snapshot_json,actor_id,actor_name)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(),event.server_event_id,context.company_id,context.branch_id,
            event.entity_type,event.entity_id,input.decision,currentJson,analysis.remote_snapshot_json,appliedJson,actor?.id??null,actor?.name??"Operador");
        db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
          .run(randomUUID(),event.entity_type,event.entity_id,"sync.conflict."+input.decision,
            JSON.stringify({serverEventId:event.server_event_id,companyId:context.company_id,branchId:context.branch_id,
              actor:actor?{id:actor.id,name:actor.name}:null,before:currentJson,remote:analysis.remote_snapshot_json,applied:appliedJson}));
        return {success:true,decision:input.decision,appliedSnapshot:applied};
      });
      return tx();
    },
    getSyncOutboxStats: () => db.prepare(`SELECT
      SUM(CASE WHEN synced_at IS NULL THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN synced_at IS NOT NULL THEN 1 ELSE 0 END) AS synced
      FROM sync_outbox`).get(),
  };
}
