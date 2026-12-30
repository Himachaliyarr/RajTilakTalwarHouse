import sharp from "sharp";
import { fileURLToPath } from "node:url";

const client = (file) => fileURLToPath(new URL("../client/" + file, import.meta.url));
const logo = sharp(client("public/images/rajtilak-logo.png"));

// Fit the supplied transparent artwork to the layout without stretching it.
await logo.clone()
  .trim({ threshold: 1 })
  .resize({ width: 600, withoutEnlargement: true })
  .webp({ quality: 95, alphaQuality: 100, effort: 6 })
  .toFile(client("src/images/rajtilak-logo.webp"));

// The crowned initial stays legible at browser-tab sizes.
await logo.clone()
  .extract({ left: 122, top: 350, width: 165, height: 218 })
  .flatten({ background: "#081828" })
  .resize(64, 64, { fit: "contain", background: "#081828" })
  .png()
  .toFile(client("public/rajtilak-icon.png"));
