import { randomUUID } from "node:crypto";
import https from "node:https";

function localDateIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function httpJson(
  urlStr: string,
  method: "GET" | "POST" | "DELETE",
  headers: Record<string, string>,
  body?: unknown
): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method,
        timeout: 15_000,
        headers: {
          Accept: "application/json",
          ...(payload ? { "Content-Type": "application/json", "Content-Length": String(payload.length) } : {}),
          ...headers
        }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: any = text;
          try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { raw: text }; }
          resolve({ status: res.statusCode || 500, data: parsed });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Tempo limite excedido ao comunicar com o provedor de pagamento.")));
    req.on("error", (err) => reject(err));
    if (payload) req.write(payload);
    req.end();
  });
}

export type DynamicPixChargeResult = {
  provider: "mercadopago" | "asaas";
  chargeId: string;
  qrCodeText: string;
  status: "pending" | "approved" | "cancelled";
  expiresAt?: string | null;
};

export async function createDynamicPixCharge(params: {
  provider: "mercadopago" | "asaas";
  accessToken: string;
  sandbox?: boolean;
  amount: number;
  description: string;
  payerEmail?: string | null;
  payerName?: string | null;
  payerDocument?: string | null;
  externalReference?: string;
}): Promise<DynamicPixChargeResult> {
  const token = params.accessToken.trim();
  if (!token) throw new Error("Token da API PIX não configurado.");
  const amount = Math.round(params.amount * 100) / 100;
  if (!(amount > 0)) throw new Error("Valor inválido para cobrança PIX.");

  if (params.provider === "mercadopago") {
    const emailRaw = (params.payerEmail || "").trim();
    const safeEmail = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(emailRaw) && !emailRaw.endsWith(".local")
      ? emailRaw
      : "pagamentos@smkonpdv.com.br";
    const expires = new Date(Date.now() + 30 * 60_000).toISOString();
    const docDigits = (params.payerDocument || "").replace(/\D/g, "");
    const res = await httpJson(
      "https://api.mercadopago.com/v1/payments",
      "POST",
      {
        Authorization: `Bearer ${token}`,
        "X-Idempotency-Key": randomUUID()
      },
      {
        transaction_amount: amount,
        description: params.description.slice(0, 120),
        payment_method_id: "pix",
        external_reference: (params.externalReference || `SMKON-${Date.now()}`).slice(0, 64),
        date_of_expiration: expires,
        payer: {
          email: safeEmail,
          first_name: params.payerName?.trim() || "Consumidor",
          ...(docDigits.length === 11 || docDigits.length === 14
            ? {
                identification: {
                  type: docDigits.length === 14 ? "CNPJ" : "CPF",
                  number: docDigits
                }
              }
            : {})
        }
      }
    );
    if (res.status >= 400) {
      throw new Error(`Mercado Pago PIX (${res.status}): ${res.data?.message || res.data?.cause?.[0]?.description || "Falha ao gerar cobrança."}`);
    }
    const qrCodeText = res.data?.point_of_interaction?.transaction_data?.qr_code;
    if (!qrCodeText) throw new Error("Mercado Pago não retornou o código PIX Copia e Cola.");
    return {
      provider: "mercadopago",
      chargeId: String(res.data.id),
      qrCodeText,
      status: res.data.status === "approved" ? "approved" : "pending",
      expiresAt: res.data.date_of_expiration || expires
    };
  }

  // Asaas PIX: NEVER grab an arbitrary existing customer!
  // Search by CPF/CNPJ if provided, otherwise use a dedicated silent "smkon_consumidor_final" customer.
  const baseUrl = params.sandbox ? "https://sandbox.asaas.com/api/v3" : "https://api.asaas.com/v3";
  const doc = (params.payerDocument || "").replace(/\D/g, "");
  let customerId = "";
  const searchQuery = doc
    ? `cpfCnpj=${encodeURIComponent(doc)}&limit=1`
    : `externalReference=smkon_consumidor_final&limit=1`;
  const custSearch = await httpJson(`${baseUrl}/customers?${searchQuery}`, "GET", { access_token: token });
  if (custSearch.status < 400 && custSearch.data?.data?.[0]?.id) {
    customerId = custSearch.data.data[0].id;
  } else {
    const custCreate = await httpJson(`${baseUrl}/customers`, "POST", { access_token: token }, {
      name: doc ? (params.payerName?.trim() || "Cliente PDV") : "Consumidor Final (SMKON PDV)",
      ...(doc ? { cpfCnpj: doc } : { externalReference: "smkon_consumidor_final" }),
      notificationDisabled: true
    });
    if (custCreate.status >= 400 || !custCreate.data?.id) {
      throw new Error(`Asaas cliente (${custCreate.status}): ${custCreate.data?.errors?.[0]?.description || "Informe CPF/CNPJ do cliente para cobrança PIX no Asaas."}`);
    }
    customerId = custCreate.data.id;
  }

  const dueDate = localDateIso();
  const payCreate = await httpJson(`${baseUrl}/payments`, "POST", { access_token: token }, {
    customer: customerId,
    billingType: "PIX",
    value: amount,
    dueDate,
    description: params.description.slice(0, 120),
    externalReference: (params.externalReference || `SMKON-${Date.now()}`).slice(0, 64)
  });
  if (payCreate.status >= 400 || !payCreate.data?.id) {
    throw new Error(`Asaas cobrança (${payCreate.status}): ${payCreate.data?.errors?.[0]?.description || "Falha ao criar cobrança PIX."}`);
  }
  const chargeId = String(payCreate.data.id);
  const qrRes = await httpJson(`${baseUrl}/payments/${chargeId}/pixQrCode`, "GET", { access_token: token });
  if (qrRes.status >= 400 || !qrRes.data?.payload) {
    throw new Error(`Asaas QR Code (${qrRes.status}): não foi possível obter o payload PIX.`);
  }
  return {
    provider: "asaas",
    chargeId,
    qrCodeText: qrRes.data.payload,
    status: "pending",
    expiresAt: qrRes.data.expirationDate || null
  };
}

