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
 * Verifica a assinatura HMAC-SHA256 (ou chave pública configurada) de um token de licença.
 * Nunca armazena chave privada administrativa no frontend.
 */
export function verifyLicenseSignature(
  token: SignedLicenseToken,
  verificationSecret: string,
): boolean {
  if (!verificationSecret || !token?.payload || !token?.signature) return false;
  const canonical = JSON.stringify(token.payload);
  const expected = crypto
    .createHmac("sha256", verificationSecret)
    .update(canonical)
    .digest("hex");
  const sigBuf = Buffer.from(token.signature, "hex");
  const expBuf = Buffer.from(expected, "hex");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Avalia o estado operacional da licença considerando:
 * - Plano Vitalício (sem expiração)
 * - Plano Mensal (expiração + período de tolerância offline de 7 dias)
 * - Bloqueio por dispositivo divergente ou revogação
 * - Regra inviolável: inadimplência/expiração nunca apaga dados locais do estabelecimento.
 */
export function evaluateLicense(
  token: SignedLicenseToken | null,
  currentDeviceFingerprint: string,
  now: Date = new Date(),
  revokedIds: Set<string> = new Set(),
): LicenseValidationResult {
  if (!token) {
    return {
      valid: false,
      status: "unlicensed",
      plan: null,
      canOperatePos: false,
      daysRemaining: null,
      message: "Nenhuma licença ativa encontrada. Ative seu plano Vitalício ou Mensal.",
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
      message: "Licença revogada. Seus dados locais continuam preservados.",
    };
  }

  if (payload.deviceFingerprint && payload.deviceFingerprint !== currentDeviceFingerprint) {
    return {
      valid: false,
      status: "unlicensed",
      plan: payload.plan,
      canOperatePos: false,
      daysRemaining: null,
      message: "Licença vinculada a outro computador. Solicite transferência controlada.",
    };
  }

  if (payload.plan === "lifetime" || payload.expiresAt === null) {
    return {
      valid: true,
      status: "active",
      plan: "lifetime",
      canOperatePos: true,
      daysRemaining: null,
      message: "Licença SAS Vitalício ativa.",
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
      message: "Data de expiração inválida.",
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
      message: `Assinatura SAS Mensal ativa (${diffDays} dia(s) restante(s)).`,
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
      message: `Período de tolerância (${OFFLINE_GRACE_DAYS - overdueDays} dia(s) restante(s)). Renove para evitar bloqueio.`,
    };
  }

  return {
    valid: false,
    status: "expired",
    plan: "monthly",
    canOperatePos: false,
    daysRemaining: 0,
    message: "Assinatura mensal expirada. Seus dados locais estão 100% preservados; renove para reativar as vendas.",
  };
}
