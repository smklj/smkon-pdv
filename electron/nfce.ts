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

type NfceEndpoints = {
  autorizacao: string;
  evento: string;
  qrCode: string;
  urlChave: string;
};

const SVRS_PROD: NfceEndpoints = {
  autorizacao: "https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx",
  evento: "https://nfce.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx",
  qrCode: "https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx",
  urlChave: "https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx"
};

const SVRS_HOM: NfceEndpoints = {
  autorizacao: "https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx",
  evento: "https://nfce-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx",
  qrCode: "https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx",
  urlChave: "https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx"
};

export function getNfceEndpoints(uf: string, env: 1 | 2): NfceEndpoints {
  const code = (uf || "SP").toUpperCase();
  const prod = env === 1;
  if (code === "SP") {
    return prod
      ? {
          autorizacao: "https://nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx",
          evento: "https://nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx",
          qrCode: "https://www.nfce.fazenda.sp.gov.br/qrcode",
          urlChave: "https://www.nfce.fazenda.sp.gov.br/consulta"
        }
      : {
          autorizacao: "https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx",
          evento: "https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx",
          qrCode: "https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode",
          urlChave: "https://www.homologacao.nfce.fazenda.sp.gov.br/consulta"
        };
  }
  if (code === "PR") {
    return prod
      ? {
          autorizacao: "https://nfce.sefa.pr.gov.br/nfce/NFeAutorizacao4",
          evento: "https://nfce.sefa.pr.gov.br/nfce/NFeRecepcaoEvento4",
          qrCode: "http://www.fazenda.pr.gov.br/nfce/qrcode",
          urlChave: "http://www.fazenda.pr.gov.br/nfce/consulta"
        }
      : {
          autorizacao: "https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeAutorizacao4",
          evento: "https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeRecepcaoEvento4",
          qrCode: "http://www.fazenda.pr.gov.br/nfce/qrcode",
          urlChave: "http://www.fazenda.pr.gov.br/nfce/consulta"
        };
  }
  if (code === "MG") {
    return prod
      ? {
          autorizacao: "https://nfce.fazenda.mg.gov.br/nfce/services/NFeAutorizacao4",
          evento: "https://nfce.fazenda.mg.gov.br/nfce/services/NFeRecepcaoEvento4",
          qrCode: "https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml",
          urlChave: "https://portalsped.fazenda.mg.gov.br/portalnfce"
        }
      : {
          autorizacao: "https://hnfce.fazenda.mg.gov.br/nfce/services/NFeAutorizacao4",
          evento: "https://hnfce.fazenda.mg.gov.br/nfce/services/NFeRecepcaoEvento4",
          qrCode: "https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml",
          urlChave: "https://portalsped.fazenda.mg.gov.br/portalnfce"
        };
  }
  if (code === "RS") {
    return prod ? SVRS_PROD : SVRS_HOM;
  }
  if (code === "RJ") {
    return {
      autorizacao: (prod ? SVRS_PROD : SVRS_HOM).autorizacao,
      evento: (prod ? SVRS_PROD : SVRS_HOM).evento,
      qrCode: prod ? "http://www4.fazenda.rj.gov.br/consultaNFCe/QRCode" : "http://www4.fazenda.rj.gov.br/consultaNFCe/QRCode",
      urlChave: "http://www4.fazenda.rj.gov.br/consultaNFCe"
    };
  }
  return prod ? SVRS_PROD : SVRS_HOM;
}

export type ParsedPfx = {
  certPem: string;
  keyPem: string;
  subjectCN: string;
  validFrom: string;
  validTo: string;
  cnpj: string | null;
};

