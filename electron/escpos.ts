import { execFile } from "node:child_process";

export function buildCashDrawerCommand(pin: 0 | 1 = 0): Buffer {
  // Standard ESC/POS drawer kick: ESC p m t1 t2 (m=0 pin 2, m=1 pin 5; t1=25*2ms=50ms, t2=250*2ms=500ms)
  return Buffer.from([0x1b, 0x70, pin === 1 ? 1 : 0, 0x19, 0xfa]);
}

function toAsciiThermal(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e\r\n]/g, " ");
}

function padLine(left: string, right: string, cols: number): string {
  const l = toAsciiThermal(left);
  const r = toAsciiThermal(right);
  if (l.length + r.length + 1 <= cols) {
    return l + " ".repeat(cols - l.length - r.length) + r;
  }
  const maxLeft = Math.max(4, cols - r.length - 1);
  return l.slice(0, maxLeft) + " " + r;
}

function centerLine(text: string, cols: number): string {
  const clean = toAsciiThermal(text).slice(0, cols);
  const leftPad = Math.max(0, Math.floor((cols - clean.length) / 2));
  return " ".repeat(leftPad) + clean;
}

export function buildEscPosReceiptBuffer(params: {
  paperWidth: 58 | 80;
  storeName: string;
  storeLines: string[];
  saleNumber: number;
  saleDate: string;
  operatorName: string;
  customerName?: string | null;
  items: Array<{ name: string; quantity: number; unitPrice: number; lineTotal: number; discountAmount?: number }>;
  subtotal: number;
  discountAmount: number;
  total: number;
  payments: Array<{ method: string; amount: number }>;
  cashReceived?: number | null;
  changeAmount?: number | null;
  footer: string;
  openDrawer?: boolean;
  drawerPin?: 0 | 1;
}): Buffer {
  const cols = params.paperWidth === 58 ? 32 : 48;
  const sep = "-".repeat(cols);
  const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;
  const chunks: Buffer[] = [];

  // Initialize printer (ESC @)
  chunks.push(Buffer.from([0x1b, 0x40]));
  // Center + bold + double height for store name
  chunks.push(Buffer.from([0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01]));
  chunks.push(Buffer.from(toAsciiThermal(params.storeName) + "\n", "ascii"));
  chunks.push(Buffer.from([0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00]));
  for (const line of params.storeLines) {
    if (line.trim()) chunks.push(Buffer.from(centerLine(line, cols) + "\n", "ascii"));
  }
  chunks.push(Buffer.from("COMPROVANTE NAO FISCAL\n", "ascii"));
  // Align left
  chunks.push(Buffer.from([0x1b, 0x61, 0x00]));
  chunks.push(Buffer.from(`${sep}\n`, "ascii"));
  chunks.push(Buffer.from(toAsciiThermal(`Venda: #${params.saleNumber}\n`), "ascii"));
  chunks.push(Buffer.from(toAsciiThermal(`Data: ${params.saleDate}\n`), "ascii"));
  chunks.push(Buffer.from(toAsciiThermal(`Operador: ${params.operatorName}\n`), "ascii"));
  if (params.customerName) {
    chunks.push(Buffer.from(toAsciiThermal(`Cliente: ${params.customerName}\n`), "ascii"));
  }
  chunks.push(Buffer.from(`${sep}\n`, "ascii"));

  for (const item of params.items) {
    chunks.push(Buffer.from(toAsciiThermal(item.name).slice(0, cols) + "\n", "ascii"));
    const qtyDetail = `  ${item.quantity} x ${money(item.unitPrice)}`;
    chunks.push(Buffer.from(padLine(qtyDetail, money(item.lineTotal), cols) + "\n", "ascii"));
    if (Number(item.discountAmount || 0) > 0) {
      chunks.push(Buffer.from(padLine("  Desconto item", `-${money(item.discountAmount || 0)}`, cols) + "\n", "ascii"));
    }
  }

  chunks.push(Buffer.from(`${sep}\n`, "ascii"));
  if (params.discountAmount > 0) {
    chunks.push(Buffer.from(padLine("Subtotal", money(params.subtotal), cols) + "\n", "ascii"));
    chunks.push(Buffer.from(padLine("Desconto", `-${money(params.discountAmount)}`, cols) + "\n", "ascii"));
  }
  chunks.push(Buffer.from([0x1b, 0x45, 0x01]));
  chunks.push(Buffer.from(padLine("TOTAL", money(params.total), cols) + "\n", "ascii"));
  chunks.push(Buffer.from([0x1b, 0x45, 0x00]));

  if (params.payments.length) {
    chunks.push(Buffer.from(`${sep}\nPAGAMENTOS\n`, "ascii"));
    for (const p of params.payments) {
      chunks.push(Buffer.from(padLine(p.method, money(p.amount), cols) + "\n", "ascii"));
    }
  }
  if (params.cashReceived !== null && params.cashReceived !== undefined) {
    chunks.push(Buffer.from(padLine("Recebido (Dinheiro)", money(params.cashReceived), cols) + "\n", "ascii"));
    chunks.push(Buffer.from(padLine("Troco", money(params.changeAmount || 0), cols) + "\n", "ascii"));
  }

  chunks.push(Buffer.from(`${sep}\n`, "ascii"));
  chunks.push(Buffer.from([0x1b, 0x61, 0x01]));
  chunks.push(Buffer.from(toAsciiThermal(params.footer) + "\n\n\n\n", "ascii"));
  // Partial paper cut (GS V 66 3)
  chunks.push(Buffer.from([0x1d, 0x56, 0x42, 0x03]));

  if (params.openDrawer) {
    chunks.push(buildCashDrawerCommand(params.drawerPin ?? 0));
  }
  return Buffer.concat(chunks);
}

