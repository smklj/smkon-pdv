/**
 * Utilitários de sanitização e validação de entradas do PDV.
 * Remove caracteres de controle e limita tamanhos para prevenir XSS e entradas malformadas.
 */

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export function sanitizeText(value: string, maxLength = 200): string {
  return String(value ?? "")
    .replace(CONTROL_CHARS_RE, "")
    .trim()
    .slice(0, maxLength);
}

export function sanitizeSearchQuery(value: string): string {
  return String(value ?? "")
    .replace(CONTROL_CHARS_RE, "")
    .slice(0, 120);
}

export function sanitizeBarcode(value: string): string {
  return String(value ?? "")
    .replace(CONTROL_CHARS_RE, "")
    .trim()
    .slice(0, 64);
}

export function sanitizeDocument(value: string): string {
  return String(value ?? "")
    .replace(/[^\d./-]/g, "")
    .slice(0, 18);
}

export function sanitizeNumericInput(value: string): string {
  return String(value ?? "")
    .replace(/[^\d.,]/g, "")
    .slice(0, 16);
}

/**
 * Gera uma chave de idempotência única para proteger a finalização de venda contra cliques duplos.
 */
export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
