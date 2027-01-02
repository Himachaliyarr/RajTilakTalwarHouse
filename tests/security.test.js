import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { serveStorefront } from "../server/static.js";
import { createApp } from "../server/app.js";
import { storeConfig } from "../server/config.js";
import { cashfreeProvider } from "../server/cashfree.js";
import { assetGuard, publicOrigin } from "../scripts/public-assets.mjs";

test("Cashfree REST adapter uses official environment URLs and idempotency headers", async () => {
  const calls = [];
  const sandbox = cashfreeProvider(
    { environment: "sandbox", appId: "sandbox_id", secretKey: "secret" },
    async (url, options) => {
      calls.push({ url, options });
      return { ok: true, json: async () => ({}) };
    },
  );
  await sandbox.orders.create({ order_id: "RTTH_fixture" }, "request-id");
  await sandbox.orders.fetch("RTTH_fixture");
  await sandbox.orders.fetchPayments("RTTH_fixture");
  assert.equal(calls[0].url, "https://sandbox.cashfree.com/pg/orders");
  assert.equal(calls[0].options.headers["x-api-version"], "2026-01-01");
  assert.equal(calls[0].options.headers["x-client-secret"], "secret");
  assert.equal(calls[0].options.headers["x-idempotency-key"], "request-id");
  assert.deepEqual(
    calls.slice(1).map(({ url }) => url),
    [
      "https://sandbox.cashfree.com/pg/orders/RTTH_fixture",
      "https://sandbox.cashfree.com/pg/orders/RTTH_fixture/payments",
    ],
  );
  const productionCalls = [];
  const production = cashfreeProvider(
    {
      environment: "production",
      appId: "production_id",
      secretKey: "secret",
    },
    async (url) => {
      productionCalls.push(url);
      return { ok: true, json: async () => ({}) };
    },
  );
  await production.orders.fetch("RTTH_fixture");
  assert.deepEqual(productionCalls, [
    "https://api.cashfree.com/pg/orders/RTTH_fixture",
  ]);
});

test("only the main admin password is used and proxy trust is explicit", () => {
  const env = {
    MONGODB_URI: "mongodb://localhost/fixture",
    ADMIN_PASSWORD: randomUUID(),
    DEV_ADMIN_PASSWORD: randomUUID(),
    CASHFREE_APP_ID: "sandbox_fixture",
    CASHFREE_SECRET_KEY: randomUUID(),
  };
  assert.equal(storeConfig(env).adminPassword, env.ADMIN_PASSWORD);
  assert.equal(storeConfig(env).trustProxy, false);
  assert.equal(storeConfig(env).clientOrigin, "http://localhost:5173");
  assert.equal(
    storeConfig({ ...env, CLIENT_ORIGIN: "https://shop.example.org/" })
      .clientOrigin,
    "https://shop.example.org",
  );
  assert.throws(() =>
    storeConfig({ ...env, CLIENT_ORIGIN: "https://shop.example.org/path" }),
  );
  assert.equal(storeConfig(env).payment.appId, env.CASHFREE_APP_ID);
  assert.equal(storeConfig(env).payment.environment, "sandbox");
  assert.deepEqual(
    storeConfig({ ...env, CASHFREE_ENVIRONMENT: "production" }).payment
      .environment,
    "production",
  );
  for (const appId of [
    "your_sandbox_app_id",
    env.CASHFREE_SECRET_KEY,
    "fixture_" + env.ADMIN_PASSWORD,
    "",
  ]) {
    assert.deepEqual(
      storeConfig({ ...env, CASHFREE_APP_ID: appId }).payment,
      {},
    );
  }
  assert.deepEqual(
    storeConfig({ ...env, CASHFREE_ENVIRONMENT: "live" }).payment,
    {},
  );
  assert.deepEqual(
    storeConfig({ ...env, TRUSTED_PROXIES: "127.0.0.1,::1" }).trustProxy,
    ["127.0.0.1", "::1"],
  );
  for (const proxy of ["1", "true", "0.0.0.0/0", "::/0"])
    assert.throws(() => storeConfig({ ...env, TRUSTED_PROXIES: proxy }));
  assert.throws(() => storeConfig({ ...env, MONGODB_URI: "" }));
  assert.equal(
    storeConfig({ ...env, ADMIN_PASSWORD: undefined }).adminPassword,
    undefined,
  );
  assert.equal(storeConfig({ ...env, DEMO_CHECKOUT: "true" }).demo, undefined);
});

