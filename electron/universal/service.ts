import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { SEGMENT_PRESETS, type BusinessSegment, type UniversalFeatureFlags } from "./schema";
import { parseNfeXml } from "./nfeXmlParser";

type OperatorRef = { id: string; name: string; role: string };

const toCents = (v: number) => Math.round(Number(v || 0) * 100);
const fromCents = (c: number) => Math.round(c) / 100;

/** Data local no formato YYYY-MM-DD (evita virada de dia por UTC em fusos como UTC-3). */
function localDateIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type StoredServiceItem = { productId?: string; name: string; quantity: number; unitPrice: number };

function parseStoredServiceItems(json: string | null | undefined): StoredServiceItem[] {
  try {
    const parsed = JSON.parse(json || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it) => it && typeof it === "object")
      .map((it: any) => ({
        productId: typeof it.productId === "string" ? it.productId : undefined,
        name: String(it.name || "Item").trim(),
        quantity: Math.max(0, Number(it.quantity) || 0),
        unitPrice: Math.max(0, Number(it.unitPrice) || 0)
      }))
      .filter((it) => it.name && it.quantity > 0);
  } catch {
    return [];
  }
}

function extractNfeAccessKey(xml: string): string {
  const infMatch = /<(?:[\w.-]+:)?infNFe\b[^>]*\bId\s*=\s*["']([^"']+)["']/i.exec(xml);
  if (infMatch) {
    const digits = infMatch[1].replace(/\D/g, "");
    if (digits.length === 44) return digits;
  }
  const chMatch = /<(?:[\w.-]+:)?chNFe\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?chNFe>/i.exec(xml);
  if (chMatch) {
    const digits = chMatch[1].replace(/\D/g, "");
    if (digits.length === 44) return digits;
  }
  return "";
}

