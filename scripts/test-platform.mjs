import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { openDatabase } = require("../dist-electron/store.js");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-platform-test-"));
const dbPath = path.join(tmpDir, "test.sqlite");
const logLines = [];
const log = (m) => { console.log(m); logLines.push(m); };

const tStart = performance.now();
const db = openDatabase(dbPath);
const tBoot = performance.now() - tStart;

try {
  log(`0. Boot SQLite + Schema + Seed: ${tBoot.toFixed(1)} ms`);

  // 1. Setup 3-tier users: admin, manager, operator
  const admin = db.createFirstAdmin("Dono Admin", "111111");
  const manager = db.createOperator("Gerente Loja", "222222", "manager");
  const employee = db.createOperator("Caixa Joao", "333333", "operator");
  assert.equal(admin.role, "admin");
  assert.equal(manager.role, "manager");
  assert.equal(employee.role, "operator");

  // 2. Create product & customer & open cash
  const prod = db.saveProduct(
    { name: "Camisa Polo", sku: "POLO-M", barcode: "7891112223334", category: "Vestuário", size: "M", price: 100, cost: 40, stock: 50 },
    admin
  );
  const cust = db.saveCustomer({ name: "Maria Silva", phone: "11999998888" }, admin);
  db.openCash(200, employee);

  // 3. RBAC Negative Tests on Employee (operator)
  log("1. Testando RBAC negativo e isolamento de custos/financeiro para Funcionário...");
  const empProducts = db.listProducts(employee);
  assert.equal(empProducts[0].cost, 0, "Funcionário não deve receber custo real do produto");

  assert.throws(
    () => db.saveProduct({ ...prod, price: 80 }, employee),
    /permissão para alterar preços/
  );
  assert.throws(() => db.platform.getCommercialIntelligence("2026-01-01", "2026-12-31", employee), /permissão/);
  assert.throws(() => db.platform.simulatePricing({ cost: 40, salePrice: 100 }, employee), /permissão/);
  assert.throws(() => db.platform.getAuditAnalytics(employee), /permissão/);
  assert.throws(() => db.saveOperatorCustomPermissions(employee.id, { can_view_costs: true }, manager), /Apenas administradores/);

  const assistantBlocked = db.platform.askSmartAssistant("Quanto vendemos hoje de faturamento?", employee);
  assert.equal(assistantBlocked.restricted, true, "Assistente deve bloquear consulta financeira para funcionário");

  // 4. Contextual authorization (discount > 5% by employee requires manager/admin PIN)
  log("2. Testando autorização contextual por PIN de Gerente...");
  assert.throws(
    () =>
      db.createSale(
        { items: [{ productId: prod.id, quantity: 1, unitPrice: 100, discountAmount: 20 }], paymentMethod: "PIX", total: 80 },
        employee
      ),
    /excede seu limite/
  );

  // Commission rule by admin
  db.platform.saveCommissionRule({ name: "Comissão 5%", rule_type: "percent", rate: 5 }, admin);

  const tSale0 = performance.now();
  const sale = db.createSale(
    {
      items: [{ productId: prod.id, quantity: 1, unitPrice: 100, discountAmount: 20 }],
      paymentMethod: "PIX",
      customerId: cust.id,
      total: 80,
      supervisorPin: "222222"
    },
    employee
  );
  const tSaleMs = performance.now() - tSale0;
  log(`   Venda autorizada com PIN de gerente concluída em ${tSaleMs.toFixed(1)} ms`);

  // Check loyalty points & commission
  const crm = db.platform.getCustomerCrmDetails(cust.id);
  assert.equal(crm.profile.points_balance, 80, "Cliente deve ganhar 80 pontos de fidelidade");
  const comms = db.platform.listCommissionEntries(employee);
  assert.equal(comms.length, 1);
  assert.equal(comms[0].commission_amount, 4, "Comissão de 5% sobre 80 = 4");

  // 5. Manager capabilities & boundaries
  log("3. Testando capacidades e limites de Gerente...");
  const intel = db.platform.getCommercialIntelligence("2020-01-01", "2030-12-31", manager);
  assert.ok(intel.kpis.salesCount >= 1);
  const sim = db.platform.simulatePricing({ cost: 40, salePrice: 100 }, manager);
  assert.ok(sim.netProfit > 0);
  assert.throws(() => db.platform.saveUnit({ code: "F2", name: "Filial 2" }, manager), /permissão/);

  // 6. Returns, Purchase Orders, Tasks, Inventory Count, Autopilot, Audit
  log("4. Testando Devolução, Pedido de Compra, Tarefas, Inventário e Autopilot...");
  const ret = db.platform.createReturn(
    { saleId: sale.id, returnType: "store_credit", reason: "Troca tamanho", items: [{ productId: prod.id, quantity: 1 }] },
    employee
  );
  assert.equal(ret.status, "completed");

  const sup = db.saveSupplier({ name: "Fornecedor Alpha" }, manager);
  const po = db.platform.createPurchaseOrder({ supplierId: sup.id, items: [{ productId: prod.id, quantity: 10, unitCost: 40 }] }, manager);
  const poRecv = db.platform.receivePurchaseOrder(po.id, [{ productId: prod.id, quantityReceived: 8 }], manager);
  assert.equal(poRecv.status, "partial", "Divergência deve marcar pedido como parcial");

  const task = db.platform.saveTask({ title: "Conferir vitrine", priority: "high", assigned_to: employee.id }, manager);
  const doneTask = db.platform.updateTaskStatus(task.id, "completed", "Concluído", employee);
  assert.equal(doneTask.status, "completed");

  const inv = db.platform.createInventoryCount({ title: "Contagem Rápida", scope: "partial" }, employee);
  db.platform.upsertInventoryCountItem(inv.id, prod.id, 60);
  const appliedInv = db.platform.applyInventoryCount(inv.id, manager);
  assert.equal(appliedInv.status, "applied");

  const autopilotAdmin = db.platform.getAutopilotActions(admin);
  assert.ok(Array.isArray(autopilotAdmin));

  const audit = db.platform.getAuditAnalytics(admin);
  assert.ok(audit.accessDeniedLogs.length >= 4, "Tentativas negadas devem estar auditadas");

  // 7. Search benchmark with 2,000 products
  log("5. Benchmark de busca em catálogo com 2.000 produtos...");
  for (let i = 0; i < 2000; i++) {
    db.saveProduct(
      { name: `Produto Benchmark ${i}`, sku: `BM-${i}`, barcode: `78999${String(i).padStart(8, "0")}`, category: "Geral", price: 29.9, cost: 10, stock: 10 },
      admin
    );
  }
  const tSearch0 = performance.now();
  const hits = db.platform.searchProductsFast("Benchmark 199", undefined, 50, 0, employee);
  const tSearchMs = performance.now() - tSearch0;
  assert.ok(hits.length > 0 && hits[0].cost === 0);
  log(`   Busca rápida em 2.000+ produtos: ${tSearchMs.toFixed(2)} ms`);

  const rt = db.platform.getSystemRuntimeSettings();
  log(`6. Perfil de hardware detectado: ${rt.hardware.totalRamMb} MB RAM, ${rt.hardware.cpuCores} cores -> Perfil ${rt.effectiveProfile}`);

  log("TODOS OS TESTES DA PLATAFORMA SMKON PASSARAM COM SUCESSO!");
  if (process.env.PLATFORM_TEST_LOG) {
    fs.writeFileSync(process.env.PLATFORM_TEST_LOG, logLines.join("\n"), "utf8");
  }
} finally {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
