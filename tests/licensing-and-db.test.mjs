import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import Database from "better-sqlite3";
import {
  computeDeviceFingerprint,
  evaluateLicense,
  verifyLicenseSignature,
} from "../dist-electron/licensing.js";

test("Licenciamento: plano vitalício válido permite operação sem expiração", () => {
  const secret = "test-secret-key-server-only";
  const fp = computeDeviceFingerprint("machine-001", "win32", "x64");
  const payload = {
    licenseId: "LIC-LIFE-001",
    plan: "lifetime",
    issuedAt: "2026-01-01T00:00:00.000Z",
    expiresAt: null,
    maxDevices: 1,
    deviceFingerprint: fp,
  };
  const signature = crypto
    .createHmac("sha256", secret)
    .update(JSON.stringify(payload))
    .digest("hex");
  const token = { payload, signature };

  assert.equal(verifyLicenseSignature(token, secret), true);
  assert.equal(verifyLicenseSignature(token, "wrong-secret"), false);

  const res = evaluateLicense(token, fp, new Date("2030-01-01T00:00:00.000Z"));
  assert.equal(res.valid, true);
  assert.equal(res.status, "active");
  assert.equal(res.canOperatePos, true);
});

test("Licenciamento: plano mensal respeita tolerância de 7 dias e bloqueia após expiração", () => {
  const fp = computeDeviceFingerprint("machine-002", "win32", "x64");
  const token = {
    payload: {
      licenseId: "LIC-MON-001",
      plan: "monthly",
      issuedAt: "2026-12-01T00:00:00.000Z",
      expiresAt: "2026-12-10T00:00:00.000Z",
      maxDevices: 1,
      deviceFingerprint: fp,
    },
    signature: "abc",
  };

  const inGrace = evaluateLicense(token, fp, new Date("2026-12-14T00:00:00.000Z"));
  assert.equal(inGrace.status, "grace_period");
  assert.equal(inGrace.canOperatePos, true);

  const expired = evaluateLicense(token, fp, new Date("2026-12-20T00:00:00.000Z"));
  assert.equal(expired.status, "expired");
  assert.equal(expired.canOperatePos, false);
});

test("Banco SQLite: integridade transacional básica e prevenção de venda duplicada", () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE products (id TEXT PRIMARY KEY, name TEXT NOT NULL, stock INTEGER NOT NULL);
    CREATE TABLE sales (id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, total_cents INTEGER NOT NULL);
  `);
  db.prepare("INSERT INTO products (id, name, stock) VALUES (?, ?, ?)").run("p1", "Camiseta", 10);

  const createSale = db.transaction((saleId, idemKey, qty, totalCents) => {
    db.prepare("INSERT INTO sales (id, idempotency_key, total_cents) VALUES (?, ?, ?)").run(
      saleId,
      idemKey,
      totalCents,
    );
    db.prepare("UPDATE products SET stock = stock - ? WHERE id = ?").run(qty, "p1");
  });

  createSale("s1", "idem-1", 2, 10000);
  assert.throws(() => createSale("s2", "idem-1", 2, 10000));
  const row = db.prepare("SELECT stock FROM products WHERE id = ?").get("p1");
  assert.equal(row.stock, 8);
  db.close();
});
