function tlv(id: string, value: string): string {
  const bytesLen = Buffer.byteLength(value, "utf8");
  if (bytesLen > 99) throw new Error(`Campo PIX TLV ${id} excede 99 bytes.`);
  const len = String(bytesLen).padStart(2, "0");
  return `${id}${len}${value}`;
}

function normalizeAscii(value: string, maxLen: number, fallback: string): string {
  const cleaned = (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 .\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
  return cleaned || fallback;
}

/**
 * Normalizes Brazilian PIX keys per BCB specification:
 * - Email / EVP (UUID): kept trimmed
 * - Masked CPF (000.000.000-00) or CNPJ (00.000.000/0001-00): stripped to digits only
 * - Formatted Brazilian phone ((11) 99999-9999): normalized to E.164 (+5511999999999)
 */
export function normalizePixKey(rawKey: string): string {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return "";
  // Email
  if (trimmed.includes("@")) return trimmed.toLowerCase();
  // EVP random UUID key
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  // Already E.164 phone
  if (/^\+\d{10,15}$/.test(trimmed)) return trimmed;
  // Formatted phone with parentheses or starting with +55
  if (/^\+?55\s*\(?\d{2}\)?\s*9?\d{4}-?\d{4}$/.test(trimmed) || /^\(\d{2}\)\s*9?\d{4}-?\d{4}$/.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, "");
    return digits.startsWith("55") ? `+${digits}` : `+55${digits}`;
  }
  // Masked CPF or CNPJ
  if (/^[\d.\-\/\s]+$/.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length === 11 || digits.length === 14) return digits;
  }
  return trimmed;
}

function crc16Ccitt(payload: string): string {
  const buf = Buffer.from(payload, "utf8");
  let crc = 0xffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function buildPixPayload(params: {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amount?: number;
  txid?: string;
}): string {
  const key = normalizePixKey(params.pixKey);
  if (!key) throw new Error("Chave PIX não configurada.");
  const merchantAccount = tlv("00", "br.gov.bcb.pix") + tlv("01", key.slice(0, 77));

  // BCB rule: txid must be EITHER exact "***" OR [a-zA-Z0-9]{1,25} (never mixed with "*")
  const rawTxid = (params.txid || "").trim();
  const cleanTxid = rawTxid === "***" || !rawTxid
    ? "***"
    : rawTxid
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(0, 25) || "***";

  const amountVal = Number(params.amount);
  const amountTag = Number.isFinite(amountVal) && amountVal > 0 && amountVal < 10_000_000_000
    ? [tlv("54", amountVal.toFixed(2))]
    : [];

  const parts = [
    tlv("00", "01"),
    tlv("26", merchantAccount),
    tlv("52", "0000"),
    tlv("53", "986"),
    ...amountTag,
    tlv("58", "BR"),
    tlv("59", normalizeAscii(params.merchantName, 25, "SMKON")),
    tlv("60", normalizeAscii(params.merchantCity, 15, "SAO PAULO")),
    tlv("62", tlv("05", cleanTxid))
  ];
  const base = parts.join("") + "6304";
  return base + crc16Ccitt(base);
}
