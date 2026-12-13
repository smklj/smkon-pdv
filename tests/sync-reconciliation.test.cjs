const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../dist-electron/store.js");

function remoteEvent({
  id,
  companyId = "company-a",
  branchId = "branch-a",
  entityType = "product",
  entityId,
  operation = "upsert",
  payload = {},
  receivedAt = "2026-12-13T12:00:00.000Z"
}) {
  return {
    id,
    company_id: companyId,
    branch_id: branchId,
    terminal_id: "terminal-cloud",
    entity_type: entityType,
    entity_id: entityId,
    operation,
    payload,
    client_event_id: `client-${id}`,
    client_created_at: "2026-12-13T11:59:00.000Z",
    server_received_at: receivedAt
  };
}

function createStore(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-reconcile-"));
  const store = openDatabase(path.join(directory, "test.sqlite"));
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  store.setSyncContext({
    companyId: "company-a",
    branchId: "branch-a",
    terminalId: "terminal-a",
    installationId: "installation-a"
  });
  return store;
}

function persist(store, events) {
  const last = events[events.length - 1];
  return store.persistRemoteSyncPage(
    last.company_id,
    last.branch_id,
    events,
    { server_received_at: last.server_received_at, id: last.id }
  );
}

test("reconciliation compares full snapshots without applying remote data", (t) => {
  const store = createStore(t);
  const local = store.saveProduct({
    id: "product-aligned",
    name: "Produto local",
    sku: "REC-001",
    price: 15,
    cost: 7,
    stock: 4
  });
  const before = store.listProducts?.() ?? null;

  persist(store, [
    remoteEvent({ id: "event-aligned", entityId: local.id, payload: local }),
    remoteEvent({ id: "event-remote-only", entityId: "product-cloud-only", payload: { id: "product-cloud-only", name: "Nuvem" }, receivedAt: "2026-12-13T12:00:01.000Z" }),
    remoteEvent({ id: "event-delete-review", entityId: local.id, operation: "delete", payload: { id: local.id }, receivedAt: "2026-12-13T12:00:02.000Z" }),
    remoteEvent({ id: "event-delete-absent", entityId: "product-already-absent", operation: "delete", payload: { id: "product-already-absent" }, receivedAt: "2026-12-13T12:00:03.000Z" }),
    remoteEvent({ id: "event-unsupported", entityType: "unknown_entity", entityId: "unknown-1", payload: { id: "unknown-1" }, receivedAt: "2026-12-13T12:00:04.000Z" }),
    remoteEvent({ id: "event-partial", entityId: local.id, payload: { id: local.id, name: local.name }, receivedAt: "2026-12-13T12:00:05.000Z" })
  ]);

  const result = store.reconcileRemoteSyncInbox(200);
  const outcomes = Object.fromEntries(result.results.map((item) => [item.server_event_id, item.outcome]));
  assert.equal(result.compared, 6);
  assert.equal(outcomes["event-aligned"], "aligned");
  assert.equal(outcomes["event-remote-only"], "remote_only");
  assert.equal(outcomes["event-delete-review"], "delete_review");
  assert.equal(outcomes["event-delete-absent"], "absent");
  assert.equal(outcomes["event-unsupported"], "unsupported");
  assert.equal(outcomes["event-partial"], "unsupported", "partial snapshots must not be reported as aligned");
  assert.equal(store.getSyncInboxStats().received, 6);
  assert.deepEqual(store.getSyncOutboxStats().pending, 1);
  assert.deepEqual(store.listProducts?.() ?? null, before, "reconciliation must not mutate local products");
});

