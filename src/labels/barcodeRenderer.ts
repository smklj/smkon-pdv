import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import type { BarcodeFormatType } from "./types";

export interface BarcodeValidationResult {
  valid: boolean;
  error?: string;
  normalizedValue: string;
}

export function validateBarcodeValue(value: string, format: BarcodeFormatType): BarcodeValidationResult {
  const clean = String(value || "").trim();
  if (!clean) {
    return { valid: false, error: "Código vazio.", normalizedValue: "" };
  }
  switch (format) {
    case "EAN13":
      if (!/^\d{12,13}$/.test(clean)) {
        return { valid: false, error: "EAN-13 exige 12 ou 13 dígitos numéricos.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean };
    case "EAN8":
      if (!/^\d{7,8}$/.test(clean)) {
        return { valid: false, error: "EAN-8 exige 7 ou 8 dígitos numéricos.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean };
    case "UPC":
      if (!/^\d{11,12}$/.test(clean)) {
        return { valid: false, error: "UPC-A exige 11 ou 12 dígitos numéricos.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean };
    case "UPCE":
      if (!/^\d{6,8}$/.test(clean)) {
        return { valid: false, error: "UPC-E exige 6 a 8 dígitos numéricos.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean };
    case "ITF":
      if (!/^\d+$/.test(clean) || clean.length % 2 !== 0) {
        return { valid: false, error: "ITF exige número par de dígitos.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean };
    case "CODE39":
      if (!/^[0-9A-Z\-. $/+%]+$/.test(clean.toUpperCase())) {
        return { valid: false, error: "CODE 39 aceita apenas A-Z, 0-9 e -. $/+%.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean.toUpperCase() };
    case "CODE128":
    default:
      // CODE128 supports ASCII 0-127
      if (!/^[\x20-\x7E]+$/.test(clean)) {
        return { valid: false, error: "CODE 128 aceita apenas caracteres ASCII imprimíveis.", normalizedValue: clean };
      }
      return { valid: true, normalizedValue: clean };
  }
}

export function renderBarcodeSvgString(params: {
  value: string;
  format: BarcodeFormatType;
  widthMm: number;
  heightMm: number;
  showText?: boolean;
  color?: string;
  backgroundColor?: string;
  marginMm?: number;
}): { svg: string; valid: boolean; error?: string } {
  const check = validateBarcodeValue(params.value, params.format);
  if (!check.valid) {
    return { svg: "", valid: false, error: check.error };
  }
  try {
    const svgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const pxHeight = Math.max(18, Math.round((params.heightMm || 8) * 3.7795));
    JsBarcode(svgEl, check.normalizedValue, {
      format: params.format,
      lineColor: params.color || "#111111",
      background: params.backgroundColor && params.backgroundColor !== "transparent" ? params.backgroundColor : "transparent",
      width: 1.5,
      height: pxHeight,
      displayValue: params.showText !== false,
      font: "Arial",
      fontSize: 11,
      textMargin: 2,
      margin: Math.max(0, Math.round((params.marginMm ?? 0.5) * 3.7795))
    });
    svgEl.setAttribute("width", "100%");
    svgEl.setAttribute("height", "100%");
    svgEl.setAttribute("preserveAspectRatio", "xMidYMid meet");
    return { svg: svgEl.outerHTML, valid: true };
  } catch (err) {
    return {
      svg: "",
      valid: false,
      error: err instanceof Error ? err.message : `Código inválido para ${params.format}`
    };
  }
}

const qrCache = new Map<string, string>();

export async function renderQrSvgString(
  value: string,
  color = "#111111",
  backgroundColor = "#ffffff"
): Promise<string> {
  const clean = String(value || "").trim() || "SMKON";
  const key = `${clean}|${color}|${backgroundColor}`;
  const cached = qrCache.get(key);
  if (cached) return cached;
  const svg = await QRCode.toString(clean, {
    type: "svg",
    margin: 0,
    color: {
      dark: color || "#111111",
      light: backgroundColor && backgroundColor !== "transparent" ? backgroundColor : "#ffffff00"
    }
  });
  qrCache.set(key, svg);
  return svg;
}
