import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";

export const UF_CODES: Record<string, string> = {
  AC: "12", AL: "27", AM: "13", AP: "16", BA: "29", CE: "23", DF: "53", ES: "32", GO: "52",
  MA: "21", MG: "31", MS: "50", MT: "51", PA: "15", PB: "25", PE: "26", PI: "22", PR: "41",
  RJ: "33", RN: "24", RO: "11", RR: "14", RS: "43", SC: "42", SE: "28", SP: "35", TO: "17"
};

export type NfceEndpoints = {
  autorizacao: string;
  evento: string;
  consulta: string;
  inutilizacao: string;
  status: string;
  qrCode: string;
  urlChave: string;
};

const SVRS_WS_PROD = {
  autorizacao: "https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx",
  evento: "https://nfce.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx",
  consulta: "https://nfce.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx",
  inutilizacao: "https://nfce.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx",
  status: "https://nfce.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx"
};

const SVRS_WS_HOM = {
  autorizacao: "https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx",
  evento: "https://nfce-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx",
  consulta: "https://nfce-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx",
  inutilizacao: "https://nfce-homologacao.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx",
  status: "https://nfce-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx"
};

// Official UF-specific QR Code v2 and urlChave portals for all 27 Brazilian UFs (Prod & Homolog)
const UF_QR_URLS: Record<string, { prod: [string, string]; hom: [string, string] }> = {
  AC: { prod: ["http://www.sefaznet.ac.gov.br/nfce/qrcode", "www.sefaznet.ac.gov.br/nfce/consulta"], hom: ["http://www.hml.sefaznet.ac.gov.br/nfce/qrcode", "www.sefaznet.ac.gov.br/nfce/consulta"] },
  AL: { prod: ["https://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp", "www.sefaz.al.gov.br/nfce/consulta"], hom: ["https://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp", "www.sefaz.al.gov.br/nfce/consulta"] },
  AM: { prod: ["https://sistemas.sefaz.am.gov.br/nfceweb/consultarNFCe.jsp", "www.sefaz.am.gov.br/nfce/consulta"], hom: ["https://sistemas.sefaz.am.gov.br/nfceweb-hom/consultarNFCe.jsp", "www.sefaz.am.gov.br/nfce/consulta"] },
  AP: { prod: ["https://www.sefaz.ap.gov.br/nfce/nfcep.php", "www.sefaz.ap.gov.br/nfce/consulta"], hom: ["https://www.sefaz.ap.gov.br/nfcehml/nfce.php", "www.sefaz.ap.gov.br/nfce/consulta"] },
  BA: { prod: ["http://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx", "www.sefaz.ba.gov.br/nfce/consulta"], hom: ["http://hnfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx", "hinfe.sefaz.ba.gov.br/nfce/consulta"] },
  CE: { prod: ["http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html", "nfce.sefaz.ce.gov.br/pages/consultaNota.jsf"], hom: ["http://nfceh.sefaz.ce.gov.br/pages/ShowNFCe.html", "nfceh.sefaz.ce.gov.br/pages/consultaNota.jsf"] },
  DF: { prod: ["https://dec.fazenda.df.gov.br/ConsultarNFCe.aspx", "www.fazenda.df.gov.br/nfce/consulta"], hom: ["https://dec.fazenda.df.gov.br/ConsultarNFCe.aspx", "www.fazenda.df.gov.br/nfce/consulta"] },
  ES: { prod: ["http://app.sefaz.es.gov.br/ConsultaNFCe/", "www.sefaz.es.gov.br/nfce/consulta"], hom: ["http://homologacao.sefaz.es.gov.br/ConsultaNFCe/", "www.sefaz.es.gov.br/nfce/consulta"] },
  GO: { prod: ["https://nfeweb.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe", "www.sefaz.go.gov.br/nfce/consulta"], hom: ["https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe", "www.sefaz.go.gov.br/nfce/consulta"] },
  MA: { prod: ["http://nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp", "www.sefaz.ma.gov.br/nfce/consulta"], hom: ["http://homologacao.sefaz.ma.gov.br/portal/consultarNFCe.jsp", "www.sefaz.ma.gov.br/nfce/consulta"] },
  MG: { prod: ["https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml", "https://portalsped.fazenda.mg.gov.br/portalnfce"], hom: ["https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml", "https://portalsped.fazenda.mg.gov.br/portalnfce"] },
  MS: { prod: ["http://www.dfe.ms.gov.br/nfce/qrcode", "http://www.dfe.ms.gov.br/nfce/consulta"], hom: ["http://www.dfe.ms.gov.br/nfce/qrcode", "http://www.dfe.ms.gov.br/nfce/consulta"] },
  MT: { prod: ["https://www.sefaz.mt.gov.br/nfce/consultanfce", "https://www.sefaz.mt.gov.br/nfce/consultanfce"], hom: ["https://homologacao.sefaz.mt.gov.br/nfce/consultanfce", "https://homologacao.sefaz.mt.gov.br/nfce/consultanfce"] },
  PA: { prod: ["https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam", "www.sefa.pa.gov.br/nfce/consulta"], hom: ["https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam", "www.sefa.pa.gov.br/nfce/consulta"] },
  PB: { prod: ["https://www.sefaz.pb.gov.br/nfce", "www.sefaz.pb.gov.br/nfce/consulta"], hom: ["https://www.sefaz.pb.gov.br/nfcehom", "www.sefaz.pb.gov.br/nfce/consulta"] },
  PE: { prod: ["http://nfce.sefaz.pe.gov.br/nfce/consulta", "nfce.sefaz.pe.gov.br/nfce/consulta"], hom: ["http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta", "nfcehomolog.sefaz.pe.gov.br/nfce/consulta"] },
  PI: { prod: ["https://www.sefaz.pi.gov.br/nfce/qrcode", "www.sefaz.pi.gov.br/nfce/consulta"], hom: ["https://www.sefaz.pi.gov.br/nfce/qrcode", "www.sefaz.pi.gov.br/nfce/consulta"] },
  PR: { prod: ["http://www.fazenda.pr.gov.br/nfce/qrcode", "http://www.fazenda.pr.gov.br/nfce/consulta"], hom: ["http://www.fazenda.pr.gov.br/nfce/qrcode", "http://www.fazenda.pr.gov.br/nfce/consulta"] },
  RJ: { prod: ["https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode", "https://consultadfe.fazenda.rj.gov.br/consultaNFCe"], hom: ["https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode", "https://consultadfe.fazenda.rj.gov.br/consultaNFCe"] },
  RN: { prod: ["http://nfce.set.rn.gov.br/consultarNFCe.aspx", "www.set.rn.gov.br/nfce/consulta"], hom: ["http://hom.nfce.set.rn.gov.br/consultarNFCe.aspx", "www.set.rn.gov.br/nfce/consulta"] },
  RO: { prod: ["http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp", "www.sefin.ro.gov.br/nfce/consulta"], hom: ["http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp", "www.sefin.ro.gov.br/nfce/consulta"] },
  RR: { prod: ["https://www.sefaz.rr.gov.br/nfce/servlet/qrcode", "www.sefaz.rr.gov.br/nfce/consulta"], hom: ["https://www.sefaz.rr.gov.br/nfce/servlet/wp_consulta_nfce", "www.sefaz.rr.gov.br/nfce/consulta"] },
  RS: { prod: ["https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx", "www.sefaz.rs.gov.br/nfce/consulta"], hom: ["https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx", "www.sefaz.rs.gov.br/nfce/consulta"] },
  SC: { prod: ["https://sat.sef.sc.gov.br/nfce/consulta", "https://sat.sef.sc.gov.br/nfce/consulta"], hom: ["https://hom.sat.sef.sc.gov.br/nfce/consulta", "https://hom.sat.sef.sc.gov.br/nfce/consulta"] },
  SE: { prod: ["http://www.nfce.se.gov.br/nfce/qrcode", "www.nfce.se.gov.br/nfce/consulta"], hom: ["http://www.hom.nfe.se.gov.br/nfce/qrcode", "www.hom.nfe.se.gov.br/nfce/consulta"] },
  SP: { prod: ["https://www.nfce.fazenda.sp.gov.br/qrcode", "https://www.nfce.fazenda.sp.gov.br/consulta"], hom: ["https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode", "https://www.homologacao.nfce.fazenda.sp.gov.br/consulta"] },
  TO: { prod: ["http://www.sefaz.to.gov.br/nfce/qrcode", "www.sefaz.to.gov.br/nfce/consulta"], hom: ["http://homologacao.sefaz.to.gov.br/nfce/qrcode", "www.sefaz.to.gov.br/nfce/consulta"] }
};

