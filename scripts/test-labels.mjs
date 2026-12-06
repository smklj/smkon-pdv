import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { openDatabase } = require("../dist-electron/store.js");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-labels-test-"));
const dbPath = path.join(tmpDir, "test.sqlite");
const db = openDatabase(dbPath);

const logLines = [];
function log(msg) {
  console.log(msg);
  logLines.push(msg);
}

try {
  log("1. Verificando seed de formatos e templates...");
  const papers = db.labels.listPaperProfiles();
  assert.ok(papers.length >= 8, "Deve haver ao menos 8 formatos padrão");
  const twoCol = papers.find((p) => p.kind === "roll_2col");
  assert.ok(twoCol && twoCol.columns === 2, "Deve existir bobina de 2 colunas");

  const templates = db.labels.listTemplates();
  assert.ok(templates.length >= 8, "Deve haver ao menos 8 templates iniciais");

  console.log("2. Testando validação de sobreposição de formato...");
  assert.throws(
    () =>
      db.labels.savePaperProfile({
        name: "Inválido",
        page_width_mm: 50,
        page_height_mm: 30,
        label_width_mm: 40,
        label_height_mm: 25,
        columns: 2,
        rows: 1
      }),
    /Sobreposição/
  );

  console.log("3. Testando CRUD, versionamento, duplicação e importação segura de templates...");
  const createdTpl = db.labels.saveTemplate(
    {
      name: "Modelo Teste",
      category: "Personalizados",
      width_mm: 40,
      height_mm: 25,
      elements_json: JSON.stringify([{ id: "e1", type: "text", name: "T1", x: 1, y: 1, width: 20, height: 5, text: "Oi" }]),
      changeNote: "Inicial"
    },
    { id: "op1", name: "Admin", role: "admin" }
  );
  assert.equal(createdTpl.current_version, 1);

  const updatedTpl = db.labels.saveTemplate(
    { id: createdTpl.id, name: "Modelo Teste v2", width_mm: 40, height_mm: 25, createVersion: true, changeNote: "v2" },
    { id: "op1", name: "Admin", role: "admin" }
  );
  assert.equal(updatedTpl.current_version, 2);
  assert.equal(db.labels.getTemplateVersions(createdTpl.id).length, 2);

  const dupTpl = db.labels.duplicateTemplate(createdTpl.id, { id: "op1", name: "Admin", role: "admin" });
  assert.ok(dupTpl.name.includes("(Cópia)"));

  assert.throws(() => db.labels.importTemplatePayload("{invalid json"), /JSON/);

  console.log("4. Testando cadastro de variações (Regata Lisa P/M/G/GG) e entrada de mercadoria...");
  const supplier = db.saveSupplier({ name: "Fornecedor Têxtil" }, { id: "op1", name: "Admin", role: "admin" });
  const sizes = [
    { size: "P", qty: 5 },
    { size: "M", qty: 10 },
    { size: "G", qty: 8 },
    { size: "GG", qty: 12 }
  ];
  const createdProducts = sizes.map((s) =>
    db.saveProduct(
      {
        name: "Regata Lisa",
        sku: `REG-LISA-${s.size}`,
        barcode: `78900000000${s.size === "P" ? "11" : s.size === "M" ? "22" : s.size === "G" ? "33" : "44"}`,
        category: "Vestuário",
        size: s.size,
        color: "Preta",
        price: 59.9,
        cost: 25,
        stock: 0
      },
      { id: "op1", name: "Admin", role: "admin" }
    )
  );

  // Clear initial product_created pendings to isolate purchase receipt test
  for (const p of db.labels.listPendingItems({ status: "pending" })) {
    db.labels.updatePendingItem(p.id, { status: "ignored" });
  }

  const purchase = db.createPurchase(
    {
      supplierId: supplier.id,
      dueDate: "2026-12-31",
      items: createdProducts.map((prod, idx) => ({
        productId: prod.id,
        quantity: sizes[idx].qty,
        unitCost: 25
      }))
    },
    { id: "op1", name: "Admin", role: "admin" }
  );
  assert.ok(purchase.id);

  const purchasePendings = db.labels.listPendingItems({ status: "pending" });
  assert.equal(purchasePendings.length, 4, "Deve gerar 4 pendências (1 por variação)");
  const totalLabels = purchasePendings.reduce((s, i) => s + i.quantity_to_print, 0);
  assert.equal(totalLabels, 35, "Total de etiquetas pendentes deve ser 35 (5+10+8+12)");

  const notifs = db.labels.listNotifications(false);
  const purchaseNotif = notifs.find((n) => n.source_id === purchase.id);
  assert.ok(purchaseNotif && purchaseNotif.total_labels === 35, "Notificação deve informar 35 etiquetas");

  console.log("5. Testando idempotência de eventos...");
  const idem = db.labels.processStockEvent({
    eventType: "STOCK_ENTRY_CONFIRMED",
    sourceType: "purchase",
    sourceId: purchase.id,
    productId: createdProducts[0].id,
    quantityReceived: 5
  });
  assert.equal(idem.created, false);
  assert.equal(idem.idempotentHit, true);

  console.log("6. Testando impressão, histórico, reimpressão e alteração de preço...");
  const job = db.labels.createPrintJob(
    {
      templateId: templates[0].id,
      templateName: templates[0].name,
      paperProfileId: twoCol.id,
      printerProfileId: null,
      printerName: "Simulada",
      purchaseId: purchase.id,
      items: purchasePendings.map((pi) => ({
        productId: pi.product_id,
        productName: pi.product_name,
        sku: pi.sku,
        barcode: pi.barcode,
        size: pi.size,
        color: pi.color,
        quantity: pi.quantity_to_print,
        unitPrice: 59.9,
        pendingItemId: pi.id
      }))
    },
    { id: "op1", name: "Admin", role: "admin" }
  );
  db.labels.updatePrintJobStatus(job.id, "sent");
  db.labels.updatePrintJobStatus(job.id, "completed");

  assert.equal(db.labels.listPendingItems({ status: "pending" }).length, 0, "Pendências devem estar resolvidas após conclusão");
  assert.equal(db.labels.listPendingItems({ status: "printed" }).length, 4);

  // Price update should flag outdated_price since product was previously printed
  db.saveProduct(
    { ...createdProducts[0], price: 69.9 },
    { id: "op1", name: "Admin", role: "admin" }
  );
  const outdated = db.labels.listPendingItems({ status: "outdated_price" });
  assert.equal(outdated.length, 1, "Alteração de preço deve sinalizar etiqueta desatualizada");

  console.log("7. Testando cancelamento de origem...");
  const cancelTarget = db.labels.processStockEvent({
    eventType: "STOCK_ENTRY_CONFIRMED",
    sourceType: "purchase",
    sourceId: "purchase-cancel-test",
    productId: createdProducts[1].id,
    quantityReceived: 4
  });
  assert.equal(cancelTarget.created, true);
  db.labels.cancelSourcePendingItems("purchase", "purchase-cancel-test");
  const cancelledList = db.labels.listPendingItems({ status: "cancelled" });
  assert.ok(cancelledList.some((c) => c.source_id === "purchase-cancel-test"));

  log("TODOS OS TESTES DE ETIQUETAS E ESTOQUE PASSARAM COM SUCESSO!");
  if (process.env.LABEL_TEST_LOG) {
    fs.writeFileSync(process.env.LABEL_TEST_LOG, logLines.join("\n"), "utf8");
  }
} finally {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
