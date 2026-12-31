import express from "express";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { activeProduct } from "./admin.js";

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const validPhone = (v) => /^\d{10}$/.test(v);
const validId = (v) =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const methods = {
  upi: "UPI / QR",
  card: "Card",
  netbanking: "Netbanking",
  wallet: "Wallet",
};
const lifetime = 48 * 60 * 60;
const minute = 60_000;
const advanceAmount = 180;

class CheckoutError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const invalid = () =>
  new CheckoutError(400, "Please check your delivery details and bag.");
const unverified = () => new CheckoutError(400, "Payment verification failed.");
const conflict = () =>
  new CheckoutError(409, "Checkout already in use. Please check your order.");
const unavailable = () =>
  new CheckoutError(502, "Payment provider unavailable.");
function signed(secret, bytes, signature) {
  if (
    !secret ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false;
  const expected = createHmac("sha256", secret).update(bytes).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

function details(body) {
  const { items, mode, total, requestId } = body ?? {};
  const delivery = Object.fromEntries(
    ["name", "phone", "address", "pincode"].map((key) => [
      key,
      clean(body?.[key]),
    ]),
  );
  if (
    !delivery.name ||
    delivery.name.length > 150 ||
    !delivery.address ||
    delivery.address.length > 1000 ||
    !validPhone(delivery.phone) ||
    !/^\d{6}$/.test(delivery.pincode) ||
    !["full", "advance"].includes(mode) ||
    typeof requestId !== "string" ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId) ||
    !Number.isSafeInteger(total) ||
    total < 1 ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 100 ||
    items.some(
      (i) =>
        !validId(i?.id) ||
        !Number.isSafeInteger(i.qty) ||
        i.qty < 1 ||
        i.qty > 9999,
    )
  )
    throw invalid();
  return { requestId, delivery, items, mode, total };
}

async function priceCart(products, data) {
  const rows = await products
    .find(
      {
        _id: { $in: data.items.map((i) => i.id) },
        ...activeProduct,
        available: { $ne: false },
      },
      { projection: { title: 1, price: 1 } },
    )
    .toArray();
  if (rows.length !== data.items.length)
    throw new CheckoutError(
      409,
      "A product is no longer available. Refresh your shopping bag.",
    );
  const lines = data.items.map(({ id, qty }) => {
    const { title, price } = rows.find((p) => p._id === id);
    return { id, qty, title, price };
  });
  const total = lines.reduce((s, i) => s + i.price * i.qty, 0);
  if (data.total !== total)
    throw new CheckoutError(409, "Prices changed. Refresh your shopping bag.");
  const paidNow = data.mode === "full" ? total : Math.min(total, advanceAmount);
  return {
    _id: data.requestId,
    delivery: data.delivery,
    lines,
    mode: data.mode,
    total,
    paidNow,
  };
}

function matches(snapshot, data) {
  return (
    snapshot &&
    snapshot.mode === data.mode &&
    snapshot.total === data.total &&
    snapshot.lines.length === data.items.length &&
    snapshot.lines.every(
      (line, i) =>
        line.id === data.items[i].id && line.qty === data.items[i].qty,
    ) &&
    Object.entries(data.delivery).every(
      ([key, value]) => snapshot.delivery[key] === value,
    )
  );
}

// Every confirmation path uses the same atomic insert and validates the stored receipt.
async function saveOrder(orders, snapshot, paymentId, method) {
  const { _id, delivery, lines, total, paidNow, mode, razorpayOrderId } =
    snapshot;
  const order = {
    id: "RTTH-" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
    paymentId,
    razorpayOrderId,
    // Preserve the existing partial unique index and exclude historical trial records.
    demo: false,
    date: new Date(),
    status: "Order confirmed",
    ...delivery,
    items: lines,
    total,
    paidNow,
    codDue: total - paidNow,
    paymentMode: mode,
    method,
  };
  let saved;
  try {
    saved = await orders.findOneAndUpdate(
      { _id },
      { $setOnInsert: order },
      { upsert: true, returnDocument: "after" },
    );
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
  if (
    saved.demo !== false ||
    saved.paymentId !== paymentId ||
    saved.razorpayOrderId !== razorpayOrderId ||
    saved.method !== method ||
    saved.total !== total ||
    saved.paymentMode !== mode ||
    Object.entries(delivery).some(([key, value]) => saved[key] !== value) ||
    JSON.stringify(saved.items) !== JSON.stringify(lines)
  )
    throw conflict();
  const { id, paymentMode, codDue } = saved;
  return {
    id,
    date: saved.date,
    paymentId: saved.paymentId,
    paymentMode,
    codDue,
    paidNow,
    total,
    items: saved.items,
  };
}

export async function checkoutRouter({ db, payment, limitRequests, app }) {
  const products = db.collection("products");
  const orders = db.collection("orders");
  const checkouts = db.collection("payment_checkouts");
  const router = express.Router();
  await orders.createIndex({ id: 1 }, { unique: true });
  await orders.createIndex(
    { paymentId: 1 },
    {
      unique: true,
      partialFilterExpression: { demo: false, paymentId: { $type: "string" } },
    },
  );
  const gateway =
    !payment.provider && !payment.keyId
      ? null
      : (payment.provider ??
        new Razorpay({
          key_id: payment.keyId,
          key_secret: payment.keySecret,
        }));
  if (gateway) {
    // Bound gateway waits so a stalled request cannot block the recovery worker.
    if (!payment.provider) gateway.api.rq.defaults.timeout = 12000;
    await checkouts.createIndex(
      { createdAt: 1 },
      { expireAfterSeconds: lifetime },
    );
    await checkouts.createIndex(
      { razorpayOrderId: 1 },
      { unique: true, sparse: true },
    );
    await checkouts.createIndex({ nextCheckAt: 1 }, { sparse: true });
    await orders.createIndex(
      { razorpayOrderId: 1 },
      { unique: true, sparse: true },
    );
  }

  async function confirm(snapshot, paymentId, record) {
    if (!record) {
      try {
        record = await gateway.payments.fetch(paymentId);
      } catch {
        throw unavailable();
      }
    }
    if (
      !validId(paymentId) ||
      record?.id !== paymentId ||
      record.order_id !== snapshot.razorpayOrderId ||
      record.status !== "captured" ||
      record.currency !== "INR" ||
      record.amount !== snapshot.paidNow * 100
    )
      throw unverified();
    const method = Object.hasOwn(methods, record.method)
      ? methods[record.method]
      : "Online";
    const receipt = await saveOrder(orders, snapshot, paymentId, method);
    await checkouts.updateOne(
      { _id: snapshot._id },
      {
        $set: { confirmed: true },
        $unset: { nextCheckAt: "" },
      },
    );
    return receipt;
  }

  router.use(["/orders", "/payments"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  // Razorpay signs the original bytes. This route must precede JSON parsing.
  router.post(
    "/payments/webhook",
    express.raw({ type: "application/json", limit: "128kb", inflate: false }),
    async (req, res) => {
      if (!gateway || !payment.webhookSecret) return res.sendStatus(503);
      if (
        !Buffer.isBuffer(req.body) ||
        !signed(
          payment.webhookSecret,
          req.body,
          req.get("X-Razorpay-Signature"),
        )
      )
        return res.sendStatus(401);
      let event;
      try {
        event = JSON.parse(req.body.toString("utf8"));
      } catch {
        return res.sendStatus(400);
      }
      if (!["payment.captured", "order.paid"].includes(event?.event))
        return res.sendStatus(204);
      const entity = event.payload?.payment?.entity;
      if (!validId(entity?.id) || !validId(entity.order_id))
        return res.sendStatus(400);
      const snapshot = await checkouts.findOne({
        razorpayOrderId: entity.order_id,
      });
      if (!snapshot) {
        const prior = await orders.findOne({
          razorpayOrderId: entity.order_id,
          paymentId: entity.id,
        });
        if (!prior)
          console.warn(
            "Captured payment without a matching local checkout. Review gateway records.",
          );
      } else if (!snapshot.confirmed) {
        await confirm(snapshot, entity.id);
      }
      res.sendStatus(204);
    },
  );

  router.use(express.json({ limit: "16kb" }));
  router.use("/orders", limitRequests("orders", 30, minute));
  router.post("/orders/lookup", async (req, res) => {
    const id = clean(req.body?.id).toUpperCase(),
      phone = clean(req.body?.phone);
    const order =
      validPhone(phone) && /^RTTH-[A-F0-9]{12}$/.test(id)
        ? await orders.findOne(
            { id, phone, demo: false },
            {
              projection: {
                _id: 0,
                id: 1,
                status: 1,
                "items.title": 1,
                "items.qty": 1,
                total: 1,
                paidNow: 1,
                codDue: 1,
              },
            },
          )
        : null;
    if (!order)
      return res.status(404).json({
        error:
          "No matching order found. Check the order ID and checkout mobile number.",
      });
    res.json(order);
  });

  router.post(
    "/payments/order",
    limitRequests("payment-create", 8, minute),
    async (req, res) => {
      if (!gateway)
        throw new CheckoutError(
          503,
          "Online checkout is temporarily unavailable.",
        );
      const data = details(req.body);
      const snapshot = await priceCart(products, data);
      if (
        await orders.findOne(
          { _id: data.requestId },
          { projection: { _id: 1 } },
        )
      )
        throw conflict();
      // Reserve the attempt before contacting Razorpay so concurrent submits share one order.
      const previous = await checkouts.findOneAndUpdate(
        { _id: snapshot._id },
        { $setOnInsert: { ...snapshot, createdAt: new Date() } },
        { upsert: true, returnDocument: "before" },
      );
      const amount = snapshot.paidNow * 100;
      let orderId = previous?.razorpayOrderId;
      if (previous) {
        if (!orderId || previous.confirmed || !matches(previous, data))
          throw conflict();
      } else {
        try {
          const created = await gateway.orders.create({
            amount,
            currency: "INR",
            receipt: data.requestId,
          });
          if (
            !validId(created?.id) ||
            created.amount !== amount ||
            created.currency !== "INR"
          )
            throw unavailable();
          orderId = created.id;
          const result = await checkouts.updateOne(
            { _id: snapshot._id },
            {
              $set: {
                razorpayOrderId: orderId,
                nextCheckAt: new Date(Date.now() + 2 * minute),
              },
            },
          );
          if (!result.matchedCount) throw unavailable();
        } catch {
          await checkouts.deleteOne({
            _id: snapshot._id,
            razorpayOrderId: { $exists: false },
          });
          throw unavailable();
        }
      }
      res.json({ keyId: payment.keyId, orderId, amount });
    },
  );

  router.post("/orders", async (req, res) => {
    const data = details(req.body);
    if (!gateway)
      throw new CheckoutError(
        503,
        "Online checkout is temporarily unavailable.",
      );
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    if (!validId(razorpayOrderId) || !validId(razorpayPaymentId))
      throw unverified();
    const snapshot = await checkouts.findOne({
      _id: data.requestId,
      razorpayOrderId,
    });
    if (!matches(snapshot, data)) throw invalid();
    if (
      !signed(
        payment.keySecret,
        snapshot.razorpayOrderId + "|" + razorpayPaymentId,
        razorpaySignature,
      )
    )
      throw unverified();
    res.status(201).json(await confirm(snapshot, razorpayPaymentId));
  });

  // A durable retry schedule also covers closed tabs, missed webhooks and restarts.
  if (gateway) {
    let running = false;
    app.locals.reconcilePayments = async () => {
      if (running) return;
      running = true;
      try {
        for (let i = 0; i < 20; i++) {
          const snapshot = await checkouts.findOneAndUpdate(
            { nextCheckAt: { $lte: new Date() }, confirmed: { $ne: true } },
            {
              $set: { nextCheckAt: new Date(Date.now() + 5 * minute) },
              $inc: { attempts: 1 },
            },
            { sort: { nextCheckAt: 1 }, returnDocument: "after" },
          );
          if (!snapshot) break;
          try {
            const result = await gateway.orders.fetchPayments(
              snapshot.razorpayOrderId,
            );
            const captured = result.items.find((p) => p.status === "captured");
            if (captured) await confirm(snapshot, captured.id, captured);
            else {
              const delay = Math.min(
                120,
                5 * 2 ** Math.min(5, snapshot.attempts - 1),
              );
              await checkouts.updateOne(
                { _id: snapshot._id, confirmed: { $ne: true } },
                {
                  $set: { nextCheckAt: new Date(Date.now() + delay * minute) },
                },
              );
            }
          } catch {
            console.warn(
              "Payment reconciliation pending. Review gateway and database status.",
            );
          }
        }
      } catch {
        console.error(
          "Payment reconciliation could not read pending checkouts.",
        );
      } finally {
        running = false;
      }
    };
  }
  router.use((err, req, res, next) => {
    if (err instanceof CheckoutError)
      return res.status(err.status).json({ error: err.message });
    next(err);
  });
  return router;
}
