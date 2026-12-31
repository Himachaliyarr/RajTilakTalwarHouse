import {
  accountRoutes,
  loginAccount,
  identity,
  permit,
  validPassword,
} from "./accounts.js";
import express from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import catalog from "./catalog.json" with { type: "json" };

const maxBytes = 8 * 1024 * 1024;
const sessionTTL = 8 * 60 * 60 * 1000;
const idleTTL = 30 * 60 * 1000;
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
  lengthInches: 1,
  bladeThicknessMm: 1,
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
  for (const field of ["lengthInches", "bladeThicknessMm"]) {
    const value = body[field];
    if (value === undefined) continue;
    if (
      value !== null &&
      (!Number.isFinite(value) || value <= 0 || value > 1000)
    )
      return null;
    values[field] = value;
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

export function adminRouter({
  accounts,
  products,
  orders,
  password,
  adminLogin,
  failures,
  limitRequests,
  audit,
}) {
  const admin = express.Router();
  const sessions = new Map();
  const cookie = "__Secure-rtth_admin";
  const sessionKey = (req) => {
    const token = req.headers.cookie
      ?.split(/;\s*/)
      .find((entry) => entry.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    return token && digest(token).toString("hex");
  };
  async function record(res, action, targetId) {
    // Record changes without customer details, passwords or session identifiers.
    try {
      await audit.insertOne({
        actor: res.locals.account._id,
        action,
        ...(action === "login-limit-reset"
          ? { networkHash: digest(targetId).toString("hex") }
          : action.startsWith("admin-") || ["profile", "password"].includes(action)
            ? { accountId: targetId }
            : { productId: targetId }),
        at: new Date(),
      });
    } catch {
      console.error("Admin audit write failed.");
    }
  }
  const options = {
    path: "/api/admin",
    httpOnly: true,
    sameSite: "strict",
    secure: true,
  };
  admin.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!validPassword(password))
      return error(
        res,
        503,
        "Admin sign-in is unavailable. Contact the store owner.",
      );
    // Browser form submissions cannot set this header. Cross-origin requests
    // are limited separately by the CORS allowlist.
    if (req.get("X-Admin-Request") !== "1")
      return error(res, 403, "Open the admin panel on this site.");
    next();
  });
  const loginLimiter = limitRequests(
    "admin-login",
    adminLogin.limit,
    adminLogin.windowMs,
    true,
  );
  admin.post(
    "/login",
    loginLimiter,
    express.json({ limit: "16kb" }),
    async (req, res) => {
      const account = await loginAccount(accounts, req.body, password);
      if (!account) {
        await failures.record(req);
        return error(res, 401, "Incorrect username or password.");
      }
      const now = Date.now();
      sessions.delete(sessionKey(req));
      for (const [key, session] of sessions)
        if (session.idle <= now || session.until <= now) sessions.delete(key);
      const token = randomBytes(32).toString("hex");
      sessions.set(digest(token).toString("hex"), {
        id: account._id,
        version: account.version,
        idle: now + idleTTL,
        until: now + sessionTTL,
      });
      res
        .cookie(cookie, token, { ...options, maxAge: sessionTTL })
        .json(identity(account));
    },
  );
  async function currentSession(req, res) {
    const token = sessionKey(req);
    const session = sessions.get(token);
    const now = Date.now();
    if (!session || session.idle <= now || session.until <= now) {
      sessions.delete(token);
      return null;
    }
    const account = await accounts.findOne({
      _id: session.id,
      version: session.version,
      enabled: true,
    });
    if (!account) {
      sessions.delete(token);
      return null;
    }
    res.locals.account = account;
    session.idle = now + idleTTL;
    return token;
  }
  // A signed-out visitor can load the login form without an authentication error.
  admin.get("/session", async (req, res) => {
    res.json(
      (await currentSession(req, res))
        ? { authenticated: true, ...identity(res.locals.account) }
        : { authenticated: false },
    );
  });
  admin.use(async (req, res, next) => {
    const token = await currentSession(req, res);
    if (!token) return error(res, 401, "Please sign in to continue.");
    res.locals.token = token;
    next();
  });
  admin.post("/logout", (req, res) => {
    sessions.delete(res.locals.token);
    res.clearCookie(cookie, options).sendStatus(204);
  });
  accountRoutes(admin, {
    accounts,
    password,
    limitRequests,
    record,
    sessions,
    failures,
    async resetLoginLimit(ip, res) {
      const key = ipKeyGenerator(ip);
      await loginLimiter.resetKey(key);
      await record(res, "login-limit-reset", key);
    },
  });
  admin.use("/orders", permit("orders"));
  // Older clients can still page through orders. Keep search terms in POST bodies.
  admin.get("/orders", listOrders);
  admin.post("/orders", express.json({ limit: "2kb" }), listOrders);
  async function listOrders(req, res) {
    const { page: pageNumber, q } =
      req.method === "POST" ? req.body || {} : req.query;
    if (req.method !== "POST" && q)
      return error(res, 400, "Refresh the admin page to search orders.");
    const page = Math.max(1, Math.min(100000, parseInt(pageNumber, 10) || 1));
    const query = { demo: false };
    const term = (typeof q === "string" ? q : "").trim().slice(0, 80);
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
        .find(query, {
          projection: {
            _id: 0,
            id: 1,
            date: 1,
            status: 1,
            name: 1,
            phone: 1,
            address: 1,
            pincode: 1,
            total: 1,
            paidNow: 1,
            codDue: 1,
            method: 1,
            paymentMode: 1,
            paymentId: 1,
            "items.title": 1,
            "items.qty": 1,
            "items.price": 1,
          },
        })
        .sort({ date: -1, id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      orders.countDocuments(query),
    ]);
    res.json({ rows, total, page, pages: Math.ceil(total / limit) });
  }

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
        "Check the product details, dimensions, price and availability.",
      );
    if (!res.locals.account.permissions.includes("inventory")) {
      if (req.params.id) delete fields.available;
      else fields.available = false;
    }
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
    await record(res, req.params.id ? "update" : "create", id);
    res.status(req.params.id ? 200 : 201).json({ id });
  }
  const json = express.json({ limit: "11mb" });
  admin.post("/products", permit("products"), json, save);
  admin.put("/products/:id", permit("products"), json, save);
  admin.patch(
    "/products/:id",
    permit("inventory"),
    express.json({ limit: "1kb" }),
    async (req, res) => {
      if (typeof req.body?.available !== "boolean")
        return error(res, 400, "Choose a valid availability.");
      const result = await products.updateOne(target(req), {
        $set: { available: req.body.available, revision: randomUUID() },
      });
      if (!result.matchedCount) return conflict(res);
      await record(
        res,
        req.body.available ? "available" : "unavailable",
        req.params.id,
      );
      res.sendStatus(204);
    },
  );
  admin.delete("/products/:id", permit("products"), async (req, res) => {
    // Keep only the key of a deleted starter item so startup cannot seed it again.
    const seeded = catalog.some((p) => p.id === req.params.id);
    const removed = seeded
      ? (await products.replaceOne(target(req), { deleted: true })).matchedCount
      : (await products.deleteOne(target(req))).deletedCount;
    if (!removed) return conflict(res);
    await record(res, "delete", req.params.id);
    res.sendStatus(204);
  });
  return admin;
}