const WIN_RAW_PRINT_PS = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PrinterName = $env:SMKON_PRINTER
$PayloadBase64 = $env:SMKON_RAW_B64
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOW {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }

  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOW di);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static void SendBytes(string printerName, byte[] bytes) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
      throw new Exception("Nao foi possivel abrir a impressora: " + printerName + " (Win32 " + Marshal.GetLastWin32Error() + ")");
    }
    try {
      DOCINFOW di = new DOCINFOW();
      di.pDocName = "SMKON PDV RAW";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) throw new Exception("Falha em StartDocPrinter (Win32 " + Marshal.GetLastWin32Error() + ")");
      try {
        if (!StartPagePrinter(hPrinter)) throw new Exception("Falha em StartPagePrinter");
        try {
          IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
          try {
            Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
            int written = 0;
            if (!WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out written) || written != bytes.Length) {
              throw new Exception("Falha em WritePrinter (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
          } finally { Marshal.FreeCoTaskMem(pUnmanagedBytes); }
        } finally { EndPagePrinter(hPrinter); }
      } finally { EndDocPrinter(hPrinter); }
    } finally { ClosePrinter(hPrinter); }
  }
}
"@
try {
  $bytes = [Convert]::FromBase64String($PayloadBase64)
  [RawPrinterHelper]::SendBytes($PrinterName, $bytes)
} catch {
  $msg = $_.Exception.Message
  if ($_.Exception.InnerException) { $msg = $_.Exception.InnerException.Message }
  [Console]::Error.WriteLine($msg)
  exit 1
}
`;

export function sendRawBytesToWindowsPrinter(printerName: string, data: Buffer): Promise<void> {
  if (process.platform !== "win32") {
    return Promise.reject(new Error("Envio RAW ao spooler é suportado apenas no Windows."));
  }
  const target = printerName.trim();
  if (!target) {
    return Promise.reject(new Error("Selecione uma impressora térmica nas Configurações antes de enviar comandos ESC/POS."));
  }
  const encodedScript = Buffer.from(WIN_RAW_PRINT_PS, "utf16le").toString("base64");
  const payloadBase64 = data.toString("base64");
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript],
      {
        windowsHide: true,
        timeout: 15_000,
        env: { ...process.env, SMKON_PRINTER: target, SMKON_RAW_B64: payloadBase64 }
      },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error((stderr || error.message || "Falha ao enviar dados RAW para a impressora.").trim()));
          return;
        }
        resolve();
      }
    );
  });
}
