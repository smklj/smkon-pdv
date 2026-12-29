// Supabase Edge Function: pix-license-webhook
// Supports:
//   1) Automated Bank PIX Webhooks: Mercado Pago, Asaas, Banco Inter, Efí Bank, or generic webhook
//   2) Revolut PIX (direct PIX key): create order + 1-click admin confirmation -> signs Ed25519 license & unlocks SMKON PDV
//   3) Desktop Auto-Activation Polling: GET ?deviceFingerprint=... -> returns signed Ed25519 license token automatically
//
// Required Supabase Edge Function Secrets:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   SMKON_LICENSE_PRIVATE_KEY_JWK  (Ed25519 JWK private key — NEVER placed in desktop app!)
//   SMKON_WEBHOOK_SECRET           (shared secret verified via ?secret=... or x-smkon-webhook-secret header)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function canonicalizePayload(payload: Record<string, unknown>): string {
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(payload).sort()) {
    if (payload[key] !== undefined) ordered[key] = payload[key];
  }
  return JSON.stringify(ordered);
}

async function signEd25519(payload: Record<string, unknown>, privateJwkRaw: string): Promise<string> {
  const jwk = JSON.parse(privateJwkRaw);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);
  const canonical = canonicalizePayload(payload);
  const sig = await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(canonical));
  let binary = "";
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function extractChargeFromWebhook(body: any): { provider: string; chargeId: string; paid: boolean } | null {
  // 1) Asaas webhook: { event: "PAYMENT_RECEIVED" | "PAYMENT_CONFIRMED", payment: { id } }
  if (body?.payment?.id && typeof body?.event === "string") {
    return {
      provider: "asaas",
      chargeId: String(body.payment.id),
      paid: body.event === "PAYMENT_RECEIVED" || body.event === "PAYMENT_CONFIRMED"
    };
  }
  // 2) Mercado Pago webhook: { type: "payment", data: { id } }
  if (body?.type === "payment" && body?.data?.id) {
    return { provider: "mercadopago", chargeId: String(body.data.id), paid: true };
  }
  // 3) Banco Inter / Efí Bank (BCB Pix API standard): { pix: [{ txid, endToEndId, valor }] }
  if (Array.isArray(body?.pix) && body.pix[0]?.txid) {
    return { provider: "bank_pix", chargeId: String(body.pix[0].txid), paid: true };
  }
  // 4) Direct / Revolut 1-click confirmation / generic bank webhook: { provider, chargeId, status: "paid" }
  if (body?.chargeId) {
    return {
      provider: String(body.provider || "bank_pix"),
      chargeId: String(body.chargeId),
      paid: body.status === "paid" || body.status === "approved" || body.paid === true
    };
  }
  return null;
}