export async function checkDynamicPixStatus(params: {
  provider: "mercadopago" | "asaas";
  accessToken: string;
  sandbox?: boolean;
  chargeId: string;
}): Promise<{ status: "pending" | "approved" | "cancelled" | "expired"; rawStatus: string }> {
  const token = params.accessToken.trim();
  if (params.provider === "mercadopago") {
    const res = await httpJson(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(params.chargeId)}`, "GET", {
      Authorization: `Bearer ${token}`
    });
    if (res.status >= 400) throw new Error(`Mercado Pago consulta (${res.status}): ${res.data?.message || "Erro ao consultar PIX."}`);
    const raw = String(res.data?.status || "pending");
    if (raw === "approved") return { status: "approved", rawStatus: raw };
    if (raw === "cancelled" || raw === "rejected" || raw === "refunded" || raw === "charged_back") return { status: "cancelled", rawStatus: raw };
    return { status: "pending", rawStatus: raw };
  }

  const baseUrl = params.sandbox ? "https://sandbox.asaas.com/api/v3" : "https://api.asaas.com/v3";
  const res = await httpJson(`${baseUrl}/payments/${encodeURIComponent(params.chargeId)}/status`, "GET", {
    access_token: token
  });
  if (res.status >= 400) throw new Error(`Asaas consulta (${res.status}): erro ao consultar status.`);
  const raw = String(res.data?.status || "PENDING");
  if (raw === "RECEIVED" || raw === "CONFIRMED") return { status: "approved", rawStatus: raw };
  if (raw === "OVERDUE") return { status: "expired", rawStatus: raw };
  if (raw === "DELETED" || raw === "REFUNDED" || raw === "REFUND_REQUESTED") return { status: "cancelled", rawStatus: raw };
  return { status: "pending", rawStatus: raw };
}

export async function createMercadoPagoPointOrder(params: {
  accessToken: string;
  deviceId: string;
  amount: number;
  method: "Débito" | "Crédito";
  installments?: number;
  externalReference: string;
}): Promise<{ orderId: string; status: string }> {
  const token = params.accessToken.trim();
  const deviceId = params.deviceId.trim();
  if (!token || !deviceId) throw new Error("Token e Device ID da maquininha Point não configurados.");
  const type = params.method === "Débito" ? "debit_card" : "credit_card";
  const res = await httpJson(
    "https://api.mercadopago.com/v1/orders",
    "POST",
    {
      Authorization: `Bearer ${token}`,
      "X-Idempotency-Key": randomUUID()
    },
    {
      type: "point",
      external_reference: params.externalReference.slice(0, 64),
      expiration_time: "PT5M",
      total_amount: (Math.round(params.amount * 100) / 100).toFixed(2),
      config: {
        point: {
          terminal_id: deviceId,
          print_on_terminal: "no_ticket"
        },
        payment_method: {
          default_type: type,
          ...(type === "credit_card" && params.installments && params.installments > 1 ? { default_installments: params.installments } : {})
        }
      },
      transactions: {
        payments: [{ amount: (Math.round(params.amount * 100) / 100).toFixed(2) }]
      }
    }
  );
  if (res.status >= 400 || !res.data?.id) {
    throw new Error(`Mercado Pago Point (${res.status}): ${res.data?.message || res.data?.errors?.[0]?.message || "Falha ao enviar cobrança para a maquininha."}`);
  }
  return { orderId: String(res.data.id), status: String(res.data.status || "created") };
}

export async function cancelMercadoPagoPointOrder(params: { accessToken: string; orderId: string }): Promise<void> {
  await httpJson(
    `https://api.mercadopago.com/v1/orders/${encodeURIComponent(params.orderId)}/cancel`,
    "POST",
    { Authorization: `Bearer ${params.accessToken.trim()}`, "X-Idempotency-Key": randomUUID() },
    {}
  ).catch(() => {});
}

export async function checkMercadoPagoPointOrder(params: {
  accessToken: string;
  orderId: string;
}): Promise<{ status: "pending" | "approved" | "cancelled"; rawStatus: string; nsu?: string | null }> {
  const res = await httpJson(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(params.orderId)}`, "GET", {
    Authorization: `Bearer ${params.accessToken.trim()}`
  });
  if (res.status >= 400) throw new Error(`Point consulta (${res.status}): ${res.data?.message || "Erro ao consultar maquininha."}`);
  const raw = String(res.data?.status || "created");
  const paymentObj = res.data?.transactions?.payments?.[0];
  const nsu = paymentObj?.payment_method?.authorization_code || paymentObj?.id ? String(paymentObj?.payment_method?.authorization_code || paymentObj?.id) : null;
  if (raw === "processed" || raw === "paid") return { status: "approved", rawStatus: raw, nsu };
  if (raw === "canceled" || raw === "failed" || raw === "expired" || raw === "refunded") return { status: "cancelled", rawStatus: raw, nsu };
  return { status: "pending", rawStatus: raw, nsu };
}
