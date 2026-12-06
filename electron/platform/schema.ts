import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

export function ensurePlatformSchema(db: Database.Database) {
  // 1. Performance indexes for fast POS & large catalogs
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_products_active_name ON products(active, name);
    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
    CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
    CREATE INDEX IF NOT EXISTS idx_sales_status_created ON sales(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sales_operator ON sales(operator_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
    CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_prod_date ON stock_movements(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  `);

  // 2. Multi-unit & transfers
  db.exec(`
    CREATE TABLE IF NOT EXISTS store_units (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT,
      phone TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS unit_stock (
      id TEXT PRIMARY KEY,
      unit_id TEXT NOT NULL REFERENCES store_units(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      quantity REAL NOT NULL DEFAULT 0,
      location TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(unit_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id TEXT PRIMARY KEY,
      from_unit_id TEXT NOT NULL REFERENCES store_units(id),
      to_unit_id TEXT NOT NULL REFERENCES store_units(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      quantity REAL NOT NULL CHECK(quantity > 0),
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('pending','completed','cancelled')),
      notes TEXT,
      operator_id TEXT,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const unitCount = (db.prepare("SELECT COUNT(*) AS c FROM store_units").get() as { c: number }).c;
  if (unitCount === 0) {
    db.prepare("INSERT INTO store_units (id, code, name, active, is_default) VALUES ('unit-main', 'MATRIZ', 'Unidade Matriz', 1, 1)").run();
  }

  // 3. CRM & Loyalty
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_profiles (
      customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
      birthday TEXT,
      preferred_size TEXT,
      preferred_color TEXT,
      preferred_category TEXT,
      points_balance INTEGER NOT NULL DEFAULT 0,
      store_credit REAL NOT NULL DEFAULT 0,
      whatsapp_opt_in INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS loyalty_transactions (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('earn','redeem','adjust')),
      points INTEGER NOT NULL,
      reason TEXT NOT NULL,
      sale_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS crm_campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      segment TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      message_template TEXT NOT NULL,
      target_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','ready','sent')),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 4. Exchanges & Returns
  db.exec(`
    CREATE TABLE IF NOT EXISTS sale_returns (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL REFERENCES sales(id),
      sale_number INTEGER NOT NULL,
      customer_id TEXT,
      return_type TEXT NOT NULL CHECK(return_type IN ('exchange','refund','store_credit')),
      reason TEXT NOT NULL,
      total_amount REAL NOT NULL DEFAULT 0,
      difference_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('pending_approval','completed','cancelled')),
      operator_id TEXT,
      operator_name TEXT,
      approved_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sale_return_items (
      id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      quantity REAL NOT NULL CHECK(quantity > 0),
      unit_price REAL NOT NULL,
      condition_status TEXT NOT NULL DEFAULT 'good' CHECK(condition_status IN ('good','damaged'))
    );
  `);

  // 5. Purchase Orders & Conference
  db.exec(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      expected_date TEXT,
      total_estimated REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ordered' CHECK(status IN ('draft','ordered','partial','received','cancelled')),
      notes TEXT,
      operator_id TEXT,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      quantity_ordered REAL NOT NULL CHECK(quantity_ordered > 0),
      quantity_received REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      divergence_note TEXT
    );
  `);

  // 6. Commissions
  db.exec(`
    CREATE TABLE IF NOT EXISTS commission_rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      operator_id TEXT,
      category TEXT,
      product_id TEXT,
      rule_type TEXT NOT NULL DEFAULT 'percent' CHECK(rule_type IN ('percent','fixed')),
      rate REAL NOT NULL DEFAULT 0,
      goal_amount REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS commission_entries (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL REFERENCES sales(id),
      operator_id TEXT NOT NULL,
      operator_name TEXT NOT NULL,
      sale_total REAL NOT NULL,
      commission_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'earned' CHECK(status IN ('earned','cancelled','paid')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_commissions_op ON commission_entries(operator_id, status, created_at DESC);
  `);

  // 7. Operational Tasks
  db.exec(`
    CREATE TABLE IF NOT EXISTS operational_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','urgent')),
      category TEXT NOT NULL DEFAULT 'geral',
      assigned_to TEXT,
      assigned_to_name TEXT,
      unit_id TEXT,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','completed','cancelled')),
      source_type TEXT,
      source_id TEXT,
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON operational_tasks(status, assigned_to);
  `);

  // 8. Mobile/Barcode Inventory Counts
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_counts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'partial' CHECK(scope IN ('full','partial','category')),
      category TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','pending_approval','applied','cancelled')),
      operator_id TEXT,
      operator_name TEXT,
      approved_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      applied_at TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_count_items (
      id TEXT PRIMARY KEY,
      count_id TEXT NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      size TEXT,
      color TEXT,
      expected_qty REAL NOT NULL,
      counted_qty REAL NOT NULL,
      difference REAL NOT NULL,
      UNIQUE(count_id, product_id)
    );
  `);

  // 9. Product Media / Digital Catalog
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_media (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      data_url TEXT NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0,
      catalog_visible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 10. System Runtime & Performance Settings
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_runtime_settings (
      id TEXT PRIMARY KEY,
      performance_profile TEXT NOT NULL DEFAULT 'auto' CHECK(performance_profile IN ('auto','economic','balanced','full')),
      min_margin_percent REAL NOT NULL DEFAULT 15,
      default_card_fee_percent REAL NOT NULL DEFAULT 3.5,
      default_tax_percent REAL NOT NULL DEFAULT 6.0,
      loyalty_points_per_brl REAL NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  db.prepare("INSERT OR IGNORE INTO system_runtime_settings (id) VALUES ('default')").run();
}