export function getNfceEndpoints(uf: string, env: 1 | 2): NfceEndpoints {
  const code = (uf || "SP").toUpperCase();
  const prod = env === 1;
  const [qrCode, urlChave] = (UF_QR_URLS[code] || UF_QR_URLS.RS)[prod ? "prod" : "hom"];

  if (code === "SP") {
    const base = prod ? "https://nfce.fazenda.sp.gov.br/ws" : "https://homologacao.nfce.fazenda.sp.gov.br/ws";
    return { autorizacao: `${base}/NFeAutorizacao4.asmx`, evento: `${base}/NFeRecepcaoEvento4.asmx`, consulta: `${base}/NFeConsultaProtocolo4.asmx`, inutilizacao: `${base}/NFeInutilizacao4.asmx`, status: `${base}/NFeStatusServico4.asmx`, qrCode, urlChave };
  }
  if (code === "PR") {
    const base = prod ? "https://nfce.sefa.pr.gov.br/nfce" : "https://homologacao.nfce.sefa.pr.gov.br/nfce";
    return { autorizacao: `${base}/NFeAutorizacao4`, evento: `${base}/NFeRecepcaoEvento4`, consulta: `${base}/NFeConsultaProtocolo4`, inutilizacao: `${base}/NFeInutilizacao4`, status: `${base}/NFeStatusServico4`, qrCode, urlChave };
  }
  if (code === "MG") {
    const base = prod ? "https://nfce.fazenda.mg.gov.br/nfce/services" : "https://hnfce.fazenda.mg.gov.br/nfce/services";
    return { autorizacao: `${base}/NFeAutorizacao4`, evento: `${base}/NFeRecepcaoEvento4`, consulta: `${base}/NFeConsultaProtocolo4`, inutilizacao: `${base}/NFeInutilizacao4`, status: `${base}/NFeStatusServico4`, qrCode, urlChave };
  }
  if (code === "AM") {
    const base = prod ? "https://nfce.sefaz.am.gov.br/nfce-services/services" : "https://homnfce.sefaz.am.gov.br/nfce-services/services";
    return { autorizacao: `${base}/NfeAutorizacao4`, evento: `${base}/RecepcaoEvento4`, consulta: `${base}/NfeConsulta4`, inutilizacao: `${base}/NfeInutilizacao4`, status: `${base}/NfeStatusServico4`, qrCode, urlChave };
  }
  if (code === "GO") {
    const base = prod ? "https://nfe.sefaz.go.gov.br/nfe/services" : "https://homolog.sefaz.go.gov.br/nfe/services";
    return { autorizacao: `${base}/NFeAutorizacao4`, evento: `${base}/NFeRecepcaoEvento4`, consulta: `${base}/NFeConsultaProtocolo4`, inutilizacao: `${base}/NFeInutilizacao4`, status: `${base}/NFeStatusServico4`, qrCode, urlChave };
  }
  if (code === "MS") {
    const base = prod ? "https://nfce.sefaz.ms.gov.br/ws" : "https://hom.nfce.sefaz.ms.gov.br/ws";
    return { autorizacao: `${base}/NFeAutorizacao4`, evento: `${base}/NFeRecepcaoEvento4`, consulta: `${base}/NFeConsultaProtocolo4`, inutilizacao: `${base}/NFeInutilizacao4`, status: `${base}/NFeStatusServico4`, qrCode, urlChave };
  }
  if (code === "MT") {
    const base = prod ? "https://nfce.sefaz.mt.gov.br/nfcews/services" : "https://homologacao.sefaz.mt.gov.br/nfcews/services";
    return { autorizacao: `${base}/NfeAutorizacao4`, evento: `${base}/RecepcaoEvento4`, consulta: `${base}/NfeConsulta4`, inutilizacao: `${base}/NfeInutilizacao4`, status: `${base}/NfeStatusServico4`, qrCode, urlChave };
  }

  // RS + all SVRS states with their own official UF qrCode/urlChave
  const ws = prod ? SVRS_WS_PROD : SVRS_WS_HOM;
  return { ...ws, qrCode, urlChave };
}

