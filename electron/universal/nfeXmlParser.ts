import { DOMParser } from "@xmldom/xmldom";

function localDateIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export type ParsedNfeSupplier = {
  cnpj: string;
  name: string;
  phone: string;
};

export type ParsedNfeItem = {
  code: string;
  ean: string;
  name: string;
  ncm: string;
  cfop: string;
  unit: string;
  quantity: number;
  unitCost: number;
  lineTotal: number;
};

export type ParsedNfeDocument = {
  number: string;
  serie: string;
  issueDate: string;
  supplier: ParsedNfeSupplier;
  items: ParsedNfeItem[];
  total: number;
};

type XmlNodeLike = {
  getElementsByTagName(tagName: string): { length: number; [index: number]: { textContent?: string | null } };
};

function firstTagText(parent: XmlNodeLike | null | undefined, tagName: string): string {
  if (!parent) return "";
  const list = parent.getElementsByTagName(tagName);
  if (!list || list.length === 0) return "";
  return (list[0]?.textContent || "").trim();
}

/**
 * Parser real de XML de NF-e (modelo 55) para entrada automática de compras e cadastro de produtos.
 */
export function parseNfeXml(xmlString: string): ParsedNfeDocument {
  const clean = String(xmlString || "").trim();
  if (!clean || !clean.includes("<")) {
    throw new Error("Arquivo XML inválido ou vazio.");
  }

  const doc = new DOMParser().parseFromString(clean, "text/xml");
  const infNFe = doc.getElementsByTagName("infNFe")[0];
  if (!infNFe) {
    throw new Error("XML não reconhecido como NF-e válida (tag <infNFe> ausente).");
  }

  const ide = infNFe.getElementsByTagName("ide")[0] || null;
  const emit = infNFe.getElementsByTagName("emit")[0] || null;
  const totalNode = infNFe.getElementsByTagName("ICMSTot")[0] || null;

  const supplier: ParsedNfeSupplier = {
    cnpj: firstTagText(emit, "CNPJ") || firstTagText(emit, "CPF"),
    name: firstTagText(emit, "xFant") || firstTagText(emit, "xNome") || "Fornecedor NF-e",
    phone: firstTagText(emit, "fone")
  };

  const detList = infNFe.getElementsByTagName("det");
  const items: ParsedNfeItem[] = [];

  for (let i = 0; i < detList.length; i++) {
    const det = detList[i];
    const prod = det.getElementsByTagName("prod")[0];
    if (!prod) continue;

    const code = firstTagText(prod, "cProd") || `NFE-${i + 1}`;
    const rawEan = firstTagText(prod, "cEAN");
    const ean = rawEan && rawEan.toUpperCase() !== "SEM GTIN" ? rawEan : "";
    const name = firstTagText(prod, "xProd") || `Produto ${code}`;
    const ncm = firstTagText(prod, "NCM") || "61091000";
    const cfop = firstTagText(prod, "CFOP") || "5102";
    const unit = (firstTagText(prod, "uCom") || "UN").toUpperCase().slice(0, 6);
    const quantity = Number(firstTagText(prod, "qCom").replace(",", ".")) || 1;
    const unitCost = Number(firstTagText(prod, "vUnCom").replace(",", ".")) || 0;
    const lineTotal = Number(firstTagText(prod, "vProd").replace(",", ".")) || Math.round(quantity * unitCost * 100) / 100;

    items.push({
      code,
      ean,
      name,
      ncm,
      cfop,
      unit,
      quantity: Math.round(quantity * 1000) / 1000,
      unitCost: Math.round(unitCost * 100) / 100,
      lineTotal: Math.round(lineTotal * 100) / 100
    });
  }

  if (!items.length) {
    throw new Error("Nenhum item (<det><prod>) encontrado neste XML de NF-e.");
  }

  const rawDate = firstTagText(ide, "dhEmi") || firstTagText(ide, "dEmi");
  const issueDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : localDateIso();
  const xmlTotal = Number(firstTagText(totalNode, "vNF").replace(",", "."));
  const computedTotal = Math.round(items.reduce((sum, it) => sum + Math.round(it.lineTotal * 100), 0)) / 100;

  return {
    number: firstTagText(ide, "nNF") || "0",
    serie: firstTagText(ide, "serie") || "1",
    issueDate,
    supplier,
    items,
    total: Number.isFinite(xmlTotal) && xmlTotal > 0 ? xmlTotal : computedTotal
  };
}
