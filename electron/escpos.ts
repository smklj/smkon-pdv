import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

export function buildCashDrawerCommand(pin: 0 | 1 = 0): Buffer {
  // Standard ESC/POS drawer kick: ESC p m t1 t2 (m=0 pin 2, m=1 pin 5; t1=25*2ms=50ms, t2=250*2ms=500ms)
  return Buffer.from([0x1b, 0x70, pin === 1 ? 1 : 0, 0x19, 0xfa]);
}

// Codepage CP860 (Portuguese) mapping for ESC t 3
const CP860_MAP: Record<string, number> = {
  "Ç": 0x80, "ü": 0x81, "é": 0x82, "â": 0x83, "ã": 0x84, "à": 0x85, "Á": 0x86, "ç": 0x87,
  "ê": 0x88, "Ê": 0x89, "è": 0x8a, "Í": 0x8b, "Ô": 0x8c, "ì": 0x8d, "Ã": 0x8e, "Â": 0x8f,
  "É": 0x90, "À": 0x91, "È": 0x92, "ô": 0x93, "õ": 0x94, "ò": 0x95, "Ú": 0x96, "ù": 0x97,
  "Ì": 0x98, "Õ": 0x99, "Ü": 0x9a, "á": 0xa0, "í": 0xa1, "ó": 0xa2, "ú": 0xa3, "ñ": 0xa4,
  "Ñ": 0xa5, "ª": 0xa6, "º": 0xa7, "Ó": 0x9f
};

function encodeCp860(text: string): Buffer {
  const bytes: number[] = [];
  for (const ch of String(text || "")) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (ch === "\n" || ch === "\r") {
      bytes.push(code);
    } else if (CP860_MAP[ch] !== undefined) {
      bytes.push(CP860_MAP[ch]);
    } else {
      const ascii = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const c = ascii.charCodeAt(0);
      bytes.push(c >= 0x20 && c <= 0x7e ? c : 0x20);
    }
  }
  return Buffer.from(bytes);
}

function padLine(left: string, right: string, cols: number): string {
  const l = String(left || "");
  const r = String(right || "");
  if (l.length + r.length + 1 <= cols) {
    return l + " ".repeat(cols - l.length - r.length) + r;
  }
  const maxLeft = Math.max(4, cols - r.length - 1);
  return l.slice(0, maxLeft) + " " + r;
}

/**
 * Native ESC/POS QR Code (GS ( k — Model 2, ECC M).
 */