export function parsePfxCertificate(pfxPath: string, password: string): ParsedPfx {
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
  if (!keyBags?.length || !keyBags[0].key || !certBags?.length || !certBags[0].cert) {
    throw new Error("Certificado A1 inválido: chave privada ou certificado X.509 ausente.");
  }
  const cert = certBags[0].cert;
  const cnAttr = cert.subject.getField("CN");
  const subjectCN = String(cnAttr?.value || "Certificado A1");
  const cnpjMatch = subjectCN.match(/(\d{14})/);
  return {
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(keyBags[0].key),
    subjectCN,
    validFrom: cert.validity.notBefore.toISOString(),
    validTo: cert.validity.notAfter.toISOString(),
    cnpj: cnpjMatch ? cnpjMatch[1] : null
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
  const cNF = (params.cNF || String(Math.floor(10000000 + Math.random() * 89999999))).padStart(8, "0").slice(0, 8);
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

function mapPaymentCode(method: string): string {
  switch (method) {
    case "Dinheiro": return "01";
    case "Crédito": return "03";
    case "Débito": return "04";
    case "PIX": return "17";
    default: return "99";
  }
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
  payments: Array<{ method: string; amount: number }>;
  changeAmount: number;
  total: number;
};

export function buildUnsignedNfceXml(config: FiscalEmitConfig, sale: FiscalSalePayload): { chave: string; xml: string; cNF: string } {
  const cUF = UF_CODES[config.uf.toUpperCase()] || "35";
  const cNF = String(Math.floor(10000000 + Math.random() * 89999999));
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

  // Distribute sale-level discount proportionally across items for vProd - vDesc = vNF consistency
  const itemsGrossTotal = sale.items.reduce((s, it) => s + it.grossTotal, 0);
  let remainingSaleDiscount = Math.round(sale.saleDiscount * 100) / 100;

  let vProdTotal = 0;
  let vDescTotal = 0;

  const detXml = sale.items.map((item, idx) => {
    const isLast = idx === sale.items.length - 1;
    let extraDisc = 0;
    if (remainingSaleDiscount > 0 && itemsGrossTotal > 0) {
      extraDisc = isLast
        ? remainingSaleDiscount
        : Math.round(((item.grossTotal / itemsGrossTotal) * sale.saleDiscount) * 100) / 100;
      extraDisc = Math.min(remainingSaleDiscount, Math.max(0, item.grossTotal - item.discountAmount), extraDisc);
      remainingSaleDiscount = Math.round((remainingSaleDiscount - extraDisc) * 100) / 100;
    }
    const itemDesc = Math.round((item.discountAmount + extraDisc) * 100) / 100;
    const vProd = Math.round(item.grossTotal * 100) / 100;
    vProdTotal += vProd;
    vDescTotal += itemDesc;

    const xProd = config.environment === 2 && idx === 0
      ? "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL"
      : item.name.slice(0, 120);
    const ean = /^\d{8}$|^\d{12,14}$/.test((item.barcode || "").trim()) ? item.barcode!.trim() : "SEM GTIN";
    const ncm = (item.ncm || "61091000").replace(/\D/g, "").padStart(8, "0").slice(0, 8);
    const cfop = (item.cfop || "5102").replace(/\D/g, "").padStart(4, "0").slice(0, 4);
    const csosn = (item.csosn || "102").replace(/\D/g, "").slice(0, 3);
    const orig = (item.origin || "0").replace(/\D/g, "").slice(0, 1) || "0";
    const uCom = (item.unit || "UN").trim().toUpperCase().slice(0, 6) || "UN";

    const icmsTag = config.crt === 3
      ? `<ICMS><ICMS00><orig>${orig}</orig><CST>00</CST><modBC>3</modBC><vBC>0.00</vBC><pICMS>0.00</pICMS><vICMS>0.00</vICMS></ICMS00></ICMS>`
      : csosn === "500"
        ? `<ICMS><ICMSSN500><orig>${orig}</orig><CSOSN>500</CSOSN><vBCSTRet>0.00</vBCSTRet><pST>0.00</pST><vICMSSubstituto>0.00</vICMSSubstituto><vICMSSTRet>0.00</vICMSSTRet></ICMSSN500></ICMS>`
        : `<ICMS><ICMSSN102><orig>${orig}</orig><CSOSN>${xmlEsc(csosn)}</CSOSN></ICMSSN102></ICMS>`;

    return `<det nItem="${idx + 1}">` +
      `<prod>` +
      `<cProd>${xmlEsc(item.sku.slice(0, 60))}</cProd>` +
      `<cEAN>${ean}</cEAN>` +
      `<xProd>${xmlEsc(xProd)}</xProd>` +
      `<NCM>${ncm}</NCM>` +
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

  vProdTotal = Math.round(vProdTotal * 100) / 100;
  vDescTotal = Math.round(vDescTotal * 100) / 100;
  const vNF = Math.round(Math.max(0, vProdTotal - vDescTotal) * 100) / 100;

  const docDigits = (sale.customerDocument || "").replace(/\D/g, "");
  let destXml = "";
  if (docDigits.length === 11 || docDigits.length === 14) {
    const idTag = docDigits.length === 11 ? `<CPF>${docDigits}</CPF>` : `<CNPJ>${docDigits}</CNPJ>`;
    const destName = config.environment === 2
      ? "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL"
      : (sale.customerName || "CONSUMIDOR").slice(0, 60);
    destXml = `<dest>${idTag}<xNome>${xmlEsc(destName)}</xNome><indIEDest>9</indIEDest></dest>`;
  }

  const contingencyXml = sale.tpEmis === 9
    ? `<dhCont>${dhEmi}</dhCont><xJust>${xmlEsc((sale.contingencyReason || "Falha de comunicacao com a SEFAZ no terminal PDV").slice(0, 256))}</xJust>`
    : "";

  const detPagXml = sale.payments.length
    ? sale.payments.map((p) => {
        const tPag = mapPaymentCode(p.method);
        const cardExtra = (tPag === "03" || tPag === "04") ? `<card><tpIntegra>2</tpIntegra></card>` : "";
        return `<detPag><indPag>0</indPag><tPag>${tPag}</tPag><vPag>${p.amount.toFixed(2)}</vPag>${cardExtra}</detPag>`;
      }).join("")
    : `<detPag><tPag>90</tPag><vPag>0.00</vPag></detPag>`;

  const pagXml = `<pag>${detPagXml}${sale.changeAmount > 0 ? `<vTroco>${sale.changeAmount.toFixed(2)}</vTroco>` : ""}</pag>`;

  const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe">` +
    `<infNFe Id="NFe${chave}" versao="4.00">` +
    `<ide>` +
    `<cUF>${cUF}</cUF><cNF>${cNF}</cNF><natOp>VENDA DE MERCADORIA</natOp><mod>65</mod>` +
    `<serie>${config.serie}</serie><nNF>${sale.nNF}</nNF><dhEmi>${dhEmi}</dhEmi><tpNF>1</tpNF>` +
    `<idDest>1</idDest><cMunFG>${cleanIbge}</cMunFG><tpImp>4</tpImp><tpEmis>${sale.tpEmis}</tpEmis>` +
    `<cDV>${cDV}</cDV><tpAmb>${config.environment}</tpAmb><finNFe>1</finNFe><indFinal>1</indFinal>` +
    `<indPres>1</indPres><procEmi>0</procEmi><verProc>SMKON-PDV-2.8</verProc>${contingencyXml}` +
    `</ide>` +
    `<emit>` +
    `<CNPJ>${cleanCnpj}</CNPJ>` +
    `<xNome>${xmlEsc(config.legal_name.slice(0, 60))}</xNome>` +
    (config.trade_name ? `<xFant>${xmlEsc(config.trade_name.slice(0, 60))}</xFant>` : "") +
    `<enderEmit><xLgr>${xmlEsc(config.street.slice(0, 60))}</xLgr><nro>${xmlEsc(config.street_number.slice(0, 60))}</nro>` +
    `<xBairro>${xmlEsc(config.neighborhood.slice(0, 60))}</xBairro><cMun>${cleanIbge}</cMun>` +
    `<xMun>${xmlEsc(config.city_name.slice(0, 60))}</xMun><UF>${xmlEsc(config.uf.toUpperCase())}</UF>` +
    `<CEP>${cleanCep}</CEP><cPais>1058</cPais><xPais>BRASIL</xPais>` +
    (config.phone ? `<fone>${config.phone.replace(/\D/g, "").slice(0, 14)}</fone>` : "") +
    `</enderEmit>` +
    `<IE>${cleanIe}</IE><CRT>${config.crt}</CRT>` +
    `</emit>` +
    destXml +
    detXml +
    `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>${vProdTotal.toFixed(2)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>${vDescTotal.toFixed(2)}</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>${vNF.toFixed(2)}</vNF></ICMSTot></total>` +
    `<transp><modFrete>9</modFrete></transp>` +
    pagXml +
    `<infAdic><infCpl>Documento emitido pelo SMKON PDV.</infCpl></infAdic>` +
    `</infNFe></NFe>`;

  return { chave, xml, cNF };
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
    const digHex = Buffer.from(params.digestValueBase64, "base64").toString("hex");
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

function sendSoapRequest(urlString: string, soapEnvelope: string, certPem: string, keyPem: string): Promise<string> {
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
          "Content-Type": "application/soap+xml; charset=utf-8",
          "Content-Length": body.length
        }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if ((res.statusCode || 500) >= 400) {
            reject(new Error(`SEFAZ HTTP ${res.statusCode}: ${text.slice(0, 300)}`));
            return;
          }
          resolve(text);
        });
      }
    );
    req.on("timeout", () => { req.destroy(new Error("Tempo limite excedido ao conectar na SEFAZ.")); });
    req.on("error", (err) => reject(err));
    req.write(body);
    req.end();
  });
}

