import type { LabelElement } from "./types";

/**
 * Assisted label image analysis:
 * Analyzes a reference label image on an offscreen canvas to detect:
 * - Outer border / dark header bands
 * - Horizontal divider lines
 * - High-frequency vertical stripe bands (likely barcodes)
 * Returns editable LabelElement[] positioned in physical millimeters.
 */
export async function analyzeReferenceLabelImage(
  dataUrl: string,
  widthMm: number,
  heightMm: number
): Promise<LabelElement[]> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Não foi possível carregar a imagem para análise."));
    img.src = dataUrl;
  });

  const sampleW = 240;
  const sampleH = Math.max(80, Math.round((heightMm / Math.max(1, widthMm)) * sampleW));
  const canvas = document.createElement("canvas");
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sampleW, sampleH);
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

  const luma = (x: number, y: number) => {
    const idx = (y * sampleW + x) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  };

  const elements: LabelElement[] = [];
  let z = 1;
  // Prefixo único por análise para não colidir com IDs já existentes no template.
  const uidSeed =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const uid = uidSeed.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) || "a1b2c3";

  // 1. Detect horizontal lines (rows where >65% of pixels are dark)
  const detectedLineRows: number[] = [];
  for (let y = 4; y < sampleH - 4; y++) {
    let dark = 0;
    for (let x = Math.round(sampleW * 0.1); x < Math.round(sampleW * 0.9); x++) {
      if (luma(x, y) < 110) dark++;
    }
    const ratio = dark / (sampleW * 0.8);
    if (ratio > 0.65) {
      if (detectedLineRows.length === 0 || y - detectedLineRows[detectedLineRows.length - 1] > 8) {
        detectedLineRows.push(y);
      }
    }
  }

  for (const rowY of detectedLineRows.slice(0, 3)) {
    const yMm = Math.round(((rowY / sampleH) * heightMm) * 10) / 10;
    elements.push({
      id: `assist-${uid}-line-${z}`,
      type: "divider",
      name: `Divisória Detectada ${z}`,
      x: 2,
      y: yMm,
      width: Math.max(4, widthMm - 4),
      height: 0.5,
      rotation: 0,
      locked: false,
      visible: true,
      zIndex: z++,
      strokeColor: "#111111",
      strokeWidth: 0.35
    });
  }

  // 2. Detect barcode-like band (high horizontal transitions in lower 60% of label)
  let bestBarcodeY = -1;
  let bestScore = 0;
  for (let y = Math.round(sampleH * 0.35); y < sampleH - 8; y += 2) {
    let transitions = 0;
    let prevDark = luma(10, y) < 140;
    for (let x = 11; x < sampleW - 10; x++) {
      const currDark = luma(x, y) < 140;
      if (currDark !== prevDark) transitions++;
      prevDark = currDark;
    }
    if (transitions > 32 && transitions > bestScore) {
      bestScore = transitions;
      bestBarcodeY = y;
    }
  }

  if (bestBarcodeY > 0) {
    const yMm = Math.max(2, Math.round((((bestBarcodeY - 12) / sampleH) * heightMm) * 10) / 10);
    const barH = Math.min(heightMm - yMm - 1.5, Math.max(8, heightMm * 0.35));
    elements.push({
      id: `assist-${uid}-barcode-${z}`,
      type: "barcode",
      name: "Código de Barras Detectado",
      x: 2,
      y: yMm,
      width: Math.max(10, widthMm - 4),
      height: Math.round(barH * 10) / 10,
      rotation: 0,
      locked: false,
      visible: true,
      zIndex: z++,
      variableKey: "product.barcode_or_sku",
      barcodeFormat: "CODE128",
      showBarcodeText: true,
      barcodeHeightMm: Math.max(5, Math.round((barH - 3) * 10) / 10),
      barcodeMarginMm: 0.4,
      color: "#111111",
      backgroundColor: "#ffffff"
    });
  }

  // 3. Add starter editable text & price placeholders in upper region
  elements.push({
    id: `assist-${uid}-title-${z}`,
    type: "dynamic_text",
    name: "Nome do Produto",
    x: 2,
    y: 2,
    width: Math.max(10, widthMm - 4),
    height: 4.5,
    rotation: 0,
    locked: false,
    visible: true,
    zIndex: z++,
    variableKey: "product.name",
    text: "{{product.name}}",
    fontFamily: "Arial",
    fontSize: 8,
    fontWeight: "700",
    fontStyle: "normal",
    textAlign: "left",
    color: "#111111",
    backgroundColor: "transparent"
  });

  elements.push({
    id: `assist-${uid}-price-${z}`,
    type: "price",
    name: "Preço",
    x: 2,
    y: Math.min(heightMm - 8, 7.5),
    width: Math.max(10, widthMm * 0.55),
    height: 5.5,
    rotation: 0,
    locked: false,
    visible: true,
    zIndex: z++,
    variableKey: "product.price",
    text: "{{product.price}}",
    format: "currency",
    fontFamily: "Arial",
    fontSize: 11,
    fontWeight: "800",
    fontStyle: "normal",
    textAlign: "left",
    color: "#111111",
    backgroundColor: "transparent"
  });

  return elements;
}
