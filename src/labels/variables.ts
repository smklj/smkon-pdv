import type { LabelVariableContext } from "./types";

export interface VariableDefinition {
  key: string;
  label: string;
  group: "Empresa" | "Produto" | "Estoque e recebimento" | "Gerais";
  sample: string;
  adminOnly?: boolean;
}

export const LABEL_VARIABLES: VariableDefinition[] = [
  // Empresa
  { key: "company.name", label: "Nome da empresa", group: "Empresa", sample: "SMKON Store" },
  { key: "company.legal_name", label: "Razão social", group: "Empresa", sample: "SMKON Comércio Ltda" },
  { key: "company.cnpj", label: "CNPJ / Documento", group: "Empresa", sample: "12.345.678/0001-90" },
  { key: "company.phone", label: "Telefone", group: "Empresa", sample: "(11) 99999-0000" },
  { key: "company.address", label: "Endereço", group: "Empresa", sample: "Av. Paulista, 1000" },
  { key: "company.social", label: "Redes sociais", group: "Empresa", sample: "@smkon.oficial" },

  // Produto
  { key: "product.name", label: "Nome do produto", group: "Produto", sample: "Regata Lisa Algodão" },
  { key: "product.description", label: "Descrição", group: "Produto", sample: "Malha 100% algodão penteado" },
  { key: "product.sku", label: "SKU", group: "Produto", sample: "REG-LISA-P" },
  { key: "product.barcode", label: "Código de barras", group: "Produto", sample: "7891234567895" },
  { key: "product.barcode_or_sku", label: "Cód. Barras ou SKU", group: "Produto", sample: "7891234567895" },
  { key: "product.reference", label: "Referência", group: "Produto", sample: "REF-2026-01" },
  { key: "product.category", label: "Categoria", group: "Produto", sample: "Vestuário" },
  { key: "product.brand", label: "Marca", group: "Produto", sample: "SMKON" },
  { key: "product.color", label: "Cor", group: "Produto", sample: "Preto" },
  { key: "product.size", label: "Tamanho", group: "Produto", sample: "M" },
  { key: "product.price", label: "Preço", group: "Produto", sample: "R$ 59,90" },
  { key: "product.promo_price", label: "Preço promocional", group: "Produto", sample: "R$ 44,90" },
  { key: "product.unit", label: "Unidade", group: "Produto", sample: "UN" },
  { key: "product.cost", label: "Custo (restrito)", group: "Produto", sample: "R$ 25,00", adminOnly: true },

  // Estoque e recebimento
  { key: "stock.received_qty", label: "Quantidade recebida", group: "Estoque e recebimento", sample: "10" },
  { key: "stock.available_qty", label: "Quantidade disponível", group: "Estoque e recebimento", sample: "25" },
  { key: "stock.batch", label: "Lote", group: "Estoque e recebimento", sample: "L2026-12" },
  { key: "stock.received_date", label: "Data de recebimento", group: "Estoque e recebimento", sample: "06/12/2026" },
  { key: "stock.expiry_date", label: "Validade", group: "Estoque e recebimento", sample: "12/2027" },
  { key: "stock.variant_id", label: "ID da variação", group: "Estoque e recebimento", sample: "REG-P-PRT" },

  // Gerais
  { key: "general.date", label: "Data atual", group: "Gerais", sample: "06/12/2026" },
  { key: "general.time", label: "Hora atual", group: "Gerais", sample: "11:15" },
  { key: "general.seq", label: "Número sequencial", group: "Gerais", sample: "0001" },
  { key: "general.internal_code", label: "Código interno", group: "Gerais", sample: "INT-001" }
];

export function formatMoneyBr(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "R$ 0,00";
  return num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatDateBr(value: unknown): string {
  if (!value) return "—";
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const [y, m, d] = str.slice(0, 10).split("-");
    return `${d}/${m}/${y}`;
  }
  return str;
}

/**
 * Campos extras de produto que existem no SQLite (adicionados por ensureLabelSchema / store),
 * mas ainda não estão declarados em `Product` (src/types.ts). Mantemos a leitura opcional e
 * com fallback seguro até o tipo compartilhado ser atualizado.
 */
type LabelProductData = {
  id?: string;
  name?: string;
  description?: string | null;
  sku?: string;
  barcode?: string | null;
  reference?: string | null;
  category?: string;
  brand?: string | null;
  color?: string | null;
  size?: string | null;
  price?: number;
  promo_price?: number | null;
  unit?: string;
  cost?: number;
  stock?: number;
  lot_number?: string | null;
  expiration_date?: string | null;
};

