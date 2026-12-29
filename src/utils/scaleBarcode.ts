import type { Product } from "../types";

export type ScaleBarcodeResult = {
  matched: boolean;
  productCode: string;
  mode: "weight" | "price";
  value: number; // kg (se weight) ou R$ (se price)
};

/**
 * Valida dígito verificador EAN-13 (Mod-10).
 */
export function isValidEan13CheckDigit(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(digits[12]);
}

export type ScaleLayout = "auto" | "5+6" | "4+6" | "6+5" | "5+5";

/**
 * Decodifica etiquetas de balança padrão brasileiro (Toledo Prix, Filizola, Urano, Elgin, Ramuza) EAN-13 começando com "2".
 * Formatos suportados (13 dígitos):
 * - 2 + CCCCC (5) + VVVVVV (6) + D  (Toledo/Filizola 5+6: gramas ou centavos)
 * - 2 + CCCC  (4) + 0 + VVVVVV (6) + D (Toledo/Urano 4+6 com dígito 0)
 * - 2 + CCCCCC (6) + VVVVV (5) + D (6+5: código 6 dígitos + 5 dígitos valor)
 * - 2 + CCCCC (5) + VVVVV (5) + 0 + D (legado 5+5)
 */
export function parseScaleEan13(
  barcode: string,
  mode: "weight" | "price" = "weight",
  layout: ScaleLayout = "auto"
): ScaleBarcodeResult | null {
  const digits = String(barcode || "").replace(/\D/g, "");
  if (digits.length !== 13 || !digits.startsWith("2")) return null;
  if (!isValidEan13CheckDigit(digits)) return null;

  let rawCode = "";
  let rawValueStr = "";

  if (layout === "4+6") {
    rawCode = digits.slice(1, 5);
    rawValueStr = digits.slice(6, 12);
  } else if (layout === "6+5") {
    rawCode = digits.slice(1, 7);
    rawValueStr = digits.slice(7, 12);
  } else if (layout === "5+5") {
    rawCode = digits.slice(1, 6);
    rawValueStr = digits.slice(6, 11);
  } else {
    // Padrão mais comum no Brasil (Toledo Prix / Filizola / Urano): 2 + 5 dígitos código + 6 dígitos valor + DV (ou 2 + 4 + 0 + 6 + DV)
    rawCode = digits.slice(1, 6);
    rawValueStr = digits.slice(6, 12);
  }

  const rawValue = Number(rawValueStr);
  if (!Number.isFinite(rawValue) || rawValue <= 0) return null;

  const value = mode === "weight"
    ? Math.round((rawValue / 1000) * 1000) / 1000 // gramas -> kg (ex: 001500 -> 1.500 kg)
    : Math.round(rawValue) / 100; // centavos -> R$ (ex: 001250 -> R$ 12,50)

  return {
    matched: true,
    productCode: rawCode.replace(/^0+/, "") || rawCode,
    mode,
    value
  };
}

/**
 * Resolve produto + quantidade a partir de uma etiqueta de balança EAN-13.
 * Prioriza produtos marcados como pesáveis (is_weighted) e tenta layouts alternativos (5+6, 4+6, 6+5) automaticamente.
 */
export function matchScaleProduct(
  barcode: string,
  products: Product[],
  mode: "weight" | "price" = "weight",
  layout: ScaleLayout = "auto"
): { product: Product; quantity: number } | null {
  const layoutsToTry: ScaleLayout[] = layout === "auto" ? ["5+6", "4+6", "6+5"] : [layout];

  for (const lay of layoutsToTry) {
    const parsed = parseScaleEan13(barcode, mode, lay);
    if (!parsed) continue;

    const padded4 = parsed.productCode.padStart(4, "0");
    const padded5 = parsed.productCode.padStart(5, "0");
    const padded6 = parsed.productCode.padStart(6, "0");

    const matchesCode = (p: Product) => {
      const skuClean = (p.sku || "").replace(/\D/g, "");
      const bcClean = (p.barcode || "").replace(/\D/g, "");
      const skuExact = (p.sku || "").trim().toLowerCase();
      return (
        skuExact === parsed.productCode.toLowerCase() ||
        skuClean === parsed.productCode ||
        skuClean === padded4 ||
        skuClean === padded5 ||
        skuClean === padded6 ||
        bcClean === parsed.productCode ||
        bcClean === padded4 ||
        bcClean === padded5 ||
        bcClean === padded6
      );
    };

    // Prioritize products explicitly marked as weighted (is_weighted)
    const product =
      products.find((p) => Boolean(p.is_weighted) && matchesCode(p)) ||
      products.find((p) => matchesCode(p));

    if (!product) continue;

    if (parsed.mode === "weight") {
      return { product, quantity: Math.max(0.001, parsed.value) };
    }

    // Modo preço: calcula peso equivalente = valorEtiqueta / preçoKg
    if (product.price <= 0) return null;
    const computedQty = Math.max(0.001, Math.round((parsed.value / product.price) * 1000) / 1000);
    return { product, quantity: computedQty };
  }

  return null;
}

/**
 * Calcula preço unitário efetivo considerando promoção e regra de atacarejo (preço por quantidade mínima).
 */
export function resolveEffectiveUnitPrice(product: Product, quantity: number): number {
  const basePrice = Number(product.price);
  const promo = (product as any).promo_price;
  let effective = promo !== null && promo !== undefined && Number(promo) > 0 && Number(promo) < basePrice
    ? Number(promo)
    : basePrice;
  const minQty = Number(product.wholesale_min_qty || 0);
  const wholesale = product.wholesale_price;
  if (minQty > 0 && wholesale !== null && wholesale !== undefined && wholesale > 0 && quantity >= minQty) {
    effective = Math.min(effective, Number(wholesale));
  }
  return effective;
}