function firstXmlTagText(block: string, tag: string): string {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}>`, "i");
  const match = re.exec(block);
  return match ? match[1].trim() : "";
}

function extractNfeInstallments(xml: string, fallbackDate: string, total: number) {
  const found: Array<{ number: number; dueDate: string; amount: number }> = [];
  const dupRe = /<(?:[\w.-]+:)?dup\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?dup>/gi;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = dupRe.exec(xml))) {
    index++;
    const block = match[1] || "";
    const rawNumber = parseInt(firstXmlTagText(block, "nDup").replace(/\D/g, ""), 10);
    const rawDue = firstXmlTagText(block, "dVenc");
    const rawAmount = firstXmlTagText(block, "vDup").replace(",", ".");
    const amount = Math.round((Number(rawAmount) || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) continue;
    found.push({
      number: Number.isFinite(rawNumber) && rawNumber > 0 ? rawNumber : index,
      dueDate: /^\d{4}-\d{2}-\d{2}/.test(rawDue) ? rawDue.slice(0, 10) : fallbackDate,
      amount
    });
  }
  if (!found.length) {
    return [{ number: 1, dueDate: fallbackDate, amount: Math.max(0, Math.round(total * 100) / 100) }];
  }
  const used = new Set<number>();
  return found.map((inst, idx) => {
    let number = inst.number;
    if (!Number.isInteger(number) || number <= 0 || used.has(number)) {
      number = idx + 1;
      while (used.has(number)) number++;
    }
    used.add(number);
    return { ...inst, number };
  });
}

function detectCsvSeparator(text: string): string {
  let inQuotes = false;
  let semicolons = 0;
  let commas = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') { i++; continue; }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === "\n" || ch === "\r") {
      if (semicolons > 0 || commas > 0) break;
      continue;
    }
    if (ch === ";") semicolons++;
    else if (ch === ",") commas++;
  }
  return semicolons > 0 && semicolons >= commas ? ";" : ",";
}

function parseCsvRows(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  return rows;
}

export function createUniversalService(db: Database.Database) {
  // Coluna aditiva para bloquear reimportação da mesma NF-e (chave de acesso ou CNPJ/série/número).
  const purchaseColumns = db.prepare("PRAGMA table_info(purchases)").all() as Array<{ name: string }>;
  if (purchaseColumns.length && !purchaseColumns.some((c) => c.name === "nfe_access_key")) {
    db.exec("ALTER TABLE purchases ADD COLUMN nfe_access_key TEXT");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_purchases_nfe_access_key ON purchases(nfe_access_key)");

  function audit(entityType: string, entityId: string, action: string, details: unknown) {
    db.prepare("INSERT INTO audit_logs (id, entity_type, entity_id, action, details) VALUES (?, ?, ?, ?, ?)")
      .run(randomUUID(), entityType, entityId, action, JSON.stringify(details));
  }

  return {
    // 1. Perfil de negócio / Feature Flags Universais
    getBusinessProfile(): UniversalFeatureFlags {
      const row = db.prepare("SELECT segment, flags_json FROM business_profile WHERE id='default'").get() as { segment: BusinessSegment; flags_json: string } | undefined;
      if (!row) return { ...SEGMENT_PRESETS.all };
      try {
        const parsed = JSON.parse(row.flags_json) as Partial<UniversalFeatureFlags>;
        const base = SEGMENT_PRESETS[row.segment] || SEGMENT_PRESETS.all;
        return { ...base, ...parsed, segment: row.segment || base.segment };
      } catch {
        return { ...SEGMENT_PRESETS.all };
      }
    },

    saveBusinessProfile(input: Partial<UniversalFeatureFlags>, operator?: OperatorRef): UniversalFeatureFlags {
      const current = this.getBusinessProfile();
      const seg = (input.segment && input.segment in SEGMENT_PRESETS ? input.segment : current.segment) as BusinessSegment;
      const merged: UniversalFeatureFlags = {
        ...current,
        ...input,
        segment: seg,
        tableServiceFeePercent: Math.max(0, Math.min(25, Number(input.tableServiceFeePercent ?? current.tableServiceFeePercent) || 0))
      };
      db.prepare("INSERT OR REPLACE INTO business_profile (id, segment, flags_json, updated_at) VALUES ('default', ?, ?, CURRENT_TIMESTAMP)")
        .run(merged.segment, JSON.stringify(merged));
      audit("business_profile", "default", "profile.updated", { segment: merged.segment, operator: operator?.name });
      return merged;
    },

    applySegmentPreset(segment: BusinessSegment, operator?: OperatorRef): UniversalFeatureFlags {
      const preset = SEGMENT_PRESETS[segment] || SEGMENT_PRESETS.all;
      db.prepare("INSERT OR REPLACE INTO business_profile (id, segment, flags_json, updated_at) VALUES ('default', ?, ?, CURRENT_TIMESTAMP)")
        .run(preset.segment, JSON.stringify(preset));
      audit("business_profile", "default", "profile.preset_applied", { segment: preset.segment, operator: operator?.name });
      return { ...preset };
    },

    // 2. Kits / Combos
    getKitComponents(kitProductId: string) {
      return db.prepare(`
        SELECT k.*, p.name AS component_name, p.sku AS component_sku, p.stock AS component_stock, p.price AS component_price
        FROM product_kit_items k
        JOIN products p ON p.id = k.component_product_id
        WHERE k.kit_product_id = ?
      `).all(kitProductId);
    },

    saveKitComponents(kitProductId: string, items: Array<{ componentProductId: string; quantity: number }>) {
      const tx = db.transaction(() => {
        db.prepare("DELETE FROM product_kit_items WHERE kit_product_id=?").run(kitProductId);
        const ins = db.prepare("INSERT INTO product_kit_items (id, kit_product_id, component_product_id, quantity) VALUES (?, ?, ?, ?)");
        for (const item of items) {
          if (!item.componentProductId || item.componentProductId === kitProductId) continue;
          const qty = Math.round(Number(item.quantity) * 1000) / 1000;
          if (!Number.isFinite(qty) || qty <= 0) continue;
          ins.run(randomUUID(), kitProductId, item.componentProductId, qty);
        }
      });
      tx();
      return this.getKitComponents(kitProductId);
    },

    // 3. Alertas de Validade / Lote
    listExpiringProducts(withinDays = 30) {
      const iso = localDateIso(Math.max(1, withinDays));
      return db.prepare(`
        SELECT id, name, sku, category, stock, lot_number, expiration_date, price
        FROM products
        WHERE active=1 AND expiration_date IS NOT NULL AND trim(expiration_date) <> '' AND expiration_date <= ?
        ORDER BY expiration_date ASC
      `).all(iso);
    },

    // 4. Contas a Receber / Fiado / Crediário
    listReceivables(status?: string) {
      const filtered = Boolean(status && status !== "all");
      const where = filtered ? "WHERE r.status = ?" : "";
      // Carteira completa (sem filtro) não pode ser truncada: os KPIs somam todos os títulos.
      const limit = filtered ? "LIMIT 400" : "";
      const stmt = db.prepare(`
        SELECT r.*,
          ROUND(MAX(0, r.total_amount - r.paid_amount), 2) AS balance,
          c.phone AS customer_phone, c.credit_limit
        FROM customer_receivables r
        LEFT JOIN customers c ON c.id = r.customer_id
        ${where}
        ORDER BY CASE r.status WHEN 'open' THEN 1 WHEN 'partial' THEN 2 ELSE 3 END, r.due_date ASC
        ${limit}
      `);
      return filtered ? stmt.all(status) : stmt.all();
    },

    createReceivable(input: {
      customerId: string;
      description: string;
      dueDate: string;
      totalAmount: number;
      saleId?: string;
      saleNumber?: number;
    }, operator?: OperatorRef) {
      const cust = db.prepare("SELECT id, name, credit_limit FROM customers WHERE id=?").get(input.customerId) as { id: string; name: string; credit_limit: number } | undefined;
      if (!cust) throw new Error("Cliente não encontrado para crediário.");
      const totalCents = toCents(input.totalAmount);
      if (totalCents <= 0) throw new Error("Valor do crediário deve ser maior que zero.");

      if (cust.credit_limit > 0) {
        const openRow = db.prepare("SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS open_bal FROM customer_receivables WHERE customer_id=? AND status IN ('open','partial')").get(cust.id) as { open_bal: number };
        const openCents = toCents(openRow.open_bal);
        const limitCents = toCents(cust.credit_limit);
        if (openCents + totalCents > limitCents) {
          throw new Error(`Limite de crédito excedido para ${cust.name}. Em aberto: R$ ${fromCents(openCents).toFixed(2)} · Limite: R$ ${cust.credit_limit.toFixed(2)}.`);
        }
      }

      const id = randomUUID();
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : localDateIso(30);
      db.prepare(`
        INSERT INTO customer_receivables (id, customer_id, customer_name, sale_id, sale_number, description, due_date, total_amount, paid_amount, status, operator_id, operator_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?, ?)
      `).run(id, cust.id, cust.name, input.saleId || null, input.saleNumber ?? null, input.description.trim().slice(0, 180) || "Crediário", dueDate, fromCents(totalCents), operator?.id || null, operator?.name || null);
      audit("receivable", id, "receivable.created", { customerId: cust.id, total: fromCents(totalCents), dueDate, operator: operator?.name });
      return db.prepare("SELECT *, ROUND(MAX(0, total_amount - paid_amount), 2) AS balance FROM customer_receivables WHERE id=?").get(id);
    },

    receivePayment(input: { receivableId: string; amount: number; method: string; paymentDate?: string; notes?: string }, operator?: OperatorRef) {
      const amountCents = toCents(input.amount);
      if (amountCents <= 0) throw new Error("Informe um valor de recebimento maior que zero.");
      const tx = db.transaction(() => {
        const rec = db.prepare("SELECT * FROM customer_receivables WHERE id=?").get(input.receivableId) as any;
        if (!rec) throw new Error("Título a receber não encontrado.");
        if (rec.status === "paid" || rec.status === "cancelled") throw new Error("Este título já está quitado ou cancelado.");
        const remainingCents = Math.max(0, toCents(rec.total_amount) - toCents(rec.paid_amount));
        if (amountCents > remainingCents + 1) throw new Error(`Valor maior que o saldo devedor (R$ ${fromCents(remainingCents).toFixed(2)}).`);

        const newPaidCents = Math.min(toCents(rec.total_amount), toCents(rec.paid_amount) + amountCents);
        const newBalanceCents = Math.max(0, toCents(rec.total_amount) - newPaidCents);
        const newStatus = newBalanceCents === 0 ? "paid" : "partial";
        const payDate = input.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate) ? input.paymentDate : localDateIso();

        db.prepare("INSERT INTO receivable_payments (id, receivable_id, amount, method, payment_date, notes, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(randomUUID(), rec.id, fromCents(amountCents), input.method || "PIX", payDate, input.notes?.trim().slice(0, 180) || null, operator?.id || null, operator?.name || null);
        db.prepare("UPDATE customer_receivables SET paid_amount=?, status=? WHERE id=?").run(fromCents(newPaidCents), newStatus, rec.id);
        audit("receivable", rec.id, "receivable.payment", { amount: fromCents(amountCents), method: input.method, status: newStatus, operator: operator?.name });
        return { paidAmount: fromCents(newPaidCents), balance: fromCents(newBalanceCents), status: newStatus };
      });
      return tx();
    },

    listReceivablePayments(receivableId: string) {
      return db.prepare("SELECT * FROM receivable_payments WHERE receivable_id=? ORDER BY datetime(created_at) DESC").all(receivableId);
    },

    // 5. Orçamentos / Pré-Vendas
    listQuotes() {
      return db.prepare("SELECT * FROM quotes ORDER BY number DESC LIMIT 300").all();
    },

    saveQuote(input: {
      id?: string;
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      items: Array<{ productId: string; productName: string; sku: string; quantity: number; unitPrice: number; discountAmount?: number }>;
      discountAmount?: number;
      validUntil?: string;
      notes?: string;
    }, operator?: OperatorRef) {
      if (!input.items?.length) throw new Error("Adicione pelo menos um item ao orçamento.");
      const subtotalCents = input.items.reduce((sum, it) => {
        const gross = Math.round(toCents(it.unitPrice) * Number(it.quantity || 1));
        const disc = Math.min(gross, Math.max(0, toCents(it.discountAmount || 0)));
        return sum + Math.max(0, gross - disc);
      }, 0);
      const discCents = Math.min(subtotalCents, Math.max(0, toCents(input.discountAmount || 0)));
      const totalCents = Math.max(0, subtotalCents - discCents);
      const validUntil = input.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(input.validUntil)
        ? input.validUntil
        : localDateIso(7);

      if (input.id) {
        db.prepare(`
          UPDATE quotes SET customer_id=?, customer_name=?, customer_phone=?, items_json=?, subtotal=?, discount_amount=?, total=?, valid_until=?, notes=?
          WHERE id=?
        `).run(input.customerId || null, input.customerName?.trim() || "Cliente avulso", input.customerPhone?.trim() || null, JSON.stringify(input.items), fromCents(subtotalCents), fromCents(discCents), fromCents(totalCents), validUntil, input.notes?.trim() || null, input.id);
        return db.prepare("SELECT * FROM quotes WHERE id=?").get(input.id);
      }

      const id = randomUUID();
      const number = (db.prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM quotes").get() as { n: number }).n;
      db.prepare(`
        INSERT INTO quotes (id, number, customer_id, customer_name, customer_phone, items_json, subtotal, discount_amount, total, valid_until, status, notes, operator_id, operator_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
      `).run(id, number, input.customerId || null, input.customerName?.trim() || "Cliente avulso", input.customerPhone?.trim() || null, JSON.stringify(input.items), fromCents(subtotalCents), fromCents(discCents), fromCents(totalCents), validUntil, input.notes?.trim() || null, operator?.id || null, operator?.name || null);
      audit("quote", id, "quote.created", { number, total: fromCents(totalCents), operator: operator?.name });
      return db.prepare("SELECT * FROM quotes WHERE id=?").get(id);
    },

    updateQuoteStatus(id: string, status: "open" | "approved" | "converted" | "expired" | "cancelled", convertedSaleId?: string) {
      db.prepare("UPDATE quotes SET status=?, converted_sale_id=COALESCE(?, converted_sale_id) WHERE id=?").run(status, convertedSaleId || null, id);
      return db.prepare("SELECT * FROM quotes WHERE id=?").get(id);
    },

    // 6. Mesas & Comandas (Food / Bar / Restaurante)
    listTables() {
      const tables = db.prepare("SELECT * FROM pos_tables ORDER BY number ASC").all() as any[];
      const allItems = db.prepare("SELECT * FROM table_order_items ORDER BY datetime(created_at) ASC").all() as any[];
      const itemsByTable = new Map<string, any[]>();
      for (const it of allItems) {
        const list = itemsByTable.get(it.table_id) || [];
        list.push(it);
        itemsByTable.set(it.table_id, list);
      }
      return tables.map((t) => {
        const items = itemsByTable.get(t.id) || [];
        const subtotalCents = items.reduce((s, it) => s + Math.round(toCents(it.unit_price) * Number(it.quantity)), 0);
        return { ...t, items, subtotal: fromCents(subtotalCents) };
      });
    },

    saveTable(input: { number: number; label: string; capacity?: number }) {
      const num = Math.max(1, Math.floor(Number(input.number) || 1));
      const id = `table-${num}`;
      db.prepare("INSERT OR REPLACE INTO pos_tables (id, number, label, capacity, status) VALUES (?, ?, ?, ?, COALESCE((SELECT status FROM pos_tables WHERE id=?), 'free'))")
        .run(id, num, input.label.trim() || `Mesa ${String(num).padStart(2, "0")}`, Math.max(1, Number(input.capacity || 4)), id);
      return this.listTables();
    },

    openTable(tableId: string, customerName?: string, waiterName?: string) {
      db.prepare("UPDATE pos_tables SET status='occupied', customer_name=?, waiter_name=?, opened_at=COALESCE(opened_at, CURRENT_TIMESTAMP) WHERE id=?")
        .run(customerName?.trim() || null, waiterName?.trim() || null, tableId);
      return this.listTables();
    },

    addTableItem(input: { tableId: string; productId: string; quantity: number; notes?: string }) {
      const prod = db.prepare("SELECT id, name, price FROM products WHERE id=? AND active=1").get(input.productId) as { id: string; name: string; price: number } | undefined;
      if (!prod) throw new Error("Produto não encontrado.");
      const qty = Math.round(Number(input.quantity || 1) * 1000) / 1000;
      if (qty <= 0) throw new Error("Quantidade inválida.");
      const tx = db.transaction(() => {
        db.prepare("UPDATE pos_tables SET status='occupied', opened_at=COALESCE(opened_at, CURRENT_TIMESTAMP) WHERE id=?").run(input.tableId);
        db.prepare("INSERT INTO table_order_items (id, table_id, product_id, product_name, unit_price, quantity, notes, kitchen_status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')")
          .run(randomUUID(), input.tableId, prod.id, prod.name, prod.price, qty, input.notes?.trim().slice(0, 160) || null);
      });
      tx();
      return this.listTables();
    },

    updateTableItemStatus(itemId: string, kitchenStatus: "pending" | "preparing" | "ready" | "served") {
      db.prepare("UPDATE table_order_items SET kitchen_status=? WHERE id=?").run(kitchenStatus, itemId);
      return this.listTables();
    },

    removeTableItem(itemId: string) {
      db.prepare("DELETE FROM table_order_items WHERE id=?").run(itemId);
      return this.listTables();
    },

    setTableStatus(tableId: string, status: "free" | "occupied" | "bill_requested") {
      if (status === "free") {
        const tx = db.transaction(() => {
          db.prepare("DELETE FROM table_order_items WHERE table_id=?").run(tableId);
          db.prepare("UPDATE pos_tables SET status='free', customer_name=NULL, waiter_name=NULL, opened_at=NULL, notes=NULL WHERE id=?").run(tableId);
        });
        tx();
      } else {
        db.prepare("UPDATE pos_tables SET status=? WHERE id=?").run(status, tableId);
      }
      return this.listTables();
    },

    // 7. Ordens de Serviço (Assistência Técnica / Oficina / Salão / Pet)
    listServiceOrders(status?: string) {
      if (status && status !== "all") {
        return db.prepare("SELECT * FROM service_orders WHERE status=? ORDER BY number DESC LIMIT 300").all(status);
      }
      return db.prepare("SELECT * FROM service_orders ORDER BY number DESC LIMIT 300").all();
    },

    saveServiceOrder(input: {
      id?: string;
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      deviceLabel?: string;
      serialImei?: string;
      reportedIssue?: string;
      technicalNotes?: string;
      items?: Array<{ productId?: string; name: string; quantity: number; unitPrice: number }>;
      laborAmount?: number;
      discountAmount?: number;
      warrantyDays?: number;
      status?: "open" | "in_progress" | "waiting_parts" | "ready" | "delivered" | "cancelled";
      technicianName?: string;
    }, operator?: OperatorRef) {
      const existing = input.id
        ? db.prepare("SELECT * FROM service_orders WHERE id=?").get(input.id) as any
        : null;
      if (input.id && !existing) throw new Error("Ordem de serviço não encontrada.");

      const customerName = String(input.customerName ?? existing?.customer_name ?? "").trim();
      const deviceLabel = String(input.deviceLabel ?? existing?.device_label ?? "").trim();
      const reportedIssue = String(input.reportedIssue ?? existing?.reported_issue ?? "").trim();
      if (!customerName || !deviceLabel || !reportedIssue) {
        throw new Error("Informe cliente, equipamento/serviço e defeito/solicitação.");
      }

      // Atualizações parciais (ex.: conclusão após faturar no PDV) preservam itens/valores existentes.
      const items: StoredServiceItem[] = Array.isArray(input.items)
        ? input.items
            .filter((it) => it && String(it.name || "").trim() && Number(it.quantity) > 0)
            .map((it) => ({
              productId: typeof it.productId === "string" && it.productId ? it.productId : undefined,
              name: String(it.name).trim(),
              quantity: Number(it.quantity),
              unitPrice: Math.max(0, Number(it.unitPrice) || 0)
            }))
        : existing
          ? parseStoredServiceItems(existing.items_json)
          : [];

      const partsCents = items.reduce((s, it) => s + Math.round(toCents(it.unitPrice) * Number(it.quantity || 1)), 0);
      const laborCents = Math.max(0, toCents(input.laborAmount !== undefined ? input.laborAmount : existing?.labor_amount || 0));
      const discInput = input.discountAmount !== undefined ? input.discountAmount : existing?.discount_amount || 0;
      const discCents = Math.min(partsCents + laborCents, Math.max(0, toCents(discInput)));
      const totalCents = Math.max(0, partsCents + laborCents - discCents);

      const customerId = input.customerId !== undefined ? input.customerId || null : existing?.customer_id || null;
      const customerPhone = input.customerPhone !== undefined ? input.customerPhone?.trim() || null : existing?.customer_phone || null;
      const serialImei = input.serialImei !== undefined ? input.serialImei?.trim() || null : existing?.serial_imei || null;
      const technicalNotes = input.technicalNotes !== undefined ? input.technicalNotes?.trim() || null : existing?.technical_notes || null;
      const warrantyDays = Math.max(0, Number(input.warrantyDays !== undefined ? input.warrantyDays : existing?.warranty_days ?? 90) || 0);
      const status = input.status || existing?.status || "open";
      const technicianName = input.technicianName !== undefined
        ? input.technicianName?.trim() || operator?.name || null
        : existing?.technician_name || operator?.name || null;

      if (existing) {
        db.prepare(`
          UPDATE service_orders
          SET customer_id=?, customer_name=?, customer_phone=?, device_label=?, serial_imei=?, reported_issue=?, technical_notes=?,
              items_json=?, labor_amount=?, parts_amount=?, discount_amount=?, total_amount=?, warranty_days=?, status=?, technician_name=?, updated_at=CURRENT_TIMESTAMP
          WHERE id=?
        `).run(
          customerId, customerName, customerPhone, deviceLabel, serialImei, reportedIssue,
          technicalNotes, JSON.stringify(items), fromCents(laborCents),
          fromCents(partsCents), fromCents(discCents), fromCents(totalCents),
          warrantyDays, status, technicianName, input.id
        );
        if (input.status && input.status !== existing.status) {
          audit("service_order", input.id!, "os.status_changed", {
            from: existing.status,
            to: status,
            operator: operator?.name || null
          });
        }
        return db.prepare("SELECT * FROM service_orders WHERE id=?").get(input.id);
      }

      const id = randomUUID();
      const number = (db.prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM service_orders").get() as { n: number }).n;
      db.prepare(`
        INSERT INTO service_orders (
          id, number, customer_id, customer_name, customer_phone, device_label, serial_imei, reported_issue, technical_notes,
          items_json, labor_amount, parts_amount, discount_amount, total_amount, warranty_days, status, technician_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, number, customerId, customerName, customerPhone,
        deviceLabel, serialImei, reportedIssue,
        technicalNotes, JSON.stringify(items), fromCents(laborCents),
        fromCents(partsCents), fromCents(discCents), fromCents(totalCents),
        warrantyDays, status, technicianName
      );
      audit("service_order", id, "os.created", { number, device: deviceLabel, total: fromCents(totalCents), operator: operator?.name });
      return db.prepare("SELECT * FROM service_orders WHERE id=?").get(id);
    },

    // 8. Despesas Operacionais, Taxas de Cartão & DRE Real
    listExpenses(fromDate?: string, toDate?: string) {
      if (fromDate && toDate) {
        return db.prepare("SELECT * FROM operating_expenses WHERE expense_date BETWEEN ? AND ? ORDER BY expense_date DESC").all(fromDate, toDate);
      }
      return db.prepare("SELECT * FROM operating_expenses ORDER BY expense_date DESC LIMIT 200").all();
    },

    saveExpense(input: { id?: string; category: string; description: string; amount: number; expenseDate: string; paymentMethod?: string }, operator?: OperatorRef) {
      const amountCents = toCents(input.amount);
      if (amountCents <= 0 || !input.description?.trim()) throw new Error("Informe descrição e valor maior que zero.");
      const dt = /^\d{4}-\d{2}-\d{2}$/.test(input.expenseDate) ? input.expenseDate : localDateIso();
      const category = input.category?.trim() || "Geral";
      const description = input.description.trim().slice(0, 180);
      const paymentMethod = input.paymentMethod || "PIX";
      if (input.id) {
        const existing = db.prepare("SELECT id FROM operating_expenses WHERE id=?").get(input.id);
        if (!existing) throw new Error("Despesa não encontrada para edição.");
        db.prepare("UPDATE operating_expenses SET category=?, description=?, amount=?, expense_date=?, payment_method=? WHERE id=?")
          .run(category, description, fromCents(amountCents), dt, paymentMethod, input.id);
        audit("expense", input.id, "expense.updated", { category, amount: fromCents(amountCents), operator: operator?.name });
        return db.prepare("SELECT * FROM operating_expenses WHERE id=?").get(input.id);
      }
      const id = randomUUID();
      db.prepare("INSERT INTO operating_expenses (id, category, description, amount, expense_date, payment_method, operator_name) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, category, description, fromCents(amountCents), dt, paymentMethod, operator?.name || null);
      audit("expense", id, "expense.created", { category, amount: fromCents(amountCents), operator: operator?.name });
      return db.prepare("SELECT * FROM operating_expenses WHERE id=?").get(id);
    },

    deleteExpense(id: string) {
      db.prepare("DELETE FROM operating_expenses WHERE id=?").run(id);
      return { success: true };
    },

    listCardFeeRates() {
      return db.prepare("SELECT * FROM card_fee_rates ORDER BY method ASC").all() as Array<{ id: string; method: string; fee_percent: number }>;
    },

    saveCardFeeRates(rates: Array<{ method: string; fee_percent: number }>) {
      const stmt = db.prepare("INSERT OR REPLACE INTO card_fee_rates (id, method, fee_percent) VALUES (?, ?, ?)");
      const tx = db.transaction(() => {
        for (const r of rates) {
          if (!r.method) continue;
          const pct = Math.max(0, Math.min(30, Number(r.fee_percent) || 0));
          stmt.run(`fee-${r.method.toLowerCase().replace(/[^a-z0-9]/g, "")}`, r.method, pct);
        }
      });
      tx();
      return this.listCardFeeRates();
    },

    getDreReport(fromDate: string, toDate: string) {
      const salesRow = db.prepare(`
        SELECT COALESCE(SUM(COALESCE(subtotal, total)), 0) AS gross_revenue,
               COALESCE(SUM(discount_amount), 0) AS discounts,
               COALESCE(SUM(total), 0) AS net_revenue,
               COUNT(*) AS sales_count
        FROM sales
        WHERE status='completed' AND date(created_at, 'localtime') BETWEEN ? AND ?
      `).get(fromDate, toDate) as { gross_revenue: number; discounts: number; net_revenue: number; sales_count: number };

      const cmvRow = db.prepare(`
        SELECT COALESCE(SUM(si.quantity * COALESCE(si.unit_cost, p.cost, 0)), 0) AS cmv
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        LEFT JOIN products p ON p.id = si.product_id
        WHERE s.status='completed' AND date(s.created_at, 'localtime') BETWEEN ? AND ?
      `).get(fromDate, toDate) as { cmv: number };

      const payRows = db.prepare(`
        SELECT sp.method, COALESCE(SUM(sp.amount), 0) AS amount
        FROM sale_payments sp
        JOIN sales s ON s.id = sp.sale_id
        WHERE s.status='completed' AND date(s.created_at, 'localtime') BETWEEN ? AND ?
        GROUP BY sp.method
      `).all(fromDate, toDate) as Array<{ method: string; amount: number }>;

      const feeMap = new Map(this.listCardFeeRates().map((r) => [r.method, r.fee_percent]));
      let cardFeesCents = 0;
      for (const pr of payRows) {
        const pct = feeMap.get(pr.method) || 0;
        cardFeesCents += Math.round((toCents(pr.amount) * pct) / 100);
      }

      const expRow = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total_expenses
        FROM operating_expenses
        WHERE expense_date BETWEEN ? AND ?
      `).get(fromDate, toDate) as { total_expenses: number };

      const expByCategory = db.prepare(`
        SELECT category, COALESCE(SUM(amount), 0) AS total
        FROM operating_expenses
        WHERE expense_date BETWEEN ? AND ?
        GROUP BY category ORDER BY total DESC
      `).all(fromDate, toDate) as Array<{ category: string; total: number }>;

      let commissionsCents = 0;
      const hasCommissionTable = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='commission_entries'").get();
      if (hasCommissionTable) {
        const commRow = db.prepare(`
          SELECT COALESCE(SUM(ce.commission_amount), 0) AS total_commissions
          FROM commission_entries ce
          JOIN sales s ON s.id = ce.sale_id
          WHERE ce.status IN ('earned','paid') AND date(s.created_at, 'localtime') BETWEEN ? AND ?
        `).get(fromDate, toDate) as { total_commissions: number };
        commissionsCents = toCents(commRow.total_commissions);
      }

      const grossRevenueCents = toCents(salesRow.gross_revenue);
      const discountsCents = toCents(salesRow.discounts);
      const netRevenueCents = toCents(salesRow.net_revenue);
      const cmvCents = toCents(cmvRow.cmv);
      const grossProfitCents = netRevenueCents - cmvCents;
      const operatingExpensesCents = toCents(expRow.total_expenses);
      const netProfitCents = grossProfitCents - cardFeesCents - operatingExpensesCents - commissionsCents;
      const netMarginPct = netRevenueCents > 0 ? Math.round((netProfitCents / netRevenueCents) * 10000) / 100 : 0;

      return {
        fromDate,
        toDate,
        salesCount: salesRow.sales_count,
        grossRevenue: fromCents(grossRevenueCents),
        discounts: fromCents(discountsCents),
        netRevenue: fromCents(netRevenueCents),
        cmv: fromCents(cmvCents),
        grossProfit: fromCents(grossProfitCents),
        cardFees: fromCents(cardFeesCents),
        operatingExpenses: fromCents(operatingExpensesCents),
        commissions: fromCents(commissionsCents),
        netProfit: fromCents(netProfitCents),
        netMarginPct,
        expensesByCategory: expByCategory
      };
    },

    // 9. Importação CSV em massa de produtos
    importProductsCsv(csvText: string, operator?: OperatorRef) {
      const text = String(csvText || "").replace(/^\uFEFF/, "");
      if (text.length > 15 * 1024 * 1024) throw new Error("Arquivo CSV excede o limite de 15 MB.");
      const sep = detectCsvSeparator(text);
      const rows = parseCsvRows(text, sep);
      if (rows.length < 2) throw new Error("CSV deve conter cabeçalho e ao menos 1 produto.");
      if (rows.length > 50001) throw new Error("CSV excede o limite de 50.000 linhas de produtos.");
      const headers = rows[0].map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
      const col = (row: string[], keys: string[]) => {
        const idx = headers.findIndex((h) => keys.includes(h));
        return idx >= 0 ? (row[idx] || "").trim() : "";
      };

      let imported = 0;
      let updated = 0;
      const tx = db.transaction(() => {
        for (let i = 1; i < rows.length; i++) {
          const row = rows[i];
          const name = col(row, ["nome", "name", "produto", "descricao"]).slice(0, 180);
          const sku = col(row, ["sku", "codigo", "code"]).slice(0, 80) || `CSV-${Date.now()}-${i}`;
          if (!name) continue;
          const barcode = col(row, ["barcode", "ean", "gtin", "codigo_barras"]).slice(0, 64) || null;
          const category = col(row, ["categoria", "category"]).slice(0, 80) || "Geral";
          const price = Math.max(0, Number(col(row, ["preco", "price", "valor"]).replace(",", ".")) || 0);
          const cost = Math.max(0, Number(col(row, ["custo", "cost"]).replace(",", ".")) || 0);
          const stock = Math.max(0, Number(col(row, ["estoque", "stock", "saldo", "qtd"]).replace(",", ".")) || 0);
          const unit = (col(row, ["unidade", "unit", "un"]) || "UN").toUpperCase().slice(0, 6);
          const itemTypeRaw = col(row, ["tipo", "item_type"]).toLowerCase();
          const itemType = itemTypeRaw === "service" || itemTypeRaw === "servico" ? "service" : itemTypeRaw === "kit" ? "kit" : "product";

          const existing = db.prepare("SELECT id FROM products WHERE sku=?").get(sku) as { id: string } | undefined;
          if (existing) {
            db.prepare("UPDATE products SET name=?, barcode=COALESCE(?, barcode), category=?, price=?, cost=?, unit=?, item_type=? WHERE id=?")
              .run(name, barcode, category, price, cost, unit, itemType, existing.id);
            updated++;
          } else {
            db.prepare("INSERT INTO products (id, name, sku, barcode, category, price, cost, stock, unit, item_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
              .run(randomUUID(), name, sku, barcode, category, price, cost, stock, unit, itemType);
            imported++;
          }
        }
      });
      tx();
      audit("products", "csv-import", "products.csv_imported", { imported, updated, operator: operator?.name });
      return { imported, updated };
    },

    // 10. Importação de XML de NF-e de compra (fornecedor + produtos + estoque)
    importNfeXmlPurchase(xmlContent: string, defaultMarkupPct = 50, operator?: OperatorRef) {
      const xml = String(xmlContent || "");
      if (xml.length > 15 * 1024 * 1024) throw new Error("Arquivo XML excede o limite de 15 MB.");
      const parsed = parseNfeXml(xml);
      const rawMarkup = Number(defaultMarkupPct);
      // Markup 0% é válido e deve ser respeitado (não cair no padrão 50%).
      const markupPct = defaultMarkupPct === undefined || defaultMarkupPct === null || !Number.isFinite(rawMarkup)
        ? 50
        : Math.max(0, rawMarkup);
      const markupFactor = 1 + markupPct / 100;
      const accessKey = extractNfeAccessKey(xml);
      const invoiceKey = accessKey || `SEM-CHAVE:${parsed.supplier.cnpj || "sem-cnpj"}:${parsed.serie}:${parsed.number}`;
      const installments = extractNfeInstallments(xml, parsed.issueDate, parsed.total);

      const existingImport = db.prepare("SELECT id, number FROM purchases WHERE nfe_access_key=?").get(invoiceKey) as { id: string; number: number } | undefined;
      if (existingImport) {
        throw new Error(`NF-e já importada (compra #${existingImport.number}${accessKey ? ` · chave ${accessKey.slice(0, 8)}...` : ` · nº ${parsed.number}`}).`);
      }

      const tx = db.transaction(() => {
        const duplicate = db.prepare("SELECT id, number FROM purchases WHERE nfe_access_key=?").get(invoiceKey) as { id: string; number: number } | undefined;
        if (duplicate) {
          throw new Error(`NF-e já importada (compra #${duplicate.number}${accessKey ? ` · chave ${accessKey.slice(0, 8)}...` : ` · nº ${parsed.number}`}).`);
        }

        // Localiza ou cria fornecedor pelo CNPJ/nome
        let supplier = (parsed.supplier.cnpj
          ? db.prepare("SELECT id, name FROM suppliers WHERE document=?").get(parsed.supplier.cnpj)
          : db.prepare("SELECT id, name FROM suppliers WHERE name=?").get(parsed.supplier.name)) as { id: string; name: string } | undefined;

        if (!supplier) {
          const sid = randomUUID();
          db.prepare("INSERT INTO suppliers (id, name, document, phone) VALUES (?, ?, ?, ?)")
            .run(sid, parsed.supplier.name, parsed.supplier.cnpj || null, parsed.supplier.phone || null);
          supplier = { id: sid, name: parsed.supplier.name };
        }

        let createdProducts = 0;
        let updatedProducts = 0;
        const purchaseNumber = (db.prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM purchases").get() as { n: number }).n;
        const purchaseId = randomUUID();

        db.prepare("INSERT INTO purchases (id, number, supplier_id, supplier_name, total, operator_id, operator_name, nfe_access_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(purchaseId, purchaseNumber, supplier.id, supplier.name, parsed.total, operator?.id || null, operator?.name || null, invoiceKey);

        const payableId = randomUUID();
        const firstDue = installments[0]?.dueDate || parsed.issueDate;
        db.prepare("INSERT INTO purchase_payables (id, purchase_id, due_date, total_amount, paid_amount, status) VALUES (?, ?, ?, ?, 0, 'open')")
          .run(payableId, purchaseId, firstDue, parsed.total);
        const insertInstallment = db.prepare(`
          INSERT INTO payable_installments (id, payable_id, installment_number, due_date, total_amount, paid_amount, status)
          VALUES (?, ?, ?, ?, ?, 0, 'open')
        `);
        for (const inst of installments) {
          insertInstallment.run(randomUUID(), payableId, inst.number, inst.dueDate, inst.amount);
        }

        for (const item of parsed.items) {
          let prod = (item.ean
            ? db.prepare("SELECT id, name, stock, cost FROM products WHERE barcode=?").get(item.ean)
            : null) as { id: string; name: string; stock: number; cost: number } | null;

          if (!prod) {
            prod = db.prepare("SELECT id, name, stock, cost FROM products WHERE sku=?").get(item.code) as any;
          }

          if (!prod) {
            const pid = randomUUID();
            const suggestedPrice = Math.round(item.unitCost * markupFactor * 100) / 100;
            db.prepare("INSERT INTO products (id, name, sku, barcode, category, ncm, cfop, unit, price, cost, stock) VALUES (?, ?, ?, ?, 'Importado NF-e', ?, ?, ?, ?, ?, ?)")
              .run(pid, item.name, item.code, item.ean || null, item.ncm.slice(0, 8), "5102", item.unit, suggestedPrice, item.unitCost, item.quantity);
            prod = { id: pid, name: item.name, stock: item.quantity, cost: item.unitCost };
            createdProducts++;
          } else {
            const oldStock = Number(prod.stock || 0);
            const newStock = Math.round((oldStock + item.quantity) * 1000) / 1000;
            const weightedCost = newStock > 0 ? ((oldStock * Number(prod.cost || 0)) + (item.quantity * item.unitCost)) / newStock : item.unitCost;
            db.prepare("UPDATE products SET stock=?, cost=? WHERE id=?").run(newStock, Math.round(weightedCost * 100) / 100, prod.id);
            updatedProducts++;
          }

          db.prepare("INSERT INTO purchase_items (id, purchase_id, product_id, product_name, quantity, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(randomUUID(), purchaseId, prod.id, item.name, item.quantity, item.unitCost, item.lineTotal);
          db.prepare("INSERT INTO stock_movements (id, product_id, movement_type, quantity, reason) VALUES (?, ?, 'entry', ?, ?)")
            .run(randomUUID(), prod.id, item.quantity, `NF-e #${parsed.number} · ${supplier.name}`);
        }

        audit("purchase", purchaseId, "purchase.nfe_xml_imported", {
          nfeNumber: parsed.number,
          accessKey: accessKey || null,
          markupPct,
          installments: installments.length,
          supplier: supplier.name,
          total: parsed.total,
          createdProducts,
          updatedProducts,
          operator: operator?.name
        });

        return {
          purchaseId,
          purchaseNumber,
          nfeNumber: parsed.number,
          supplierName: supplier.name,
          total: parsed.total,
          itemsCount: parsed.items.length,
          installmentsCount: installments.length,
          createdProducts,
          updatedProducts
        };
      });

      return tx();
    }
  };
}
