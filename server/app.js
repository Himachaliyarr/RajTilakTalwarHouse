import express from "express";
import { rateLimit } from "express-rate-limit";
import { createHmac, randomUUID } from "node:crypto";
import helmet from "helmet";
import Razorpay from "razorpay";
import catalog from "./catalog.json" with { type: "json" };

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const validPhone = (v) => /^\d{10}$/.test(v);

export async function createApp(
  db,
  { demo = false, dev = false, payment = {} } = {},
) {
  const products = db.collection("products"),
    orders = db.collection("orders");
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
  app.get("/api/health", (req, res) =>
    res.json({ status: "ok", demo, checkout: demo ? "demo" : "live" }),
  );
  const api = express.Router();
  app.use("/api", api);
  api.use(express.json({ limit: "16kb" }));
  api.get("/products", async (req, res) =>
    res.json(
      await products
        .find({}, { projection: { _id: 0, position: 0 } })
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
    const rows = await products
      .find({ _id: { $in: items.map((i) => i.id) } })
      .toArray();
    if (rows.length !== items.length)
      return res.status(400).json({ error: "Please check your shopping bag." });
    const calculatedTotal = items.reduce((sum, item) => {
      const product = rows.find((row) => row._id === item.id);
      return sum + product.price * item.qty;
    }, 0);
    if (calculatedTotal !== total)
      return res
        .status(409)
        .json({ error: "Prices changed. Refresh your shopping bag." });
    const amount =
      mode === "full" ? calculatedTotal : Math.min(calculatedTotal, 250);
    try {
      const razorpay = new Razorpay({
        key_id: payment.keyId,
        key_secret: payment.keySecret,
      });
      const order = await razorpay.orders.create({
        amount: amount * 100,
        currency: "INR",
        receipt: randomUUID(),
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
    const rows = await products
      .find({ _id: { $in: items.map((i) => i.id) } })
      .toArray();
    if (rows.length !== items.length) return invalid();
    const lines = items.map(({ id, qty }) => {
      const { title, price } = rows.find((p) => p._id === id);
      return { title, price, qty };
    });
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
        const razorpay = new Razorpay({
          key_id: payment.keyId,
          key_secret: payment.keySecret,
        });
        const paymentRecord = await razorpay.payments.fetch(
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
