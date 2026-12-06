import { BrowserWindow, dialog } from "electron";
import fs from "node:fs";

export interface PrintHtmlPayload {
  html: string;
  pageWidthMm: number;
  pageHeightMm: number;
  printerName?: string;
  silent?: boolean;
  copies?: number;
}

export async function printLabelHtml(payload: PrintHtmlPayload): Promise<{
  success: boolean;
  usedSystemDialog: boolean;
  error?: string;
}> {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true
    }
  });
  try {
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(payload.html));
    // Give SVG/fonts a brief tick to finish layout
    await new Promise((r) => setTimeout(r, 120));

    const printOptions: Electron.WebContentsPrintOptions = {
      silent: Boolean(payload.silent && payload.printerName),
      printBackground: true,
      margins: { marginType: "none" },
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
      // Fallback to system dialog if silent print fails
      const fallback = await runPrint({
        silent: false,
        printBackground: true,
        margins: { marginType: "none" },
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
  }
}

export async function exportLabelPdf(
  parentWindow: BrowserWindow | null,
  payload: { html: string; pageWidthMm: number; pageHeightMm: number; defaultFilename?: string }
): Promise<{ canceled: boolean; filePath?: string }> {
  const result = await dialog.showSaveDialog(parentWindow!, {
    title: "Exportar Etiquetas em PDF",
    defaultPath: payload.defaultFilename || `etiquetas-smkon-${new Date().toISOString().slice(0, 10)}.pdf`,
    filters: [{ name: "Documento PDF", extensions: ["pdf"] }]
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true }
  });
  try {
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(payload.html));
    await new Promise((r) => setTimeout(r, 150));

    // Electron printToPDF pageSize expects inches
    const widthInches = Math.max(0.5, payload.pageWidthMm / 25.4);
    const heightInches = Math.max(0.5, payload.pageHeightMm / 25.4);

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
  }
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
  const { pageWidthMm, pageHeightMm, labelWidthMm, labelHeightMm, offsetXMm, offsetYMm, scalePercent, printerName } = params;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: ${pageWidthMm}mm ${pageHeightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: ${pageWidthMm}mm; height: ${pageHeightMm}mm; font-family: Arial, sans-serif; }
    .sheet {
      position: relative;
      width: ${pageWidthMm}mm;
      height: ${pageHeightMm}mm;
      transform: translate(${offsetXMm}mm, ${offsetYMm}mm) scale(${(scalePercent || 100) / 100});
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
          <p>Impressora: ${printerName || "Padrão do sistema"}</p>
        </div>
        <div class="cross"></div>
        <div class="ruler">
          <div class="tick">0</div><div class="tick">5</div><div class="tick">10</div><div class="tick">15</div><div class="tick">20mm</div>
        </div>
      </div>
    </div>
  </body></html>`;
}