test("reconciliation detects a changed local record and keeps idempotent history", (t) => {
  const store = createStore(t);
  const initial = store.saveProduct({
    id: "product-history",
    name: "Nome original",
    sku: "REC-002",
    price: 20,
    cost: 9,
    stock: 2
  });
  persist(store, [remoteEvent({ id: "event-history", entityId: initial.id, payload: initial })]);

  let result = store.reconcileRemoteSyncInbox();
  assert.equal(result.results[0].outcome, "aligned");
  assert.equal(result.results[0].history_count, 1);

  store.reconcileRemoteSyncInbox();
  result = store.reconcileRemoteSyncInbox();
  assert.equal(result.results[0].history_count, 1, "re-running the same comparison must not duplicate audit history");

  store.saveProduct({
    id: initial.id,
    name: "Nome alterado localmente",
    sku: "REC-002",
    price: 20,
    cost: 9,
    stock: 2
  });
  result = store.reconcileRemoteSyncInbox();
  assert.equal(result.results[0].outcome, "divergent");
  assert.equal(result.results[0].history_count, 2, "a changed local snapshot must append an audit version");
  assert.equal(JSON.parse(result.results[0].local_snapshot_json).name, "Nome alterado localmente");
  assert.equal(JSON.parse(result.results[0].remote_snapshot_json).name, "Nome original");
});

test("reconciliation supports customer and supplier snapshots", (t) => {
  const store = createStore(t);
  const customer = store.saveCustomer({ name: "Cliente", document: "111", phone: "11999999999", email: "cliente@example.test" });
  const supplier = store.saveSupplier({ name: "Fornecedor", document: "222", phone: "11888888888", email: "fornecedor@example.test" });
  persist(store, [
    remoteEvent({ id: "event-customer", entityType: "customer", entityId: customer.id, payload: customer }),
    remoteEvent({ id: "event-supplier", entityType: "supplier", entityId: supplier.id, payload: supplier, receivedAt: "2026-12-13T12:00:01.000Z" })
  ]);

  const result = store.reconcileRemoteSyncInbox();
  const outcomes = Object.fromEntries(result.results.map((item) => [item.server_event_id, item.outcome]));
  assert.equal(outcomes["event-customer"], "aligned");
  assert.equal(outcomes["event-supplier"], "aligned");
});

test("reconciliation is scoped to the active company and branch", (t) => {
  const store = createStore(t);
  const product = store.saveProduct({ id: "product-tenant", name: "Tenant A", sku: "REC-003", price: 5, cost: 2, stock: 1 });
  persist(store, [remoteEvent({ id: "event-tenant-a", entityId: product.id, payload: product })]);

  store.setSyncContext({
    companyId: "company-b",
    branchId: "branch-b",
    terminalId: "terminal-b",
    installationId: "installation-b"
  });
  persist(store, [
    remoteEvent({
      id: "event-tenant-b",
      companyId: "company-b",
      branchId: "branch-b",
      entityId: "product-from-b",
      payload: { id: "product-from-b", name: "Tenant B" }
    })
  ]);
  let result = store.reconcileRemoteSyncInbox();
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].server_event_id, "event-tenant-b");

  store.setSyncContext({
    companyId: "company-a",
    branchId: "branch-a",
    terminalId: "terminal-a",
    installationId: "installation-a"
  });
  result = store.reconcileRemoteSyncInbox();
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].server_event_id, "event-tenant-a");
  assert.equal(result.results[0].outcome, "aligned");
});


test("accept_remote applies a catalog snapshot only after explicit decision and records audit", (t) => {
  const store = createStore(t);
  const local = store.saveProduct({ id: "product-decision", name: "Local", sku: "REC-DEC", price: 10, cost: 4, stock: 3 });
  const remote = { ...local, name: "Remote", price: 12 };
  persist(store, [remoteEvent({ id: "event-decision", entityId: local.id, payload: remote })]);
  assert.equal(store.reconcileRemoteSyncInbox().results[0].outcome, "divergent");

  const result = store.decideSyncInboxConflict({ serverEventId: "event-decision", decision: "accept_remote" }, { id: "operator-1", name: "Admin", role: "admin" });
  assert.equal(result.success, true);
  assert.equal(store.listAllProducts().find((item) => item.id === local.id).name, "Remote");
  assert.throws(() => store.decideSyncInboxConflict({ serverEventId: "event-decision", decision: "keep_local" }), /já possui uma decisão/);
  assert.equal(store.reconcileRemoteSyncInbox().results[0].outcome, "aligned");
  const audit = store.listAuditLogs(20).find((item) => item.action === "sync.conflict.accept_remote");
  assert.ok(audit, "the decision must be recorded in the audit log");
});

