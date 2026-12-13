const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../dist-electron/store.js");

test("remote sync inbox persists events idempotently and advances a tenant cursor", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-inbox-"));
  const store = openDatabase(path.join(directory, "test.sqlite"));
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  store.setSyncContext({
    companyId: "company-inbox",
    branchId: "branch-inbox",
    terminalId: "terminal-inbox",
    installationId: "installation-inbox"
  });

  const event = {
    id: "server-event-001",
    company_id: "company-inbox",
    branch_id: "branch-inbox",
    terminal_id: "terminal-other",
    entity_type: "product",
    entity_id: "product-001",
    operation: "upsert",
    payload: { id: "product-001", name: "Produto remoto" },
    client_event_id: "client-event-001",
    client_created_at: "2026-12-11T12:00:00.000Z",
    server_received_at: "2026-12-11T12:00:01.000Z"
  };
  const cursor = { server_received_at: event.server_received_at, id: event.id };

  assert.deepEqual(
    store.persistRemoteSyncPage("company-inbox", "branch-inbox", [event], cursor),
    { inserted: 1 }
  );
  assert.deepEqual(
    store.persistRemoteSyncPage("company-inbox", "branch-inbox", [event], cursor),
    { inserted: 0 },
    "replayed server event must not create a duplicate"
  );

  const inbox = store.listRemoteSyncInbox(10);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].server_event_id, event.id);
  assert.deepEqual(JSON.parse(inbox[0].payload_json), event.payload);
  assert.deepEqual(store.getSyncPullCursor("company-inbox", "branch-inbox"), {
    last_server_received_at: cursor.server_received_at,
    last_server_event_id: cursor.id
  });
  assert.deepEqual(store.getSyncInboxStats(), { received: 1 });

  assert.throws(
    () => store.persistRemoteSyncPage("another-company", "branch-inbox", [event], cursor),
    /vínculo da empresa ou filial mudou/i
  );
  assert.equal(store.listRemoteSyncInbox(10).length, 1);
});
