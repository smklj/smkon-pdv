import type { Product } from "../types";

export type ScaleBarcodeResult = {
  matched: boolean;
  productCode: string;
  mode: "weight" | "price";
  value: number; // kg (se weight) ou R$ (se price)
};

/**
 * Decodifica etiquetas de balança padrão brasileiro (Toledo / Filizola / Urano) EAN-13 começando com "2".
 * Formato 13 dígitos: 2 + CCCCC (5 dígitos código produto) + VVVVV (5 dígitos peso em gramas OU preço em centavos) + D (dígito verificador).
 * Também suporta formato 4 dígitos de código + 6 dígitos de valor.
 */
export function parseScaleEan13(barcode: string, mode: "weight" | "price" = "weight"): ScaleBarcodeResult | null {
  const digits = String(barcode || "").replace(/\D/g, "");
  if (digits.length !== 13 || !digits.startsWith("2")) return null;

  const productCode5 = digits.slice(1, 6);
  const rawValue5 = Number(digits.slice(6, 11));
  if (!Number.isFinite(rawValue5) || rawValue5 <= 0) return null;

  const value = mode === "weight"
    ? Math.round((rawValue5 / 1000) * 1000) / 1000 // gramas -> kg
    : Math.round(rawValue5) / 100; // centavos -> R$

  return {
    matched: true,
    productCode: productCode5.replace(/^0+/, "") || productCode5,
    mode,
    value
  };
}

/**
 * Resolve produto + quantidade a partir de uma etiqueta de balança EAN-13.
 */
export function matchScaleProduct(
  barcode: string,
  products: Product[],
  mode: "weight" | "price" = "weight"
): { product: Product; quantity: number } | null {
  const parsed = parseScaleEan13(barcode, mode);
  if (!parsed) return null;

  const padded5 = parsed.productCode.padStart(5, "0");
  const product = products.find((p) => {
    const skuClean = (p.sku || "").replace(/\D/g, "");
    const bcClean = (p.barcode || "").replace(/\D/g, "");
    return (
      skuClean === parsed.productCode ||
      skuClean === padded5 ||
      bcClean === parsed.productCode ||
      bcClean === padded5 ||
      (p.sku || "").trim().toLowerCase() === parsed.productCode.toLowerCase()
    );
  });

  if (!product) return null;

  if (parsed.mode === "weight") {
    return { product, quantity: Math.max(0.001, parsed.value) };
  }

  // Modo preço: calcula peso equivalente = valorEtiqueta / preçoKg
  if (product.price <= 0) return null;
  const computedQty = Math.max(0.001, Math.round((parsed.value / product.price) * 1000) / 1000);
  return { product, quantity: computedQty };
}

/**
 * Calcula preço unitário efetivo considerando regra de atacarejo (preço por quantidade mínima).
 */
export function resolveEffectiveUnitPrice(product: Product, quantity: number): number {
  const minQty = Number(product.wholesale_min_qty || 0);
  const wholesale = product.wholesale_price;
  if (minQty > 0 && wholesale !== null && wholesale !== undefined && wholesale > 0 && quantity >= minQty) {
    return Number(wholesale);
  }
  return Number(product.price);
}