test("admin login limits accept positive integers and default to six per 15 minutes", () => {
  const env = { MONGODB_URI: "mongodb://localhost/fixture" };
  assert.deepEqual(storeConfig(env).adminLogin, { limit: 6, windowMs: 900000 });
  for (const key of ["ADMIN_LOGIN_LIMIT", "ADMIN_LOGIN_WINDOW_MINUTES"])
    for (const value of ["0", "-1", "1.5", "abc"])
      assert.throws(
        () => storeConfig({ ...env, [key]: value }),
        new RegExp(key),
      );
});

test("asset guard blocks private settings without logging them", () => {
  assert.equal(publicOrigin("https://example.org/"), "https://example.org");
  assert.throws(() => publicOrigin("https://demo:fixture@example.org/"));
  assert.throws(() => publicOrigin("https://example.org/?token=fixture"));
  const before = process.env.ADMIN_PASSWORD;
  const canary = randomUUID();
  try {
    process.env.ADMIN_PASSWORD = canary;
    const guard = assetGuard();
    assert.throws(
      () =>
        guard.generateBundle({}, [
          { type: "chunk", fileName: "fixture.js", code: canary },
        ]),
      (err) =>
        err.message.includes("ADMIN_PASSWORD") &&
        err.message.includes("fixture.js") &&
        !err.message.includes(canary),
    );
  } finally {
    if (before === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = before;
  }
});

const sign = (key, data) =>
  createHmac("sha256", key).update(data).digest("hex");
const checkout = () => ({
  requestId: randomUUID(),
  items: [{ id: "DSC08567", qty: 1 }],
  name: "Test customer",
  phone: "0000000000",
  address: "Test street",
  pincode: "302001",
  total: 2500,
  mode: "advance",
});

test("payment recovery, admin and response boundaries", async (t) => {
  const mongo = await MongoMemoryServer.create();
  const client = await new MongoClient(mongo.getUri()).connect();
  const db = client.db("security_tests");
  const servers = [];
  t.after(async () => {
    for (const s of servers) s.close();
    await client.close();
    await mongo.stop();
  });
  let creates = 0,
    fetches = 0;
  const records = new Map();
  const secretKey = randomUUID();
  const payment = {
    appId: "fixture_app_id",
    secretKey,
    environment: "sandbox",
    provider: {
      orders: {
        async create(request) {
          creates++;
          const order = {
            order_id: request.order_id,
            cf_order_id: "cf_" + creates,
            order_amount: request.order_amount,
            order_currency: request.order_currency,
            order_status: "PAID",
          };
          const transaction = {
            cf_payment_id: String(1000 + creates),
            order_id: order.order_id,
            payment_amount: request.order_amount,
            payment_currency: request.order_currency,
            payment_group: "upi",
            payment_status: "SUCCESS",
          };
          records.set(order.order_id, {
            order,
            payments: [transaction],
          });
          return {
            ...order,
            order_status: "ACTIVE",
            payment_session_id: "session_" + creates,
          };
        },
        async fetch(orderId) {
          fetches++;
          return records.get(orderId)?.order;
        },
        async fetchPayments(orderId) {
          return records.get(orderId)?.payments ?? [];
        },
      },
    },
  };
  const adminPassword = randomUUID();
  async function start(options = { payment, adminPassword }, database = db) {
    const app = await createApp(database, options);
    const server = app.listen(0, "127.0.0.1");
    servers.push(server);
    await once(server, "listening");
    const post = (path, data, headers = {}) =>
      fetch("http://127.0.0.1:" + server.address().port + "/api/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: typeof data === "string" ? data : JSON.stringify(data),
      });
    return { app, post, url: "http://127.0.0.1:" + server.address().port };
  }
  const { post } = await start();
  const create = async (data) => {
    const result = await post("payments/order", data);
    assert.equal(result.status, 200);
    const open = await result.json();
    assert.deepEqual(Object.keys(open).sort(), [
      "amount",
      "currency",
      "orderId",
      "paymentSessionId",
    ]);
    return open;
  };
  const verify = (orderId) => post("payments/verify", { orderId });
  const event = (p) =>
    JSON.stringify(
      {
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: p.order_id }, payment: p },
      },
      null,
      2,
    );
  const webhook = (body, secret = payment.secretKey) => {
    const timestamp = "1735689600";
    post("payments/webhook", body, {
      "X-Webhook-Timestamp": timestamp,
      "X-Webhook-Signature": createHmac("sha256", secret)
        .update(timestamp + body)
        .digest("base64"),
    });
  };

  await t.test(
    "missing payment configuration disables checkout without exposing secrets",
    async () => {
      const disabled = await start(
        { payment: {}, adminPassword },
        client.db("no_gateway"),
      );
      const result = await disabled.post("payments/order", checkout());
      assert.equal(result.status, 503);
      assert.deepEqual(await result.json(), {
        error: "Online checkout is temporarily unavailable.",
      });
      assert.equal(creates, 0);
    },
  );

  await t.test(
    "one Cashfree order, its signed webhook, and status verification share one receipt",
    async () => {
      const data = checkout();
      const open = await create(data);
      assert.deepEqual(await create(data), open);
      assert.equal(creates, 1);
      const paymentRecord = records.get(open.orderId).payments[0];
      const body = event(paymentRecord);
      assert.equal((await webhook(body, randomUUID())).status, 401);
      assert.equal(fetches, 0);
      assert.equal(
        (
          await post("payments/order", {
            ...data,
            address: "Different",
          })
        ).status,
        409,
      );
      assert.equal(await db.collection("orders").countDocuments(), 0);
      const results = await Promise.all([
        webhook(body),
        webhook(body),
        verify(open.orderId),
      ]);
      assert.deepEqual(
        results.map((r) => r.status),
        [200, 200, 200],
      );
      const receipt = (await results[2].json()).order;
      assert.equal(receipt.paidNow, 180);
      assert.equal(receipt.codDue, 2320);
      assert.equal((await webhook(body)).status, 200);
      assert.equal(await db.collection("orders").countDocuments(), 1);
      const track = await post("orders/lookup", {
        id: receipt.id,
        phone: data.phone,
      });
      assert.equal(track.headers.get("cache-control"), "no-store");
      const info = await track.json();
      assert.deepEqual(Object.keys(info).sort(), [
        "codDue",
        "id",
        "items",
        "paidNow",
        "status",
        "total",
      ]);
      assert.deepEqual(Object.keys(info.items[0]).sort(), ["qty", "title"]);
      assert.equal(
        (await (await verify(open.orderId)).json()).order.id,
        receipt.id,
      );
      assert.equal(await db.collection("orders").countDocuments(), 1);
    },
  );

  await t.test(
    "advance checkout never charges more than the order total",
    async () => {
      await db.collection("products").insertOne({
        _id: "LOW_PRICE",
        title: "Low price fixture",
        price: 120,
        available: true,
      });
      try {
        const open = await create({
          ...checkout(),
          items: [{ id: "LOW_PRICE", qty: 1 }],
          total: 120,
        });
        assert.equal(open.amount, 120);
      } finally {
        await db.collection("products").deleteOne({ _id: "LOW_PRICE" });
      }
    },
  );

  await t.test(
    "a captured order survives closed checkout and server restart without a webhook",
    async () => {
      const data = { ...checkout(), mode: "full" };
      const { orderId } = await create(data);
      const afterRestart = await start();
      await db
        .collection("payment_checkouts")
        .updateOne(
          { _id: data.requestId },
          { $set: { nextCheckAt: new Date(0) } },
        );
      await afterRestart.app.locals.reconcilePayments();
      await afterRestart.app.locals.reconcilePayments();
      const saved = await db
        .collection("orders")
        .findOne({ _id: data.requestId });
      assert.equal(saved.cashfreeOrderId, orderId);
      assert.equal(saved.paidNow, 2500);
      assert.equal(saved.address, data.address);
      const receipt = await verify(orderId);
      assert.equal((await receipt.json()).order.id, saved.id);
      assert.equal(await db.collection("orders").countDocuments(), 2);
    },
  );

  await t.test(
    "only verified captures with matching amount, currency and provider order are accepted",
    async () => {
      const data = checkout(),
        { orderId } = await create(data);
      const record = records.get(orderId);
      for (const changes of [
        { payment_amount: 1 },
        { payment_currency: "USD" },
        { order_id: "other" },
      ]) {
        records.set(orderId, {
          order: record.order,
          payments: [{ ...record.payments[0], ...changes }],
        });
        assert.equal((await verify(orderId)).status, 400);
      }
      assert.equal(
        await db.collection("orders").findOne({ _id: data.requestId }),
        null,
      );
      records.set(orderId, record);
      assert.equal((await webhook(event(record.payments[0]))).status, 200);
      assert.equal(await db.collection("orders").countDocuments(), 3);
    },
  );

  await t.test(
    "failed, pending, dropped and expired Cashfree attempts never create orders",
    async () => {
      for (const [paymentStatus, orderStatus, expected] of [
        ["FAILED", "ACTIVE", "FAILED"],
        ["PENDING", "ACTIVE", "PENDING"],
        ["USER_DROPPED", "ACTIVE", "CANCELLED"],
        ["NOT_ATTEMPTED", "EXPIRED", "CANCELLED"],
      ]) {
        const data = checkout();
        const { orderId } = await create(data);
        const saved = records.get(orderId);
        records.set(orderId, {
          order: { ...saved.order, order_status: orderStatus },
          payments: [{ ...saved.payments[0], payment_status: paymentStatus }],
        });
        const result = await verify(orderId);
        assert.equal(result.status, 200);
        assert.equal((await result.json()).status, expected);
        assert.equal(
          await db.collection("orders").findOne({ _id: data.requestId }),
          null,
        );
        assert.equal(
          (
            await db
              .collection("payment_checkouts")
              .findOne({ _id: data.requestId })
          ).paymentStatus,
          expected,
        );
      }
    },
  );

  await t.test(
    "custom admin login limit and window apply to failed attempts",
    async () => {
      const config = storeConfig({
        MONGODB_URI: "mongodb://localhost/fixture",
        ADMIN_PASSWORD: adminPassword,
        ADMIN_LOGIN_LIMIT: "2",
        ADMIN_LOGIN_WINDOW_MINUTES: "3",
      });
      const { post } = await start(config, client.db("login_limits"));
      for (const status of [401, 401, 429]) {
        const response = await post(
          "admin/login",
          { password: "invalid" },
          {
            "X-Admin-Request": "1",
          },
        );
        assert.equal(response.status, status);
        assert.equal(response.headers.get("ratelimit-policy"), "2;w=180");
      }
    },
  );

  await t.test(
    "admin cookies, login throttle and payment limits persist across instances",
    async () => {
      const another = await start();
      const headers = { "X-Admin-Request": "1" };
      const login = await post(
        "admin/login",
        { password: adminPassword },
        headers,
      );
      const cookie = login.headers.get("set-cookie");
      for (const attr of ["HttpOnly", "SameSite=Strict", "Secure"])
        assert.ok(cookie.includes(attr));
      const { user } = await login.json();
      assert.equal(user.superAdmin, true);
      assert.equal(user.username, "admin");
      assert.ok(!("hash" in user));
      for (let i = 0; i < 6; i++)
        assert.equal(
          (await post("admin/login", { password: "invalid" }, headers)).status,
          401,
        );
      assert.equal(
        (
          await another.post(
            "admin/login",
            { password: adminPassword },
            headers,
          )
        ).status,
        429,
      );
      const count = creates;
      const data = checkout();
      for (let i = 0; i < 4; i++) await create(data);
      assert.equal((await another.post("payments/order", data)).status, 429);
      assert.equal(creates, count + 1);
    },
  );

  await t.test(
    "admin always excludes historical trial purchases and disabled checkout cannot create orders",
    async () => {
      const local = client.db("legacy_tests");
      const { post: request, url } = await start({ adminPassword }, local);
      assert.deepEqual(await (await fetch(url + "/api/health")).json(), {
        status: "ok",
        checkout: "unavailable",
      });
      await local.collection("orders").insertMany([
        { id: "trial", name: "Private", demo: true },
        { id: "confirmed", demo: false },
      ]);
      const headers = { "X-Admin-Request": "1" };
      const login = await request(
        "admin/login",
        { password: adminPassword },
        headers,
      );
      headers.Cookie = login.headers.get("set-cookie").split(";")[0];
      for (const mode of ["all", "live", "demo"]) {
        const result = await request("admin/orders", { mode }, headers);
        assert.deepEqual((await result.json()).rows, [{ id: "confirmed" }]);
      }
      assert.equal((await request("payments/order", checkout())).status, 503);
      assert.equal(
        (await request("orders", { ...checkout(), demo: true })).status,
        503,
      );
      assert.equal(await local.collection("orders").countDocuments(), 2);
    },
  );

  await t.test(
    "built admin on loopback keeps the secure session across an Orders reload",
    async (t) => {
      const { app, url } = await start(
        { adminPassword },
        client.db("admin_loopback"),
      );
      serveStorefront(app);
      const browser = await chromium.launch({
        channel: process.env.BROWSER_CHANNEL || "chrome",
      });
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(6000);
      const statuses = [];
      page.on("response", (r) => {
        if (r.url().includes("/api/admin/"))
          statuses.push([
            r.status(),
            r.request().method(),
            new URL(r.url()).pathname,
          ]);
      });
      await page.goto(url + "/admin/#orders");
      await page.fill("#password", adminPassword);
      await page.click("button.primary");
      await page.getByText("No orders found").waitFor();
      await page.reload();
      await page.getByText("No orders found").waitFor();
      assert.deepEqual(statuses, [
        [200, "GET", "/api/admin/session"],
        [200, "POST", "/api/admin/login"],
        [200, "POST", "/api/admin/orders"],
        [200, "GET", "/api/admin/session"],
        [200, "POST", "/api/admin/orders"],
      ]);
    },
  );
  await t.test(
    "browser checkout sends delivery data before the mock payment and keeps secrets off screen",
    async (t) => {
      const local = client.db("browser_payment");
      const { app, url } = await start({ payment, adminPassword }, local);
      serveStorefront(app);
      const browser = await chromium.launch({
        channel: process.env.BROWSER_CHANNEL || "chrome",
      });
      t.after(() => browser.close());
      const page = await browser.newPage({ reducedMotion: "reduce" });
      page.setDefaultTimeout(7000);
      await page.exposeFunction("fixturePayment", async (paymentSessionId) => {
        const row = await local
          .collection("payment_checkouts")
          .findOne({ paymentSessionId });
        assert.equal(row.delivery.address, "Test street");
        assert.equal(row.paymentStatus, "PENDING");
      });
      await page.addInitScript(() => {
        window.Cashfree = () => ({
          checkout: async ({ paymentSessionId }) => {
            await window.fixturePayment(paymentSessionId);
            return { paymentDetails: { paymentMessage: "Success" } };
          },
        });
      });
      await page.goto(url);
      await page.locator(".add-to-cart-btn").first().click();
      await page.click("#view-bag");
      await page.click("#cart-checkout-btn");
      const fields = checkout();
      for (const key of ["name", "address", "phone", "pincode"])
        await page.fill("#chk-" + key, fields[key]);
      await page.click("#checkout-pay-btn");
      await page.waitForSelector("#success-order-id");
      assert.equal(await local.collection("orders").countDocuments(), 1);
      const contents = await page.evaluate(() =>
        JSON.stringify([
          document.documentElement.outerHTML,
          localStorage,
          sessionStorage,
        ]),
      );
      for (const value of [adminPassword, payment.secretKey])
        assert.ok(!contents.includes(value));
    },
  );
});
