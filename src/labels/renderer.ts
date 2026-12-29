import { renderBarcodeSvgString, renderQrSvgString } from "./barcodeRenderer";
import type {
  LabelCanvasSettings,
  LabelElement,
  LabelPaperProfileRecord,
  LabelVariableContext
} from "./types";
import { interpolateLabelText } from "./variables";

function escHtml(v: unknown): string {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function safeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function safeColor(v: unknown, fallback: string): string {
  const s = String(v ?? "").trim();
  if (s === "transparent") return "transparent";
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
  return fallback;
}

function safeImageDataUrl(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) {
    return s.replace(/\s+/g, "");
  }
  return null;
}

const ALLOWED_WEIGHTS = new Set(["100", "200", "300", "400", "500", "600", "700", "800", "900", "normal", "bold"]);
const ALLOWED_STYLES = new Set(["normal", "italic", "oblique"]);
const ALLOWED_ALIGNS = new Set(["left", "center", "right"]);

export interface RenderedLabelItem {
  ctx: LabelVariableContext;
  quantity: number;
}

export async function renderSingleLabelHtml(
  elements: LabelElement[],
  widthMm: number,
  heightMm: number,
  settings: LabelCanvasSettings,
  ctx: LabelVariableContext
): Promise<string> {
  const sorted = [...elements].filter((e) => e.visible !== false).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
  const parts: string[] = [];

  for (const el of sorted) {
    const rot = safeNum(el.rotation, 0);
    const transform = rot ? `transform:rotate(${rot}deg);transform-origin:center center;` : "";
    const opacity = el.opacity !== undefined ? `opacity:${Math.max(0, Math.min(1, safeNum(el.opacity, 1)))};` : "";
    const baseStyle = `position:absolute;left:${safeNum(el.x)}mm;top:${safeNum(el.y)}mm;width:${Math.max(0.1, safeNum(el.width, 10))}mm;height:${Math.max(0.1, safeNum(el.height, 4))}mm;${transform}${opacity}overflow:hidden;box-sizing:border-box;`;

    if (el.type === "line" || el.type === "divider") {
      const stroke = safeColor(el.strokeColor || el.color, "#111111");
      const sw = Math.max(0.15, safeNum(el.strokeWidth, 0.3));
      parts.push(
        `<div style="${baseStyle}display:flex;align-items:center;"><div style="width:100%;height:${sw}mm;background:${stroke};"></div></div>`
      );
      continue;
    }

    if (el.type === "rect" || el.type === "border") {
      const bg = safeColor(el.backgroundColor, "transparent");
      const stroke = safeColor(el.strokeColor, "#111111");
      const sw = Math.max(0, safeNum(el.strokeWidth, el.type === "border" ? 0.35 : 0.25));
      const rad = Math.max(0, safeNum(el.borderRadius, 0));
      parts.push(
        `<div style="${baseStyle}background:${bg};border:${sw}mm solid ${stroke};border-radius:${rad}mm;"></div>`
      );
      continue;
    }

    if (el.type === "circle" || el.type === "ellipse") {
      const bg = safeColor(el.backgroundColor, "transparent");
      const stroke = safeColor(el.strokeColor, "#111111");
      const sw = Math.max(0, safeNum(el.strokeWidth, 0.25));
      parts.push(
        `<div style="${baseStyle}background:${bg};border:${sw}mm solid ${stroke};border-radius:50%;"></div>`
      );
      continue;
    }

    if (el.type === "image" || el.type === "logo") {
      const cleanSrc = safeImageDataUrl(el.imageDataUrl);
      if (cleanSrc) {
        parts.push(
          `<div style="${baseStyle}"><img src="${cleanSrc}" style="width:100%;height:100%;object-fit:contain;display:block;" /></div>`
        );
      }
      continue;
    }

    if (el.type === "barcode") {
      const val = interpolateLabelText(el.text, el.variableKey || "product.barcode_or_sku", ctx, "text");
      const res = renderBarcodeSvgString({
        value: val,
        format: el.barcodeFormat || "CODE128",
        widthMm: el.width,
        heightMm: el.barcodeHeightMm || Math.max(4, el.height - 2.5),
        showText: el.showBarcodeText !== false,
        color: safeColor(el.color, "#111111"),
        backgroundColor: safeColor(el.backgroundColor, "#ffffff"),
        marginMm: el.barcodeMarginMm ?? 0.4
      });
      if (res.valid) {
        parts.push(`<div style="${baseStyle}display:flex;align-items:center;justify-content:center;">${res.svg}</div>`);
      } else {
        parts.push(
          `<div style="${baseStyle}border:0.2mm dashed #b53440;color:#b53440;font-size:5pt;display:flex;align-items:center;justify-content:center;text-align:center;">${escHtml(res.error || "Código inválido")}</div>`
        );
      }
      continue;
    }

    if (el.type === "qrcode") {
      const val = interpolateLabelText(el.text, el.variableKey || "product.sku", ctx, "text");
      const qrSvg = await renderQrSvgString(val, safeColor(el.color, "#111111"), safeColor(el.backgroundColor, "#ffffff"));
      parts.push(
        `<div style="${baseStyle}display:flex;align-items:center;justify-content:center;">${qrSvg.replace("<svg ", '<svg style="width:100%;height:100%;" ')}</div>`
      );
      continue;
    }

    // Textual elements: text, dynamic_text, price, promo_price, size, color, reference, expiry, custom_field
    const content =
      el.type === "custom_field" && el.customValue !== undefined
        ? el.customValue
        : interpolateLabelText(el.text, el.variableKey, ctx, el.format);
    const bg = safeColor(el.backgroundColor, "transparent");
    const align = ALLOWED_ALIGNS.has(String(el.textAlign || "")) ? String(el.textAlign) : "left";
    const justify = align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start";
    const fontFamily = String(el.fontFamily || "Arial, sans-serif").replace(/[;"{}<>]/g, "");
    const fontSize = Math.max(3, Math.min(120, safeNum(el.fontSize, 8)));
    const fontWeight = ALLOWED_WEIGHTS.has(String(el.fontWeight || "")) ? String(el.fontWeight) : "400";
    const fontStyle = ALLOWED_STYLES.has(String(el.fontStyle || "")) ? String(el.fontStyle) : "normal";
    const color = safeColor(el.color, "#111111");

    parts.push(
      `<div style="${baseStyle}background:${bg};color:${color};font-family:${escHtml(fontFamily)};font-size:${fontSize}pt;font-weight:${fontWeight};font-style:${fontStyle};text-align:${align};display:flex;align-items:center;justify-content:${justify};line-height:1.1;word-break:break-word;padding:0 0.3mm;"><span>${escHtml(content)}</span></div>`
    );
  }

  const bg = safeColor(settings.backgroundColor, "#ffffff");
  return `<div class="smkon-label-unit" style="position:relative;width:${safeNum(widthMm, 40)}mm;height:${safeNum(heightMm, 25)}mm;background:${bg};overflow:hidden;">${parts.join("")}</div>`;
}

export async function renderPrintDocumentHtml(params: {
  elements: LabelElement[];
  widthMm: number;
  heightMm: number;
  settings: LabelCanvasSettings;
  paper: LabelPaperProfileRecord;
  items: RenderedLabelItem[];
  offsetXMm?: number;
  offsetYMm?: number;
  scalePercent?: number;
  /** Escala horizontal/vertical independente (calibração por eixo). Sobrepõe scalePercent no respectivo eixo. */
  scaleXPercent?: number;
  scaleYPercent?: number;
}): Promise<{ html: string; pageWidthMm: number; pageHeightMm: number; totalPages: number }> {
  const { elements, widthMm, heightMm, settings, paper, items, offsetXMm = 0, offsetYMm = 0, scalePercent = 100 } = params;
  const offsetX = safeNum(offsetXMm, 0);
  const offsetY = safeNum(offsetYMm, 0);
  const scaleX = safeNum(params.scaleXPercent ?? scalePercent, 100) / 100;
  const scaleY = safeNum(params.scaleYPercent ?? scalePercent, 100) / 100;

  // Expand items into flat list of label contexts with sequential numbers
  const expanded: LabelVariableContext[] = [];
  let seq = 1;
  for (const item of items) {
    const qty = Math.max(1, Math.round(item.quantity));
    for (let i = 0; i < qty; i++) {
      expanded.push({ ...item.ctx, seq: seq++ });
    }
  }

  const cols = Math.max(1, paper.columns || 1);
  const rows = Math.max(1, paper.rows || 1);
  const perPage = cols * rows;
  const startOffset = Math.max(0, (paper.start_position || 1) - 1);

  const slots: Array<LabelVariableContext | null> = [
    ...Array(startOffset).fill(null),
    ...expanded
  ];

  const pages: string[] = [];
  for (let p = 0; p < slots.length; p += perPage) {
    const pageSlots = slots.slice(p, p + perPage);
    const cellHtmls: string[] = [];

    for (let idx = 0; idx < pageSlots.length; idx++) {
      const ctx = pageSlots[idx];
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = paper.margin_left_mm + col * (paper.label_width_mm + paper.gap_x_mm);
      const y = paper.margin_top_mm + row * (paper.label_height_mm + paper.gap_y_mm);

      if (!ctx) continue;
      const labelInner = await renderSingleLabelHtml(elements, widthMm, heightMm, settings, ctx);
      const scaleX = paper.label_width_mm / Math.max(1, widthMm);
      const scaleY = paper.label_height_mm / Math.max(1, heightMm);
      const fitScale = Math.min(scaleX, scaleY);
      const transform = Math.abs(fitScale - 1) > 0.01 ? `transform:scale(${fitScale});transform-origin:top left;` : "";

      cellHtmls.push(
        `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${paper.label_width_mm}mm;height:${paper.label_height_mm}mm;overflow:hidden;">` +
          `<div style="${transform}">${labelInner}</div>` +
        `</div>`
      );
    }

    pages.push(
      `<div class="smkon-print-page" style="position:relative;width:${paper.page_width_mm}mm;height:${paper.page_height_mm}mm;overflow:hidden;page-break-after:always;">` +
        `<div style="position:absolute;inset:0;transform:translate(${offsetX}mm,${offsetY}mm) scale(${scaleX},${scaleY});transform-origin:top left;">` +
          cellHtmls.join("") +
        `</div>` +
      `</div>`
    );
  }

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Impressão de Etiquetas SMKON</title><style>
    @page { size: ${paper.page_width_mm}mm ${paper.page_height_mm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .smkon-print-page:last-child { page-break-after: auto; }
  </style></head><body>${pages.join("")}</body></html>`;

  return { html, pageWidthMm: paper.page_width_mm, pageHeightMm: paper.page_height_mm, totalPages: pages.length };
}

export async function exportSingleLabelSvg(
  elements: LabelElement[],
  widthMm: number,
  heightMm: number,
  settings: LabelCanvasSettings,
  ctx: LabelVariableContext
): Promise<string> {
  const html = await renderSingleLabelHtml(elements, widthMm, heightMm, settings, ctx);
  const wPx = Math.round(widthMm * 3.7795);
  const hPx = Math.round(heightMm * 3.7795);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${wPx} ${hPx}">
    <foreignObject width="100%" height="100%">
      <div xmlns="http://www.w3.org/1999/xhtml" style="width:${widthMm}mm;height:${heightMm}mm;">${html}</div>
    </foreignObject>
  </svg>`;
}

export async function exportSingleLabelPngDataUrl(
  elements: LabelElement[],
  widthMm: number,
  heightMm: number,
  settings: LabelCanvasSettings,
  ctx: LabelVariableContext,
  dpi = 300
): Promise<string> {
  const svgStr = await exportSingleLabelSvg(elements, widthMm, heightMm, settings, ctx);
  const pxW = Math.max(100, Math.round((widthMm / 25.4) * dpi));
  const pxH = Math.max(60, Math.round((heightMm / 25.4) * dpi));
  const img = new Image();
  const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Falha ao rasterizar etiqueta PNG."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = pxW;
    canvas.height = pxH;
    const c2d = canvas.getContext("2d")!;
    c2d.fillStyle = settings.backgroundColor || "#ffffff";
    c2d.fillRect(0, 0, pxW, pxH);
    c2d.drawImage(img, 0, 0, pxW, pxH);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
