import express from "express";
import { isIP } from "node:net";
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import sharp from "sharp";

const derive = promisify(scrypt);
const scopes = ["products", "inventory", "orders"];
const fail = (res, status, error) => res.status(status).json({ error });
const username = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";
export const validPassword = (value) =>
  typeof value === "string" && value.trim() !== "";
const passwordHint = "Enter a password that is not blank.";
const owner = "owner";

export async function prepareAccounts(db, password) {
  const accounts = db.collection("admin_accounts");
  await accounts.createIndex({ username: 1 }, { unique: true });
  if (validPassword(password))
    await accounts.updateOne(
      { _id: owner },
      {
        $setOnInsert: {
          name: "Store owner",
          username: "admin",
          permissions: scopes,
          enabled: true,
          version: randomUUID(),
        },
      },
      { upsert: true },
    );
  return accounts;
}

function publicAccount({
  _id,
  name,
  username,
  email = "",
  mobile = "",
  photo = "",
  permissions,
  enabled,
}) {
  return {
    id: _id,
    name,
    username,
    email,
    mobile,
    photo,
    permissions,
    enabled,
    superAdmin: _id === owner,
  };
}
async function hashPassword(value, salt = randomBytes(16).toString("hex")) {
  const key = await derive(value, salt, 64, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  });
  return { salt, hash: key.toString("hex") };
}
export async function matches(account, input, initialPassword) {
  if (typeof input !== "string") return false;
  // The configured password is only valid until the owner sets a personal one.
  const candidate = await hashPassword(input, account?.salt);
  if (!account?.hash) {
    if (account?._id !== owner) return false;
    const a = Buffer.from(input),
      b = Buffer.from(initialPassword);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  return timingSafeEqual(
    Buffer.from(candidate.hash, "hex"),
    Buffer.from(account.hash, "hex"),
  );
}
export async function loginAccount(accounts, body, password) {
  const user = await accounts.findOne({
    username: username(body?.username === undefined ? "admin" : body.username),
    enabled: true,
  });
  return (await matches(user, body?.password, password)) ? user : null;
}
export function identity(user) {
  return { user: publicAccount(user) };
}
export function permit(scope) {
  return (req, res, next) =>
    res.locals.account.permissions.includes(scope)
      ? next()
      : fail(res, 403, "You do not have access to this action.");
}
function validLogin(login) {
  if (/^[a-z0-9][a-z0-9._-]{2,39}$/.test(login)) return true;
  if (login.length > 254) return false;
  const [local, domain, extra] = login.split("@");
  if (!domain || extra !== undefined || local.length > 64) return false;
  const labels = domain.split(".");
  return (
    /^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*$/.test(local) &&
    labels.length > 1 &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  );
}
function details(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const login = username(body?.username);
  if (!name || name.length > 80 || !validLogin(login)) return null;
  return { name, username: login };
}
function access(body) {
  const list = body?.permissions;
  if (!Array.isArray(list) || list.some((item) => !scopes.includes(item)))
    return null;
  return scopes.filter((item) => list.includes(item));
}
async function avatar(value) {
  if (value === "") return "";
  if (
    typeof value !== "string" ||
    !/^data:image\/(png|jpeg|webp);base64,/.test(value)
  )
    throw Error();
  const bytes = Buffer.from(value.split(",")[1], "base64");
  if (bytes.length > 2 * 1024 * 1024) throw Error();
  const source = sharp(bytes, { limitInputPixels: 25000000, failOn: "error" });
  const meta = await source.metadata();
  if (!["jpeg", "webp", "png"].includes(meta.format) || meta.pages > 1)
    throw Error();
  const result = await source.rotate().resize(256, 256).webp().toBuffer();
  return "data:image/webp;base64," + result.toString("base64");
}

export function accountRoutes(
  admin,
  { accounts, password, limitRequests, record, sessions, failures, resetLoginLimit },
) {
  const json = express.json({ limit: "8kb" });
  const conflict = (res) =>
    fail(res, 409, "Account changed. Refresh and try again.");
  admin.patch("/profile", express.json({ limit: "3mb" }), async (req, res) => {
    const current = res.locals.account;
    const fields = details(req.body);
    if (!fields) return fail(res, 400, "Check your name and username.");
    const { email = "", mobile = "", photo } = req.body;
    if (
      typeof email !== "string" ||
      email.length > 254 ||
      (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      typeof mobile !== "string" ||
      (mobile && !/^\+?[0-9 ()-]{7,22}$/.test(mobile))
    )
      return fail(res, 400, "Check your email and mobile number.");
    Object.assign(fields, { email, mobile });
    if (photo !== undefined) {
      try {
        fields.photo = await avatar(photo);
      } catch {
        return fail(
          res,
          400,
          "Choose a JPG, PNG or WebP up to 2 MB and 25 megapixels.",
        );
      }
    }
    const updated = await accounts.findOneAndUpdate(
      { _id: current._id, version: current.version },
      { $set: fields },
      { returnDocument: "after" },
    );
    if (!updated) return conflict(res);
    await record(res, "profile", current._id);
    res.json(identity(updated));
  });
  admin.post(
    "/password",
    limitRequests("admin-password", 6, 900000, true),
    json,
    async (req, res) => {
      const current = res.locals.account;
      if (!validPassword(req.body?.password))
        return fail(res, 400, passwordHint);
      if (!(await matches(current, req.body.currentPassword, password)))
        return fail(res, 400, "Current password is incorrect.");
      const version = randomUUID();
      const result = await accounts.updateOne(
        { _id: current._id, version: current.version },
        { $set: { ...(await hashPassword(req.body.password)), version } },
      );
      if (!result.matchedCount) return conflict(res);
      const session = sessions.get(res.locals.token);
      if (session) session.version = version;
      await record(res, "password", current._id);
      res.sendStatus(204);
    },
  );
  admin.use("/accounts", (req, res, next) =>
    res.locals.account._id === owner
      ? next()
      : fail(res, 403, "Super Admin access required."),
  );
  admin.get("/accounts/blocked-ips", async (req, res) => {
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000)
      return fail(res, 400, "Invalid page.");
    res.json(await failures.list(page));
  });
  admin.post("/accounts/reset-login-limit", json, async (req, res) => {
    const ip = typeof req.body?.ip === "string" ? req.body.ip.trim() : "";
    if (!isIP(ip) || ip.includes("%"))
      return fail(res, 400, "Enter a valid IPv4 or IPv6 address.");
    await resetLoginLimit(ip, res);
    res.sendStatus(204);
  });
  admin.get("/accounts", async (req, res) => {
    const rows = await accounts
      .find({}, { projection: { hash: 0, salt: 0, photo: 0 } })
      .sort({ name: 1 })
      .toArray();
    res.json(rows.map(publicAccount));
  });
  admin.post("/accounts", json, async (req, res) => {
    const fields = details(req.body),
      permissions = access(req.body);
    if (!fields || !permissions)
      return fail(res, 400, "Check the name, username and permissions.");
    if (!validPassword(req.body.password)) return fail(res, 400, passwordHint);
    const user = {
      _id: randomUUID(),
      ...fields,
      permissions,
      enabled: true,
      version: randomUUID(),
      ...(await hashPassword(req.body.password)),
    };
    await accounts.insertOne(user);
    await record(res, "admin-create", user._id);
    res.status(201).json(identity(user));
  });
  admin.patch("/accounts/:id", json, async (req, res) => {
    const id = req.params.id;
    if (id === owner) return fail(res, 403, "The Super Admin is protected.");
    const permissions = access(req.body);
    if (!permissions || typeof req.body.enabled !== "boolean")
      return fail(res, 400, "Choose valid access settings.");
    const fields = {
      permissions,
      enabled: req.body.enabled,
      version: randomUUID(),
    };
    if (req.body.password !== undefined) {
      if (!validPassword(req.body.password))
        return fail(res, 400, passwordHint);
      Object.assign(fields, await hashPassword(req.body.password));
    }
    const updated = await accounts.findOneAndUpdate(
      { _id: id },
      { $set: fields },
      { returnDocument: "after" },
    );
    if (!updated) return conflict(res);
    await record(res, fields.hash ? "admin-reset" : "admin-access", id);
    res.json(identity(updated));
  });
  admin.delete("/accounts/:id", async (req, res) => {
    if (req.params.id === owner)
      return fail(res, 403, "The Super Admin is protected.");
    if (!(await accounts.deleteOne({ _id: req.params.id })).deletedCount)
      return conflict(res);
    await record(res, "admin-delete", req.params.id);
    res.sendStatus(204);
  });
  admin.use((err, req, res, next) =>
    err.code === 11000
      ? fail(res, 409, "That username is already in use.")
      : next(err),
  );
}
