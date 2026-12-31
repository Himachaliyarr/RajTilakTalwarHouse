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

function positiveInteger(env, key, fallback, max = Number.MAX_SAFE_INTEGER) {
  const value = env[key]?.trim();
  if (!value) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max)
    throw Error(`Set ${key} to an integer between 1 and ${max}.`);
  return Number(value);
}

function clientOrigin(value) {
  const raw = value?.trim() || "http://localhost:5173";
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw Error("Set CLIENT_ORIGIN to a public HTTP or HTTPS origin.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Set CLIENT_ORIGIN to a public HTTP or HTTPS origin.");
  return url.origin;
}

export function loginSettings(env = {}) {
  return {
    limit: positiveInteger(env, "ADMIN_LOGIN_LIMIT", 6),
    windowMs:
      positiveInteger(env, "ADMIN_LOGIN_WINDOW_MINUTES", 15, 35791) * 60_000,
  };
}

export function storeConfig(env) {
  if (!env.MONGODB_URI?.trim()) throw Error("Set MONGODB_URI for production.");
  return {
    adminPassword: env.ADMIN_PASSWORD,
    adminLogin: loginSettings(env),
    trustProxy: trustedProxies(env.TRUSTED_PROXIES),
    clientOrigin: clientOrigin(env.CLIENT_ORIGIN),
    payment: paymentSettings(env),
  };
}
