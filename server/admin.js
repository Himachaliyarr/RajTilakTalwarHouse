import express from "express";
import { rateLimit } from "express-rate-limit";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import sharp from "sharp";
import catalog from "./catalog.json" with { type: "json" };

const maxBytes = 8 * 1024 * 1024;
const sessionTTL = 8 * 60 * 60 * 1000;
const digest = (value) => createHash("sha256").update(value).digest();
const error = (res, status, message) =>
  res.status(status).json({ error: message });

export const activeProduct = { deleted: { $ne: true } };
export const productFields = {
  _id: 0,
  id: 1,
  title: 1,
  category: 1,
  price: 1,
  summary: 1,
  description: 1,
  alt: 1,
  img: 1,
  photoId: 1,
  available: 1,
  revision: 1,
};

async function photos(data) {
  if (typeof data !== "string") throw Error();
  const match = /^data:image\/(jpeg|png|webp);base64,/.exec(data);
  if (!match) throw Error();
  const bytes = Buffer.from(data.slice(match[0].length), "base64");
  if (bytes.length > maxBytes) throw Error();
  const source = sharp(bytes, {
    limitInputPixels: 50_000_000,
    failOn: "error",
  });
  const meta = await source.metadata();
  if (meta.format !== match[1] || meta.pages > 1) throw Error();
  const webp = (size) =>
    source
      .clone()
      .rotate()
      .resize({
        width: size,
        height: size,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer();
  return {
    photoId: randomUUID(),
    photoLarge: await webp(1440),
    photoSmall: await webp(720),
  };
}

export async function productPhoto(products, req, res) {
  const field = req.params.size === "large" ? "photoLarge" : "photoSmall";
  const row = await products.findOne(
    { _id: req.params.id, photoId: req.params.photoId, ...activeProduct },
    { projection: { [field]: 1 } },
  );
  if (!row?.[field]) return res.sendStatus(404);
  res
    .set("Cache-Control", "public, max-age=86400")
    .type("image/webp")
    .send(Buffer.from(row[field].buffer));
}

function productData(body) {
  const fields = {
    title: 140,
    category: 80,
    alt: 240,
    summary: 320,
    description: 3000,
  };
  const values = {};
  for (const [key, limit] of Object.entries(fields)) {
    const value = typeof body?.[key] === "string" ? body[key].trim() : "";
    if (!value || value.length > limit) return null;
    values[key] = value;
  }
  if (
    !Number.isSafeInteger(body.price) ||
    body.price < 1 ||
    body.price > 10000000 ||
    typeof body.available !== "boolean"
  )
    return null;
  return { ...values, price: body.price, available: body.available };
}

export function adminRouter({ products, orders, password, dev, demo }) {
  const admin = express.Router();
  const sessions = new Map();
  const cookie = demo ? "rtth_demo_admin" : "rtth_admin";
  const options = {
    path: "/api/admin",
    httpOnly: true,
    sameSite: "strict",
    secure: !dev,
  };
  admin.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!password || password.length < 16)
      return error(
        res,
        503,
        "Set ADMIN_PASSWORD to 16 or more characters and restart the server.",
      );
    // Browser form submissions cannot set this header. No cross-origin access is enabled.
    if (
      req.get("X-Admin-Request") !== "1" ||
      ["cross-site", "same-site"].includes(req.get("Sec-Fetch-Site"))
    )
      return error(res, 403, "Open the admin panel on this site.");
    next();
  });
  admin.post(
    "/login",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      skipSuccessfulRequests: true,
      message: { error: "Too many attempts. Try again in 15 minutes." },
    }),
    express.json({ limit: "2kb" }),
    (req, res) => {
      const input = req.body?.password;
      if (
        typeof input !== "string" ||
        !timingSafeEqual(digest(input), digest(password))
      )
        return error(res, 401, "Incorrect password.");
      for (const [token, until] of sessions)
        if (until <= Date.now()) sessions.delete(token);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, Date.now() + sessionTTL);
      res
        .cookie(cookie, token, { ...options, maxAge: sessionTTL })
        .json({ ok: true });
    },
  );
  admin.use((req, res, next) => {
    const token = req.headers.cookie
      ?.split(/;\s*/)
      .find((entry) => entry.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    if (!(sessions.get(token) > Date.now()))
      return error(res, 401, "Please sign in to continue.");
    res.locals.token = token;
    next();
  });
  admin.get("/session", (req, res) => res.json({ ok: true }));
  admin.post("/logout", (req, res) => {
    sessions.delete(res.locals.token);
    res.clearCookie(cookie, options).sendStatus(204);
  });
  admin.get("/orders", async (req, res) => {
    const page = Math.max(
      1,
      Math.min(100000, parseInt(req.query.page, 10) || 1),
    );
    const query = {};
    if (req.query.mode === "demo" || req.query.mode === "live")
      query.demo = req.query.mode === "demo";
    const term = String(req.query.q || "")
      .trim()
      .slice(0, 80);
    if (term) {
      const fragment = new RegExp(
        term.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"),
        "i",
      );
      query.$or = ["name", "phone", "id", "paymentId"].map((key) => ({
        [key]: fragment,
      }));
    }
    const limit = 20;
    const [rows, total] = await Promise.all([
      orders
        .find(query, { projection: { _id: 0 } })
        .sort({ date: -1, id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      orders.countDocuments(query),
    ]);
    res.json({ rows, total, page, pages: Math.ceil(total / limit) });
  });

  const conflict = (res) =>
    error(
      res,
      409,
      "Product changed or was deleted. Refresh the list and try again.",
    );
  const target = (req) => ({
    _id: req.params.id,
    ...activeProduct,
    revision: req.get("If-Match") || null,
  });
  async function save(req, res) {
    const fields = productData(req.body);
    if (!fields)
      return error(
        res,
        400,
        "Check the product details, price and availability.",
      );
    if (req.body.photo !== undefined) {
      try {
        Object.assign(fields, await photos(req.body.photo));
      } catch {
        return error(
          res,
          400,
          "Choose a valid JPG, PNG or WebP photo up to 8 MB and 50 megapixels.",
        );
      }
    }
    fields.revision = randomUUID();
    const id = req.params.id || randomUUID();
    if (!req.params.id) {
      if (!fields.photoId)
        return error(res, 400, "A product photo is required.");
      await products.insertOne({
        _id: id,
        id,
        ...fields,
        position: -Date.now(),
      });
    } else {
      const result = await products.updateOne(target(req), { $set: fields });
      if (!result.matchedCount) return conflict(res);
    }
    res.status(req.params.id ? 200 : 201).json({ id });
  }
  const json = express.json({ limit: "11mb" });
  admin.post("/products", json, save);
  admin.put("/products/:id", json, save);
  admin.patch(
    "/products/:id",
    express.json({ limit: "1kb" }),
    async (req, res) => {
      if (typeof req.body?.available !== "boolean")
        return error(res, 400, "Choose a valid availability.");
      const result = await products.updateOne(target(req), {
        $set: { available: req.body.available, revision: randomUUID() },
      });
      if (!result.matchedCount) return conflict(res);
      res.sendStatus(204);
    },
  );
  admin.delete("/products/:id", async (req, res) => {
    // Keep only the key of a deleted starter item so startup cannot seed it again.
    const seeded = catalog.some((p) => p.id === req.params.id);
    const removed = seeded
      ? (await products.replaceOne(target(req), { deleted: true })).matchedCount
      : (await products.deleteOne(target(req))).deletedCount;
    if (!removed) return conflict(res);
    res.sendStatus(204);
  });
  return admin;
}
