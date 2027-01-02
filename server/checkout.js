import express from "express";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { activeProduct } from "./admin.js";
import { cashfreeProvider } from "./cashfree.js";

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const validPhone = (v) => /^\d{10}$/.test(v);
const validId = (v) =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const methods = {
  upi: "UPI",
  credit_card: "Card",
  debit_card: "Card",
  prepaid_card: "Card",
  netbanking: "Netbanking",
  net_banking: "Netbanking",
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
function signed(secret, payload, signature) {
  if (
    !secret ||
    typeof signature !== "string" ||
    !/^[A-Za-z0-9+/]{43}=$/.test(signature)
  )
    return false;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const received = Buffer.from(signature, "base64");
  return (
    received.length === expected.length &&
    received.toString("base64") === signature &&
    timingSafeEqual(expected, received)
  );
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
  const subtotal = lines.reduce((s, i) => s + i.price * i.qty, 0);
  const discount = 0;
  const shipping = 0;
  const total = subtotal - discount + shipping;
  if (data.total !== total)
    throw new CheckoutError(409, "Prices changed. Refresh your shopping bag.");
  const paidNow = data.mode === "full" ? total : Math.min(total, advanceAmount);
  return {
    _id: data.requestId,
    delivery: data.delivery,
    lines,
    mode: data.mode,
    subtotal,
    discount,
    shipping,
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
async function saveOrder(orders, snapshot, payment) {
  const {
    _id,
    delivery,
    lines,
    subtotal,
    discount,
    shipping,
    total,
    paidNow,
    mode,
    cashfreeOrderId,
    cashfreeCfOrderId,
  } = snapshot;
  const paymentId = String(payment.cf_payment_id);
  const method = Object.hasOwn(methods, payment.payment_group)
    ? methods[payment.payment_group]
    : "Online";
  const order = {
    id: "RTTH-" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
    paymentId,
    cashfreeOrderId,
    cashfreeCfOrderId,
    paymentProvider: "cashfree",
    paymentStatus: "SUCCESS",
    paymentTransaction: {
      cfPaymentId: paymentId,
      status: payment.payment_status,
      amount: payment.payment_amount,
      currency: payment.payment_currency,
      method: payment.payment_group ?? "Online",
      paymentTime: payment.payment_time ?? null,
      completionTime: payment.payment_completion_time ?? null,
      bankReference: payment.bank_reference ?? null,
      authId: payment.auth_id ?? null,
    },
    // Preserve the existing partial unique index and exclude historical trial records.
    demo: false,
    date: new Date(),
    status: "Order confirmed",
    ...delivery,
    items: lines,
    subtotal,
    discount,
    shipping,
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
    saved.cashfreeOrderId !== cashfreeOrderId ||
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
    paymentStatus: saved.paymentStatus,
    paymentMode,
    codDue,
    paidNow,
    total,
    items: saved.items,
  };
}

export async function checkoutRouter({
  db,
  payment,
  limitRequests,
  app,
  clientOrigin,
}) {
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
    payment.provider ?? (payment.appId ? cashfreeProvider(payment) : null);
  if (gateway) {
    await checkouts.createIndex(
      { createdAt: 1 },
      { expireAfterSeconds: lifetime },
    );
    await checkouts.createIndex(
      { cashfreeOrderId: 1 },
      { unique: true, sparse: true },
    );
    await checkouts.createIndex({ nextCheckAt: 1 }, { sparse: true });
    await orders.createIndex(
      { cashfreeOrderId: 1 },
      { unique: true, sparse: true },
    );
  }

  function receiptFrom(saved) {
    return {
      id: saved.id,
      date: saved.date,
      paymentId: saved.paymentId,
      paymentStatus: saved.paymentStatus,
      paymentMode: saved.paymentMode,
      codDue: saved.codDue,
      paidNow: saved.paidNow,
      total: saved.total,
      items: saved.items,
    };
  }

  async function refresh(snapshot) {
    if (snapshot.confirmed) {
      const saved = await orders.findOne({ _id: snapshot._id });
      if (saved) return { status: "SUCCESS", order: receiptFrom(saved) };
    }
    let providerOrder, payments;
    try {
      [providerOrder, payments] = await Promise.all([
        gateway.orders.fetch(snapshot.cashfreeOrderId),
        gateway.orders.fetchPayments(snapshot.cashfreeOrderId),
      ]);
    } catch {
      throw unavailable();
    }
    if (
      providerOrder?.order_id !== snapshot.cashfreeOrderId ||
      providerOrder.order_currency !== "INR" ||
      Math.round(Number(providerOrder.order_amount) * 100) !==
        snapshot.paidNow * 100 ||
      !Array.isArray(payments)
    )
      throw unverified();

    const successful = payments.find(
      (record) => record?.payment_status === "SUCCESS",
    );
    if (providerOrder.order_status === "PAID" && successful) {
      if (
        !validId(String(successful.cf_payment_id ?? "")) ||
        successful.order_id !== snapshot.cashfreeOrderId ||
        successful.payment_currency !== "INR" ||
        Math.round(Number(successful.payment_amount) * 100) !==
          snapshot.paidNow * 100
      )
        throw unverified();
      const saved = await saveOrder(orders, snapshot, successful);
      await checkouts.updateOne(
        { _id: snapshot._id },
        {
          $set: {
            confirmed: true,
            paymentStatus: "SUCCESS",
            cashfreeOrderStatus: providerOrder.order_status,
          },
          $unset: { nextCheckAt: "" },
        },
      );
      return { status: "SUCCESS", order: saved };
    }

    const latest = payments.reduce((current, candidate) => {
      if (!current) return candidate;
      return Date.parse(candidate.payment_time ?? "") >=
        Date.parse(current.payment_time ?? "")
        ? candidate
        : current;
    }, null);
    let status = "PENDING";
    if (["EXPIRED", "TERMINATED"].includes(providerOrder.order_status))
      status = "CANCELLED";
    else if (latest?.payment_status === "FAILED") status = "FAILED";
    else if (["CANCELLED", "USER_DROPPED"].includes(latest?.payment_status))
      status = "CANCELLED";
    await checkouts.updateOne(
      { _id: snapshot._id, confirmed: { $ne: true } },
      {
        $set: {
          paymentStatus: status,
          cashfreeOrderStatus: providerOrder.order_status,
          ...(latest
            ? {
                paymentTransaction: {
                  cfPaymentId: String(latest.cf_payment_id ?? ""),
                  status: latest.payment_status,
                  amount: latest.payment_amount,
                  currency: latest.payment_currency,
                  method: latest.payment_group ?? "Online",
                  paymentTime: latest.payment_time ?? null,
                  completionTime: latest.payment_completion_time ?? null,
                },
              }
            : {}),
        },
      },
    );
    return { status };
  }

  router.use(["/orders", "/payments"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.post(
    "/payments/webhook",
    express.raw({ type: "application/json", limit: "128kb", inflate: false }),
    async (req, res) => {
      if (!gateway || !payment.secretKey) return res.sendStatus(503);
      const timestamp = req.get("X-Webhook-Timestamp");
      const rawBody = req.body;
      if (
        !Buffer.isBuffer(rawBody) ||
        typeof timestamp !== "string" ||
        !signed(
          payment.secretKey,
          timestamp + rawBody.toString("utf8"),
          req.get("X-Webhook-Signature"),
        )
      )
        return res.sendStatus(401);
      let event;
      try {
        event = JSON.parse(rawBody.toString("utf8"));
      } catch {
        return res.sendStatus(400);
      }
      if (
        ![
          "PAYMENT_SUCCESS_WEBHOOK",
          "PAYMENT_FAILED_WEBHOOK",
          "PAYMENT_USER_DROPPED_WEBHOOK",
          "PAYMENT_SUCCESS",
          "PAYMENT_FAILED",
          "PAYMENT_USER_DROPPED",
        ].includes(event?.type)
      )
        return res.sendStatus(200);
      const orderId =
        event.data?.order?.order_id ?? event.data?.payment?.order_id;
      if (!validId(orderId)) return res.sendStatus(400);
      const snapshot = await checkouts.findOne({ cashfreeOrderId: orderId });
      if (!snapshot) {
        const paymentId = String(event.data?.payment?.cf_payment_id ?? "");
        const prior = await orders.findOne({
          cashfreeOrderId: orderId,
          paymentId,
        });
        if (!prior)
          console.warn(
            "Cashfree payment notification without a matching local checkout. Review gateway records.",
          );
      } else {
        await refresh(snapshot);
      }
      res.sendStatus(200);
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
      const previous = await checkouts.findOneAndUpdate(
        { _id: snapshot._id },
        { $setOnInsert: { ...snapshot, createdAt: new Date() } },
        { upsert: true, returnDocument: "before" },
      );
      if (previous && (previous.confirmed || !matches(previous, data)))
        throw conflict();
      let orderId = previous?.cashfreeOrderId;
      let paymentSessionId = previous?.paymentSessionId;
      if (!orderId || !paymentSessionId) {
        orderId = "RTTH_" + data.requestId.replaceAll("-", "");
        try {
          const customerDetails = {
            customer_id: "RTTH" + data.requestId.replaceAll("-", ""),
            customer_phone: data.delivery.phone,
            ...(data.delivery.name.length >= 3
              ? { customer_name: data.delivery.name.slice(0, 100) }
              : {}),
          };
          const created = await gateway.orders.create(
            {
              order_id: orderId,
              order_amount: snapshot.paidNow,
              order_currency: "INR",
              customer_details: customerDetails,
              order_meta: {
                return_url:
                  clientOrigin +
                  "/?cashfree_order_id=" +
                  encodeURIComponent(orderId),
                payment_methods: "upi,dc,cc,nb",
              },
              order_note: "Raj Tilak Talwar House purchase",
            },
            data.requestId,
          );
          if (
            created?.order_id !== orderId ||
            typeof created?.payment_session_id !== "string" ||
            !created.payment_session_id ||
            created.payment_session_id.length > 4096 ||
            created.order_currency !== "INR" ||
            Math.round(Number(created.order_amount) * 100) !==
              snapshot.paidNow * 100
          )
            throw unavailable();
          paymentSessionId = created.payment_session_id;
          const result = await checkouts.updateOne(
            { _id: snapshot._id },
            {
              $set: {
                cashfreeOrderId: orderId,
                cashfreeCfOrderId: String(created.cf_order_id ?? ""),
                paymentSessionId,
                cashfreeOrderStatus: created.order_status ?? "ACTIVE",
                paymentStatus: "PENDING",
                nextCheckAt: new Date(Date.now() + 2 * minute),
              },
            },
          );
          if (!result.matchedCount) throw unavailable();
        } catch {
          throw unavailable();
        }
      }
      res.json({
        orderId,
        paymentSessionId,
        amount: snapshot.paidNow,
        currency: "INR",
      });
    },
  );

  router.post(
    "/payments/verify",
    limitRequests("payment-verify", 30, minute),
    async (req, res) => {
      const orderId = clean(req.body?.orderId);
      if (!gateway)
        throw new CheckoutError(
          503,
          "Online checkout is temporarily unavailable.",
        );
      if (!validId(orderId)) throw invalid();
      const snapshot = await checkouts.findOne({ cashfreeOrderId: orderId });
      if (!snapshot)
        return res.status(404).json({ error: "Payment attempt not found." });
      res.json(await refresh(snapshot));
    },
  );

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
            const result = await refresh(snapshot);
            if (result.status !== "SUCCESS") {
              const delay = Math.min(
                120,
                5 * 2 ** Math.min(5, (snapshot.attempts ?? 1) - 1),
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
              "Cashfree payment reconciliation pending. Review gateway and database status.",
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
