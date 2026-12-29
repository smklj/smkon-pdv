import { useEffect, useRef } from "react";
import { POS_STORAGE_KEY } from "../constants/pos";
import type { Product } from "../types";
import type { CartItem } from "../utils/money";
import { normalizeQty } from "../utils/money";

export type PersistedCartSnapshot = {
  items: Array<{ productId: string; quantity: number; discountAmount: number }>;
  customerId: string;
  discountType: "value" | "percent";
  discountInput: string;
  notes: string;
  payment: string;
  savedAt: string;
};

export function saveCartSnapshot(snapshot: PersistedCartSnapshot) {
  try {
    if (!snapshot.items.length) {
      window.localStorage.removeItem(POS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignora quota/storage indisponível
  }
}

export function loadCartSnapshot(): PersistedCartSnapshot | null {
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedCartSnapshot;
    if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearCartSnapshot() {
  try {
    window.localStorage.removeItem(POS_STORAGE_KEY);
  } catch {
    // noop
  }
}

/**
 * Restaura automaticamente o carrinho salvo após recarregamento ou queda de energia,
 * validando estoque e existência de cada produto no catálogo real.
 */
export function useCartAutoPersistence(params: {
  enabled: boolean;
  products: Product[];
  cart: CartItem[];
  customerId: string;
  discountType: "value" | "percent";
  discountInput: string;
  notes: string;
  payment: string;
  onRestore: (restored: {
    items: CartItem[];
    customerId: string;
    discountType: "value" | "percent";
    discountInput: string;
    notes: string;
    payment: string;
  }) => void;
}) {
  const restoredOnceRef = useRef(false);
  const { enabled, products, cart, customerId, discountType, discountInput, notes, payment, onRestore } = params;

  useEffect(() => {
    if (!enabled) {
      restoredOnceRef.current = false;
      return;
    }
    if (restoredOnceRef.current || !products.length) return;
    restoredOnceRef.current = true;

    const snapshot = loadCartSnapshot();
    if (!snapshot) return;

    const items: CartItem[] = [];
    for (const entry of snapshot.items) {
      const prod = products.find((p) => p.id === entry.productId);
      if (!prod) continue;
      const isService = prod.item_type === "service";
      if (!isService && prod.stock <= 0) continue;
      const qty = isService ? normalizeQty(entry.quantity) : Math.min(prod.stock, normalizeQty(entry.quantity));
      if (qty <= 0) continue;
      items.push({
        product: prod,
        quantity: qty,
        discountAmount: Math.max(0, Number(entry.discountAmount) || 0)
      });
    }

    if (items.length) {
      onRestore({
        items,
        customerId: snapshot.customerId || "",
        discountType: snapshot.discountType === "percent" ? "percent" : "value",
        discountInput: snapshot.discountInput || "",
        notes: snapshot.notes || "",
        payment: snapshot.payment || "PIX"
      });
    } else {
      clearCartSnapshot();
    }
  }, [enabled, products, onRestore]);

  useEffect(() => {
    if (!enabled || !restoredOnceRef.current) return;
    saveCartSnapshot({
      items: cart.map((i) => ({
        productId: i.product.id,
        quantity: i.quantity,
        discountAmount: i.discountAmount
      })),
      customerId,
      discountType,
      discountInput,
      notes,
      payment,
      savedAt: new Date().toISOString()
    });
  }, [enabled, cart, customerId, discountType, discountInput, notes, payment]);
}