function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return match ? match[1] : null;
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

  const responseXml = await sendSoapRequest(endpoints.autorizacao, soap, params.certPem, params.keyPem);
  const protMatch = responseXml.match(/<protNFe[^>]*>[\s\S]*?<\/protNFe>/);
  const protXml = protMatch ? protMatch[0] : "";
  const cStat = extractXmlTag(protXml || responseXml, "cStat") || "";
  const xMotivo = extractXmlTag(protXml || responseXml, "xMotivo") || "Resposta sem motivo detalhado.";
  const nProt = extractXmlTag(protXml, "nProt");
  const dhRecbto = extractXmlTag(protXml, "dhRecbto");
  const nfeProcXml = cStat === "100" && protXml
    ? `<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">${params.finalNfeXml}${protXml}</nfeProc>`
    : null;
  return { cStat, xMotivo, nProt, dhRecbto, responseXml, nfeProcXml };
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
  const responseXml = await sendSoapRequest(endpoints.evento, soap, params.certPem, params.keyPem);
  const retEvento = responseXml.match(/<retEvento[^>]*>[\s\S]*?<\/retEvento>/)?.[0] || responseXml;
  return {
    cStat: extractXmlTag(retEvento, "cStat") || "",
    xMotivo: extractXmlTag(retEvento, "xMotivo") || "Sem motivo detalhado.",
    nProt: extractXmlTag(retEvento, "nProt"),
    responseXml
  };
}
