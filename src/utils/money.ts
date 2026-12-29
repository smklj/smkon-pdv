import type { Product } from "../types";
import { resolveEffectiveUnitPrice } from "./scaleBarcode";

export type CartItem = {
  product: Product;
  quantity: number;
  discountAmount: number;
};

export type MultiPaymentEntry = {
  id: string;
  method: string;
  amountInput: string;
};

/**
 * Converte valor monetário em reais (number ou string PT-BR) para centavos inteiros.
 * Elimina erros de ponto flutuante (ex.: 0.1 + 0.2 !== 0.3).
 */
export function toCents(value: number | string | null | undefined): number {
  if (typeof value === "string") {
    let normalized = value.trim().replace(/\s+/g, "").replace(/^R\$\s*/i, "");
    if (!normalized) return 0;
    // Handle PT-BR thousands separators (e.g. "1.250,50" -> "1250.50")
    if (normalized.includes(",") && normalized.includes(".")) {
      normalized = normalized.replace(/\./g, "").replace(",", ".");
    } else if (normalized.includes(",")) {
      normalized = normalized.replace(",", ".");
    }
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return 0;
    return Math.round(parsed * 100);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

/**
 * Converte centavos inteiros para reais com 2 casas decimais exatas.
 */
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/**
 * Normaliza quantidade com até 3 casas decimais (suporta itens fracionados por peso/metro).
 */
export function normalizeQty(qty: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  return Math.round(qty * 1000) / 1000;
}

/**
 * Calcula o valor bruto de uma linha do carrinho em centavos inteiros.
 */
export function calcLineGrossCents(unitPrice: number, quantity: number): number {
  const unitCents = toCents(unitPrice);
  const safeQty = normalizeQty(quantity);
  if (unitCents <= 0 || safeQty <= 0) return 0;
  return Math.round(unitCents * safeQty);
}

/**
 * Calcula o valor líquido de uma linha do carrinho em centavos inteiros,
 * aplicando automaticamente o preço de atacarejo quando atingida a quantidade mínima.
 */
export function calcLineNetCents(item: CartItem): number {
  const effectivePrice = resolveEffectiveUnitPrice(item.product, item.quantity);
  const grossCents = calcLineGrossCents(effectivePrice, item.quantity);
  const discCents = Math.max(0, Math.min(grossCents, toCents(item.discountAmount)));
  return Math.max(0, grossCents - discCents);
}

/**
 * Calcula pagamento múltiplo ilimitado (2, 3, 4+ formas simultâneas) em centavos inteiros.
 */
export function calcMultiPayments(cartTotalCents: number, entries: MultiPaymentEntry[]) {
  const normalized = entries.map((e) => ({
    id: e.id,
    method: e.method,
    cents: Math.max(0, toCents(e.amountInput))
  }));
  const allocatedCents = normalized.reduce((s, e) => s + e.cents, 0);
  const remainingCents = Math.max(0, cartTotalCents - allocatedCents);
  const overpaidCents = Math.max(0, allocatedCents - cartTotalCents);
  const cashPortionCents = normalized.filter((e) => e.method === "Dinheiro").reduce((s, e) => s + e.cents, 0);
  const pixPortionCents = normalized.filter((e) => e.method === "PIX").reduce((s, e) => s + e.cents, 0);
  const isValid =
    cartTotalCents === 0 ||
    (normalized.length > 0 &&
      normalized.every((e) => e.cents > 0) &&
      allocatedCents === cartTotalCents);

  return {
    entries: normalized.map((e) => ({ ...e, amount: fromCents(e.cents) })),
    allocatedCents,
    allocatedAmount: fromCents(allocatedCents),
    remainingCents,
    remainingAmount: fromCents(remainingCents),
    overpaidCents,
    overpaidAmount: fromCents(overpaidCents),
    cashPortionCents,
    cashPortion: fromCents(cashPortionCents),
    pixPortionCents,
    pixPortion: fromCents(pixPortionCents),
    isValid
  };
}

export type CartTotals = {
  itemsSubtotalCents: number;
  itemsSubtotal: number;
  cartDiscountCents: number;
  cartDiscountAmount: number;
  cartTotalCents: number;
  cartTotal: number;
  cartCount: number;
};

/**
 * Calcula todos os totais do carrinho usando exclusivamente centavos inteiros.
 */
export function calcCartTotals(
  cart: CartItem[],
  discountType: "value" | "percent",
  discountInput: string
): CartTotals {
  const itemsSubtotalCents = cart.reduce((sum, item) => sum + calcLineNetCents(item), 0);
  const rawDiscount = Number(discountInput.trim().replace(",", "."));
  let cartDiscountCents = 0;

  if (Number.isFinite(rawDiscount) && rawDiscount > 0 && itemsSubtotalCents > 0) {
    if (discountType === "percent") {
      const clampedPct = Math.min(100, Math.max(0, rawDiscount));
      cartDiscountCents = Math.round((itemsSubtotalCents * clampedPct) / 100);
    } else {
      cartDiscountCents = Math.min(itemsSubtotalCents, toCents(rawDiscount));
    }
  }

  const cartTotalCents = Math.max(0, itemsSubtotalCents - cartDiscountCents);
  const cartCount = normalizeQty(cart.reduce((sum, item) => sum + item.quantity, 0));

  return {
    itemsSubtotalCents,
    itemsSubtotal: fromCents(itemsSubtotalCents),
    cartDiscountCents,
    cartDiscountAmount: fromCents(cartDiscountCents),
    cartTotalCents,
    cartTotal: fromCents(cartTotalCents),
    cartCount
  };
}

export type SplitPaymentSummary = {
  firstCents: number;
  secondCents: number;
  firstAmount: number;
  secondAmount: number;
  cashPortionCents: number;
  cashPortion: number;
  pixPortionCents: number;
  pixPortion: number;
  isValid: boolean;
};

/**
 * Calcula a divisão de pagamento em 1 ou 2 formas sem perda de centavos.
 */
export function calcSplitPayments(
  cartTotalCents: number,
  splitEnabled: boolean,
  firstMethod: string,
  secondMethod: string,
  firstAmountInput: string
): SplitPaymentSummary {
  if (cartTotalCents <= 0) {
    return {
      firstCents: 0,
      secondCents: 0,
      firstAmount: 0,
      secondAmount: 0,
      cashPortionCents: 0,
      cashPortion: 0,
      pixPortionCents: 0,
      pixPortion: 0,
      isValid: true
    };
  }

  if (!splitEnabled) {
    return {
      firstCents: cartTotalCents,
      secondCents: 0,
      firstAmount: fromCents(cartTotalCents),
      secondAmount: 0,
      cashPortionCents: firstMethod === "Dinheiro" ? cartTotalCents : 0,
      cashPortion: firstMethod === "Dinheiro" ? fromCents(cartTotalCents) : 0,
      pixPortionCents: firstMethod === "PIX" ? cartTotalCents : 0,
      pixPortion: firstMethod === "PIX" ? fromCents(cartTotalCents) : 0,
      isValid: true
    };
  }

  const firstCents = Math.max(0, toCents(firstAmountInput));
  const secondCents = Math.max(0, cartTotalCents - firstCents);
  const isValid = firstCents > 0 && firstCents < cartTotalCents;

  const cashPortionCents =
    (firstMethod === "Dinheiro" ? firstCents : 0) +
    (secondMethod === "Dinheiro" ? secondCents : 0);
  const pixPortionCents =
    (firstMethod === "PIX" ? firstCents : 0) +
    (secondMethod === "PIX" ? secondCents : 0);

  return {
    firstCents,
    secondCents,
    firstAmount: fromCents(firstCents),
    secondAmount: fromCents(secondCents),
    cashPortionCents,
    cashPortion: fromCents(cashPortionCents),
    pixPortionCents,
    pixPortion: fromCents(pixPortionCents),
    isValid
  };
}

/**
 * Calcula sugestões inteligentes de notas/valores para pagamento em dinheiro.
 * Sempre inclui o valor exato + notas próximas relevantes (ex.: próximo múltiplo de 10, 20, 50, 100, 200).
 */
export function calcQuickCashBills(cashPortionCents: number): number[] {
  if (cashPortionCents <= 0) return [];
  const exact = fromCents(cashPortionCents);
  const candidates = new Set<number>([exact]);

  const exactReais = Math.ceil(cashPortionCents / 100);
  const nextFive = Math.ceil(exactReais / 5) * 5;
  const nextTen = Math.ceil(exactReais / 10) * 10;
  const standardBills = [10, 20, 50, 100, 200];

  if (nextFive > exact) candidates.add(nextFive);
  if (nextTen > exact) candidates.add(nextTen);
  for (const bill of standardBills) {
    if (bill > exact) candidates.add(bill);
  }
  if (exact > 200) {
    const nextHundred = Math.ceil(exactReais / 100) * 100;
    if (nextHundred > exact) candidates.add(nextHundred);
  }

  return Array.from(candidates)
    .sort((a, b) => a - b)
    .slice(0, 5);
}

/**
 * Calcula troco e se o valor em dinheiro é insuficiente em centavos inteiros.
 */
export function calcCashChange(cashPortionCents: number, receivedInput: string) {
  const trimmed = receivedInput.trim();
  if (cashPortionCents <= 0 || trimmed === "") {
    return {
      receivedCents: null as number | null,
      receivedAmount: null as number | null,
      changeCents: 0,
      changeAmount: 0,
      missingCents: 0,
      missingAmount: 0,
      insufficient: false
    };
  }

  const parsed = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      receivedCents: null as number | null,
      receivedAmount: null as number | null,
      changeCents: 0,
      changeAmount: 0,
      missingCents: cashPortionCents,
      missingAmount: fromCents(cashPortionCents),
      insufficient: true
    };
  }

  const receivedCents = Math.round(parsed * 100);
  const insufficient = receivedCents < cashPortionCents;
  const changeCents = insufficient ? 0 : receivedCents - cashPortionCents;
  const missingCents = insufficient ? cashPortionCents - receivedCents : 0;

  return {
    receivedCents,
    receivedAmount: fromCents(receivedCents),
    changeCents,
    changeAmount: fromCents(changeCents),
    missingCents,
    missingAmount: fromCents(missingCents),
    insufficient
  };
}