export function buildEscPosQrCode(data: string, moduleSize = 4): Buffer {
  const payload = Buffer.from(String(data || ""), "utf8");
  if (!payload.length) return Buffer.alloc(0);
  const storeLen = payload.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;
  const size = Math.max(2, Math.min(8, moduleSize));
  return Buffer.concat([
    Buffer.from([0x1b, 0x61, 0x01]), // Center
    Buffer.from([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]), // Model 2
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, size]),       // Module size
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),       // Error correction M
    Buffer.from([0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]),           // Store data
    payload,
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),       // Print QR
    Buffer.from("\n", "ascii")
  ]);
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
  payments: Array<{ method: string; amount: number; cardBrand?: string | null; installments?: number | null; nsu?: string | null }>;
  cashReceived?: number | null;
  changeAmount?: number | null;
  notes?: string | null;
  qrCodeData?: string | null;
  footer: string;
  openDrawer?: boolean;
  drawerPin?: 0 | 1;
  cutMode?: "partial" | "full" | "none";
}): Buffer {
  const cols = params.paperWidth === 58 ? 32 : 48;
  const sep = "-".repeat(cols);
  const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;
  const chunks: Buffer[] = [];

  // Initialize printer (ESC @) + select Codepage CP860 (Portuguese accents)
  chunks.push(Buffer.from([0x1b, 0x40, 0x1b, 0x74, 0x03]));
  // Center + bold + double height for store name (hardware centered — no double manual padding!)
  chunks.push(Buffer.from([0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01]));
  chunks.push(encodeCp860(`${params.storeName}\n`));
  chunks.push(Buffer.from([0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00]));
  for (const line of params.storeLines) {
    if (line.trim()) chunks.push(encodeCp860(`${line.trim().slice(0, cols)}\n`));
  }
  chunks.push(encodeCp860("COMPROVANTE NÃO FISCAL\n"));
  // Align left
  chunks.push(Buffer.from([0x1b, 0x61, 0x00]));
  chunks.push(encodeCp860(`${sep}\n`));
  chunks.push(encodeCp860(`Venda: #${params.saleNumber}\n`));
  chunks.push(encodeCp860(`Data: ${params.saleDate}\n`));
  chunks.push(encodeCp860(`Operador: ${params.operatorName}\n`));
  if (params.customerName) {
    chunks.push(encodeCp860(`Cliente: ${params.customerName}\n`));
  }
  chunks.push(encodeCp860(`${sep}\n`));

  for (const item of params.items) {
    // Wrap long product names instead of hard-truncating
    const name = String(item.name || "");
    for (let pos = 0; pos < name.length; pos += cols) {
      chunks.push(encodeCp860(`${name.slice(pos, pos + cols)}\n`));
    }
    const qtyDetail = `  ${item.quantity} x ${money(item.unitPrice)}`;
    chunks.push(encodeCp860(`${padLine(qtyDetail, money(item.lineTotal), cols)}\n`));
    if (Number(item.discountAmount || 0) > 0) {
      chunks.push(encodeCp860(`${padLine("  Desconto item", `-${money(item.discountAmount || 0)}`, cols)}\n`));
    }
  }

  chunks.push(encodeCp860(`${sep}\n`));
  if (params.discountAmount > 0) {
    chunks.push(encodeCp860(`${padLine("Subtotal", money(params.subtotal), cols)}\n`));
    chunks.push(encodeCp860(`${padLine("Desconto", `-${money(params.discountAmount)}`, cols)}\n`));
  }
  chunks.push(Buffer.from([0x1b, 0x45, 0x01]));
  chunks.push(encodeCp860(`${padLine("TOTAL", money(params.total), cols)}\n`));
  chunks.push(Buffer.from([0x1b, 0x45, 0x00]));

  if (params.payments.length) {
    chunks.push(encodeCp860(`${sep}\nPAGAMENTOS\n`));
    for (const p of params.payments) {
      const meta = [p.cardBrand, p.installments && p.installments > 1 ? `${p.installments}x` : "", p.nsu ? `NSU:${p.nsu}` : ""].filter(Boolean).join(" ");
      const label = meta ? `${p.method} (${meta})` : p.method;
      chunks.push(encodeCp860(`${padLine(label, money(p.amount), cols)}\n`));
    }
  }
  if (params.cashReceived !== null && params.cashReceived !== undefined) {
    chunks.push(encodeCp860(`${padLine("Recebido (Dinheiro)", money(params.cashReceived), cols)}\n`));
    chunks.push(encodeCp860(`${padLine("Troco", money(params.changeAmount || 0), cols)}\n`));
  }
  if (params.notes) {
    chunks.push(encodeCp860(`${sep}\nObs.: ${params.notes}\n`));
  }

  chunks.push(encodeCp860(`${sep}\n`));
  if (params.qrCodeData) {
    chunks.push(buildEscPosQrCode(params.qrCodeData, params.paperWidth === 58 ? 3 : 4));
  }
  chunks.push(Buffer.from([0x1b, 0x61, 0x01]));
  chunks.push(encodeCp860(`${params.footer}\n\n\n`));

  const cut = params.cutMode ?? "partial";
  if (cut === "full") {
    chunks.push(Buffer.from([0x1d, 0x56, 0x00]));
  } else if (cut === "partial") {
    chunks.push(Buffer.from([0x1d, 0x56, 0x42, 0x03]));
  }

  if (params.openDrawer) {
    chunks.push(buildCashDrawerCommand(params.drawerPin ?? 0));
  }
  return Buffer.concat(chunks);
}

/**
 * Native ESC/POS DANFE NFC-e thermal printout with CP860 accents, legal wording,
 * 44-digit access key, native QR Code (GS ( k), and automatic 2 copies in contingency (tpEmis=9).
 */
