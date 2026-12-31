import test from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { createApp } from "../server/app.js";
import { serveStorefront } from "../server/static.js";
import { paymentFixture } from "./payment-fixture.js";

test("admin products, stock, order access and persistence", async (t) => {
  const mongo = await MongoMemoryServer.create();
  const client = await new MongoClient(mongo.getUri()).connect();
  const db = client.db("admin_tests");
  const fixture = paymentFixture();
  const options = {
    payment: fixture.payment,
    adminPassword: crypto.randomUUID(),
  };
  const app = await createApp(db, options);
  serveStorefront(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    server.close();
    await client.close();
    await mongo.stop();
  });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  page.on("pageerror", console.error);
  const headers = { "X-Admin-Request": "1" };
  const orders = url + "/api/admin/orders";
  const products = async () => (await fetch(url + "/api/products")).json();
  const starter = await products();
  assert.equal(starter.length, 8);
  for (const p of starter) {
    assert.equal(p.lengthInches, p.id === "DSC08567" ? 42 : 36);
    assert.equal(p.bladeThicknessMm, 4);
  }
  const entry = async () =>
    (await products()).find((p) => p.title === "Admin sample");
  const shot = async (name) => {
    if (process.env.ADMIN_SCREENSHOTS)
      await page.screenshot({ path: name + ".jpg", quality: 85 });
  };
  assert.equal((await fetch(orders, { headers })).status, 401);
  assert.equal((await fetch(orders)).status, 403);
  const session = async () => {
    const response = await page.request.get(url + "/api/admin/session", {
      headers,
    });
    assert.equal(response.status(), 200);
    assert.equal(response.headers()["cache-control"], "no-store");
    return response.json();
  };
  assert.deepEqual(await session(), { authenticated: false });
  const sessionStatuses = [];
  page.on("response", (response) => {
    if (response.url() === url + "/api/admin/session")
      sessionStatuses.push(response.status());
  });
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto(url);
    await page.click('header a[href="#orders"]');
    await page.getByRole("link", { name: "Admin Login", exact: true }).click();
    await page.waitForSelector("#password");
    assert.equal(page.url(), url + "/admin/");
  }
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(sessionStatuses, [200, 200]);
  assert.equal(await page.getAttribute("#password", "type"), "password");
  assert.equal(
    await page.getByRole("button", { name: /show password/i }).count(),
    1,
  );
  await shot("signin");
  await page.fill("#password", "wrong");
  await page.click("button.primary");
  await page.waitForSelector("[role=alert]");
  assert.equal(await page.inputValue("#password"), "");
  await page.fill("#password", options.adminPassword);
  await page.click("button.primary");
  await page.waitForSelector("tbody tr");
  const active = await session();
  assert.equal(active.authenticated, true);
  assert.equal(active.user.superAdmin, true);
  assert.ok(!(await page.content()).includes(options.adminPassword));
  assert.ok(
    !(await page.evaluate(() => document.cookie)).includes(
      "__Secure-rtth_admin",
    ),
  );
  assert.equal(await page.locator("tbody tr").count(), 8);
  await page
    .locator("tbody img")
    .evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
  await shot("catalog");
  for (const [width, height] of [
    [844, 390],
    [375, 812],
    [320, 680],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
  }
  await shot("mobile");
  const result = await page.request.post(url + "/api/admin/products", {
    headers,
    data: {
      title: "Bad image",
      price: 150,
      category: "Testing",
      alt: "Test",
      summary: "Test",
      description: "Test",
      available: true,
      photo: "data:image/png;base64,YQ==",
    },
  });
  assert.equal(result.status(), 400);
  await page.getByRole("button", { name: "Add product" }).click();
  const dialog = page.locator("dialog");
  await dialog
    .locator("input[type=file]")
    .setInputFiles("client/public/images/DSC08567.JPG");
  await dialog.waitFor();
  for (const [name, value] of Object.entries({
    title: "Admin sample",
    price: "1250",
    lengthInches: "35.5",
    bladeThicknessMm: "4",
    category: "Japanese Katana",
    description: "Testing details",
    summary: "Handmade",
  }))
    await dialog.locator("[name=" + name + "]").fill(value);
  await dialog.locator("img").waitFor();
  await shot("editor");
  await dialog.locator(".primary").click();
  await page.getByText("Admin sample", { exact: true }).waitFor();
  const product = await entry();
  assert.ok(product.photoId);
  assert.equal(product.photoLarge, undefined);
  assert.equal(product.price, 1250);
  assert.equal(product.lengthInches, 35.5);
  assert.equal(product.bladeThicknessMm, 4);
  const img = page.locator(".identity img").first();
  await img.evaluate((i) => i.decode());
  assert.match(await img.getAttribute("src"), /\/photos\//);
  const editor = () =>
    page.getByRole("button", { name: "Edit Admin sample" }).click();
  await editor();
  await dialog
    .locator("input[type=file]")
    .setInputFiles("client/src/images/DSC08581.webp");
  await dialog.locator("input[name=price]").fill("1500");
  await dialog.locator("input[name=bladeThicknessMm]").fill("4.5");
  await dialog.locator(".primary").click();
  await page.getByText("₹1,500").first().waitFor();
  await page.waitForFunction(
    () =>
      !document.querySelector("dialog") &&
      !document.querySelector("button[title=Refresh]").disabled,
  );
  const changed = await entry();
  assert.notEqual(changed.photoId, product.photoId);
  assert.equal(changed.price, 1500);
  const order = {
    requestId: crypto.randomUUID(),
    items: [{ id: product.id, qty: 1 }],
    total: 1500,
    name: "Sample Customer",
    phone: "0000000000",
    address: "Sample Street",
    pincode: "000000",
    mode: "advance",
    method: "Card",
  };
  const post = async () => {
    const response = await page.request.post(url + "/api/payments/order", {
      data: order,
    });
    if (!response.ok()) return response;
    const { orderId } = await response.json();
    return page.request.post(url + "/api/orders", {
      data: { ...order, ...fixture.proof(orderId) },
    });
  };
  assert.equal((await post()).status(), 201);
  order.requestId = crypto.randomUUID();
  const sw = page.getByRole("switch", {
    name: "Availability for Admin sample",
  });
  await sw.click();
  await page.locator("tbody tr:first-child [aria-checked=false]").waitFor();
  assert.equal((await post()).status(), 409);
  const shop = await browser.newPage();
  await shop.setViewportSize({ width: 375, height: 812 });
  await shop.goto(url);
  await shop.waitForSelector(".add-to-cart-btn:disabled");
  assert.ok(await shop.locator(".add-to-cart-btn").first().isDisabled());
  const specs = "Length 35.5 inch · Blade thickness 4.5 mm";
  assert.ok(
    (await shop.locator("#products article").first().innerText()).includes(
      specs,
    ),
  );
  await shop.locator(".quick-view-btn").first().click();
  assert.equal(await shop.locator("#qv-dimensions").textContent(), specs);
  assert.ok(await shop.locator("#qv-add-cart").isDisabled());
  await shop.close();
  await page.getByRole("button", { name: "Delete Admin sample" }).click();
  await dialog.getByText("Cancel").click();
  assert.ok(await entry());
  await page.getByRole("button", { name: "Delete Admin sample" }).click();
  await dialog.locator(".remove").click();
  await page
    .locator("tbody")
    .getByText("Admin sample", { exact: true })
    .waitFor({ state: "hidden" });
  assert.equal(await entry(), undefined);
  assert.equal((await post()).status(), 409);
  await page.getByRole("link", { name: "Orders" }).click();
  await page.getByText("Sample Customer").waitFor();
  const listing = await page.request.get(orders + "?page=1", { headers });
  assert.equal(listing.status(), 200);
  assert.equal((await listing.json()).total, 1);
  await page.reload();
  await page.getByText("Sample Customer").waitFor();
  const search = page.getByPlaceholder("Order ID, customer or phone");
  const searched = page.waitForRequest((req) =>
    req.url().includes("/api/admin/orders"),
  );
  await search.fill(order.phone);
  const request = await searched;
  assert.equal(request.method(), "POST");
  assert.equal(request.url(), orders);
  assert.equal(request.postDataJSON().q, order.phone);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await dialog.getByText("Admin sample", { exact: false }).waitFor();
  assert.ok(
    (await dialog.innerText()).includes(
      "₹" + order.total.toLocaleString("en-IN"),
    ),
  );
  await shot("receipt");
  await page.keyboard.press("Escape");
  assert.equal(
    await page.getByRole("button", { name: /^(Live|Demo)$/ }).count(),
    0,
  );
  await search.fill("no-such-customer");
  await page.getByText("No orders found").waitFor();
  assert.equal(
    (
      await page.request.delete(url + "/api/admin/products/DSC08567", {
        headers,
      })
    ).status(),
    204,
  );
  await db
    .collection("products")
    .updateOne(
      { _id: "DSC08581" },
      { $unset: { lengthInches: 1 }, $set: { bladeThicknessMm: 5 } },
    );
  await createApp(db, options);
  const restored = (await products()).find((p) => p.id === "DSC08581");
  assert.equal(restored.lengthInches, 36);
  assert.equal(restored.bladeThicknessMm, 5);
  assert.equal((await products()).length, 7);
  const audit = await db.collection("admin_audit").find().toArray();
  assert.deepEqual(
    audit.map((row) => row.action),
    ["create", "update", "unavailable", "delete", "delete"],
  );
  for (const value of [options.adminPassword, order.phone, order.address])
    assert.ok(!JSON.stringify(audit).includes(value));
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForSelector("#password");
  assert.deepEqual(await session(), { authenticated: false });
  assert.equal((await page.request.get(orders, { headers })).status(), 401);
  assert.equal(
    (await page.request.post(orders, { headers, data: {} })).status(),
    401,
  );

  await t.test(
    "a captured checkout keeps its price and items across an admin change",
    async () => {
      const keySecret = crypto.randomUUID();
      const provider = {
        orders: {
          create: async ({ amount, currency }) => ({
            id: "order_fixture",
            amount,
            currency,
          }),
        },
        payments: {
          fetch: async () => ({
            id: "pay_fixture",
            currency: "INR",
            order_id: "order_fixture",
            method: "card",
            amount: 18000,
            status: "captured",
          }),
        },
      };
      const live = await createApp(db, { payment: { keySecret, provider } });
      const other = live.listen(0, "127.0.0.1");
      await new Promise((resolve) => other.once("listening", resolve));
      const api = "http://127.0.0.1:" + other.address().port + "/api/";
      try {
        const product = (await products())[0];
        const data = {
          ...order,
          items: [{ id: product.id, qty: 1 }],
          total: product.price,
        };
        const start = () => page.request.post(api + "payments/order", { data });
        assert.equal((await start()).status(), 200);
        await db
          .collection("products")
          .updateOne(
            { _id: product.id },
            { $set: { available: false, price: 123 } },
          );
        assert.equal((await start()).status(), 409);
        const paid = {
          ...data,
          razorpayOrderId: "order_fixture",
          razorpayPaymentId: "pay_fixture",
          razorpaySignature: createHmac("sha256", keySecret)
            .update("order_fixture|pay_fixture")
            .digest("hex"),
        };
        const create = (body) =>
          page.request.post(api + "orders", { data: body });
        assert.equal(
          (
            await create({ ...paid, items: [{ id: product.id, qty: 2 }] })
          ).status(),
          400,
        );
        const result = await create(paid);
        assert.equal(result.status(), 201);
        assert.equal((await result.json()).items[0].price, product.price);
      } finally {
        other.close();
      }
    },
  );
});
