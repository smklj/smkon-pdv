import { BrowserWindow, dialog } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface PrintHtmlPayload {
  html: string;
  pageWidthMm: number;
  pageHeightMm: number;
  printerName?: string;
  silent?: boolean;
  copies?: number;
}

function escHtml(v: unknown): string {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function writeTempHtml(html: string): string {
  const tmpFile = path.join(os.tmpdir(), `smkon-label-${crypto.randomUUID()}.html`);
  fs.writeFileSync(tmpFile, html, "utf8");
  return tmpFile;
}

export async function printLabelHtml(payload: PrintHtmlPayload): Promise<{
  success: boolean;
  usedSystemDialog: boolean;
  error?: string;
}> {
  const tmpFile = writeTempHtml(payload.html);
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false
    }
  });
  try {
    // Load from temp file instead of data:text/html to bypass Chromium's ~2 MB URL limit on large batches
    await win.loadFile(tmpFile);
    await new Promise((r) => setTimeout(r, 140));

    const widthMicrons = Math.max(10_000, Math.round((Number(payload.pageWidthMm) || 40) * 1000));
    const heightMicrons = Math.max(10_000, Math.round((Number(payload.pageHeightMm) || 25) * 1000));

    const printOptions: Electron.WebContentsPrintOptions = {
      silent: Boolean(payload.silent && payload.printerName),
      printBackground: true,
      margins: { marginType: "none" },
      pageSize: { width: widthMicrons, height: heightMicrons },
      copies: Math.max(1, Math.round(payload.copies || 1))
    };
    if (payload.printerName) {
      printOptions.deviceName = payload.printerName;
    }

    const runPrint = (opts: Electron.WebContentsPrintOptions) =>
      new Promise<{ ok: boolean; reason?: string }>((resolve) => {
        win.webContents.print(opts, (success, failureReason) => {
          resolve({ ok: success, reason: failureReason });
        });
      });

    const first = await runPrint(printOptions);
    if (first.ok) {
      return { success: true, usedSystemDialog: !printOptions.silent };
    }
    if (printOptions.silent) {
      const fallback = await runPrint({
        silent: false,
        printBackground: true,
        margins: { marginType: "none" },
        pageSize: { width: widthMicrons, height: heightMicrons },
        copies: printOptions.copies
      });
      if (fallback.ok) {
        return { success: true, usedSystemDialog: true };
      }
      return { success: false, usedSystemDialog: true, error: fallback.reason || "Impressão cancelada ou falhou." };
    }
    return { success: false, usedSystemDialog: true, error: first.reason || "Impressão cancelada ou falhou." };
  } finally {
    if (!win.isDestroyed()) win.close();
    try { fs.rmSync(tmpFile, { force: true }); } catch {}
  }
}

export async function exportLabelPdf(
  parentWindow: BrowserWindow | null,
  payload: { html: string; pageWidthMm: number; pageHeightMm: number; defaultFilename?: string }
): Promise<{ canceled: boolean; filePath?: string }> {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const safeDefault = path.basename(
    String(payload.defaultFilename || `etiquetas-smkon-${today}.pdf`).replace(/[<>:"/\\|?*]/g, "_")
  );
  const dialogOptions: Electron.SaveDialogOptions = {
    title: "Exportar Etiquetas em PDF",
    defaultPath: safeDefault,
    filters: [{ name: "Documento PDF", extensions: ["pdf"] }]
  };
  const result = parentWindow
    ? await dialog.showSaveDialog(parentWindow, dialogOptions)
    : await dialog.showSaveDialog(dialogOptions);
  if (result.canceled || !result.filePath) return { canceled: true };

  const tmpFile = writeTempHtml(payload.html);
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
  });
  try {
    await win.loadFile(tmpFile);
    await new Promise((r) => setTimeout(r, 150));

    const widthInches = Math.max(0.5, (Number(payload.pageWidthMm) || 40) / 25.4);
    const heightInches = Math.max(0.5, (Number(payload.pageHeightMm) || 25) / 25.4);

    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: { width: widthInches, height: heightInches },
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    fs.writeFileSync(result.filePath, pdfBuffer);
    return { canceled: false, filePath: result.filePath };
  } finally {
    if (!win.isDestroyed()) win.close();
    try { fs.rmSync(tmpFile, { force: true }); } catch {}
  }
}

/**
 * Native ZPL II generator for Zebra / Elgin L42 / Argox / Honeywell thermal label printers (203 DPI = 8 dots/mm).
 */
