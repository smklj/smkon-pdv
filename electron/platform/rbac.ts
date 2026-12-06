import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

export type UserRole = "admin" | "manager" | "operator";

export interface OperatorSession {
  id: string;
  name: string;
  role: UserRole;
  unit_id?: string | null;
}

export interface CustomOperatorPermissions {
  operator_id: string;
  modules: Record<string, boolean>;
  max_discount_percent: number;
  max_cancel_amount: number;
  cancel_window_minutes: number;
  can_view_costs: boolean;
  can_view_profit: boolean;
  can_view_own_commissions: boolean;
  can_manage_products: boolean;
  can_edit_prices: boolean;
  can_adjust_stock: boolean;
  can_cancel_sales: boolean;
  can_create_purchases: boolean;
  can_manage_labels: boolean;
  can_print_labels: boolean;
  can_process_returns: boolean;
  unit_id: string | null;
}

export const DEFAULT_CUSTOM_PERMS: Record<UserRole, Omit<CustomOperatorPermissions, "operator_id">> = {
  operator: {
    modules: {
      pos: true,
      products: true,
      labels: true,
      customers: true,
      sales: true,
      tasks: true,
      inventory_mobile: true,
      catalog: true
    },
    max_discount_percent: 5,
    max_cancel_amount: 100,
    cancel_window_minutes: 30,
    can_view_costs: false,
    can_view_profit: false,
    can_view_own_commissions: true,
    can_manage_products: true,
    can_edit_prices: false,
    can_adjust_stock: false,
    can_cancel_sales: false,
    can_create_purchases: false,
    can_manage_labels: false,
    can_print_labels: true,
    can_process_returns: true,
    unit_id: null
  },
  manager: {
    modules: {
      pos: true,
      products: true,
      labels: true,
      customers: true,
      sales: true,
      stock: true,
      purchases: true,
      suppliers: true,
      reports: true,
      intelligence: true,
      autopilot: true,
      tasks: true,
      returns: true,
      commissions: true,
      inventory_mobile: true,
      catalog: true,
      pricing: true,
      audit: true
    },
    max_discount_percent: 25,
    max_cancel_amount: 2500,
    cancel_window_minutes: 1440,
    can_view_costs: true,
    can_view_profit: true,
    can_view_own_commissions: true,
    can_manage_products: true,
    can_edit_prices: true,
    can_adjust_stock: true,
    can_cancel_sales: true,
    can_create_purchases: true,
    can_manage_labels: true,
    can_print_labels: true,
    can_process_returns: true,
    unit_id: null
  },
  admin: {
    modules: {
      pos: true,
      products: true,
      labels: true,
      customers: true,
      sales: true,
      stock: true,
      purchases: true,
      suppliers: true,
      finance: true,
      reports: true,
      intelligence: true,
      autopilot: true,
      tasks: true,
      returns: true,
      commissions: true,
      inventory_mobile: true,
      catalog: true,
      pricing: true,
      audit: true,
      units: true,
      operators: true,
      settings: true
    },
    max_discount_percent: 100,
    max_cancel_amount: 9999999,
    cancel_window_minutes: 525600,
    can_view_costs: true,
    can_view_profit: true,
    can_view_own_commissions: true,
    can_manage_products: true,
    can_edit_prices: true,
    can_adjust_stock: true,
    can_cancel_sales: true,
    can_create_purchases: true,
    can_manage_labels: true,
    can_print_labels: true,
    can_process_returns: true,
    unit_id: null
  }
};

