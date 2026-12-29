import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { buildPixPayload, normalizePixKey } from "../dist-electron/pix.js";
import {
  buildUnsignedNfceXml,
  appendQrCodeToSignedNfce,
  getNfceEndpoints,
  UF_CODES
} from "../dist-electron/nfce.js";
import {
  canonicalizePayload,
  computeDeviceFingerprint,
  evaluateLicense,
  verifyEd25519LicenseSignature
} from "../dist-electron/licensing.js";
import { buildEscPosReceiptBuffer, buildEscPosDanfeBuffer, buildEscPosQrCode } from "../dist-electron/escpos.js";
import { parseScaleSerialWeight } from "../dist-electron/scaleSerial.js";

test("PIX: normaliza CPF/CNPJ mascarado, telefone para +55 e rejeita txid com * misturado", () => {
  assert.equal(normalizePixKey("12.345.678/0001-99"), "12345678000199");
  assert.equal(normalizePixKey("(11) 98765-4321"), "+5511987654321");
  const payload = buildPixPayload({
    pixKey: "12.345.678/0001-99",
    merchantName: "SMKON Loja",
    merchantCity: "São Paulo",
    amount: 149.9,
    txid: "VENDA*123"
  });
  assert.ok(payload.includes("12345678000199"));
  assert.ok(payload.includes("5406149.90"));
  assert.ok(!payload.includes("VENDA*123"));
  assert.ok(payload.includes("VENDA123"));
});

test("NFC-e: todas as 27 UFs mapeadas com QR Code específico e vPag + vTroco consistente", () => {
  for (const uf of Object.keys(UF_CODES)) {
    const ep = getNfceEndpoints(uf, 1);
    assert.ok(ep.autorizacao.startsWith("https://"), `UF ${uf} autorizacao`);
    assert.ok(ep.consulta.startsWith("https://"), `UF ${uf} consulta`);
    assert.ok(ep.inutilizacao.startsWith("https://"), `UF ${uf} inutilizacao`);
    assert.ok(ep.status.startsWith("https://"), `UF ${uf} status`);
    assert.ok(ep.qrCode.length > 10, `UF ${uf} qrCode`);
  }
  assert.notEqual(getNfceEndpoints("BA", 1).qrCode, getNfceEndpoints("RS", 1).qrCode);
  assert.ok(getNfceEndpoints("RJ", 1).qrCode.startsWith("https://"));

  const built = buildUnsignedNfceXml(
    {
      environment: 2, uf: "SP", cnpj: "12345678000199", ie: "123456789012",
      legal_name: "SMKON LTDA", trade_name: "SMKON", crt: 1,
      street: "Rua A", street_number: "100", neighborhood: "Centro",
      city_name: "Sao Paulo", city_ibge: "3550308", zip_code: "01001000",
      serie: 1, csc_id: "1", csc_token: "ABCDEF"
    },
    {
      nNF: 10, tpEmis: 1, issueDate: new Date(),
      items: [{
        name: "Produto Teste", sku: "SKU1", barcode: "2001230015007",
        ncm: "61091000", cfop: "5102", csosn: "102", unit: "UN", origin: "0",
        quantity: 1, unitPrice: 80, grossTotal: 80, discountAmount: 0
      }],
      saleDiscount: 0,
      payments: [{ method: "Dinheiro", amount: 80 }],
      changeAmount: 20,
      total: 80
    }
  );
  // Scale barcode starting with 2 must become SEM GTIN
  assert.ok(built.xml.includes("<cEAN>SEM GTIN</cEAN>"));
  // vPag must be 100.00 (80 + 20 change) so vPag - vTroco (100 - 20) == vNF (80)
  assert.ok(built.xml.includes("<vPag>100.00</vPag>"));
  assert.ok(built.xml.includes("<vTroco>20.00</vTroco>"));

  // Contingency QR v2 digVal must be 56 hex chars (UTF-8 hex of 28-char Base64 DigestValue)
  const fakeBase64Digest = "2jmj7l5rSw0yVb/vlWAYkK/YBwk=";
  const qrRes = appendQrCodeToSignedNfce({
    signedXml: "<NFe><Signature/></NFe>",
    chave: built.chave, environment: 2, uf: "SP", tpEmis: 9,
    cscId: "1", cscToken: "ABCDEF", issueDate: new Date(), vNF: 80,
    digestValueBase64: fakeBase64Digest
  });
  const expectedDigHex = Buffer.from(fakeBase64Digest, "utf8").toString("hex");
  assert.equal(expectedDigHex.length, 56);
  assert.ok(qrRes.qrCodeUrl.includes(`|${expectedDigHex}|`));
});

