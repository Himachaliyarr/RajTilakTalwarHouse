import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

// Keep private values out of diagnostics, including failed builds.
export function assetGuard() {
  const envs = [".env", "server/.env"].map((path) =>
    existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {},
  );
  const secrets = [
    "MONGODB_URI",
    "ADMIN_PASSWORD",
    "DEV_ADMIN_PASSWORD",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
  ]
    .flatMap((key) => [...envs.map((env) => env[key]), process.env[key]])
    .filter(Boolean);
  function check(bytes) {
    if (
      secrets.some((value) => bytes.includes(value)) ||
      bytes.includes("mongodb+srv://") ||
      bytes.includes("mongodb://")
    )
      throw Error(
        "Private configuration detected in public assets. Build stopped.",
      );
  }
  return {
    name: "check-public-assets",
    buildStart() {
      for (const file of readdirSync("client/public", { recursive: true })) {
        const path = join("client/public", file);
        if (statSync(path).isFile()) check(readFileSync(path));
      }
    },
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle))
        check(Buffer.from(file.type === "chunk" ? file.code : file.source));
    },
  };
}

export function publicOrigin(raw = "") {
  if (!raw.trim()) return "";
  try {
    const url = new URL(raw);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    )
      return url.origin;
  } catch {}
  throw Error(
    "The storefront API setting must be a public HTTP or HTTPS origin.",
  );
}