export function migrateOperatorsForThreeRoles(db: Database.Database) {
  // Check if operators table still has old CHECK(role IN ('admin','operator'))
  const tableRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='operators'")
    .get() as { sql?: string } | undefined;
  if (tableRow?.sql && !tableRow.sql.includes("'manager'")) {
    db.pragma("foreign_keys = OFF");
    const tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE operators_v2 (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          pin_hash TEXT NOT NULL,
          pin_salt TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin','manager','operator')),
          active INTEGER NOT NULL DEFAULT 1,
          unit_id TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO operators_v2 (id, name, pin_hash, pin_salt, role, active, created_at, updated_at)
        SELECT id, name, pin_hash, pin_salt, role, active, created_at, updated_at FROM operators;
        DROP TABLE operators;
        ALTER TABLE operators_v2 RENAME TO operators;
      `);
    });
    tx();
    db.pragma("foreign_keys = ON");
  } else {
    const cols = db.prepare("PRAGMA table_info(operators)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "unit_id")) {
      db.exec("ALTER TABLE operators ADD COLUMN unit_id TEXT");
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS operator_permissions_custom (
      operator_id TEXT PRIMARY KEY REFERENCES operators(id) ON DELETE CASCADE,
      permissions_json TEXT NOT NULL DEFAULT '{}',
      max_discount_percent REAL NOT NULL DEFAULT 5,
      max_cancel_amount REAL NOT NULL DEFAULT 100,
      cancel_window_minutes INTEGER NOT NULL DEFAULT 30,
      can_view_costs INTEGER NOT NULL DEFAULT 0,
      can_view_profit INTEGER NOT NULL DEFAULT 0,
      can_view_own_commissions INTEGER NOT NULL DEFAULT 1,
      can_manage_products INTEGER NOT NULL DEFAULT 1,
      can_edit_prices INTEGER NOT NULL DEFAULT 0,
      can_adjust_stock INTEGER NOT NULL DEFAULT 0,
      can_cancel_sales INTEGER NOT NULL DEFAULT 0,
      can_create_purchases INTEGER NOT NULL DEFAULT 0,
      can_manage_labels INTEGER NOT NULL DEFAULT 0,
      can_print_labels INTEGER NOT NULL DEFAULT 1,
      can_process_returns INTEGER NOT NULL DEFAULT 1,
      unit_id TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      approved_by TEXT,
      approved_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_approvals_status ON approval_requests(status, created_at DESC);
  `);
}

export function getOperatorEffectivePermissions(db: Database.Database, operator: OperatorSession): CustomOperatorPermissions {
  const base = DEFAULT_CUSTOM_PERMS[operator.role] || DEFAULT_CUSTOM_PERMS.operator;
  const row = db.prepare("SELECT * FROM operator_permissions_custom WHERE operator_id=?").get(operator.id) as any;
  if (!row) {
    return { operator_id: operator.id, ...base, unit_id: operator.unit_id ?? null };
  }
  let parsedModules = base.modules;
  try {
    const customMods = JSON.parse(row.permissions_json || "{}");
    if (customMods && typeof customMods === "object") {
      parsedModules = { ...base.modules, ...customMods };
    }
  } catch {
    // ignore
  }
  return {
    operator_id: operator.id,
    modules: parsedModules,
    max_discount_percent: Number(row.max_discount_percent ?? base.max_discount_percent),
    max_cancel_amount: Number(row.max_cancel_amount ?? base.max_cancel_amount),
    cancel_window_minutes: Number(row.cancel_window_minutes ?? base.cancel_window_minutes),
    can_view_costs: Boolean(row.can_view_costs),
    can_view_profit: Boolean(row.can_view_profit),
    can_view_own_commissions: Boolean(row.can_view_own_commissions),
    can_manage_products: Boolean(row.can_manage_products),
    can_edit_prices: Boolean(row.can_edit_prices),
    can_adjust_stock: Boolean(row.can_adjust_stock),
    can_cancel_sales: Boolean(row.can_cancel_sales),
    can_create_purchases: Boolean(row.can_create_purchases),
    can_manage_labels: Boolean(row.can_manage_labels),
    can_print_labels: Boolean(row.can_print_labels),
    can_process_returns: Boolean(row.can_process_returns),
    unit_id: row.unit_id ?? operator.unit_id ?? null
  };
}

export function saveOperatorCustomPermissions(
  db: Database.Database,
  operatorId: string,
  input: Partial<CustomOperatorPermissions>,
  actor: OperatorSession
) {
  if (actor.role !== "admin") {
    throw new Error("Apenas administradores podem alterar permissões de usuários.");
  }
  const target = db.prepare("SELECT id, role FROM operators WHERE id=?").get(operatorId) as { id: string; role: UserRole } | undefined;
  if (!target) throw new Error("Usuário não encontrado.");
  const current = getOperatorEffectivePermissions(db, { id: target.id, name: "", role: target.role });
  const merged = { ...current, ...input, modules: { ...current.modules, ...(input.modules || {}) } };

  db.prepare(`
    INSERT INTO operator_permissions_custom (
      operator_id, permissions_json, max_discount_percent, max_cancel_amount, cancel_window_minutes,
      can_view_costs, can_view_profit, can_view_own_commissions, can_manage_products, can_edit_prices,
      can_adjust_stock, can_cancel_sales, can_create_purchases, can_manage_labels, can_print_labels,
      can_process_returns, unit_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(operator_id) DO UPDATE SET
      permissions_json=excluded.permissions_json,
      max_discount_percent=excluded.max_discount_percent,
      max_cancel_amount=excluded.max_cancel_amount,
      cancel_window_minutes=excluded.cancel_window_minutes,
      can_view_costs=excluded.can_view_costs,
      can_view_profit=excluded.can_view_profit,
      can_view_own_commissions=excluded.can_view_own_commissions,
      can_manage_products=excluded.can_manage_products,
      can_edit_prices=excluded.can_edit_prices,
      can_adjust_stock=excluded.can_adjust_stock,
      can_cancel_sales=excluded.can_cancel_sales,
      can_create_purchases=excluded.can_create_purchases,
      can_manage_labels=excluded.can_manage_labels,
      can_print_labels=excluded.can_print_labels,
      can_process_returns=excluded.can_process_returns,
      unit_id=excluded.unit_id,
      updated_at=CURRENT_TIMESTAMP
  `).run(
    operatorId,
    JSON.stringify(merged.modules),
    Math.max(0, Math.min(100, Number(merged.max_discount_percent))),
    Math.max(0, Number(merged.max_cancel_amount)),
    Math.max(0, Math.round(Number(merged.cancel_window_minutes))),
    merged.can_view_costs ? 1 : 0,
    merged.can_view_profit ? 1 : 0,
    merged.can_view_own_commissions ? 1 : 0,
    merged.can_manage_products ? 1 : 0,
    merged.can_edit_prices ? 1 : 0,
    merged.can_adjust_stock ? 1 : 0,
    merged.can_cancel_sales ? 1 : 0,
    merged.can_create_purchases ? 1 : 0,
    merged.can_manage_labels ? 1 : 0,
    merged.can_print_labels ? 1 : 0,
    merged.can_process_returns ? 1 : 0,
    merged.unit_id || null
  );

  db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
    .run(randomUUID(), "operator", operatorId, "permissions.updated", JSON.stringify({ by: actor.name, role: target.role }));

  return getOperatorEffectivePermissions(db, { id: target.id, name: "", role: target.role });
}

export function logAccessDenied(db: Database.Database, operator: OperatorSession | undefined, channel: string, reason: string) {
  try {
    db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
      .run(
        randomUUID(),
        "security",
        operator?.id || "anonymous",
        "access.denied",
        JSON.stringify({ operator: operator?.name, role: operator?.role, channel, reason })
      );
  } catch {
    // never crash on audit write
  }
}