test("stale local snapshots and unsupported event types cannot be applied", (t) => {
  const store = createStore(t);
  const local = store.saveProduct({ id: "product-stale", name: "Original", sku: "REC-STALE", price: 10, cost: 4, stock: 1 });
  const remote = { ...local, name: "Remote" };
  persist(store, [remoteEvent({ id: "event-stale", entityId: local.id, payload: remote })]);
  store.reconcileRemoteSyncInbox();
  store.saveProduct({ id: local.id, name: "Changed after comparison", sku: "REC-STALE", price: 10, cost: 4, stock: 1 });
  assert.throws(() => store.decideSyncInboxConflict({ serverEventId: "event-stale", decision: "accept_remote" }), /mudou desde a análise/);

  persist(store, [remoteEvent({ id: "event-sale-blocked", entityType: "sale", entityId: "sale-1", payload: { id: "sale-1" }, receivedAt: "2026-12-13T12:00:10.000Z" })]);
  store.reconcileRemoteSyncInbox();
  assert.throws(() => store.decideSyncInboxConflict({ serverEventId: "event-sale-blocked", decision: "accept_remote" }), /não pode ser aplicado/);
});

test("manual_merge validates complete entity snapshots and keep_local never mutates records", (t) => {
  const store = createStore(t);
  const customer = store.saveCustomer({ id: "customer-merge", name: "Local", document: "111", phone: "11999999999", email: "local@example.test" });
  const remote = { ...customer, name: "Remote" };
  persist(store, [remoteEvent({ id: "event-merge", entityType: "customer", entityId: customer.id, payload: remote })]);
  store.reconcileRemoteSyncInbox();
  assert.throws(() => store.decideSyncInboxConflict({
    serverEventId: "event-merge", decision: "manual_merge", manualSnapshot: { id: customer.id, name: "Merged" }
  }), /incompleto/);
  const result = store.decideSyncInboxConflict({ serverEventId: "event-merge", decision: "keep_local" });
  assert.equal(result.success, true);
  assert.equal(store.listCustomers().find((item) => item.id === customer.id).name, "Local");
});


test("two independent terminals reconcile and explicitly accept a catalog update", (t) => {
  const terminalA = createStore(t);
  const terminalB = createStore(t);
  terminalA.setSyncContext({ companyId: "company-a", branchId: "branch-a", terminalId: "terminal-a", installationId: "install-a" });
  terminalB.setSyncContext({ companyId: "company-a", branchId: "branch-a", terminalId: "terminal-b", installationId: "install-b" });

  const initial = { id: "shared-product", name: "Produto inicial", sku: "MULTI-001", price: 10, cost: 5, stock: 8 };
  terminalA.saveProduct(initial);
  terminalB.saveProduct(initial);

  const updatedByA = { ...initial, name: "Produto atualizado no terminal A", price: 13, stock: 7 };
  terminalA.saveProduct(updatedByA);

  // Simulate the server delivering terminal A's complete event snapshot to terminal B.
  persist(terminalB, [remoteEvent({
    id: "event-from-terminal-a",
    entityId: initial.id,
    payload: updatedByA,
    receivedAt: "2026-12-13T12:30:00.000Z"
  })]);

  const compared = terminalB.reconcileRemoteSyncInbox();
  assert.equal(compared.results[0].outcome, "divergent");
  assert.equal(terminalB.listProducts().find((item) => item.id === initial.id).name, "Produto inicial");

  terminalB.decideSyncInboxConflict({
    serverEventId: "event-from-terminal-a",
    decision: "accept_remote"
  }, { id: "operator-b", name: "Operador terminal B", role: "admin" });

  const finalA = terminalA.listProducts().find((item) => item.id === initial.id);
  const finalB = terminalB.listProducts().find((item) => item.id === initial.id);
  assert.deepEqual(finalB, finalA, "both terminals must converge on the accepted complete snapshot");
  assert.equal(terminalB.reconcileRemoteSyncInbox().results[0].outcome, "aligned");
  assert.equal(terminalB.getSyncOutboxStats().pending, 1, "applying a remote decision must not enqueue a duplicate local mutation");
});