test("Licenciamento Ed25519: valida assinatura assimétrica real e bloqueia adulteração", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const fp = computeDeviceFingerprint("PC-LOJA-01", "win32", "x64");
  const payload = {
    licenseId: "SMK-VIT-001",
    plan: "lifetime",
    issuedAt: new Date().toISOString(),
    expiresAt: null,
    maxDevices: 1,
    deviceFingerprint: fp
  };
  const sig = crypto.sign(null, Buffer.from(canonicalizePayload(payload), "utf8"), privateKey).toString("base64");
  const token = { alg: "Ed25519", payload, signature: sig };

  assert.equal(verifyEd25519LicenseSignature(token, pubPem), true);
  assert.equal(evaluateLicense(token, fp).canOperatePos, true);
  // Tampering with plan or fingerprint must fail signature verification
  const tampered = { ...token, payload: { ...payload, deviceFingerprint: "other" } };
  assert.equal(verifyEd25519LicenseSignature(tampered, pubPem), false);
  // Empty deviceFingerprint must NOT bypass device lock
  assert.equal(evaluateLicense({ ...token, payload: { ...payload, deviceFingerprint: "" } }, fp).valid, false);
});

test("ESC/POS: gera cupom com CP860, acentos e QR Code nativo", () => {
  const buf = buildEscPosReceiptBuffer({
    paperWidth: 80, storeName: "SMKON Loja", storeLines: ["São Paulo - SP"],
    saleNumber: 42, saleDate: "28/12/2026", operatorName: "João",
    items: [{ name: "Café Expresso", quantity: 2, unitPrice: 7.5, lineTotal: 15 }],
    subtotal: 15, discountAmount: 0, total: 15,
    payments: [{ method: "PIX", amount: 15 }],
    qrCodeData: "https://smkon.com.br/venda/42",
    footer: "Obrigado!"
  });
  assert.ok(buf.length > 100);
  // ESC t 3 (CP860)
  assert.ok(buf.includes(Buffer.from([0x1b, 0x74, 0x03])));
  // Native QR command GS ( k
  assert.ok(buildEscPosQrCode("TESTE").includes(Buffer.from([0x1d, 0x28, 0x6b])));
});

test("ESC/POS DANFE NFC-e: gera 1 via normal e 2 vias em contingência offline", () => {
  const base = {
    paperWidth: 80,
    tradeName: "SMKON MERCADO LTDA",
    cnpj: "12345678000199",
    ie: "123456789012",
    address: "Rua A, 100 - Centro, Sao Paulo/SP",
    environment: 2,
    isContingency: false,
    items: [{ sku: "001", name: "Arroz 5kg", quantity: 1, unit: "UN", unitPrice: 28.9, lineTotal: 28.9 }],
    discountAmount: 0,
    total: 28.9,
    payments: [{ method: "PIX", amount: 28.9 }],
    nfceNumber: 15,
    serie: 1,
    issueDateText: "28/12/2026 18:00:00",
    protocol: "135260000000001",
    chave: "35261212345678000199650010000000151000000150",
    urlChave: "https://www.nfce.fazenda.sp.gov.br/consulta",
    qrCodeUrl: "https://www.nfce.fazenda.sp.gov.br/qrcode?p=35261212345678000199650010000000151000000150|2|2|1|HASH"
  };
  const normalBuf = buildEscPosDanfeBuffer(base);
  const contBuf = buildEscPosDanfeBuffer({ ...base, isContingency: true, protocol: null });
  assert.ok(normalBuf.includes(Buffer.from([0x1b, 0x74, 0x03])));
  assert.ok(normalBuf.includes(Buffer.from([0x1d, 0x28, 0x6b])));
  // Contingência gera 2 vias (Via Consumidor + Via Estabelecimento) -> buffer quase o dobro
  assert.ok(contBuf.length > normalBuf.length * 1.7);
});

test("Balança Serial COM: interpreta Toledo, Filizola e Urano em kg e gramas", () => {
  assert.equal(parseScaleSerialWeight("\x02001250\x03"), 1.25);
  assert.equal(parseScaleSerialWeight("ST,GS,+002.450kg\r\n"), 2.45);
  assert.equal(parseScaleSerialWeight("0,750\r"), 0.75);
  assert.equal(parseScaleSerialWeight("000000"), null);
  assert.equal(parseScaleSerialWeight("IIIIII"), null);
});
