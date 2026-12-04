function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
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

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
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
  const key = params.pixKey.trim();
  if (!key) throw new Error("Chave PIX não configurada.");
  const merchantAccount = tlv("00", "br.gov.bcb.pix") + tlv("01", key.slice(0, 77));
  const cleanTxid = (params.txid || "***")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9*]/g, "")
    .slice(0, 25) || "***";
  const parts = [
    tlv("00", "01"),
    tlv("26", merchantAccount),
    tlv("52", "0000"),
    tlv("53", "986"),
    ...(params.amount && params.amount > 0 ? [tlv("54", params.amount.toFixed(2))] : []),
    tlv("58", "BR"),
    tlv("59", normalizeAscii(params.merchantName, 25, "SMKON")),
    tlv("60", normalizeAscii(params.merchantCity, 15, "SAO PAULO")),
    tlv("62", tlv("05", cleanTxid))
  ];
  const base = parts.join("") + "6304";
  return base + crc16Ccitt(base);
}