export type ParsedPfx = {
  certPem: string;
  keyPem: string;
  subjectCN: string;
  validFrom: string;
  validTo: string;
  cnpj: string | null;
  expired: boolean;
};

export function parsePfxCertificate(pfxPath: string, password: string, allowExpired = false): ParsedPfx {
  if (!pfxPath || !fs.existsSync(pfxPath)) {
    throw new Error("Arquivo de certificado A1 (.pfx/.p12) não encontrado.");
  }
  const der = fs.readFileSync(pfxPath).toString("binary");
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(der);
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password || "");
  } catch {
    throw new Error("Não foi possível abrir o certificado A1. Verifique o arquivo .pfx e a senha.");
  }
  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]
    || p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag];
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag];
  if (!keyBags?.length || !keyBags[0].key || !certBags?.length) {
    throw new Error("Certificado A1 inválido: chave privada ou certificado X.509 ausente.");
  }
  const keyBag = keyBags[0];
  const privKey = keyBag.key!;
  const keyLocalId = keyBag.attributes?.localKeyId?.[0];

  // Match the leaf X.509 certificate corresponding to the private key (by localKeyId or RSA modulus)
  let matchedCert: forge.pki.Certificate | undefined;
  if (keyLocalId) {
    matchedCert = certBags.find((cb) => cb.cert && cb.attributes?.localKeyId?.[0] === keyLocalId)?.cert;
  }
  if (!matchedCert && (privKey as any).n) {
    const keyModHex = (privKey as any).n.toString(16);
    matchedCert = certBags.find((cb) => cb.cert && (cb.cert.publicKey as any)?.n?.toString(16) === keyModHex)?.cert;
  }
  const cert = matchedCert || certBags.find((cb) => cb.cert)?.cert;
  if (!cert) throw new Error("Certificado X.509 não encontrado no arquivo A1.");

  const now = new Date();
  const expired = now > cert.validity.notAfter || now < cert.validity.notBefore;
  if (expired && !allowExpired) {
    throw new Error(`Certificado digital A1 expirado ou fora da validade (venceu em ${cert.validity.notAfter.toLocaleDateString("pt-BR")}).`);
  }

  const cnAttr = cert.subject.getField("CN");
  const subjectCN = String(cnAttr?.value || "Certificado A1");
  const cnpjMatch = subjectCN.match(/(\d{14})/);
  return {
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(privKey),
    subjectCN,
    validFrom: cert.validity.notBefore.toISOString(),
    validTo: cert.validity.notAfter.toISOString(),
    cnpj: cnpjMatch ? cnpjMatch[1] : null,
    expired
  };
}

