import test from "node:test";
import assert from "node:assert/strict";

// Testes puros das regras financeiras em centavos inteiros (espelhando src/utils/money.ts e electron/store.ts)
const toCents = (v) => Math.round(Number(v) * 100);
const fromCents = (c) => Math.round(c) / 100;

test("elimina erro clássico de ponto flutuante (0.1 + 0.2 === 0.30)", () => {
  const totalCents = toCents(0.1) + toCents(0.2);
  assert.equal(totalCents, 30);
  assert.equal(fromCents(totalCents), 0.3);
});

test("calcula subtotal, desconto percentual e pagamento misto sem perda de centavos", () => {
  // 3 itens de R$ 19,90 = R$ 59,70 (5970 centavos)
  const grossCents = Math.round(toCents(19.9) * 3);
  assert.equal(grossCents, 5970);

  // Desconto de 10% = 597 centavos -> líquido = 5373 centavos (R$ 53,73)
  const discountCents = Math.round((grossCents * 10) / 100);
  const netCents = grossCents - discountCents;
  assert.equal(netCents, 5373);
  assert.equal(fromCents(netCents), 53.73);

  // Pagamento misto: R$ 20,00 no PIX + restante em Dinheiro (R$ 33,73)
  const firstCents = toCents(20);
  const secondCents = netCents - firstCents;
  assert.equal(secondCents, 3373);
  assert.equal(fromCents(firstCents + secondCents), 53.73);

  // Troco para R$ 50,00 em dinheiro = R$ 16,27
  const receivedCents = toCents(50);
  const changeCents = receivedCents - secondCents;
  assert.equal(changeCents, 1627);
  assert.equal(fromCents(changeCents), 16.27);
});

test("impede desconto maior que o subtotal e troco negativo", () => {
  const subtotalCents = toCents(49.9);
  const clampedDiscount = Math.min(subtotalCents, toCents(100));
  assert.equal(subtotalCents - clampedDiscount, 0);

  const cashDue = toCents(50);
  const received = toCents(40);
  assert.equal(received < cashDue, true);
  assert.equal(fromCents(cashDue - received), 10);
});
