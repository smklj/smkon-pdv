const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../dist-electron/store.js");

test("operator management stores module permissions, tracks access and protects the last admin", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-users-"));
  const store = openDatabase(path.join(directory, "test.sqlite"));
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const admin = store.createFirstAdmin("Administrador", "123456");
  const operator = store.createOperator("Caixa 01", "654321", "operator", ["products", "stock", "invalid"]);
  assert.deepEqual(operator.permissions, ["products", "stock"]);
  assert.equal(store.listOperators().length, 2);

  const authenticated = store.authenticateOperator("654321");
  assert.equal(authenticated.id, operator.id);
  assert.deepEqual(authenticated.permissions, ["products", "stock"]);
  assert.ok(store.listOperators().find((item) => item.id === operator.id).last_login_at);

  const updated = store.updateOperator(operator.id, {
    name: "Caixa Principal",
    role: "operator",
    permissions: ["reports", "fiscal"]
  });
  assert.equal(updated.name, "Caixa Principal");
  assert.deepEqual(updated.permissions, ["reports", "fiscal"]);

  assert.throws(
    () => store.setOperatorActive(admin.id, false),
    /último administrador ativo/i
  );
  store.setOperatorActive(operator.id, false);
  assert.throws(() => store.authenticateOperator("654321"), /PIN incorreto ou operador inativo/i);
  store.setOperatorActive(operator.id, true);
  assert.equal(store.getOperatorSession(operator.id).active, 1);
});
