import { isIP } from "node:net";

// Accept explicit ingress addresses, never a client-controlled proxy hop count.
function trustedProxies(value) {
  if (!value?.trim()) return false;
  const entries = value.split(",").map((s) => s.trim());
  for (const entry of entries) {
    const [ip, bits, ...extra] = entry.split("/");
    const family = isIP(ip);
    if (
      !family ||
      extra.length ||
      (bits !== undefined &&
        (!/^[1-9]\d{0,2}$/.test(bits) ||
          Number(bits) > (family === 4 ? 32 : 128)))
    )
      throw Error(
        "Use explicit IP addresses or restricted CIDRs for TRUSTED_PROXIES.",
      );
  }
  return entries;
}

// Checkout sends only the public key ID to the browser. Reject mixed credentials.
function paymentSettings(env) {
  const {
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
  } = env;
  const placeholder = /your_|_here|replace|dummy|xxxxx|paste/i;
  const privateValues = [
    keySecret,
    webhookSecret,
    env.ADMIN_PASSWORD,
    env.DEV_ADMIN_PASSWORD,
    env.MONGODB_URI,
  ];
  if (
    !keyId ||
    !keySecret ||
    !/^rzp_live_[a-zA-Z0-9_-]+$/.test(keyId) ||
    placeholder.test(keyId) ||
    placeholder.test(keySecret) ||
    privateValues.some((value) => value && keyId.includes(value)) ||
    (webhookSecret && webhookSecret === keySecret)
  )
    return {};
  return { keyId, keySecret, webhookSecret };
}

export function storeConfig(env, dev) {
  // Development stays isolated from production records and payments.
  if (dev) {
    if (env.DEV_ADMIN_PASSWORD && env.DEV_ADMIN_PASSWORD === env.ADMIN_PASSWORD)
      throw Error("Use separate development and production admin credentials.");
    return { dev: true, adminPassword: env.DEV_ADMIN_PASSWORD };
  }
  if (!env.MONGODB_URI?.trim()) throw Error("Set MONGODB_URI for production.");
  return {
    dev: false,
    adminPassword: env.ADMIN_PASSWORD,
    trustProxy: trustedProxies(env.TRUSTED_PROXIES),
    payment: paymentSettings(env),
  };
}
