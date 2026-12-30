import express from "express";
import { rateLimit } from "express-rate-limit";
import { createHmac, randomUUID } from "node:crypto";
import helmet from "helmet";
import Razorpay from "razorpay";
import catalog from "./catalog.json" with { type: "json" };
import {
  activeProduct,
  productFields,
  adminRouter,
  productPhoto,
} from "./admin.js";

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const validPhone = (v) => /^\d{10}$/.test(v);

export async function createApp(
  db,
  { demo = false, dev = false, payment = {}, adminPassword } = {},
) {
  const products = db.collection("products"),
    orders = db.collection("orders");
  const checkouts = db.collection("payment_checkouts");
  if (!demo) {
    await checkouts.createIndex(
      { createdAt: 1 },
      { expireAfterSeconds: 48 * 60 * 60 },
    );
  }
  const gateway = () =>
    payment.provider ??
    new Razorpay({
      key_id: payment.keyId,
      key_secret: payment.keySecret,
    });
  await products.bulkWrite(
    catalog.map((product, position) => ({
      updateOne: {
        filter: { _id: product.id },
        update: { $setOnInsert: { ...product, position } },
        upsert: true,
      },
    })),
  );
  await orders.createIndex({ id: 1 }, { unique: true });
  await orders.createIndex(
    { paymentId: 1 },
    {
      unique: true,
      partialFilterExpression: { demo: false, paymentId: { $type: "string" } },
    },
  );
  const app = express();
  const purchasable = async (items) => {
    const rows = await products
      .find(
        {
          _id: { $in: items.map((i) => i.id) },
          ...activeProduct,
          available: { $ne: false },
        },
        { projection: { title: 1, price: 1 } },
      )
      .toArray();
    if (rows.length !== items.length) return null;
    return items.map(({ id, qty }) => {
      const { title, price } = rows.find((p) => p._id === id);
      return { id, qty, title, price };
    });
  };
  const unavailable = (res) =>
    res.status(409).json({
      error: "A product is no longer available. Refresh your shopping bag.",
    });
  app.disable("x-powered-by");
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: {
        directives: {
          "script-src": [
            "'self'",
            ...(dev ? ["'unsafe-inline'"] : []),
            "https://checkout.razorpay.com",
          ],
          "frame-src": ["'self'", "https://*.razorpay.com"],
          "connect-src": [
            "'self'",
            "https://*.razorpay.com",
            ...(dev ? ["ws://127.0.0.1:*", "ws://localhost:*"] : []),
          ],
          "img-src": ["'self'", "data:", "https://*.razorpay.com"],
          ...(dev ? { "upgrade-insecure-requests": null } : {}),
        },
      },
    }),
  );
  app.set("trust proxy", 1);
  app.get(/^\/admin$/, (req, res) => res.redirect("/admin/"));
  app.get("/api/health", (req, res) =>
    res.json({ status: "ok", demo, checkout: demo ? "demo" : "live" }),
  );
  const api = express.Router();
  app.use("/api", api);
  api.use(
    "/admin",
    adminRouter({ products, orders, dev, demo, password: adminPassword }),
  );
  api.use(express.json({ limit: "16kb" }));
  api.get("/products/:id/photos/:photoId/:size", (req, res) =>
    productPhoto(products, req, res),
  );
  api.get("/products", async (req, res) =>
    res
      .set("Cache-Control", "no-cache")
      .json(
        await products
          .find(activeProduct, { projection: productFields })
          .sort({ position: 1 })
          .toArray(),
      ),
  );
  api.use(
    "/orders",
    rateLimit({
      windowMs: 60000,
      limit: 30,
      message: { error: "Please try again in a minute." },
    }),
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
  );
  const projection = { _id: 0, phone: 0, name: 0, address: 0, pincode: 0 };
  api.post("/orders/lookup", async (req, res) => {
    const id = clean(req.body?.id).toUpperCase(),
      phone = clean(req.body?.phone);
    const order =
      validPhone(phone) && id
        ? await orders.findOne({ id, phone, demo }, { projection })
        : null;
    if (!order)
      return res.status(404).json({
        error:
          "No matching order found. Check the order ID and checkout mobile number.",
      });
    res.json(order);
  });
  api.post("/payments/order", async (req, res) => {
    if (demo)
      return res
        .status(400)
        .json({ error: "Payment orders are disabled in demo mode." });
    const { items, mode, total } = req.body ?? {};
    if (
      !["full", "advance"].includes(mode) ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      items.some(
        (i) =>
          typeof i?.id !== "string" ||
          !Number.isSafeInteger(i.qty) ||
          i.qty < 1 ||
          i.qty > 9999,
      )
    )
      return res.status(400).json({ error: "Please check your shopping bag." });
    const lines = await purchasable(items);
    if (!lines) return unavailable(res);
    const calculatedTotal = lines.reduce((sum, i) => sum + i.price * i.qty, 0);
    if (calculatedTotal !== total)
      return res
        .status(409)
        .json({ error: "Prices changed. Refresh your shopping bag." });
    const amount =
      mode === "full" ? calculatedTotal : Math.min(calculatedTotal, 250);
    try {
      const order = await gateway().orders.create({
        amount: amount * 100,
        currency: "INR",
        receipt: randomUUID(),
      });
      // Pin the server-priced order before opening the payment window.
      await checkouts.insertOne({
        _id: order.id,
        lines,
        mode,
        createdAt: new Date(),
      });
      res.json({
        keyId: payment.keyId,
        orderId: order.id,
        amount: order.amount,
      });
    } catch (error) {
      res.status(502).json({ error: "Payment provider unavailable." });
    }
  });
  api.post("/orders", async (req, res) => {
    if (!demo)
      if (
        typeof req.body?.razorpayOrderId !== "string" ||
        typeof req.body?.razorpayPaymentId !== "string" ||
        typeof req.body?.razorpaySignature !== "string"
      )
        return res
          .status(400)
          .json({ error: "A verified payment is required." });
    let { items, mode, method, requestId } = req.body ?? {};
    const [name, phone, address, pincode] = [
      "name",
      "phone",
      "address",
      "pincode",
    ].map((k) => clean(req.body?.[k]));
    const invalid = () =>
      res
        .status(400)
        .json({ error: "Please check your delivery details and bag." });
    if (
      !name ||
      name.length > 150 ||
      !address ||
      address.length > 1000 ||
      !validPhone(phone) ||
      !/^\d{6}$/.test(pincode) ||
      !["full", "advance"].includes(mode) ||
      !["Card", "Wallet", "Netbanking", "UPI / QR"].includes(method) ||
      typeof requestId !== "string" ||
      !/^[-a-f0-9]{36}$/.test(requestId)
    )
      return invalid();
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      items.some(
        (i) =>
          typeof i?.id !== "string" ||
          !Number.isSafeInteger(i.qty) ||
          i.qty < 1 ||
          i.qty > 9999,
      )
    )
      return invalid();
    let lines;
    if (demo) {
      lines = await purchasable(items);
      if (!lines) return unavailable(res);
    } else {
      const snapshot = await checkouts.findOne({
        _id: req.body.razorpayOrderId,
        mode,
      });
      if (
        !snapshot ||
        snapshot.lines.length !== items.length ||
        snapshot.lines.some(
          (line, i) => line.id !== items[i].id || line.qty !== items[i].qty,
        )
      )
        return invalid();
      lines = snapshot.lines;
    }
    const total = lines.reduce((s, i) => s + i.price * i.qty, 0),
      paidNow = mode === "full" ? total : Math.min(total, 250);
    if (total !== req.body.total)
      return res
        .status(409)
        .json({ error: "Prices changed. Refresh your shopping bag." });
    if (!demo) {
      const expectedSignature = createHmac("sha256", payment.keySecret)
        .update(req.body.razorpayOrderId + "|" + req.body.razorpayPaymentId)
        .digest("hex");
      if (expectedSignature !== req.body.razorpaySignature)
        return res.status(400).json({ error: "Payment verification failed." });
      try {
        const paymentRecord = await gateway().payments.fetch(
          req.body.razorpayPaymentId,
        );
        method =
          {
            upi: "UPI / QR",
            card: "Card",
            netbanking: "Netbanking",
            wallet: "Wallet",
          }[paymentRecord.method] || paymentRecord.method;
        if (
          paymentRecord.order_id !== req.body.razorpayOrderId ||
          paymentRecord.status !== "captured" ||
          paymentRecord.amount !== paidNow * 100
        )
          return res
            .status(400)
            .json({ error: "Payment verification failed." });
      } catch (error) {
        return res.status(502).json({ error: "Payment provider unavailable." });
      }
    }
    const order = {
      id: "RTTH-" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
      paymentId: demo
        ? "pay_demo_" + randomUUID().slice(0, 8)
        : req.body.razorpayPaymentId,
      demo,
      date: new Date(),
      status: "Order confirmed",
      name,
      address,
      phone,
      pincode,
      items: lines,
      total,
      paidNow,
      codDue: total - paidNow,
      paymentMode: mode,
      method,
    };
    // Only the first submission of a checkout attempt creates an order.
    const saved = await orders.findOneAndUpdate(
      { _id: requestId },
      { $setOnInsert: order },
      { upsert: true, returnDocument: "after" },
    );
    if (
      saved.demo !== demo ||
      saved.phone !== phone ||
      saved.total !== total ||
      saved.paymentMode !== mode ||
      saved.method !== method ||
      saved.address !== address ||
      saved.name !== name ||
      saved.pincode !== pincode ||
      JSON.stringify(saved.items) !== JSON.stringify(lines)
    )
      return invalid();
    res
      .status(201)
      .json(
        Object.fromEntries(
          Object.entries(saved).filter(([key]) => !(key in projection)),
        ),
      );
  });
  api.use((req, res) => res.sendStatus(404));
  api.use((err, req, res, next) => {
    res
      .status(err.status || 500)
      .json({ error: "Request failed. Please try again." });
  });
  return app;
}