Deno.serve(async (req: Request) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type, x-smkon-webhook-secret"
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const privateJwk = Deno.env.get("SMKON_LICENSE_PRIVATE_KEY_JWK") || "";
  const expectedSecret = Deno.env.get("SMKON_WEBHOOK_SECRET") || "";

  const url = new URL(req.url);
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // GET ?deviceFingerprint=... -> Desktop SMKON PDV polls for its freshly issued signed license
  if (req.method === "GET") {
    const fp = (url.searchParams.get("deviceFingerprint") || "").trim();
    if (!fp || fp.length < 16) {
      return json({ error: "deviceFingerprint inválido" }, 400);
    }
    const { data: order } = await supabase
      .from("pix_license_orders")
      .select("status, plan, license_id, signed_license_json, paid_at")
      .eq("device_fingerprint", fp)
      .eq("status", "paid")
      .order("paid_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!order?.signed_license_json) {
      return json({ activated: false });
    }
    return json({ activated: true, token: order.signed_license_json });
  }

  // POST -> Protected by SMKON_WEBHOOK_SECRET
  if (expectedSecret) {
    const provided = req.headers.get("x-smkon-webhook-secret") || url.searchParams.get("secret") || "";
    if (provided !== expectedSecret) {
      return json({ error: "Unauthorized webhook" }, 401);
    }
  }

  const body = await req.json().catch(() => null);
  const action = url.searchParams.get("action") || body?.action || "";

  // Action: create-order (for Revolut PIX or manual PIX checkout before payment arrives)
  if (action === "create-order") {
    const fp = String(body?.deviceFingerprint || "").trim();
    const plan = body?.plan === "lifetime" ? "lifetime" : "monthly";
    const amountCents = Number(body?.amountCents || (plan === "lifetime" ? 11990 : 1490));
    if (!fp || fp.length < 16) return json({ error: "deviceFingerprint inválido" }, 400);
    const chargeId = String(body?.chargeId || `SMK${Date.now().toString().slice(-10)}`).replace(/[^a-zA-Z0-9]/g, "").slice(0, 25);
    const { data: created, error: insErr } = await supabase
      .from("pix_license_orders")
      .insert({
        device_fingerprint: fp,
        customer_name: body?.customerName || null,
        customer_document: body?.customerDocument || null,
        customer_email: body?.customerEmail || null,
        plan,
        amount_cents: amountCents,
        provider: "bank_pix",
        provider_charge_id: chargeId,
        pix_copy_paste: body?.pixCopyPaste || null,
        status: "pending"
      })
      .select("id, provider_charge_id, plan, amount_cents, status")
      .single();
    if (insErr) return json({ error: insErr.message }, 400);
    return json({ ok: true, order: created });
  }

  // Action: direct-activate (1-click Revolut PIX confirmation by deviceFingerprint + plan, even without pre-order)
  if (action === "direct-activate") {
    const fp = String(body?.deviceFingerprint || "").trim();
    const plan = body?.plan === "lifetime" ? "lifetime" : "monthly";
    if (!fp || fp.length < 16) return json({ error: "deviceFingerprint inválido" }, 400);
    if (!privateJwk) return json({ error: "SMKON_LICENSE_PRIVATE_KEY_JWK não configurada." }, 500);
    const now = new Date();
    const expiresAt = plan === "lifetime" ? null : new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000).toISOString();
    const licenseId = `SMK-${plan === "lifetime" ? "VIT" : "MEN"}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const payload = {
      licenseId,
      plan,
      issuedAt: now.toISOString(),
      expiresAt,
      maxDevices: 1,
      deviceFingerprint: fp,
      ...(body?.customerDocument ? { customerDocument: String(body.customerDocument) } : {})
    };
    const signature = await signEd25519(payload, privateJwk);
    const signedToken = { alg: "Ed25519", payload, signature };
    const chargeId = String(body?.chargeId || `REV${Date.now()}`).slice(0, 40);
    await supabase.from("pix_license_orders").insert({
      device_fingerprint: fp,
      customer_name: body?.customerName || null,
      customer_document: body?.customerDocument || null,
      plan,
      amount_cents: Number(body?.amountCents || (plan === "lifetime" ? 11990 : 1490)),
      provider: "bank_pix",
      provider_charge_id: chargeId,
      status: "paid",
      license_id: licenseId,
      signed_license_json: signedToken,
      paid_at: now.toISOString()
    });
    return json({ ok: true, activated: true, licenseId, token: signedToken });
  }

  // Standard Bank PIX Webhook confirmation
  const parsed = extractChargeFromWebhook(body);
  if (!parsed) return json({ ignored: true, reason: "Unrecognized payload" });
  if (!parsed.paid) return json({ ignored: true, reason: "Not paid event" });

  const { data: order, error: findErr } = await supabase
    .from("pix_license_orders")
    .select("*")
    .eq("provider_charge_id", parsed.chargeId)
    .maybeSingle();

  if (findErr || !order) return json({ error: "Order not found for chargeId" }, 404);
  if (order.status === "paid" && order.signed_license_json) {
    return json({ ok: true, alreadyActivated: true, licenseId: order.license_id });
  }
  if (!privateJwk) {
    return json({ error: "SMKON_LICENSE_PRIVATE_KEY_JWK não configurada nos Secrets do Supabase." }, 500);
  }

  const now = new Date();
  const expiresAt = order.plan === "lifetime"
    ? null
    : new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000).toISOString();
  const licenseId = `SMK-${order.plan === "lifetime" ? "VIT" : "MEN"}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const payload = {
    licenseId,
    plan: order.plan,
    issuedAt: now.toISOString(),
    expiresAt,
    maxDevices: 1,
    deviceFingerprint: order.device_fingerprint,
    ...(order.customer_document ? { customerDocument: order.customer_document } : {})
  };
  const signature = await signEd25519(payload, privateJwk);
  const signedToken = { alg: "Ed25519", payload, signature };

  await supabase
    .from("pix_license_orders")
    .update({
      status: "paid",
      license_id: licenseId,
      signed_license_json: signedToken,
      paid_at: now.toISOString(),
      updated_at: now.toISOString()
    })
    .eq("id", order.id);

  return json({ ok: true, activated: true, licenseId, token: signedToken });
});