export function mod11CheckDigit(key43: string): string {
  let weight = 2;
  let sum = 0;
  for (let i = key43.length - 1; i >= 0; i--) {
    sum += Number(key43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const mod = sum % 11;
  return mod < 2 ? "0" : String(11 - mod);
}

const PROHIBITED_CNF = new Set([
  "00000000", "11111111", "22222222", "33333333", "44444444", "55555555",
  "66666666", "77777777", "88888888", "99999999", "12345678", "23456789",
  "34567890", "45678901", "56789012", "67890123", "78901234", "89012345",
  "90123456", "01234567", "98765432", "87654321"
]);

export function generateSafeCnf(nNF: number): string {
  const nNF8 = String(nNF).padStart(8, "0").slice(-8);
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = String(crypto.randomInt(10000000, 99999999));
    if (candidate !== nNF8 && !PROHIBITED_CNF.has(candidate)) return candidate;
  }
  return "48291735";
}

function isValidGtin(code: string): boolean {
  const clean = code.trim();
  if (!/^\d{8}$|^\d{12,14}$/.test(clean)) return false;
  // Prefix "2" EAN-13 are in-store scale barcodes, not valid GS1 GTINs for SEFAZ
  if (clean.length === 13 && clean.startsWith("2")) return false;
  const digits = clean.split("").map(Number);
  const checkDigit = digits.pop()!;
  let sum = 0;
  for (let i = digits.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === checkDigit;
}

export function buildAccessKey(params: {
  cUF: string;
  issueDate: Date;
  cnpj: string;
  serie: number;
  nNF: number;
  tpEmis: 1 | 9;
  cNF?: string;
}): string {
  const yy = String(params.issueDate.getFullYear()).slice(-2);
  const mm = String(params.issueDate.getMonth() + 1).padStart(2, "0");
  const cleanCnpj = params.cnpj.replace(/\D/g, "").padStart(14, "0").slice(0, 14);
  const cNF = (params.cNF || generateSafeCnf(params.nNF)).padStart(8, "0").slice(0, 8);
  const base43 =
    params.cUF.padStart(2, "0") +
    yy + mm +
    cleanCnpj +
    "65" +
    String(params.serie).padStart(3, "0") +
    String(params.nNF).padStart(9, "0") +
    String(params.tpEmis) +
    cNF;
  return base43 + mod11CheckDigit(base43);
}

function xmlEsc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isoDateTimeBr(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const tzMinutes = -date.getTimezoneOffset();
  const sign = tzMinutes >= 0 ? "+" : "-";
  const absMin = Math.abs(tzMinutes);
  const tz = `${sign}${pad(Math.floor(absMin / 60))}:${pad(absMin % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${tz}`;
}

function mapPaymentCode(method: string, isDynamicPix = false): { tPag: string; xPag?: string } {
  switch (method) {
    case "Dinheiro": return { tPag: "01" };
    case "Crédito": return { tPag: "03" };
    case "Débito": return { tPag: "04" };
    case "Crediário":
    case "Crédito Loja": return { tPag: "05" };
    case "PIX": return { tPag: isDynamicPix ? "17" : "20" };
    default: return { tPag: "99", xPag: (method || "Outros").slice(0, 60) };
  }
}

function mapCardBrandCode(brand?: string | null): string | null {
  const b = String(brand || "").toLowerCase();
  if (b.includes("visa")) return "01";
  if (b.includes("master")) return "02";
  if (b.includes("amex") || b.includes("american")) return "03";
  if (b.includes("elo")) return "06";
  if (b.includes("hiper")) return "07";
  return null;
}

export type FiscalEmitConfig = {
  environment: 1 | 2;
  uf: string;
  cnpj: string;
  ie: string;
  legal_name: string;
  trade_name: string;
  crt: 1 | 2 | 3;
  street: string;
  street_number: string;
  neighborhood: string;
  city_name: string;
  city_ibge: string;
  zip_code: string;
  phone?: string | null;
  serie: number;
  csc_id: string;
  csc_token: string;
  respTecCnpj?: string;
  respTecContato?: string;
  respTecEmail?: string;
  respTecFone?: string;
};

export type FiscalSalePayload = {
  nNF: number;
  tpEmis: 1 | 9;
  contingencyReason?: string;
  issueDate: Date;
  customerDocument?: string | null;
  customerName?: string | null;
  items: Array<{
    name: string;
    sku: string;
    barcode?: string | null;
    ncm: string;
    cest?: string | null;
    cfop: string;
    csosn: string;
    unit: string;
    origin: string;
    quantity: number;
    unitPrice: number;
    grossTotal: number;
    discountAmount: number;
  }>;
  saleDiscount: number;
  payments: Array<{ method: string; amount: number; cardBrand?: string | null; nsu?: string | null; provider?: string | null }>;
  changeAmount: number;
  total: number;
  appVersion?: string;
};

function buildIcmsXml(crt: 1 | 2 | 3, orig: string, csosnOrCst: string, vItem: number): string {
  if (crt === 3) {
    const cst = csosnOrCst.padStart(2, "0").slice(-2);
    if (cst === "40" || cst === "41" || cst === "50") {
      return `<ICMS><ICMS40><orig>${orig}</orig><CST>${cst}</CST></ICMS40></ICMS>`;
    }
    if (cst === "60") {
      return `<ICMS><ICMS60><orig>${orig}</orig><CST>60</CST><vBCSTRet>0.00</vBCSTRet><pST>0.00</pST><vICMSSubstituto>0.00</vICMSSubstituto><vICMSSTRet>0.00</vICMSSTRet></ICMS60></ICMS>`;
    }
    return `<ICMS><ICMS00><orig>${orig}</orig><CST>00</CST><modBC>3</modBC><vBC>${vItem.toFixed(2)}</vBC><pICMS>18.00</pICMS><vICMS>${(vItem * 0.18).toFixed(2)}</vICMS></ICMS00></ICMS>`;
  }
  const csosn = csosnOrCst || "102";
  if (csosn === "500") {
    return `<ICMS><ICMSSN500><orig>${orig}</orig><CSOSN>500</CSOSN><vBCSTRet>0.00</vBCSTRet><pST>0.00</pST><vICMSSubstituto>0.00</vICMSSubstituto><vICMSSTRet>0.00</vICMSSTRet></ICMSSN500></ICMS>`;
  }
  if (csosn === "101") {
    return `<ICMS><ICMSSN101><orig>${orig}</orig><CSOSN>101</CSOSN><pCredSN>0.00</pCredSN><vCredICMSSN>0.00</vCredICMSSN></ICMSSN101></ICMS>`;
  }
  if (csosn === "900") {
    return `<ICMS><ICMSSN900><orig>${orig}</orig><CSOSN>900</CSOSN></ICMSSN900></ICMS>`;
  }
  const valid102 = ["102", "103", "300", "400"].includes(csosn) ? csosn : "102";
  return `<ICMS><ICMSSN102><orig>${orig}</orig><CSOSN>${valid102}</CSOSN></ICMSSN102></ICMS>`;
}

export function buildUnsignedNfceXml(config: FiscalEmitConfig, sale: FiscalSalePayload): { chave: string; xml: string; cNF: string; vNF: number } {
  const cUF = UF_CODES[config.uf.toUpperCase()] || "35";
  const cNF = generateSafeCnf(sale.nNF);
  const chave = buildAccessKey({
    cUF,
    issueDate: sale.issueDate,
    cnpj: config.cnpj,
    serie: config.serie,
    nNF: sale.nNF,
    tpEmis: sale.tpEmis,
    cNF
  });
  const cDV = chave.slice(-1);
  const dhEmi = isoDateTimeBr(sale.issueDate);
  const cleanCnpj = config.cnpj.replace(/\D/g, "");
  const cleanIe = config.ie.replace(/\D/g, "");
  const cleanCep = config.zip_code.replace(/\D/g, "").padStart(8, "0").slice(0, 8);
  const cleanIbge = config.city_ibge.replace(/\D/g, "").padStart(7, "0").slice(0, 7);
  const phoneDigits = (config.phone || "").replace(/\D/g, "").slice(0, 14);

  const itemsGrossCents = sale.items.reduce((s, it) => s + Math.round(it.grossTotal * 100), 0);
  let remainingSaleDiscountCents = Math.round(sale.saleDiscount * 100);

  let vProdTotalCents = 0;
  let vDescTotalCents = 0;
  let vBcTotal = 0;
  let vIcmsTotal = 0;

  const detXml = sale.items.map((item, idx) => {
    const isLast = idx === sale.items.length - 1;
    const itemGrossCents = Math.round(item.grossTotal * 100);
    const baseDiscCents = Math.round(item.discountAmount * 100);
    let extraDiscCents = 0;
    if (remainingSaleDiscountCents > 0 && itemsGrossCents > 0) {
      extraDiscCents = isLast
        ? remainingSaleDiscountCents
        : Math.round((itemGrossCents / itemsGrossCents) * Math.round(sale.saleDiscount * 100));
      extraDiscCents = Math.min(remainingSaleDiscountCents, Math.max(0, itemGrossCents - baseDiscCents), extraDiscCents);
      remainingSaleDiscountCents -= extraDiscCents;
    }
    const itemDescCents = baseDiscCents + extraDiscCents;
    vProdTotalCents += itemGrossCents;
    vDescTotalCents += itemDescCents;

    const vProd = itemGrossCents / 100;
    const itemDesc = itemDescCents / 100;
    const vItemNet = Math.max(0, (itemGrossCents - itemDescCents) / 100);

    const xProd = config.environment === 2 && idx === 0
      ? "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL"
      : item.name.slice(0, 120);
    const rawBc = (item.barcode || "").trim();
    const ean = isValidGtin(rawBc) ? rawBc : "SEM GTIN";
    const ncm = (item.ncm || "61091000").replace(/\D/g, "").padStart(8, "0").slice(0, 8);
    const cest = (item.cest || "").replace(/\D/g, "").slice(0, 7);
    const cfop = (item.cfop || "5102").replace(/\D/g, "").padStart(4, "0").slice(0, 4);
    const csosn = (item.csosn || "102").replace(/\D/g, "").slice(0, 3);
    const orig = (item.origin || "0").replace(/\D/g, "").slice(0, 1) || "0";
    const uCom = (item.unit || "UN").trim().toUpperCase().slice(0, 6) || "UN";

    const icmsTag = buildIcmsXml(config.crt, orig, csosn, vItemNet);
    if (config.crt === 3 && !["40", "41", "50", "60"].includes(csosn.padStart(2, "0").slice(-2))) {
      vBcTotal += vItemNet;
      vIcmsTotal += Math.round(vItemNet * 0.18 * 100) / 100;
    }

    return `<det nItem="${idx + 1}">` +
      `<prod>` +
      `<cProd>${xmlEsc(item.sku.slice(0, 60))}</cProd>` +
      `<cEAN>${ean}</cEAN>` +
      `<xProd>${xmlEsc(xProd)}</xProd>` +
      `<NCM>${ncm}</NCM>` +
      (cest.length === 7 ? `<CEST>${cest}</CEST>` : "") +
      `<CFOP>${cfop}</CFOP>` +
      `<uCom>${xmlEsc(uCom)}</uCom>` +
      `<qCom>${item.quantity.toFixed(4)}</qCom>` +
      `<vUnCom>${item.unitPrice.toFixed(4)}</vUnCom>` +
      `<vProd>${vProd.toFixed(2)}</vProd>` +
      `<cEANTrib>${ean}</cEANTrib>` +
      `<uTrib>${xmlEsc(uCom)}</uTrib>` +
      `<qTrib>${item.quantity.toFixed(4)}</qTrib>` +
      `<vUnTrib>${item.unitPrice.toFixed(4)}</vUnTrib>` +
      (itemDesc > 0 ? `<vDesc>${itemDesc.toFixed(2)}</vDesc>` : "") +
      `<indTot>1</indTot>` +
      `</prod>` +
      `<imposto>${icmsTag}<PIS><PISOutr><CST>49</CST><vBC>0.00</vBC><pPIS>0.00</pPIS><vPIS>0.00</vPIS></PISOutr></PIS><COFINS><COFINSOutr><CST>49</CST><vBC>0.00</vBC><pCOFINS>0.00</pCOFINS><vCOFINS>0.00</vCOFINS></COFINSOutr></COFINS></imposto>` +
      `</det>`;
  }).join("");

  const vProdTotal = vProdTotalCents / 100;
  const vDescTotal = vDescTotalCents / 100;
  const vNF = Math.max(0, vProdTotalCents - vDescTotalCents) / 100;

  const docDigits = (sale.customerDocument || "").replace(/\D/g, "");
  let destXml = "";
  if (docDigits.length === 11 || docDigits.length === 14) {
    const idTag = docDigits.length === 11 ? `<CPF>${docDigits}</CPF>` : `<CNPJ>${docDigits}</CNPJ>`;
    const destName = config.environment === 2
      ? "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL"
      : (sale.customerName || "CONSUMIDOR").slice(0, 60);
    destXml = `<dest>${idTag}<xNome>${xmlEsc(destName)}</xNome><indIEDest>9</indIEDest></dest>`;
  }

  // Ensure contingency xJust is always >= 15 chars (SEFAZ XSD minimum)
  const rawJust = (sale.contingencyReason || "Falha de comunicacao com a SEFAZ no terminal PDV").trim();
  const safeJust = rawJust.length >= 15 ? rawJust.slice(0, 256) : `Contingencia offline PDV: ${rawJust}`.slice(0, 256);
  const contingencyXml = sale.tpEmis === 9 ? `<dhCont>${dhEmi}</dhCont><xJust>${xmlEsc(safeJust)}</xJust>` : "";

  // CRITICAL SEFAZ RULE: SUM(vPag) - vTroco MUST EQUAL vNF.
  // Add changeAmount to the cash payment line (vPag = cash_received) so SEFAZ accepts cash sales with change!
  let changeAddedToCash = false;
  const changeAmt = Math.max(0, Math.round(Number(sale.changeAmount || 0) * 100) / 100);
  const detPagXml = sale.payments.length
    ? sale.payments.map((p) => {
        const isDynamicPix = p.method === "PIX" && Boolean(p.provider && p.provider !== "static");
        const { tPag, xPag } = mapPaymentCode(p.method, isDynamicPix);
        let vPagVal = Math.round(Number(p.amount) * 100) / 100;
        if (tPag === "01" && changeAmt > 0 && !changeAddedToCash) {
          vPagVal = Math.round((vPagVal + changeAmt) * 100) / 100;
          changeAddedToCash = true;
        }
        const tBand = mapCardBrandCode(p.cardBrand);
        const cAut = p.nsu ? p.nsu.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20) : "";
        const cardExtra = (tPag === "03" || tPag === "04")
          ? `<card><tpIntegra>2</tpIntegra>${tBand ? `<tBand>${tBand}</tBand>` : ""}${cAut ? `<cAut>${xmlEsc(cAut)}</cAut>` : ""}</card>`
          : "";
        return `<detPag><indPag>0</indPag><tPag>${tPag}</tPag>${xPag ? `<xPag>${xmlEsc(xPag)}</xPag>` : ""}<vPag>${vPagVal.toFixed(2)}</vPag>${cardExtra}</detPag>`;
      }).join("")
    : `<detPag><tPag>90</tPag><vPag>0.00</vPag></detPag>`;

  const pagXml = `<pag>${detPagXml}${changeAmt > 0 && changeAddedToCash ? `<vTroco>${changeAmt.toFixed(2)}</vTroco>` : ""}</pag>`;

  const respTecXml = config.respTecCnpj
    ? `<infRespTec><CNPJ>${config.respTecCnpj.replace(/\D/g, "").slice(0, 14)}</CNPJ><xContato>${xmlEsc((config.respTecContato || "SMKON Sistemas").slice(0, 60))}</xContato><email>${xmlEsc((config.respTecEmail || "suporte@smkon.com.br").slice(0, 60))}</email><fone>${(config.respTecFone || "11999999999").replace(/\D/g, "").slice(0, 14)}</fone></infRespTec>`
    : "";

  const verProc = `SMKON-PDV-${sale.appVersion || "2.8.3"}`.slice(0, 20);

  const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe">` +
    `<infNFe Id="NFe${chave}" versao="4.00">` +
    `<ide>` +
    `<cUF>${cUF}</cUF><cNF>${cNF}</cNF><natOp>VENDA DE MERCADORIA</natOp><mod>65</mod>` +
    `<serie>${config.serie}</serie><nNF>${sale.nNF}</nNF><dhEmi>${dhEmi}</dhEmi><tpNF>1</tpNF>` +
    `<idDest>1</idDest><cMunFG>${cleanIbge}</cMunFG><tpImp>4</tpImp><tpEmis>${sale.tpEmis}</tpEmis>` +
    `<cDV>${cDV}</cDV><tpAmb>${config.environment}</tpAmb><finNFe>1</finNFe><indFinal>1</indFinal>` +
    `<indPres>1</indPres><procEmi>0</procEmi><verProc>${xmlEsc(verProc)}</verProc>${contingencyXml}` +
    `</ide>` +
    `<emit>` +
    `<CNPJ>${cleanCnpj}</CNPJ>` +
    `<xNome>${xmlEsc(config.legal_name.slice(0, 60))}</xNome>` +
    (config.trade_name ? `<xFant>${xmlEsc(config.trade_name.slice(0, 60))}</xFant>` : "") +
    `<enderEmit><xLgr>${xmlEsc(config.street.slice(0, 60))}</xLgr><nro>${xmlEsc(config.street_number.slice(0, 60))}</nro>` +
    `<xBairro>${xmlEsc(config.neighborhood.slice(0, 60))}</xBairro><cMun>${cleanIbge}</cMun>` +
    `<xMun>${xmlEsc(config.city_name.slice(0, 60))}</xMun><UF>${xmlEsc(config.uf.toUpperCase())}</UF>` +
    `<CEP>${cleanCep}</CEP><cPais>1058</cPais><xPais>BRASIL</xPais>` +
    (phoneDigits.length >= 6 ? `<fone>${phoneDigits}</fone>` : "") +
    `</enderEmit>` +
    `<IE>${cleanIe}</IE><CRT>${config.crt}</CRT>` +
    `</emit>` +
    destXml +
    detXml +
    `<total><ICMSTot><vBC>${vBcTotal.toFixed(2)}</vBC><vICMS>${vIcmsTotal.toFixed(2)}</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>${vProdTotal.toFixed(2)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>${vDescTotal.toFixed(2)}</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>${vNF.toFixed(2)}</vNF></ICMSTot></total>` +
    `<transp><modFrete>9</modFrete></transp>` +
    pagXml +
    `<infAdic><infCpl>Documento emitido pelo SMKON PDV.</infCpl></infAdic>` +
    respTecXml +
    `</infNFe></NFe>`;

  return { chave, xml, cNF, vNF };
}

export function signXmlNode(xml: string, refXpath: string, refUri: string, certPem: string, keyPem: string): { signedXml: string; digestValueBase64: string } {
  const sig = new SignedXml({
    privateKey: keyPem,
    publicCert: certPem,
    signatureAlgorithm: "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
    canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
    getKeyInfoContent: (args) => {
      const b64 = String(args?.publicCert || certPem || "")
        .replace(/-----BEGIN CERTIFICATE-----/g, "")
        .replace(/-----END CERTIFICATE-----/g, "")
        .replace(/\s+/g, "");
      return `<X509Data><X509Certificate>${b64}</X509Certificate></X509Data>`;
    }
  });
  sig.addReference({
    xpath: refXpath,
    transforms: [
      "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
      "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
    ],
    digestAlgorithm: "http://www.w3.org/2000/09/xmldsig#sha1",
    uri: refUri
  });
  sig.computeSignature(xml, { location: { reference: refXpath, action: "after" } });
  const signedXml = sig.getSignedXml();
  const digMatch = signedXml.match(/<DigestValue>([^<]+)<\/DigestValue>/);
  return { signedXml, digestValueBase64: digMatch?.[1] || "" };
}

export function appendQrCodeToSignedNfce(params: {
  signedXml: string;
  chave: string;
  environment: 1 | 2;
  uf: string;
  tpEmis: 1 | 9;
  cscId: string;
  cscToken: string;
  issueDate: Date;
  vNF: number;
  digestValueBase64: string;
}): { finalXml: string; qrCodeUrl: string; urlChave: string } {
  const endpoints = getNfceEndpoints(params.uf, params.environment);
  const idToken = String(Number(params.cscId.replace(/\D/g, "")) || params.cscId.trim());
  const csc = params.cscToken.trim();
  let qrBody: string;
  if (params.tpEmis === 9) {
    const dia = String(params.issueDate.getDate()).padStart(2, "0");
    // SEFAZ QR Code v2 spec (NT 2015.002): digVal is the UTF-8 hex representation of the Base64 DigestValue string (56 hex chars)
    const digHex = Buffer.from(params.digestValueBase64.trim(), "utf8").toString("hex");
    const raw = `${params.chave}|2|${params.environment}|${dia}|${params.vNF.toFixed(2)}|${digHex}|${idToken}`;
    const hash = crypto.createHash("sha1").update(raw + csc).digest("hex").toUpperCase();
    qrBody = `${raw}|${hash}`;
  } else {
    const raw = `${params.chave}|2|${params.environment}|${idToken}`;
    const hash = crypto.createHash("sha1").update(raw + csc).digest("hex").toUpperCase();
    qrBody = `${raw}|${hash}`;
  }
  const qrCodeUrl = `${endpoints.qrCode}?p=${qrBody}`;
  const supl = `<infNFeSupl><qrCode><![CDATA[${qrCodeUrl}]]></qrCode><urlChave>${endpoints.urlChave}</urlChave></infNFeSupl>`;
  const finalXml = params.signedXml.replace("<Signature", `${supl}<Signature`);
  return { finalXml, qrCodeUrl, urlChave: endpoints.urlChave };
}

function sendSoapRequest(urlString: string, soapEnvelope: string, soapAction: string, certPem: string, keyPem: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const body = Buffer.from(soapEnvelope, "utf8");
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: "POST",
        cert: certPem,
        key: keyPem,
        timeout: 20_000,
        headers: {
          "Content-Type": `application/soap+xml; charset=utf-8; action="${soapAction}"`,
          "Content-Length": body.length
        }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if ((res.statusCode || 500) >= 400) {
            const err: any = new Error(`SEFAZ HTTP ${res.statusCode}: ${text.slice(0, 300)}`);
            err.httpStatus = res.statusCode;
            reject(err);
            return;
          }
          resolve(text);
        });
      }
    );
    req.on("timeout", () => {
      const err: any = new Error("Tempo limite excedido ao conectar na SEFAZ.");
      err.isNetworkTimeout = true;
      req.destroy(err);
    });
    req.on("error", (err: any) => {
      err.isNetworkError = true;
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

// Namespace-aware tag extraction (matches <cStat>, <ns2:cStat>, <nfe:cStat attr="...">)
function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:[a-zA-Z0-9_-]+:)?${tag}>`));
  return match ? match[1].trim() : null;
}

export async function transmitNfceToSefaz(params: {
  finalNfeXml: string;
  uf: string;
  environment: 1 | 2;
  certPem: string;
  keyPem: string;
}): Promise<{ cStat: string; xMotivo: string; nProt: string | null; dhRecbto: string | null; responseXml: string; nfeProcXml: string | null }> {
  const endpoints = getNfceEndpoints(params.uf, params.environment);
  const idLote = String(Date.now()).slice(-15);
  const soap = `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4">` +
    `<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><idLote>${idLote}</idLote><indSinc>1</indSinc>${params.finalNfeXml}</enviNFe>` +
    `</nfeDadosMsg></soap12:Body></soap12:Envelope>`;

  const responseXml = await sendSoapRequest(
    endpoints.autorizacao,
    soap,
    "http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote",
    params.certPem,
    params.keyPem
  );
  const protMatch = responseXml.match(/<(?:[a-zA-Z0-9_-]+:)?protNFe[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?protNFe>/);
  const protXml = protMatch ? protMatch[0] : "";
  const cStat = extractXmlTag(protXml || responseXml, "cStat") || "";
  const xMotivo = extractXmlTag(protXml || responseXml, "xMotivo") || "Resposta sem motivo detalhado.";
  const nProt = extractXmlTag(protXml, "nProt");
  const dhRecbto = extractXmlTag(protXml, "dhRecbto");
  const isAuthorized = cStat === "100" || cStat === "150";
  const nfeProcXml = isAuthorized && protXml
    ? `<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">${params.finalNfeXml}${protXml}</nfeProc>`
    : null;
  return { cStat, xMotivo, nProt, dhRecbto, responseXml, nfeProcXml };
}

export async function consultNfceProtocol(params: {
  chave: string;
  uf: string;
  environment: 1 | 2;
  certPem: string;
  keyPem: string;
}): Promise<{ cStat: string; xMotivo: string; nProt: string | null; protXml: string | null }> {
  const endpoints = getNfceEndpoints(params.uf, params.environment);
  const soap = `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4">` +
    `<consSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${params.environment}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${params.chave}</chNFe></consSitNFe>` +
    `</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
  const responseXml = await sendSoapRequest(
    endpoints.consulta,
    soap,
    "http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4/nfeConsultaNF",
    params.certPem,
    params.keyPem
  );
  const protMatch = responseXml.match(/<(?:[a-zA-Z0-9_-]+:)?protNFe[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?protNFe>/);
  const protXml = protMatch ? protMatch[0] : null;
  return {
    cStat: extractXmlTag(protXml || responseXml, "cStat") || "",
    xMotivo: extractXmlTag(protXml || responseXml, "xMotivo") || "Sem motivo detalhado.",
    nProt: protXml ? extractXmlTag(protXml, "nProt") : null,
    protXml
  };
}

export async function inutilizeNfceRange(params: {
  uf: string;
  environment: 1 | 2;
  cnpj: string;
  serie: number;
  startNumber: number;
  endNumber: number;
  reason: string;
  certPem: string;
  keyPem: string;
}): Promise<{ cStat: string; xMotivo: string; nProt: string | null; responseXml: string }> {
  const cUF = UF_CODES[params.uf.toUpperCase()] || "35";
  const ano = String(new Date().getFullYear()).slice(-2);
  const cleanCnpj = params.cnpj.replace(/\D/g, "").padStart(14, "0").slice(0, 14);
  const serie3 = String(params.serie).padStart(3, "0");
  const nIni9 = String(params.startNumber).padStart(9, "0");
  const nFin9 = String(params.endNumber).padStart(9, "0");
  const inutId = `ID${cUF}${ano}${cleanCnpj}65${serie3}${nIni9}${nFin9}`;
  const cleanReason = String(params.reason || "").trim();
  if (cleanReason.length < 15) throw new Error("Justificativa de inutilização deve ter no mínimo 15 caracteres.");

  const inutXml = `<inutNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">` +
    `<infInut Id="${inutId}">` +
    `<tpAmb>${params.environment}</tpAmb><xServ>INUTILIZAR</xServ><cUF>${cUF}</cUF><ano>${ano}</ano>` +
    `<CNPJ>${cleanCnpj}</CNPJ><mod>65</mod><serie>${params.serie}</serie>` +
    `<nNFIni>${params.startNumber}</nNFIni><nNFFin>${params.endNumber}</nNFFin>` +
    `<xJust>${xmlEsc(cleanReason.slice(0, 255))}</xJust>` +
    `</infInut></inutNFe>`;
  const { signedXml } = signXmlNode(inutXml, "//*[local-name(.)='infInut']", `#${inutId}`, params.certPem, params.keyPem);
  const endpoints = getNfceEndpoints(params.uf, params.environment);
  const soap = `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4">${signedXml}</nfeDadosMsg>` +
    `</soap12:Body></soap12:Envelope>`;
  const responseXml = await sendSoapRequest(
    endpoints.inutilizacao,
    soap,
    "http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4/nfeInutilizacaoNF",
    params.certPem,
    params.keyPem
  );
  return {
    cStat: extractXmlTag(responseXml, "cStat") || "",
    xMotivo: extractXmlTag(responseXml, "xMotivo") || "Sem motivo detalhado.",
    nProt: extractXmlTag(responseXml, "nProt"),
    responseXml
  };
}

export async function checkSefazStatus(params: {
  uf: string;
  environment: 1 | 2;
  certPem: string;
  keyPem: string;
}): Promise<{ cStat: string; xMotivo: string; online: boolean }> {
  const cUF = UF_CODES[params.uf.toUpperCase()] || "35";
  const endpoints = getNfceEndpoints(params.uf, params.environment);
  const soap = `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4">` +
    `<consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${params.environment}</tpAmb><cUF>${cUF}</cUF><xServ>STATUS</xServ></consStatServ>` +
    `</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
  const responseXml = await sendSoapRequest(
    endpoints.status,
    soap,
    "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF",
    params.certPem,
    params.keyPem
  );
  const cStat = extractXmlTag(responseXml, "cStat") || "";
  const xMotivo = extractXmlTag(responseXml, "xMotivo") || "Sem resposta.";
  return { cStat, xMotivo, online: cStat === "107" };
}

export async function cancelNfceOnSefaz(params: {
  chave: string;
  nProt: string;
  reason: string;
  cnpj: string;
  uf: string;
  environment: 1 | 2;
  certPem: string;
  keyPem: string;
}): Promise<{ cStat: string; xMotivo: string; nProt: string | null; responseXml: string }> {
  const cOrgao = UF_CODES[params.uf.toUpperCase()] || "35";
  const cleanCnpj = params.cnpj.replace(/\D/g, "");
  const eventId = `ID110111${params.chave}01`;
  const dhEvento = isoDateTimeBr(new Date());
  const eventoXml = `<evento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">` +
    `<infEvento Id="${eventId}">` +
    `<cOrgao>${cOrgao}</cOrgao><tpAmb>${params.environment}</tpAmb><CNPJ>${cleanCnpj}</CNPJ>` +
    `<chNFe>${params.chave}</chNFe><dhEvento>${dhEvento}</dhEvento><tpEvento>110111</tpEvento>` +
    `<nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>` +
    `<detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>${xmlEsc(params.nProt)}</nProt><xJust>${xmlEsc(params.reason.trim().slice(0, 255))}</xJust></detEvento>` +
    `</infEvento></evento>`;
  const { signedXml } = signXmlNode(eventoXml, "//*[local-name(.)='infEvento']", `#${eventId}`, params.certPem, params.keyPem);
  const idLote = String(Date.now()).slice(-15);
  const endpoints = getNfceEndpoints(params.uf, params.environment);
  const soap = `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">` +
    `<envEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>${idLote}</idLote>${signedXml}</envEvento>` +
    `</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
  const responseXml = await sendSoapRequest(
    endpoints.evento,
    soap,
    "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento",
    params.certPem,
    params.keyPem
  );
  const retEvento = responseXml.match(/<(?:[a-zA-Z0-9_-]+:)?retEvento[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?retEvento>/)?.[0] || responseXml;
  return {
    cStat: extractXmlTag(retEvento, "cStat") || "",
    xMotivo: extractXmlTag(retEvento, "xMotivo") || "Sem motivo detalhado.",
    nProt: extractXmlTag(retEvento, "nProt"),
    responseXml
  };
}