export function buildZplLabelBuffer(params: {
  widthMm: number;
  heightMm: number;
  dpi?: 203 | 300;
  storeName: string;
  productName: string;
  priceText: string;
  barcode: string;
  sku: string;
  copies?: number;
}): Buffer {
  const dpmm = params.dpi === 300 ? 12 : 8;
  const pw = Math.round((params.widthMm || 40) * dpmm);
  const ll = Math.round((params.heightMm || 25) * dpmm);
  const clean = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\^~]/g, " ");
  const copies = Math.max(1, Math.min(500, Math.round(params.copies || 1)));
  const bc = clean(params.barcode || params.sku).slice(0, 24);
  const zpl = [
    "^XA",
    `^PW${pw}`,
    `^LL${ll}`,
    "^LH0,0",
    `^FO16,12^A0N,18,18^FD${clean(params.storeName).slice(0, 26)}^FS`,
    `^FO16,34^A0N,20,20^FD${clean(params.productName).slice(0, 28)}^FS`,
    `^FO16,60^A0N,28,28^FD${clean(params.priceText)}^FS`,
    `^FO16,96^BY2,2,48^BCN,48,Y,N,N^FD${bc}^FS`,
    `^PQ${copies}`,
    "^XZ"
  ].join("\n") + "\n";
  return Buffer.from(zpl, "ascii");
}

/**
 * Native TSPL/TSPL2 generator for TSC / Elgin / Tomate / Knup / Xprinter thermal label printers.
 */
export function buildTsplLabelBuffer(params: {
  widthMm: number;
  heightMm: number;
  gapMm?: number;
  storeName: string;
  productName: string;
  priceText: string;
  barcode: string;
  sku: string;
  copies?: number;
}): Buffer {
  const clean = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/"/g, "'");
  const copies = Math.max(1, Math.min(500, Math.round(params.copies || 1)));
  const bc = clean(params.barcode || params.sku).slice(0, 24);
  const tspl = [
    `SIZE ${params.widthMm || 40} mm, ${params.heightMm || 25} mm`,
    `GAP ${params.gapMm ?? 2} mm, 0 mm`,
    "DIRECTION 1",
    "CLS",
    `TEXT 16,12,"2",0,1,1,"${clean(params.storeName).slice(0, 24)}"`,
    `TEXT 16,34,"2",0,1,1,"${clean(params.productName).slice(0, 26)}"`,
    `TEXT 16,60,"3",0,1,1,"${clean(params.priceText)}"`,
    `BARCODE 16,96,"128",48,1,0,2,2,"${bc}"`,
    `PRINT ${copies},1`
  ].join("\r\n") + "\r\n";
  return Buffer.from(tspl, "ascii");
}

export function buildCalibrationTestHtml(params: {
  pageWidthMm: number;
  pageHeightMm: number;
  labelWidthMm: number;
  labelHeightMm: number;
  offsetXMm: number;
  offsetYMm: number;
  scalePercent: number;
  printerName?: string;
}) {
  const pageWidthMm = Number(params.pageWidthMm) || 40;
  const pageHeightMm = Number(params.pageHeightMm) || 25;
  const labelWidthMm = Number(params.labelWidthMm) || 40;
  const labelHeightMm = Number(params.labelHeightMm) || 25;
  const offsetXMm = Number(params.offsetXMm) || 0;
  const offsetYMm = Number(params.offsetYMm) || 0;
  const scalePercent = Number(params.scalePercent) || 100;
  const safePrinter = escHtml(params.printerName || "Padrão do sistema");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: ${pageWidthMm}mm ${pageHeightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: ${pageWidthMm}mm; height: ${pageHeightMm}mm; font-family: Arial, sans-serif; }
    .sheet {
      position: relative;
      width: ${pageWidthMm}mm;
      height: ${pageHeightMm}mm;
      transform: translate(${offsetXMm}mm, ${offsetYMm}mm) scale(${scalePercent / 100});
      transform-origin: top left;
      overflow: hidden;
    }
    .box {
      position: absolute;
      left: 2mm; top: 2mm;
      width: ${labelWidthMm}mm; height: ${labelHeightMm}mm;
      border: 0.35mm solid #111;
      padding: 1.5mm;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .cross {
      position: absolute; left: 50%; top: 50%; width: 6mm; height: 6mm;
      margin-left: -3mm; margin-top: -3mm;
      border-left: 0.25mm dashed #666; border-top: 0.25mm dashed #666;
    }
    .ruler { display: flex; gap: 0; border-top: 0.3mm solid #111; }
    .tick { width: 5mm; height: 2mm; border-left: 0.25mm solid #111; font-size: 5pt; padding-left: 0.5mm; }
    h4 { margin: 0; font-size: 7pt; }
    p { margin: 0; font-size: 5.5pt; color: #333; }
  </style></head><body>
    <div class="sheet">
      <div class="box">
        <div>
          <h4>TESTE DE CALIBRAÇÃO SMKON</h4>
          <p>Etiqueta: ${labelWidthMm}×${labelHeightMm} mm · Página: ${pageWidthMm}×${pageHeightMm} mm</p>
          <p>Offset: X=${offsetXMm}mm Y=${offsetYMm}mm · Escala=${scalePercent}%</p>
          <p>Impressora: ${safePrinter}</p>
        </div>
        <div class="cross"></div>
        <div class="ruler">
          <div class="tick">0</div><div class="tick">5</div><div class="tick">10</div><div class="tick">15</div><div class="tick">20mm</div>
        </div>
      </div>
    </div>
  </body></html>`;
}
