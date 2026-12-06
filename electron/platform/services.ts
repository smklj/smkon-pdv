import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import os from "node:os";
import {
  getOperatorEffectivePermissions,
  logAccessDenied,
  type OperatorSession
} from "./rbac";

export function createPlatformServices(db: Database.Database) {
  const assertRole = (op: OperatorSession, allowed: Array<OperatorSession["role"]>, channel: string) => {
    if (!allowed.includes(op.role)) {
      logAccessDenied(db, op, channel, `Perfil ${op.role} não autorizado.`);
      throw new Error("Seu perfil não tem permissão para esta operação.");
    }
  };

  // --- Hardware & Performance Profile ---
  const detectHardwareProfile = () => {
    const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
    const cpuCores = os.cpus()?.length || 2;
    const arch = process.arch;
    const platform = process.platform;
    const osRelease = os.release();
    let recommended: "economic" | "balanced" | "full" = "balanced";
    if (totalRamMb <= 4500 || cpuCores <= 2) recommended = "economic";
    else if (totalRamMb >= 10000 && cpuCores >= 4) recommended = "full";
    return { totalRamMb, cpuCores, arch, platform, osRelease, recommended };
  };

  const getSystemRuntimeSettings = () => {
    const row = db.prepare("SELECT * FROM system_runtime_settings WHERE id='default'").get() as any;
    const hw = detectHardwareProfile();
    const effectiveProfile = row?.performance_profile === "auto" || !row?.performance_profile ? hw.recommended : row.performance_profile;
    return { ...row, hardware: hw, effectiveProfile };
  };

  const saveSystemRuntimeSettings = (input: any, op: OperatorSession) => {
    assertRole(op, ["admin"], "runtime:settings:save");
    const cur = db.prepare("SELECT * FROM system_runtime_settings WHERE id='default'").get() as any;
    const perf = ["auto", "economic", "balanced", "full"].includes(input.performance_profile)
      ? input.performance_profile
      : cur.performance_profile;
    db.prepare(`
      UPDATE system_runtime_settings SET
        performance_profile=?, min_margin_percent=?, default_card_fee_percent=?, default_tax_percent=?, loyalty_points_per_brl=?, updated_at=CURRENT_TIMESTAMP
      WHERE id='default'
    `).run(
      perf,
      Number(input.min_margin_percent ?? cur.min_margin_percent),
      Number(input.default_card_fee_percent ?? cur.default_card_fee_percent),
      Number(input.default_tax_percent ?? cur.default_tax_percent),
      Math.max(0, Number(input.loyalty_points_per_brl ?? cur.loyalty_points_per_brl))
    );
    return getSystemRuntimeSettings();
  };

  // --- Fast Paginated Product Search (for large catalogs) ---
  const searchProductsFast = (query: string, category?: string, limit = 60, offset = 0, op?: OperatorSession) => {
    const perms = op ? getOperatorEffectivePermissions(db, op) : null;
    const canViewCosts = perms ? perms.can_view_costs : false;
    const clauses = ["active=1"];
    const params: any[] = [];
    if (category && category !== "Todas") {
      clauses.push("category=?");
      params.push(category);
    }
    if (query?.trim()) {
      const q = `%${query.trim().toLowerCase()}%`;
      clauses.push("(LOWER(name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(COALESCE(barcode,'')) LIKE ?)");
      params.push(q, q, q);
    }
    const rows = db
      .prepare(`SELECT * FROM products WHERE ${clauses.join(" AND ")} ORDER BY name ASC LIMIT ? OFFSET ?`)
      .all(...params, Math.min(200, Math.max(1, limit)), Math.max(0, offset)) as any[];
    if (!canViewCosts) {
      return rows.map((r) => ({ ...r, cost: 0 }));
    }
    return rows;
  };

  // --- SMKON Intelligence (Commercial Intelligence) ---
  const getCommercialIntelligence = (fromDate: string, toDate: string, op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "intelligence:overview");
    const perms = getOperatorEffectivePermissions(db, op);

    const kpis = db
      .prepare(`
        SELECT
          COUNT(*) AS sales_count,
          COALESCE(SUM(total), 0) AS revenue,
          COALESCE(SUM(discount_amount), 0) AS total_discounts
        FROM sales
        WHERE status='completed' AND date(created_at) BETWEEN ? AND ?
      `)
      .get(fromDate, toDate) as { sales_count: number; revenue: number; total_discounts: number };

    const cancelledCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM sales WHERE status='cancelled' AND date(created_at) BETWEEN ? AND ?")
        .get(fromDate, toDate) as { c: number }
    ).c;

    const topProducts = db
      .prepare(`
        SELECT si.product_id, p.name, p.sku, p.size, p.color, p.category, p.stock, p.price, p.cost,
          SUM(si.quantity) AS qty_sold, SUM(si.line_total) AS revenue
        FROM sale_items si
        JOIN sales s ON s.id=si.sale_id
        JOIN products p ON p.id=si.product_id
        WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?
        GROUP BY si.product_id
        ORDER BY qty_sold DESC
        LIMIT 15
      `)
      .all(fromDate, toDate) as any[];

    const byHour = db
      .prepare(`
        SELECT strftime('%H', created_at) AS hour, COUNT(*) AS sales_count, COALESCE(SUM(total),0) AS revenue
        FROM sales WHERE status='completed' AND date(created_at) BETWEEN ? AND ?
        GROUP BY hour ORDER BY hour ASC
      `)
      .all(fromDate, toDate) as any[];

    const byCategory = db
      .prepare(`
        SELECT p.category, SUM(si.quantity) AS qty_sold, SUM(si.line_total) AS revenue
        FROM sale_items si
        JOIN sales s ON s.id=si.sale_id
        JOIN products p ON p.id=si.product_id
        WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?
        GROUP BY p.category ORDER BY revenue DESC
      `)
      .all(fromDate, toDate) as any[];

    const byOperator = db
      .prepare(`
        SELECT COALESCE(operator_name, 'Sem operador') AS operator_name, COUNT(*) AS sales_count, COALESCE(SUM(total),0) AS revenue
        FROM sales WHERE status='completed' AND date(created_at) BETWEEN ? AND ?
        GROUP BY operator_id ORDER BY revenue DESC
      `)
      .all(fromDate, toDate) as any[];

    const stagnantProducts = db
      .prepare(`
        SELECT id, name, sku, size, color, stock, price, cost
        FROM products
        WHERE active=1 AND stock > 0 AND id NOT IN (
          SELECT DISTINCT si.product_id FROM sale_items si
          JOIN sales s ON s.id=si.sale_id
          WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?
        )
        ORDER BY stock DESC LIMIT 20
      `)
      .all(fromDate, toDate) as any[];

    const boughtTogether = db
      .prepare(`
        SELECT a.product_id AS prod_a, pa.name AS name_a, b.product_id AS prod_b, pb.name AS name_b, COUNT(*) AS pair_count
        FROM sale_items a
        JOIN sale_items b ON a.sale_id=b.sale_id AND a.product_id < b.product_id
        JOIN sales s ON s.id=a.sale_id
        JOIN products pa ON pa.id=a.product_id
        JOIN products pb ON pb.id=b.product_id
        WHERE s.status='completed' AND date(s.created_at) BETWEEN ? AND ?
        GROUP BY a.product_id, b.product_id
        ORDER BY pair_count DESC LIMIT 10
      `)
      .all(fromDate, toDate) as any[];

    let totalCost = 0;
    for (const tp of topProducts) {
      totalCost += Number(tp.cost || 0) * Number(tp.qty_sold || 0);
    }
    const estimatedProfit = perms.can_view_profit ? Math.round((kpis.revenue - totalCost) * 100) / 100 : null;
    const avgTicket = kpis.sales_count > 0 ? Math.round((kpis.revenue / kpis.sales_count) * 100) / 100 : 0;
    const discountRate = kpis.revenue + kpis.total_discounts > 0 ? Math.round((kpis.total_discounts / (kpis.revenue + kpis.total_discounts)) * 1000) / 10 : 0;
    const cancelRate = kpis.sales_count + cancelledCount > 0 ? Math.round((cancelledCount / (kpis.sales_count + cancelledCount)) * 1000) / 10 : 0;

    // Evidence-based recommendations
    const recommendations: Array<{
      title: string;
      dataAnalyzed: string;
      period: string;
      evidence: string;
      recommendation: string;
      confidence: "Alta" | "Média" | "Baixa";
    }> = [];

    for (const tp of topProducts.slice(0, 5)) {
      if (Number(tp.stock) <= 3 && Number(tp.qty_sold) >= 3) {
        recommendations.push({
          title: `Risco de ruptura: ${tp.name}${tp.size ? ` (${tp.size})` : ""}`,
          dataAnalyzed: "Vendas concluídas x Saldo atual em estoque",
          period: `${fromDate} a ${toDate}`,
          evidence: `${tp.qty_sold} unidade(s) vendidas no período e apenas ${tp.stock} disponível(is).`,
          recommendation: `Programar reposição imediata de ${tp.name}.`,
          confidence: tp.qty_sold >= 5 ? "Alta" : "Média"
        });
      }
      if (perms.can_view_profit && tp.price > 0 && tp.cost > 0) {
        const margin = ((tp.price - tp.cost) / tp.price) * 100;
        if (margin < 15) {
          recommendations.push({
            title: `Margem reduzida: ${tp.name}`,
            dataAnalyzed: "Preço de venda x Custo cadastrado",
            period: `${fromDate} a ${toDate}`,
            evidence: `Margem bruta estimada de ${margin.toFixed(1)}% (abaixo de 15%).`,
            recommendation: `Revisar precificação ou negociar custo com fornecedor.`,
            confidence: "Alta"
          });
        }
      }
    }

    if (stagnantProducts.length > 0) {
      recommendations.push({
        title: `${stagnantProducts.length} produto(s) sem giro no período`,
        dataAnalyzed: "Produtos ativos com estoque > 0 sem vendas",
        period: `${fromDate} a ${toDate}`,
        evidence: `Exemplo: ${stagnantProducts[0].name} (${stagnantProducts[0].stock} un. em estoque).`,
        recommendation: "Avaliar campanha promocional, revisão de preço ou transferência entre unidades.",
        confidence: "Média"
      });
    }

    return {
      period: { fromDate, toDate },
      kpis: {
        salesCount: kpis.sales_count,
        revenue: Math.round(kpis.revenue * 100) / 100,
        avgTicket,
        estimatedProfit,
        discountRate,
        cancelRate,
        cancelledCount
      },
      topProducts: perms.can_view_costs ? topProducts : topProducts.map((p) => ({ ...p, cost: 0 })),
      byHour,
      byCategory,
      byOperator,
      stagnantProducts: perms.can_view_costs ? stagnantProducts : stagnantProducts.map((p) => ({ ...p, cost: 0 })),
      boughtTogether,
      recommendations
    };
  };

  // --- Smart Demand Forecast & Replenishment ---
  const getSmartDemandForecast = (daysWindow = 30, op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "stock:forecast");
    const windowDays = Math.max(7, Math.min(90, Math.round(daysWindow)));
    const rows = db
      .prepare(`
        SELECT p.id, p.name, p.sku, p.size, p.color, p.category, p.stock, p.cost, p.price,
          COALESCE((
            SELECT SUM(si.quantity) FROM sale_items si JOIN sales s ON s.id=si.sale_id
            WHERE si.product_id=p.id AND s.status='completed' AND datetime(s.created_at) >= datetime('now', '-' || ? || ' days')
          ), 0) AS sold_window
        FROM products p WHERE p.active=1 ORDER BY sold_window DESC, p.stock ASC
      `)
      .all(windowDays) as any[];

    return rows.map((r) => {
      const avgDaily = Math.round((Number(r.sold_window) / windowDays) * 1000) / 1000;
      const daysCover = avgDaily > 0 ? Math.round((Number(r.stock) / avgDaily) * 10) / 10 : null;
      const targetDays = 21; // 14 days cover + 7 days safety
      const suggestedQty = avgDaily > 0 ? Math.max(0, Math.ceil(avgDaily * targetDays - Number(r.stock))) : 0;
      const priority = daysCover !== null && daysCover <= 5 ? "alta" : daysCover !== null && daysCover <= 12 ? "media" : "baixa";
      return {
        ...r,
        avgDaily,
        daysCover,
        suggestedQty,
        priority
      };
    });
  };

  // --- SMKON Autopilot ---
  const getAutopilotActions = (op: OperatorSession) => {
    const actions: Array<{
      id: string;
      title: string;
      description: string;
      priority: "urgent" | "high" | "medium" | "low";
      origin: string;
      justification: string;
      recommendedAction: string;
      targetPage: string;
      status: "pending";
    }> = [];

    // 1. Pending labels (all roles if allowed)
    const pendingLbls = db
      .prepare("SELECT COALESCE(SUM(quantity_to_print),0) AS total, COUNT(*) AS items FROM label_pending_items WHERE status IN ('pending','outdated_price')")
      .get() as { total: number; items: number };
    if (pendingLbls.total > 0) {
      actions.push({
        id: "auto-labels",
        title: `${pendingLbls.total} etiqueta(s) pendente(s) de impressão`,
        description: `${pendingLbls.items} item(ns) aguardando etiquetagem após cadastro/recebimento ou alteração de preço.`,
        priority: "high",
        origin: "Etiquetas & Estoque",
        justification: "Mercadorias sem etiqueta dificultam a leitura no caixa.",
        recommendedAction: "Abrir central de etiquetas pendentes e imprimir lote.",
        targetPage: "Etiquetas",
        status: "pending"
      });
    }

    // 2. Tasks assigned or overdue
    const tasks =
      op.role === "operator"
        ? (db.prepare("SELECT COUNT(*) AS c FROM operational_tasks WHERE status IN ('pending','in_progress') AND (assigned_to=? OR assigned_to IS NULL)").get(op.id) as { c: number })
        : (db.prepare("SELECT COUNT(*) AS c FROM operational_tasks WHERE status IN ('pending','in_progress')").get() as { c: number });
    if (tasks.c > 0) {
      actions.push({
        id: "auto-tasks",
        title: `${tasks.c} tarefa(s) operacional(is) em aberto`,
        description: "Atividades de conferência, reposição ou organização aguardando conclusão.",
        priority: "medium",
        origin: "Tarefas Operacionais",
        justification: "Manter rotina operacional em dia.",
        recommendedAction: "Visualizar lista de tarefas e concluir pendências.",
        targetPage: "Tarefas",
        status: "pending"
      });
    }

    if (op.role === "manager" || op.role === "admin") {
      // Low stock
      const threshold = (db.prepare("SELECT low_stock_threshold FROM store_settings WHERE id='default'").get() as any)?.low_stock_threshold ?? 5;
      const lowStock = db.prepare("SELECT COUNT(*) AS c FROM products WHERE active=1 AND stock <= ?").get(threshold) as { c: number };
      if (lowStock.c > 0) {
        actions.push({
          id: "auto-low-stock",
          title: `${lowStock.c} produto(s) abaixo do estoque mínimo (${threshold} un.)`,
          description: "Itens com risco de ruptura de estoque.",
          priority: "high",
          origin: "Estoque Inteligente",
          justification: "Evitar perda de vendas por falta de mercadoria.",
          recommendedAction: "Gerar pedido de compra a partir da previsão de demanda.",
          targetPage: "Inteligência",
          status: "pending"
        });
      }

      // Pending approvals
      const approvals = db.prepare("SELECT COUNT(*) AS c FROM approval_requests WHERE status='pending'").get() as { c: number };
      if (approvals.c > 0) {
        actions.push({
          id: "auto-approvals",
          title: `${approvals.c} solicitação(ões) aguardando aprovação`,
          description: "Operações sensíveis solicitadas por operadores.",
          priority: "urgent",
          origin: "Segurança & RBAC",
          justification: "Descontos, cancelamentos ou ajustes fora do limite operacional.",
          recommendedAction: "Revisar e aprovar ou rejeitar na central de aprovações.",
          targetPage: "Auditoria",
          status: "pending"
        });
      }

      // Open purchase orders waiting conference
      const poWaiting = db.prepare("SELECT COUNT(*) AS c FROM purchase_orders WHERE status IN ('ordered','partial')").get() as { c: number };
      if (poWaiting.c > 0) {
        actions.push({
          id: "auto-po",
          title: `${poWaiting.c} pedido(s) de compra aguardando recebimento/conferência`,
          description: "Pedidos emitidos a fornecedores pendentes de conferência física.",
          priority: "medium",
          origin: "Compras & Fornecedores",
          justification: "Conferir quantidades recebidas e atualizar estoque.",
          recommendedAction: "Abrir Compras e registrar conferência.",
          targetPage: "Compras",
          status: "pending"
        });
      }
    }

    if (op.role === "admin") {
      // Admin-only financial / margin alerts
      const cashDiffs = db.prepare("SELECT COUNT(*) AS c FROM cash_sessions WHERE status='closed' AND ABS(COALESCE(difference,0)) > 5").get() as { c: number };
      if (cashDiffs.c > 0) {
        actions.push({
          id: "auto-cash-diff",
          title: `${cashDiffs.c} fechamento(s) de caixa com divergência > R$ 5,00`,
          description: "Diferenças registradas entre saldo esperado e valor contado no fechamento.",
          priority: "high",
          origin: "Auditoria Financeira",
          justification: "Prevenção de perdas e conferência de caixa.",
          recommendedAction: "Inspecionar histórico de caixas em Auditoria.",
          targetPage: "Auditoria",
          status: "pending"
        });
      }
    }

    return actions;
  };

  // --- Pricing & Profitability Simulator ---
  const simulatePricing = (
    input: {
      cost: number;
      freight?: number;
      taxPercent?: number;
      cardFeePercent?: number;
      commissionPercent?: number;
      otherExpenses?: number;
      discountPercent?: number;
      salePrice: number;
    },
    op: OperatorSession
  ) => {
    assertRole(op, ["admin", "manager"], "pricing:simulate");
    const settings = getSystemRuntimeSettings();
    const minMargin = Number(settings.min_margin_percent ?? 15);
    const cost = Math.max(0, Number(input.cost || 0));
    const freight = Math.max(0, Number(input.freight || 0));
    const other = Math.max(0, Number(input.otherExpenses || 0));
    const taxPct = Math.max(0, Number(input.taxPercent ?? settings.default_tax_percent ?? 6));
    const feePct = Math.max(0, Number(input.cardFeePercent ?? settings.default_card_fee_percent ?? 3.5));
    const commPct = Math.max(0, Number(input.commissionPercent ?? 0));
    const discPct = Math.max(0, Math.min(99, Number(input.discountPercent ?? 0)));

    const effectivePrice = Math.max(0, Number(input.salePrice || 0) * (1 - discPct / 100));
    const variableCosts = effectivePrice * ((taxPct + feePct + commPct) / 100);
    const totalCost = cost + freight + other + variableCosts;
    const netProfit = Math.round((effectivePrice - totalCost) * 100) / 100;
    const marginPercent = effectivePrice > 0 ? Math.round((netProfit / effectivePrice) * 1000) / 10 : 0;

    // Minimum price to achieve minMargin
    const denom = 1 - (taxPct + feePct + commPct + minMargin) / 100;
    const minRecommendedPrice = denom > 0 ? Math.round(((cost + freight + other) / denom) * 100) / 100 : 0;

    return {
      effectivePrice: Math.round(effectivePrice * 100) / 100,
      totalCost: Math.round(totalCost * 100) / 100,
      netProfit,
      marginPercent,
      minMarginThreshold: minMargin,
      minRecommendedPrice,
      belowMinimumMargin: marginPercent < minMargin
    };
  };

  // --- Exchanges & Returns ---
  const listReturns = (op: OperatorSession) => {
    const perms = getOperatorEffectivePermissions(db, op);
    if (!perms.can_process_returns && op.role === "operator") {
      logAccessDenied(db, op, "returns:list", "Sem permissão para devoluções");
      throw new Error("Sem permissão para consultar trocas e devoluções.");
    }
    return db.prepare("SELECT * FROM sale_returns ORDER BY datetime(created_at) DESC LIMIT 200").all();
  };

  const createReturn = (
    input: {
      saleId: string;
      returnType: "exchange" | "refund" | "store_credit";
      reason: string;
      items: Array<{ productId: string; quantity: number; conditionStatus?: "good" | "damaged" }>;
    },
    op: OperatorSession
  ) => {
    const perms = getOperatorEffectivePermissions(db, op);
    if (!perms.can_process_returns) {
      logAccessDenied(db, op, "returns:create", "Operador sem permissão para trocas/devoluções");
      throw new Error("Você não tem permissão para registrar trocas ou devoluções.");
    }
    if (!input.saleId || !input.reason?.trim() || !input.items?.length) {
      throw new Error("Informe venda, motivo e ao menos um item para troca/devolução.");
    }
    const sale = db.prepare("SELECT * FROM sales WHERE id=?").get(input.saleId) as any;
    if (!sale || sale.status !== "completed") throw new Error("Venda não encontrada ou já cancelada.");

    const tx = db.transaction(() => {
      let totalAmt = 0;
      const saleItems = db.prepare("SELECT * FROM sale_items WHERE sale_id=?").all(sale.id) as any[];
      const normalized = input.items.map((it) => {
        const si = saleItems.find((x) => x.product_id === it.productId);
        if (!si || it.quantity <= 0 || it.quantity > si.quantity) {
          throw new Error("Quantidade inválida para devolução em relação à venda original.");
        }
        const amt = Math.round(Number(si.unit_price) * Number(it.quantity) * 100) / 100;
        totalAmt += amt;
        return { ...it, productName: si.product_name || "Produto", unitPrice: Number(si.unit_price), conditionStatus: it.conditionStatus || "good" };
      });

      const needsApproval = op.role === "operator" && input.returnType === "refund" && totalAmt > perms.max_cancel_amount;
      const status = needsApproval ? "pending_approval" : "completed";
      const returnId = randomUUID();

      db.prepare(`
        INSERT INTO sale_returns (id, sale_id, sale_number, customer_id, return_type, reason, total_amount, status, operator_id, operator_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(returnId, sale.id, sale.number, sale.customer_id || null, input.returnType, input.reason.trim(), totalAmt, status, op.id, op.name);

      for (const item of normalized) {
        db.prepare(`
          INSERT INTO sale_return_items (id, return_id, product_id, product_name, quantity, unit_price, condition_status)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(randomUUID(), returnId, item.productId, item.productName, item.quantity, item.unitPrice, item.conditionStatus);

        if (status === "completed" && item.conditionStatus === "good") {
          db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(item.quantity, item.productId);
          db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
            .run(randomUUID(), item.productId, "entry", item.quantity, `Devolução/Troca venda #${sale.number}: ${input.reason.trim()}`);
        }
      }

      if (status === "completed" && input.returnType === "store_credit" && sale.customer_id) {
        db.prepare(`
          INSERT INTO customer_profiles (customer_id, store_credit) VALUES (?, ?)
          ON CONFLICT(customer_id) DO UPDATE SET store_credit=store_credit+excluded.store_credit, updated_at=CURRENT_TIMESTAMP
        `).run(sale.customer_id, totalAmt);
      }

      if (needsApproval) {
        db.prepare(`
          INSERT INTO approval_requests (id, action_type, entity_type, entity_id, requested_by, requested_by_name, reason, payload_json)
          VALUES (?, 'sale_refund', 'sale_return', ?, ?, ?, ?, ?)
        `).run(randomUUID(), returnId, op.id, op.name, input.reason.trim(), JSON.stringify({ totalAmt, saleNumber: sale.number }));
      }

      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(), "sale_return", returnId, "return.created", JSON.stringify({ saleNumber: sale.number, returnType: input.returnType, totalAmt, status, operator: op.name }));

      return db.prepare("SELECT * FROM sale_returns WHERE id=?").get(returnId);
    });
    return tx();
  };

  // --- Purchase Orders & Receiving Conference ---
  const listPurchaseOrders = (op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "purchase_orders:list");
    return db.prepare("SELECT * FROM purchase_orders ORDER BY number DESC LIMIT 200").all();
  };

  const getPurchaseOrderItems = (orderId: string, op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "purchase_orders:items");
    return db.prepare("SELECT * FROM purchase_order_items WHERE order_id=? ORDER BY rowid ASC").all(orderId);
  };

  const createPurchaseOrder = (
    input: { supplierId: string; expectedDate?: string; notes?: string; items: Array<{ productId: string; quantity: number; unitCost: number }> },
    op: OperatorSession
  ) => {
    assertRole(op, ["admin", "manager"], "purchase_orders:create");
    const supplier = db.prepare("SELECT id, name FROM suppliers WHERE id=?").get(input.supplierId) as any;
    if (!supplier || !input.items?.length) throw new Error("Selecione um fornecedor e ao menos um produto.");

    const tx = db.transaction(() => {
      const num = (db.prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM purchase_orders").get() as { n: number }).n;
      const orderId = randomUUID();
      let totalEst = 0;
      const resolved = input.items.map((it) => {
        const prod = db.prepare("SELECT id, name, sku FROM products WHERE id=?").get(it.productId) as any;
        if (!prod) throw new Error("Produto não encontrado para pedido de compra.");
        const qty = Math.max(0.001, Number(it.quantity));
        const cost = Math.max(0, Number(it.unitCost));
        totalEst += qty * cost;
        return { prod, qty, cost };
      });
      db.prepare(`
        INSERT INTO purchase_orders (id, number, supplier_id, supplier_name, expected_date, total_estimated, status, notes, operator_id, operator_name)
        VALUES (?, ?, ?, ?, ?, ?, 'ordered', ?, ?, ?)
      `).run(orderId, num, supplier.id, supplier.name, input.expectedDate || null, Math.round(totalEst * 100) / 100, input.notes || null, op.id, op.name);

      for (const r of resolved) {
        db.prepare(`
          INSERT INTO purchase_order_items (id, order_id, product_id, product_name, sku, quantity_ordered, unit_cost)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(randomUUID(), orderId, r.prod.id, r.prod.name, r.prod.sku, r.qty, r.cost);
      }
      return db.prepare("SELECT * FROM purchase_orders WHERE id=?").get(orderId);
    });
    return tx();
  };

  const receivePurchaseOrder = (
    orderId: string,
    receivedItems: Array<{ productId: string; quantityReceived: number; divergenceNote?: string }>,
    op: OperatorSession
  ) => {
    assertRole(op, ["admin", "manager"], "purchase_orders:receive");
    const order = db.prepare("SELECT * FROM purchase_orders WHERE id=?").get(orderId) as any;
    if (!order || order.status === "received" || order.status === "cancelled") {
      throw new Error("Pedido de compra não encontrado ou já finalizado.");
    }
    const tx = db.transaction(() => {
      let hasDivergence = false;
      for (const ri of receivedItems) {
        const poi = db.prepare("SELECT * FROM purchase_order_items WHERE order_id=? AND product_id=?").get(orderId, ri.productId) as any;
        if (!poi) continue;
        const qty = Math.max(0, Number(ri.quantityReceived));
        if (Math.abs(qty - Number(poi.quantity_ordered)) > 0.001) hasDivergence = true;
        db.prepare("UPDATE purchase_order_items SET quantity_received=?, divergence_note=? WHERE id=?")
          .run(qty, ri.divergenceNote || (qty !== Number(poi.quantity_ordered) ? `Esperado ${poi.quantity_ordered}, recebido ${qty}` : null), poi.id);
        if (qty > 0) {
          db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(qty, poi.product_id);
          db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
            .run(randomUUID(), poi.product_id, "entry", qty, `Conferência Pedido #${order.number} · ${order.supplier_name}`);
        }
      }
      db.prepare("UPDATE purchase_orders SET status=?, received_at=CURRENT_TIMESTAMP WHERE id=?").run(hasDivergence ? "partial" : "received", orderId);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(), "purchase_order", orderId, "purchase_order.received", JSON.stringify({ number: order.number, hasDivergence, operator: op.name }));
      return db.prepare("SELECT * FROM purchase_orders WHERE id=?").get(orderId);
    });
    return tx();
  };

  // --- CRM & Loyalty ---
  const getCustomerCrmDetails = (customerId: string) => {
    const customer = db.prepare("SELECT * FROM customers WHERE id=?").get(customerId);
    if (!customer) throw new Error("Cliente não encontrado.");
    const profile = db.prepare("SELECT * FROM customer_profiles WHERE customer_id=?").get(customerId) || {
      customer_id: customerId,
      points_balance: 0,
      store_credit: 0,
      whatsapp_opt_in: 0
    };
    const sales = db
      .prepare("SELECT id, number, total, payment_method, created_at FROM sales WHERE customer_id=? AND status='completed' ORDER BY datetime(created_at) DESC LIMIT 30")
      .all(customerId);
    const loyalty = db
      .prepare("SELECT * FROM loyalty_transactions WHERE customer_id=? ORDER BY datetime(created_at) DESC LIMIT 30")
      .all(customerId);
    return { customer, profile, sales, loyalty };
  };

  const saveCustomerCrmProfile = (customerId: string, input: any) => {
    db.prepare(`
      INSERT INTO customer_profiles (customer_id, birthday, preferred_size, preferred_color, preferred_category, whatsapp_opt_in, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(customer_id) DO UPDATE SET
        birthday=excluded.birthday, preferred_size=excluded.preferred_size, preferred_color=excluded.preferred_color,
        preferred_category=excluded.preferred_category, whatsapp_opt_in=excluded.whatsapp_opt_in, notes=excluded.notes, updated_at=CURRENT_TIMESTAMP
    `).run(
      customerId,
      input.birthday || null,
      input.preferred_size || null,
      input.preferred_color || null,
      input.preferred_category || null,
      input.whatsapp_opt_in ? 1 : 0,
      input.notes || null
    );
    return getCustomerCrmDetails(customerId);
  };

  const adjustLoyaltyPoints = (customerId: string, kind: "earn" | "redeem" | "adjust", points: number, reason: string) => {
    const pts = Math.round(Number(points));
    if (!pts || !reason?.trim()) throw new Error("Informe pontos e motivo.");
    const delta = kind === "redeem" ? -Math.abs(pts) : pts;
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO customer_profiles (customer_id, points_balance) VALUES (?, MAX(0, ?))
        ON CONFLICT(customer_id) DO UPDATE SET points_balance=MAX(0, points_balance + ?), updated_at=CURRENT_TIMESTAMP
      `).run(customerId, delta, delta);
      db.prepare("INSERT INTO loyalty_transactions (id, customer_id, kind, points, reason) VALUES (?, ?, ?, ?, ?)")
        .run(randomUUID(), customerId, kind, delta, reason.trim());
    });
    tx();
    return getCustomerCrmDetails(customerId);
  };

  const listCrmCampaigns = (op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "crm:campaigns:list");
    return db.prepare("SELECT * FROM crm_campaigns ORDER BY datetime(created_at) DESC LIMIT 50").all();
  };

  const createCrmCampaign = (input: { name: string; segment: string; messageTemplate: string }, op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "crm:campaigns:create");
    const id = randomUUID();
    const inactiveCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM customers c WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id=c.id AND datetime(s.created_at) >= datetime('now','-45 days'))")
        .get() as { c: number }
    ).c;
    db.prepare(`
      INSERT INTO crm_campaigns (id, name, segment, channel, message_template, target_count, status, created_by)
      VALUES (?, ?, ?, 'whatsapp', ?, ?, 'ready', ?)
    `).run(id, input.name.trim(), input.segment, input.messageTemplate.trim(), inactiveCount, op.name);
    return db.prepare("SELECT * FROM crm_campaigns WHERE id=?").get(id);
  };

  // --- Commissions ---
  const listCommissionRules = (op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "commissions:rules:list");
    return db.prepare("SELECT * FROM commission_rules ORDER BY created_at DESC").all();
  };

  const saveCommissionRule = (input: any, op: OperatorSession) => {
    assertRole(op, ["admin"], "commissions:rules:save");
    const id = input.id?.trim() || randomUUID();
    const existing = db.prepare("SELECT id FROM commission_rules WHERE id=?").get(id);
    if (existing) {
      db.prepare("UPDATE commission_rules SET name=?, operator_id=?, category=?, rule_type=?, rate=?, goal_amount=?, active=? WHERE id=?")
        .run(input.name.trim(), input.operator_id || null, input.category || null, input.rule_type || "percent", Number(input.rate || 0), Number(input.goal_amount || 0), input.active !== false ? 1 : 0, id);
    } else {
      db.prepare("INSERT INTO commission_rules (id, name, operator_id, category, rule_type, rate, goal_amount, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, input.name.trim(), input.operator_id || null, input.category || null, input.rule_type || "percent", Number(input.rate || 0), Number(input.goal_amount || 0), 1);
    }
    return db.prepare("SELECT * FROM commission_rules WHERE id=?").get(id);
  };

  const listCommissionEntries = (op: OperatorSession) => {
    const perms = getOperatorEffectivePermissions(db, op);
    if (op.role === "operator") {
      if (!perms.can_view_own_commissions) {
        logAccessDenied(db, op, "commissions:list", "Operador sem permissão de visualizar comissões");
        throw new Error("Sem permissão para consultar comissões.");
      }
      return db.prepare("SELECT * FROM commission_entries WHERE operator_id=? ORDER BY datetime(created_at) DESC LIMIT 100").all(op.id);
    }
    return db.prepare("SELECT * FROM commission_entries ORDER BY datetime(created_at) DESC LIMIT 200").all();
  };

  // --- Operational Tasks ---
  const listTasks = (op: OperatorSession) => {
    if (op.role === "operator") {
      return db
        .prepare("SELECT * FROM operational_tasks WHERE assigned_to=? OR assigned_to IS NULL ORDER BY datetime(created_at) DESC LIMIT 150")
        .all(op.id);
    }
    return db.prepare("SELECT * FROM operational_tasks ORDER BY datetime(created_at) DESC LIMIT 200").all();
  };

  const saveTask = (input: any, op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "tasks:save");
    const id = input.id?.trim() || randomUUID();
    db.prepare(`
      INSERT INTO operational_tasks (id, title, description, priority, category, assigned_to, assigned_to_name, due_date, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id,
      String(input.title || "").trim(),
      input.description || null,
      input.priority || "medium",
      input.category || "geral",
      input.assigned_to || null,
      input.assigned_to_name || null,
      input.due_date || null,
      op.name
    );
    return db.prepare("SELECT * FROM operational_tasks WHERE id=?").get(id);
  };

  const updateTaskStatus = (id: string, status: "pending" | "in_progress" | "completed" | "cancelled", notes: string | undefined, op: OperatorSession) => {
    const task = db.prepare("SELECT * FROM operational_tasks WHERE id=?").get(id) as any;
    if (!task) throw new Error("Tarefa não encontrada.");
    if (op.role === "operator" && task.assigned_to && task.assigned_to !== op.id) {
      logAccessDenied(db, op, "tasks:update", "Tentativa de alterar tarefa de outro usuário");
      throw new Error("Você só pode atualizar suas próprias tarefas.");
    }
    const completedAt = status === "completed" ? new Date().toISOString() : null;
    db.prepare("UPDATE operational_tasks SET status=?, notes=COALESCE(?, notes), completed_at=COALESCE(?, completed_at) WHERE id=?")
      .run(status, notes || null, completedAt, id);
    return db.prepare("SELECT * FROM operational_tasks WHERE id=?").get(id);
  };

  // --- Mobile/Barcode Inventory Counts ---
  const listInventoryCounts = () => db.prepare("SELECT * FROM inventory_counts ORDER BY datetime(created_at) DESC LIMIT 50").all();

  const createInventoryCount = (input: { title: string; scope: "full" | "partial" | "category"; category?: string }, op: OperatorSession) => {
    const id = randomUUID();
    db.prepare("INSERT INTO inventory_counts (id, title, scope, category, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, input.title.trim() || `Inventário ${new Date().toLocaleDateString("pt-BR")}`, input.scope || "partial", input.category || null, op.id, op.name);
    return db.prepare("SELECT * FROM inventory_counts WHERE id=?").get(id);
  };

  const getInventoryCountItems = (countId: string) =>
    db.prepare("SELECT * FROM inventory_count_items WHERE count_id=? ORDER BY product_name ASC").all(countId);

  const upsertInventoryCountItem = (countId: string, productId: string, countedQty: number) => {
    const prod = db.prepare("SELECT * FROM products WHERE id=?").get(productId) as any;
    if (!prod) throw new Error("Produto não encontrado.");
    const diff = Math.round((countedQty - Number(prod.stock)) * 1000) / 1000;
    db.prepare(`
      INSERT INTO inventory_count_items (id, count_id, product_id, product_name, sku, size, color, expected_qty, counted_qty, difference)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(count_id, product_id) DO UPDATE SET
        counted_qty=excluded.counted_qty, difference=excluded.difference
    `).run(randomUUID(), countId, prod.id, prod.name, prod.sku, prod.size || null, prod.color || null, prod.stock, countedQty, diff);
    return getInventoryCountItems(countId);
  };

  const applyInventoryCount = (countId: string, op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "inventory:apply");
    const count = db.prepare("SELECT * FROM inventory_counts WHERE id=?").get(countId) as any;
    if (!count || count.status === "applied") throw new Error("Inventário já aplicado ou não encontrado.");
    const items = getInventoryCountItems(countId) as any[];
    const tx = db.transaction(() => {
      for (const it of items) {
        if (Math.abs(Number(it.difference)) > 0.0001) {
          db.prepare("UPDATE products SET stock=? WHERE id=?").run(it.counted_qty, it.product_id);
          db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,reason) VALUES (?,?,?,?,?)")
            .run(randomUUID(), it.product_id, "adjustment", Math.max(0.001, Math.abs(it.difference)), `Inventário "${count.title}" (Aprovado por ${op.name})`);
        }
      }
      db.prepare("UPDATE inventory_counts SET status='applied', approved_by_name=?, applied_at=CURRENT_TIMESTAMP WHERE id=?").run(op.name, countId);
      db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
        .run(randomUUID(), "inventory_count", countId, "inventory.applied", JSON.stringify({ itemsCount: items.length, approvedBy: op.name }));
    });
    tx();
    return db.prepare("SELECT * FROM inventory_counts WHERE id=?").get(countId);
  };

  // --- Multi-units & Transfers ---
  const listUnits = () => db.prepare("SELECT * FROM store_units ORDER BY is_default DESC, name ASC").all();

  const saveUnit = (input: { id?: string; code: string; name: string; address?: string; phone?: string }, op: OperatorSession) => {
    assertRole(op, ["admin"], "units:save");
    const id = input.id?.trim() || randomUUID();
    const existing = db.prepare("SELECT id FROM store_units WHERE id=?").get(id);
    if (existing) {
      db.prepare("UPDATE store_units SET code=?, name=?, address=?, phone=? WHERE id=?")
        .run(input.code.trim().toUpperCase(), input.name.trim(), input.address || null, input.phone || null, id);
    } else {
      db.prepare("INSERT INTO store_units (id, code, name, address, phone) VALUES (?, ?, ?, ?, ?)")
        .run(id, input.code.trim().toUpperCase(), input.name.trim(), input.address || null, input.phone || null);
    }
    return db.prepare("SELECT * FROM store_units WHERE id=?").get(id);
  };

  const listStockTransfers = (op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "units:transfers:list");
    return db.prepare(`
      SELECT st.*, p.name AS product_name, p.sku, uf.name AS from_unit_name, ut.name AS to_unit_name
      FROM stock_transfers st
      JOIN products p ON p.id=st.product_id
      JOIN store_units uf ON uf.id=st.from_unit_id
      JOIN store_units ut ON ut.id=st.to_unit_id
      ORDER BY datetime(st.created_at) DESC LIMIT 100
    `).all();
  };

  const createStockTransfer = (
    input: { fromUnitId: string; toUnitId: string; productId: string; quantity: number; notes?: string },
    op: OperatorSession
  ) => {
    assertRole(op, ["admin", "manager"], "units:transfers:create");
    if (input.fromUnitId === input.toUnitId) throw new Error("Unidade de origem e destino devem ser diferentes.");
    const id = randomUUID();
    db.prepare("INSERT INTO stock_transfers (id, from_unit_id, to_unit_id, product_id, quantity, notes, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.fromUnitId, input.toUnitId, input.productId, Math.max(0.001, Number(input.quantity)), input.notes || null, op.id, op.name);
    return db.prepare("SELECT * FROM stock_transfers WHERE id=?").get(id);
  };

  // --- Digital Catalog & Product Media ---
  const listProductMedia = (productId?: string) =>
    productId
      ? db.prepare("SELECT * FROM product_media WHERE product_id=? ORDER BY is_primary DESC, created_at DESC").all(productId)
      : db.prepare("SELECT * FROM product_media WHERE is_primary=1").all();

  const saveProductMedia = (productId: string, dataUrl: string, isPrimary = true) => {
    const id = randomUUID();
    const tx = db.transaction(() => {
      if (isPrimary) db.prepare("UPDATE product_media SET is_primary=0 WHERE product_id=?").run(productId);
      db.prepare("INSERT INTO product_media (id, product_id, data_url, is_primary) VALUES (?, ?, ?, ?)").run(id, productId, dataUrl, isPrimary ? 1 : 0);
    });
    tx();
    return db.prepare("SELECT * FROM product_media WHERE id=?").get(id);
  };

  // --- Financial Audit & Loss Prevention ---
  const getAuditAnalytics = (op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "audit:analytics");
    const cancelledSales = db.prepare("SELECT id, number, total, cancellation_reason, operator_name, cancelled_at FROM sales WHERE status='cancelled' ORDER BY datetime(cancelled_at) DESC LIMIT 30").all();
    const highDiscounts = db.prepare("SELECT id, number, total, discount_amount, operator_name, created_at FROM sales WHERE status='completed' AND discount_amount > 0 ORDER BY discount_amount DESC LIMIT 30").all();
    const cashDivergences = db.prepare("SELECT id, opened_by_name, closed_by_name, expected_amount, closing_amount, difference, closed_at FROM cash_sessions WHERE status='closed' AND ABS(COALESCE(difference,0)) > 0.01 ORDER BY datetime(closed_at) DESC LIMIT 30").all();
    const accessDeniedLogs = db.prepare("SELECT * FROM audit_logs WHERE action='access.denied' ORDER BY datetime(created_at) DESC LIMIT 50").all();
    const approvals = db.prepare("SELECT * FROM approval_requests ORDER BY datetime(created_at) DESC LIMIT 50").all();
    return { cancelledSales, highDiscounts, cashDivergences, accessDeniedLogs, approvals };
  };

  const resolveApprovalRequest = (id: string, decision: "approved" | "rejected", op: OperatorSession) => {
    assertRole(op, ["admin", "manager"], "approvals:resolve");
    const req = db.prepare("SELECT * FROM approval_requests WHERE id=?").get(id) as any;
    if (!req || req.status !== "pending") throw new Error("Solicitação não encontrada ou já resolvida.");
    db.prepare("UPDATE approval_requests SET status=?, approved_by=?, approved_by_name=?, resolved_at=CURRENT_TIMESTAMP WHERE id=?")
      .run(decision, op.id, op.name, id);
    db.prepare("INSERT INTO audit_logs (id,entity_type,entity_id,action,details) VALUES (?,?,?,?,?)")
      .run(randomUUID(), "approval", id, `approval.${decision}`, JSON.stringify({ actionType: req.action_type, by: op.name }));
    return db.prepare("SELECT * FROM approval_requests WHERE id=?").get(id);
  };

  // --- Local Smart Assistant (RBAC-strict!) ---
  const askSmartAssistant = (question: string, op: OperatorSession) => {
    const q = String(question || "").toLowerCase();
    const perms = getOperatorEffectivePermissions(db, op);

    if (q.includes("etiqueta")) {
      const pend = db.prepare("SELECT COALESCE(SUM(quantity_to_print),0) AS total, COUNT(*) AS items FROM label_pending_items WHERE status IN ('pending','outdated_price')").get() as any;
      return {
        answer: `Existem ${pend.total} etiqueta(s) pendente(s) em ${pend.items} item(ns).`,
        suggestedAction: { label: "Abrir Central de Etiquetas", page: "Etiquetas" }
      };
    }

    if (q.includes("tarefa")) {
      const tasks = listTasks(op) as any[];
      const open = tasks.filter((t) => t.status === "pending" || t.status === "in_progress");
      return {
        answer: `Você tem ${open.length} tarefa(s) pendente(s) no momento.`,
        suggestedAction: { label: "Ver Tarefas", page: "Tarefas" }
      };
    }

    if (q.includes("acabando") || q.includes("comprar") || q.includes("estoque")) {
      const low = db.prepare("SELECT name, sku, stock FROM products WHERE active=1 AND stock <= 5 ORDER BY stock ASC LIMIT 5").all() as any[];
      return {
        answer: low.length
          ? `Produtos com menor estoque: ${low.map((p) => `${p.name} (${p.stock} un.)`).join(", ")}.`
          : "Nenhum produto abaixo de 5 unidades no momento.",
        suggestedAction: op.role === "operator" ? { label: "Ver Produtos", page: "Produtos" } : { label: "Ver Estoque Inteligente", page: "Inteligência" }
      };
    }

    // Financial / global sales / profit queries are restricted!
    if (q.includes("fatur") || q.includes("vendemos") || q.includes("lucro") || q.includes("custo") || q.includes("desempenho") || q.includes("mais vendeu") || q.includes("parado") || q.includes("cliente")) {
      if (op.role === "operator" && !perms.can_view_profit) {
        logAccessDenied(db, op, "assistant:query", `Pergunta restrita bloqueada: ${q.slice(0, 60)}`);
        return {
          answer: "Por política de segurança, informações globais de faturamento, lucro, custos ou relatórios administrativos estão disponíveis apenas para Gerentes e Administradores. Posso ajudar com tarefas, etiquetas pendentes ou consulta de estoque.",
          restricted: true
        };
      }
      if (q.includes("vendemos") || q.includes("fatur") || q.includes("desempenho")) {
        const today = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(total),0) AS total FROM sales WHERE status='completed' AND date(created_at)=date('now','localtime')").get() as any;
        return {
          answer: `Hoje foram registradas ${today.c} venda(s) concluída(s), totalizando R$ ${Number(today.total).toFixed(2).replace(".", ",")}.`,
          suggestedAction: { label: "Abrir Inteligência Comercial", page: "Inteligência" }
        };
      }
      if (q.includes("mais vendeu")) {
        const top = db.prepare("SELECT p.name, SUM(si.quantity) AS q FROM sale_items si JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id WHERE s.status='completed' GROUP BY si.product_id ORDER BY q DESC LIMIT 3").all() as any[];
        return {
          answer: top.length ? `Top 3 produtos mais vendidos: ${top.map((t) => `${t.name} (${t.q} un.)`).join(", ")}.` : "Ainda não há vendas suficientes.",
          suggestedAction: { label: "Ver Ranking Completo", page: "Inteligência" }
        };
      }
      if (q.includes("parado")) {
        const stag = db.prepare("SELECT name, stock FROM products WHERE active=1 AND stock > 0 AND id NOT IN (SELECT DISTINCT si.product_id FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.status='completed' AND datetime(s.created_at) >= datetime('now','-30 days')) LIMIT 5").all() as any[];
        return {
          answer: stag.length ? `Produtos sem vendas há 30 dias: ${stag.map((s) => `${s.name} (${s.stock} un.)`).join(", ")}.` : "Todos os produtos em estoque tiveram movimentação nos últimos 30 dias.",
          suggestedAction: { label: "Analisar em Inteligência", page: "Inteligência" }
        };
      }
      if (q.includes("cliente")) {
        const inact = db.prepare("SELECT COUNT(*) AS c FROM customers c WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id=c.id AND datetime(s.created_at) >= datetime('now','-45 days'))").get() as any;
        return {
          answer: `Existem ${inact.c} cliente(s) sem compras nos últimos 45 dias.`,
          suggestedAction: { label: "Abrir CRM & Recuperação", page: "Clientes" }
        };
      }
    }

    return {
      answer: "Pergunte sobre: etiquetas pendentes, tarefas, produtos acabando, quanto vendemos hoje, produto mais vendido, produtos parados ou clientes inativos."
    };
  };

  return {
    getSystemRuntimeSettings,
    saveSystemRuntimeSettings,
    searchProductsFast,
    getCommercialIntelligence,
    getSmartDemandForecast,
    getAutopilotActions,
    simulatePricing,
    listReturns,
    createReturn,
    listPurchaseOrders,
    getPurchaseOrderItems,
    createPurchaseOrder,
    receivePurchaseOrder,
    getCustomerCrmDetails,
    saveCustomerCrmProfile,
    adjustLoyaltyPoints,
    listCrmCampaigns,
    createCrmCampaign,
    listCommissionRules,
    saveCommissionRule,
    listCommissionEntries,
    listTasks,
    saveTask,
    updateTaskStatus,
    listInventoryCounts,
    createInventoryCount,
    getInventoryCountItems,
    upsertInventoryCountItem,
    applyInventoryCount,
    listUnits,
    saveUnit,
    listStockTransfers,
    createStockTransfer,
    listProductMedia,
    saveProductMedia,
    getAuditAnalytics,
    resolveApprovalRequest,
    askSmartAssistant
  };
}
