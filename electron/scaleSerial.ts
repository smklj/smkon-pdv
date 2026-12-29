import { execFile } from "node:child_process";

/**
 * Parses weight strings from Brazilian checkout serial scales:
 * - Toledo Prix 3/4/5/9094 (Protocolo P03/P05/P05A): "\x02001500\x03" (grams) or "01.500" (kg)
 * - Filizola (Protocolo CS/BP): "\x0201500\x03" or " 1.500kg"
 * - Urano (Protocolo USE-P2 / Pop): "*001.500*" or "P: 01,500"
 */
export function parseScaleSerialWeight(rawText: string): number | null {
  const clean = String(rawText || "").replace(/[\x00-\x1f\x7f]/g, " ").trim();
  if (!clean) return null;

  // Decimal format with dot or comma (e.g. "01.500", "1,250", "P: 00.450 kg")
  const decMatch = clean.match(/(\d{1,3}[.,]\d{2,3})/);
  if (decMatch) {
    const val = Number(decMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val > 0 && val < 500) {
      return Math.round(val * 1000) / 1000;
    }
  }

  // Integer grams format (5 or 6 digits, e.g. Toledo "001500" -> 1.500 kg, Filizola "01500" -> 1.500 kg)
  const intMatch = clean.match(/\b(\d{5,6})\b/);
  if (intMatch) {
    const grams = Number(intMatch[1]);
    if (Number.isFinite(grams) && grams > 0 && grams < 500_000) {
      return Math.round((grams / 1000) * 1000) / 1000;
    }
  }

  return null;
}

const WIN_READ_SCALE_PS = `
$ErrorActionPreference = 'Stop'
$PortName = $env:SMKON_SCALE_PORT
$Baud = [int]$env:SMKON_SCALE_BAUD
$port = New-Object System.IO.Ports.SerialPort $PortName, $Baud, 'None', 8, 'One'
$port.ReadTimeout = 1800
$port.WriteTimeout = 1000
try {
  $port.Open()
  # Send ENQ (0x05) used by Toledo / Filizola / Urano scales to request weight
  $port.Write([byte[]]@(0x05), 0, 1)
  Start-Sleep -Milliseconds 250
  $buf = New-Object byte[] 64
  $read = $port.Read($buf, 0, 64)
  if ($read -gt 0) {
    [Console]::Out.Write([System.Text.Encoding]::ASCII.GetString($buf, 0, $read))
  }
} finally {
  if ($port.IsOpen) { $port.Close() }
}
`;

export function readWeightFromSerialScale(comPort: string, baudRate = 9600): Promise<{ weightKg: number | null; raw: string }> {
  const cleanPort = String(comPort || "").trim().toUpperCase();
  if (!/^COM\d{1,3}$/.test(cleanPort)) {
    return Promise.reject(new Error("Informe uma porta serial válida (ex.: COM1, COM3)."));
  }
  if (process.platform !== "win32") {
    return Promise.reject(new Error("Leitura direta de balança COM é suportada apenas no Windows."));
  }
  const encoded = Buffer.from(WIN_READ_SCALE_PS, "utf16le").toString("base64");
  const safeBaud = [2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(Number(baudRate)) ? String(baudRate) : "9600";
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      {
        windowsHide: true,
        timeout: 5000,
        env: { ...process.env, SMKON_SCALE_PORT: cleanPort, SMKON_SCALE_BAUD: safeBaud }
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || `Falha ao ler balança em ${cleanPort}.`).trim()));
          return;
        }
        const raw = String(stdout || "");
        resolve({ weightKg: parseScaleSerialWeight(raw), raw: raw.replace(/[\x00-\x1f\x7f]/g, "") });
      }
    );
  });
}
