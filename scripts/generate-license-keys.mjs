import crypto from "node:crypto";

// Generates a fresh Ed25519 asymmetric keypair for SMKON PDV commercial licensing.
// Usage: node scripts/generate-license-keys.mjs
// - Copy the PRIVATE JWK into Supabase Edge Function secret: SMKON_LICENSE_PRIVATE_KEY_JWK
// - Copy the PUBLIC PEM into build env var: SMKON_LICENSE_PUBLIC_KEY_PEM (never commit the private key!)

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const privateJwk = privateKey.export({ format: "jwk" });

console.log("=== 1. COLAR NO SUPABASE SECRET: SMKON_LICENSE_PRIVATE_KEY_JWK ===");
console.log(JSON.stringify(privateJwk));
console.log("\n=== 2. EMBUTIR NO BUILD DO APP: SMKON_LICENSE_PUBLIC_KEY_PEM ===");
console.log(publicPem);