type LabelStoreData = {
  store_name?: string;
  legal_name?: string | null;
  document?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string;
  social?: string | null;
  social_media?: string | null;
  instagram?: string | null;
  website?: string | null;
};

export function resolveVariableValue(key: string, ctx: LabelVariableContext, format?: string): string {
  const p = (ctx.product || {}) as LabelProductData;
  const s = (ctx.store || {}) as LabelStoreData;
  const st = ctx.stock || {};
  const now = new Date();

  let raw: unknown = "";
  switch (key) {
    case "company.name":
      raw = s.store_name || "SMKON";
      break;
    case "company.legal_name":
      raw = s.legal_name || s.store_name || "SMKON";
      break;
    case "company.cnpj":
      raw = s.document || "";
      break;
    case "company.phone":
      raw = s.phone || "";
      break;
    case "company.address":
      raw = [s.address, s.city].filter(Boolean).join(" · ");
      break;
    case "company.social":
      // "Receipt footer" é texto de rodapé fiscal e não deve ser usado como redes sociais.
      raw = s.social || s.social_media || s.instagram || s.website || "";
      break;
    case "product.name":
      raw = p.name || "Produto";
      break;
    case "product.description":
      raw = p.description || p.name || "";
      break;
    case "product.sku":
      raw = p.sku || "";
      break;
    case "product.barcode":
      raw = p.barcode || "";
      break;
    case "product.barcode_or_sku":
      raw = p.barcode || p.sku || "00000000";
      break;
    case "product.reference":
      raw = p.reference || p.sku || "";
      break;
    case "product.category":
      raw = p.category || "Geral";
      break;
    case "product.brand":
      raw = p.brand || s.store_name || "";
      break;
    case "product.color":
      raw = p.color || "—";
      break;
    case "product.size":
      raw = p.size || "UN";
      break;
    case "product.price":
      return formatMoneyBr(p.price ?? 0);
    case "product.promo_price": {
      const promo = Number(p.promo_price);
      return formatMoneyBr(Number.isFinite(promo) && promo > 0 ? promo : p.price ?? 0);
    }
    case "product.unit":
      raw = p.unit || "UN";
      break;
    case "product.cost":
      if (ctx.userRole && ctx.userRole !== "admin" && ctx.userRole !== "manager") return "•••";
      return formatMoneyBr(p.cost ?? 0);
    case "stock.received_qty":
      raw = st.received_qty ?? p.stock ?? 0;
      break;
    case "stock.available_qty":
      raw = st.available_qty ?? p.stock ?? 0;
      break;
    case "stock.batch":
      raw = st.batch || p.lot_number || "";
      break;
    case "stock.received_date":
      raw = st.received_date ? formatDateBr(st.received_date) : now.toLocaleDateString("pt-BR");
      break;
    case "stock.expiry_date": {
      const expiry = st.expiry_date || p.expiration_date || "";
      raw = expiry ? formatDateBr(expiry) : "—";
      break;
    }
    case "stock.variant_id":
      raw = st.variant_id || [p.sku, p.size, p.color].filter(Boolean).join("-");
      break;
    case "general.date":
      raw = now.toLocaleDateString("pt-BR");
      break;
    case "general.time":
      raw = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      break;
    case "general.seq":
      raw = String(ctx.seq ?? 1).padStart(4, "0");
      break;
    case "general.internal_code":
      raw = p.id ? String(p.id).slice(0, 8).toUpperCase() : "INT-0001";
      break;
    default:
      raw = ctx.customFields?.[key] ?? "";
  }

  const str = String(raw ?? "").trim();
  if (!str) return "—";
  if (format === "currency") return formatMoneyBr(raw);
  if (format === "number") return Number.isFinite(Number(raw)) ? Number(raw).toLocaleString("pt-BR") : str;
  if (format === "date") return formatDateBr(raw);
  if (format === "uppercase") return str.toUpperCase();
  if (format === "lowercase") return str.toLowerCase();
  return str;
}

export function interpolateLabelText(
  templateText: string | undefined,
  variableKey: string | undefined,
  ctx: LabelVariableContext,
  format?: string
): string {
  const base = templateText ?? (variableKey ? `{{${variableKey}}}` : "");
  if (!base.includes("{{")) {
    return variableKey ? resolveVariableValue(variableKey, ctx, format) : base;
  }
  return base.replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (_m, k: string) => resolveVariableValue(k, ctx, format));
}