export function buildEscPosDanfeBuffer(params: {
  paperWidth: 58 | 80;
  tradeName: string;
  cnpj: string;
  ie: string;
  address: string;
  environment: 1 | 2;
  isContingency: boolean;
  items: Array<{ sku: string; name: string; quantity: number; unit: string; unitPrice: number; lineTotal: number }>;
  discountAmount: number;
  total: number;
  payments: Array<{ method: string; amount: number }>;
  changeAmount?: number;
  nfceNumber: number;
  serie: number;
  protocol?: string | null;
  chave: string;
  urlChave?: string;
  qrCodeUrl?: string | null;
  customerDocument?: string | null;
  issueDateText: string;
  cutMode?: "partial" | "full" | "none";
}): Buffer {
  const cols = params.paperWidth === 58 ? 32 : 48;
  const sep = "-".repeat(cols);
  const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;
  const chaveFmt = String(params.chave || "").replace(/(.{4})/g, "$1 ").trim();
  const copies = params.isContingency ? 2 : 1;
  const allCopies: Buffer[] = [];

  for (let copy = 1; copy <= copies; copy++) {
    const chunks: Buffer[] = [];
    chunks.push(Buffer.from([0x1b, 0x40, 0x1b, 0x74, 0x03])); // ESC @ + CP860
    chunks.push(Buffer.from([0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01]));
    chunks.push(encodeCp860(`${params.tradeName.slice(0, cols)}\n`));
    chunks.push(Buffer.from([0x1b, 0x45, 0x00]));
    chunks.push(encodeCp860(`CNPJ: ${params.cnpj}  IE: ${params.ie}\n`));
    if (params.address) chunks.push(encodeCp860(`${params.address.slice(0, cols)}\n`));
    chunks.push(encodeCp860("DANFE NFC-e - Documento Auxiliar\n"));
    chunks.push(encodeCp860("da Nota Fiscal de Consumidor Eletronica\n"));
    chunks.push(encodeCp860("Nao permite aproveitamento de credito de ICMS\n"));
    if (params.environment === 2) {
      chunks.push(Buffer.from([0x1b, 0x45, 0x01]));
      chunks.push(encodeCp860("EMITIDA EM HOMOLOGACAO - SEM VALOR FISCAL\n"));
      chunks.push(Buffer.from([0x1b, 0x45, 0x00]));
    }
    if (params.isContingency) {
      chunks.push(Buffer.from([0x1b, 0x45, 0x01]));
      chunks.push(encodeCp860(`EMITIDA EM CONTINGENCIA (${copy}a VIA)\n`));
      chunks.push(encodeCp860("Pendente de autorizacao na SEFAZ\n"));
      chunks.push(Buffer.from([0x1b, 0x45, 0x00]));
    }
    chunks.push(Buffer.from([0x1b, 0x61, 0x00]));
    chunks.push(encodeCp860(`${sep}\n`));

    for (const it of params.items) {
      const header = `${it.sku} ${it.name}`;
      for (let pos = 0; pos < header.length; pos += cols) {
        chunks.push(encodeCp860(`${header.slice(pos, pos + cols)}\n`));
      }
      chunks.push(encodeCp860(`${padLine(`  ${it.quantity} ${it.unit} x ${money(it.unitPrice)}`, money(it.lineTotal), cols)}\n`));
    }
    chunks.push(encodeCp860(`${sep}\n`));
    chunks.push(encodeCp860(`${padLine("Qtd. total de itens", String(params.items.length), cols)}\n`));
    if (params.discountAmount > 0) {
      chunks.push(encodeCp860(`${padLine("Desconto", `-${money(params.discountAmount)}`, cols)}\n`));
    }
    chunks.push(Buffer.from([0x1b, 0x45, 0x01]));
    chunks.push(encodeCp860(`${padLine("VALOR A PAGAR", money(params.total), cols)}\n`));
    chunks.push(Buffer.from([0x1b, 0x45, 0x00]));
    for (const p of params.payments) {
      chunks.push(encodeCp860(`${padLine(p.method, money(p.amount), cols)}\n`));
    }
    if (Number(params.changeAmount || 0) > 0) {
      chunks.push(encodeCp860(`${padLine("Troco", money(params.changeAmount || 0), cols)}\n`));
    }
    chunks.push(encodeCp860(`${sep}\n`));
    chunks.push(Buffer.from([0x1b, 0x61, 0x01]));
    if (params.urlChave) {
      chunks.push(encodeCp860("Consulte pela Chave de Acesso em:\n"));
      chunks.push(encodeCp860(`${params.urlChave}\n`));
    }
    chunks.push(encodeCp860(`${chaveFmt}\n`));
    chunks.push(encodeCp860(params.customerDocument ? `CONSUMIDOR CPF/CNPJ: ${params.customerDocument}\n` : "CONSUMIDOR NAO IDENTIFICADO\n"));
    chunks.push(encodeCp860(`NFC-e n ${String(params.nfceNumber).padStart(9, "0")} Serie ${String(params.serie).padStart(3, "0")} ${params.issueDateText}\n`));
    if (params.protocol) chunks.push(encodeCp860(`Protocolo: ${params.protocol}\n`));
    if (params.qrCodeUrl) {
      chunks.push(buildEscPosQrCode(params.qrCodeUrl, params.paperWidth === 58 ? 3 : 4));
    }
    chunks.push(encodeCp860("SMKON PDV\n\n\n"));
    const cut = params.cutMode ?? "partial";
    if (cut === "full") chunks.push(Buffer.from([0x1d, 0x56, 0x00]));
    else if (cut === "partial") chunks.push(Buffer.from([0x1d, 0x56, 0x42, 0x03]));
    allCopies.push(Buffer.concat(chunks));
  }
  return Buffer.concat(allCopies);
}

