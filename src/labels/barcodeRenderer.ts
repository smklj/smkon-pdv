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

const MM_TO_PX_96 = 3.7795275591;
const SVG_NS = "http://www.w3.org/2000/svg";

function safeSvgColor(value: unknown, fallback: string): string {
  const s = String(value ?? "").trim();
  if (s === "transparent") return "transparent";
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
  return fallback;
}

function parseViewBoxWidth(svg: SVGSVGElement): number {
  const nums = (svg.getAttribute("viewBox") || "")
    .split(/[\s,]+/)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n));
  return nums.length >= 3 ? Math.max(1, nums[2]) : 0;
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
    const widthMm = Number.isFinite(params.widthMm) && params.widthMm > 0 ? params.widthMm : 30;
    const heightMm = Number.isFinite(params.heightMm) && params.heightMm > 0 ? params.heightMm : 8;
    const pxHeight = Math.max(18, Math.round(heightMm * MM_TO_PX_96));
    const margin = Math.max(0, Math.round((params.marginMm ?? 0.5) * MM_TO_PX_96));
    const targetWidthPx = Math.max(20, widthMm * MM_TO_PX_96);
    const baseOptions = {
      format: params.format,
      lineColor: safeSvgColor(params.color, "#111111"),
      background:
        params.backgroundColor && params.backgroundColor !== "transparent"
          ? safeSvgColor(params.backgroundColor, "#ffffff")
          : "transparent",
      height: pxHeight,
      displayValue: params.showText !== false,
      font: "Arial",
      fontSize: 11,
      textMargin: 2,
      margin
    };

    // Primeira passagem com módulo de 1px só para medir a largura total do símbolo.
    const measureSvg = document.createElementNS(SVG_NS, "svg");
    JsBarcode(measureSvg, check.normalizedValue, { ...baseOptions, width: 1 });
    const measuredWidth = parseViewBoxWidth(measureSvg);
    const moduleCount = Math.max(1, measuredWidth - margin * 2);
    const fittedBarWidth = Math.min(4, Math.max(0.6, (targetWidthPx - margin * 2) / moduleCount));

    const svgEl = document.createElementNS(SVG_NS, "svg");
    JsBarcode(svgEl, check.normalizedValue, { ...baseOptions, width: fittedBarWidth });
    // Dimensões físicas reais (mm): respeita widthMm/heightMm no canvas e na impressão direta.
    svgEl.setAttribute("width", `${widthMm}mm`);
    svgEl.setAttribute("height", `${heightMm}mm`);
    svgEl.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svgEl.setAttribute("data-bar-width-px", fittedBarWidth.toFixed(3));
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
const QR_CACHE_LIMIT = 200;

export async function renderQrSvgString(
  value: string,
  color = "#111111",
  backgroundColor = "#ffffff"
): Promise<string> {
  const clean = String(value || "").trim() || "SMKON";
  const dark = safeSvgColor(color, "#111111");
  const lightRaw = safeSvgColor(backgroundColor, "#ffffff");
  const light = lightRaw === "transparent" ? "#ffffff00" : lightRaw;
  const key = `${clean}|${dark}|${light}`;
  const cached = qrCache.get(key);
  if (cached) return cached;
  const svg = await QRCode.toString(clean, {
    type: "svg",
    margin: 0,
    color: { dark, light }
  });
  if (qrCache.size >= QR_CACHE_LIMIT) {
    const oldest = qrCache.keys().next().value;
    if (oldest !== undefined) qrCache.delete(oldest);
  }
  qrCache.set(key, svg);
  return svg;
}
