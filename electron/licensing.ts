import crypto from "node:crypto";

export type LicensePlan = "lifetime" | "monthly";
export type LicenseStatus = "active" | "grace_period" | "expired" | "revoked" | "unlicensed";

export interface LicensePayload {
  licenseId: string;
  plan: LicensePlan;
  issuedAt: string;
  expiresAt: string | null; // null para plano vitalício
  maxDevices: number;
  deviceFingerprint: string;
  customerDocument?: string;
}

export interface SignedLicenseToken {
  alg?: "Ed25519" | "HMAC-SHA256";
  payload: LicensePayload;
  signature: string;
}

export interface LicenseValidationResult {
  valid: boolean;
  status: LicenseStatus;
  plan: LicensePlan | null;
  canOperatePos: boolean;
  daysRemaining: number | null;
  message: string;
}

const OFFLINE_GRACE_DAYS = 7;

/**
 * Deterministic canonical JSON serialization (sorted keys) so signatures never depend on property order.
 */
export function canonicalizePayload(payload: LicensePayload): string {
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(payload).sort()) {
    const val = (payload as unknown as Record<string, unknown>)[key];
    if (val !== undefined) ordered[key] = val;
  }
  return JSON.stringify(ordered);
}

/**
 * Gera fingerprint determinístico do dispositivo sem expor dados sensíveis.
 */
export function computeDeviceFingerprint(machineId: string, platform: string, arch: string): string {
  return crypto
    .createHash("sha256")
    .update(`${machineId}|${platform}|${arch}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Verifica assinatura assimétrica Ed25519 usando apenas a chave PÚBLICA embutida no app.
 * A chave privada fica exclusivamente nas Edge Functions do servidor de licenciamento.
 */
export function verifyEd25519LicenseSignature(
  token: SignedLicenseToken,
  publicKeyPem: string
): boolean {
  if (!publicKeyPem || !token?.payload || !token?.signature) return false;
  try {
    const canonical = canonicalizePayload(token.payload);
    const sigBuf = Buffer.from(token.signature, "base64");
    return crypto.verify(null, Buffer.from(canonical, "utf8"), publicKeyPem, sigBuf);
  } catch {
    return false;
  }
}

/**
 * Verifica a assinatura HMAC-SHA256 (compatível com testes e licenças legadas).
 */
export function verifyLicenseSignature(
  token: SignedLicenseToken,
  verificationSecret: string
): boolean {
  if (!verificationSecret || !token?.payload || !token?.signature) return false;
  if (!/^[0-9a-fA-F]+$/.test(token.signature) || token.signature.length % 2 !== 0) return false;
  // Support both canonical and legacy JSON.stringify order
  const candidates = [JSON.stringify(token.payload), canonicalizePayload(token.payload)];
  const sigBuf = Buffer.from(token.signature, "hex");
  for (const canonical of candidates) {
    const expected = crypto.createHmac("sha256", verificationSecret).update(canonical).digest("hex");
    const expBuf = Buffer.from(expected, "hex");
    if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
      return true;
    }
  }
  return false;
}

/**
 * Avalia o estado operacional da licença considerando:
 * - Plano Vitalício (sem expiração)
 * - Plano Mensal (expiração + período de tolerância offline de 7 dias)
 * - Vínculo obrigatório com o dispositivo (deviceFingerprint) e proteção contra revogação/relógio atrasado
 * - Regra inviolável: inadimplência/expiração nunca apaga dados locais do estabelecimento.
 */
export function evaluateLicense(
  token: SignedLicenseToken | null,
  currentDeviceFingerprint: string,
  now: Date = new Date(),
  revokedIds: Set<string> = new Set(),
  lastSeenClockIso?: string | null
): LicenseValidationResult {
  if (!token || !token.payload) {
    return {
      valid: false,
      status: "unlicensed",
      plan: null,
      canOperatePos: false,
      daysRemaining: null,
      message: "Nenhuma licença ativa encontrada. Ative seu plano SMKON PDV Vitalício ou Mensal."
    };
  }

  const { payload } = token;
  if (revokedIds.has(payload.licenseId)) {
    return {
      valid: false,
      status: "revoked",
      plan: payload.plan,
      canOperatePos: false,
      daysRemaining: 0,
      message: "Licença revogada. Seus dados locais continuam preservados."
    };
  }

  if (!payload.deviceFingerprint || payload.deviceFingerprint !== currentDeviceFingerprint) {
    return {
      valid: false,
      status: "unlicensed",
      plan: payload.plan,
      canOperatePos: false,
      daysRemaining: null,
      message: "Licença vinculada a outro computador ou sem vínculo de terminal. Solicite transferência controlada."
    };
  }

  // Monotonic clock tamper check (>24h rollback)
  if (lastSeenClockIso) {
    const lastSeenMs = Date.parse(lastSeenClockIso);
    if (Number.isFinite(lastSeenMs) && now.getTime() < lastSeenMs - 24 * 60 * 60 * 1000) {
      return {
        valid: false,
        status: "expired",
        plan: payload.plan,
        canOperatePos: false,
        daysRemaining: 0,
        message: "Relógio do sistema atrasado em relação ao último uso. Ajuste a data/hora do Windows."
      };
    }
  }

  if (payload.plan === "lifetime" || payload.expiresAt === null) {
    return {
      valid: true,
      status: "active",
      plan: "lifetime",
      canOperatePos: true,
      daysRemaining: null,
      message: "Licença SMKON PDV Vitalício ativa."
    };
  }

  const expMs = Date.parse(payload.expiresAt);
  if (!Number.isFinite(expMs)) {
    return {
      valid: false,
      status: "expired",
      plan: payload.plan,
      canOperatePos: false,
      daysRemaining: 0,
      message: "Data de expiração inválida."
    };
  }

  const diffDays = Math.ceil((expMs - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays >= 0) {
    return {
      valid: true,
      status: "active",
      plan: "monthly",
      canOperatePos: true,
      daysRemaining: diffDays,
      message: `Assinatura SMKON PDV Mensal ativa (${diffDays} dia(s) restante(s)).`
    };
  }

  const overdueDays = Math.abs(diffDays);
  if (overdueDays <= OFFLINE_GRACE_DAYS) {
    return {
      valid: true,
      status: "grace_period",
      plan: "monthly",
      canOperatePos: true,
      daysRemaining: OFFLINE_GRACE_DAYS - overdueDays,
      message: `Período de tolerância (${OFFLINE_GRACE_DAYS - overdueDays} dia(s) restante(s)). Renove via PIX para evitar bloqueio.`
    };
  }

  return {
    valid: false,
    status: "expired",
    plan: "monthly",
    canOperatePos: false,
    daysRemaining: 0,
    message: "Assinatura mensal expirada. Seus dados locais estão 100% preservados; renove via PIX para liberar instantaneamente."
  };
}