/**
 * Send raw bytes to a network Ethernet/Wi-Fi thermal printer (e.g. tcp://192.168.0.100:9100).
 */
export function sendRawBytesViaTcp(host: string, port: number, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(8000);
    socket.on("timeout", () => done(new Error(`Tempo esgotado conectando à impressora TCP ${host}:${port}.`)));
    socket.on("error", (err) => done(new Error(`Erro de rede na impressora ${host}:${port}: ${err.message}`)));
    socket.connect(port, host, () => {
      socket.write(data, (writeErr) => {
        if (writeErr) done(writeErr);
        else socket.end(() => done());
      });
    });
  });
}

/**
 * Send raw bytes to a Serial/COM port on Windows (e.g. COM1..COM99).
 */
export function sendRawBytesViaSerial(comPort: string, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const clean = comPort.trim().toUpperCase();
    if (!/^COM\d{1,3}$/.test(clean)) {
      reject(new Error(`Porta serial inválida: ${comPort}`));
      return;
    }
    const devPath = `\\\\.\\${clean}`;
    fs.writeFile(devPath, data, (err) => {
      if (err) reject(new Error(`Falha ao escrever na porta ${clean}: ${err.message}`));
      else resolve();
    });
  });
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
  const target = (printerName || "").trim();
  if (!target) {
    return Promise.reject(new Error("Selecione uma impressora térmica nas Configurações antes de enviar comandos ESC/POS."));
  }

  // 1. Direct TCP/IP Ethernet/Wi-Fi printer: "tcp://192.168.0.50:9100" or "192.168.0.50:9100"
  const tcpMatch = target.match(/^(?:tcp:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/i);
  if (tcpMatch) {
    const host = tcpMatch[1];
    const port = Number(tcpMatch[2] || 9100);
    return sendRawBytesViaTcp(host, port, data);
  }

  // 2. Direct Serial/COM printer: "COM1", "COM3", etc.
  if (/^COM\d{1,3}$/i.test(target)) {
    return sendRawBytesViaSerial(target, data);
  }

  // 3. Windows RAW Spooler (USB / Bluetooth / Shared Windows driver)
  if (process.platform !== "win32") {
    return Promise.reject(new Error("Envio RAW ao spooler é suportado apenas no Windows (use tcp://IP:9100 em outros sistemas)."));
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
