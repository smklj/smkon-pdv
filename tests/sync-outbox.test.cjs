const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../dist-electron/store.js");

test("product, customer and supplier writes enqueue tenant events atomically", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-sync-"));
  const filename = path.join(directory, "test.sqlite");
  const store = openDatabase(filename);
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  store.setSyncContext({
    companyId: "company-test",
    branchId: "branch-test",
    terminalId: "terminal-test",
    installationId: "installation-test"
  });

  store.saveProduct({ name: "Produto teste", sku: "SYNC-001", price: 10, cost: 4, stock: 3 });
  store.saveCustomer({ name: "Cliente teste", document: "123", phone: "11999999999", email: "cliente@example.test" });
  store.saveSupplier({ name: "Fornecedor teste", document: "456", phone: "11888888888", email: "fornecedor@example.test" });

  const events = store.listPendingSyncEvents(20, "company-test", "branch-test", "terminal-test");
  assert.equal(events.length, 3);
  assert.deepEqual(new Set(events.map((event) => event.entity_type)), new Set(["product", "customer", "supplier"]));
  for (const event of events) {
    assert.equal(event.operation, "upsert");
    const payload = JSON.parse(event.payload_json);
    assert.equal(payload.id, event.entity_id);
  }

  assert.throws(() => store.saveProduct({
    name: "Produto duplicado",
    sku: "SYNC-001",
    price: 12,
    cost: 5,
    stock: 1
  }));
  const afterRollback = store.listPendingSyncEvents(20, "company-test", "branch-test", "terminal-test");
  assert.equal(afterRollback.length, 3, "failed product write must not leave an outbox event");
});
