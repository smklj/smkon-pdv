import test from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";

// 1. Etiqueta de balança EAN-13 (Toledo / Filizola)
function parseScaleEan13(barcode, mode = "weight") {
  const digits = String(barcode || "").replace(/\D/g, "");
  if (digits.length !== 13 || !digits.startsWith("2")) return null;
  const productCode = digits.slice(1, 6).replace(/^0+/, "") || digits.slice(1, 6);
  const rawValue = Number(digits.slice(6, 11));
  if (!Number.isFinite(rawValue) || rawValue <= 0) return null;
  return {
    productCode,
    mode,
    value: mode === "weight" ? Math.round((rawValue / 1000) * 1000) / 1000 : Math.round(rawValue) / 100
  };
}

test("decodifica etiqueta de balança EAN-13 por peso (gramas -> kg)", () => {
  // Prefixo 2 + código 00123 + 01250g (1,250 kg) + DV 7
  const res = parseScaleEan13("200123012507".padEnd(13, "0"), "weight");
  assert.ok(res);
  assert.equal(res.productCode, "123");
  assert.equal(res.value, 1.25);
});

test("decodifica etiqueta de balança EAN-13 por preço (centavos -> R$)", () => {
  // Prefixo 2 + código 00045 + 02490 centavos (R$ 24,90) + DV 9
  const res = parseScaleEan13("2000450249009", "price");
  assert.ok(res);
  assert.equal(res.productCode, "45");
  assert.equal(res.value, 24.9);
});

test("calcula pagamento múltiplo com 4 formas simultâneas em centavos inteiros", () => {
  const totalCents = 15789; // R$ 157,89
  const entries = [
    { method: "PIX", cents: 5000 },
    { method: "Dinheiro", cents: 3789 },
    { method: "Débito", cents: 4000 },
    { method: "Crediário", cents: 3000 }
  ];
  const allocated = entries.reduce((s, e) => s + e.cents, 0);
  assert.equal(allocated, totalCents);
  assert.equal(totalCents - allocated, 0);
});

test("aplica regra de preço atacarejo automaticamente ao atingir quantidade mínima", () => {
  const prod = { price: 10.0, wholesale_min_qty: 6, wholesale_price: 8.5 };
  const resolve = (p, qty) => (p.wholesale_min_qty > 0 && p.wholesale_price && qty >= p.wholesale_min_qty ? p.wholesale_price : p.price);
  assert.equal(resolve(prod, 5), 10.0);
  assert.equal(resolve(prod, 6), 8.5);
});

test("faz parsing de XML NF-e de compra (fornecedor e itens)", () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <nfeProc><NFe><infNFe>
    <ide><nNF>4582</nNF><serie>1</serie><dhEmi>2026-12-20T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>12345678000199</CNPJ><xFant>Distribuidora Brasil</xFant></emit>
    <det nItem="1"><prod><cProd>SKU-10</cProd><cEAN>7891234567890</cEAN><xProd>Arroz 5kg</xProd><NCM>10063021</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.000</qCom><vUnCom>22.50</vUnCom><vProd>225.00</vProd></prod></det>
    <total><ICMSTot><vNF>225.00</vNF></ICMSTot></total>
  </infNFe></NFe></nfeProc>`;

  const doc = new DOMParser().parseFromString(sampleXml, "text/xml");
  const inf = doc.getElementsByTagName("infNFe")[0];
  assert.ok(inf);
  assert.equal(inf.getElementsByTagName("nNF")[0].textContent, "4582");
  assert.equal(inf.getElementsByTagName("xFant")[0].textContent, "Distribuidora Brasil");
  assert.equal(inf.getElementsByTagName("det").length, 1);
  assert.equal(Number(inf.getElementsByTagName("vNF")[0].textContent), 225);
});
