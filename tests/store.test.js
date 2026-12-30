import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { serveStorefront } from "../server/static.js";
import { createApp } from "../server/app.js";
import { databaseClient } from "../server/database.js";

test("Atlas uses rtth by default and honors explicit database names", async () => {
  for (const [uri, name] of [
    ["mongodb+srv://cluster.example.net/?retryWrites=true", "rtth"],
    ["mongodb+srv://cluster.example.net/custom?retryWrites=true", "custom"],
    ["mongodb://localhost:27017/test", "test"],
    ["mongodb://localhost:27017", "rtth"],
  ]) {
    const client = databaseClient(uri);
    assert.equal(client.db().databaseName, name);
    await client.close();
  }
});

test("storefront", async (t) => {
  const local = await MongoMemoryServer.create();
  const client = await new MongoClient(local.getUri()).connect();
  const db = client.db("test");
  const app = await createApp(db, { demo: true });
  serveStorefront(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    server.close();
    await client.close();
    await local.stop();
  });
  const post = (body, path = "") =>
    fetch(url + "/api/orders" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  await t.test(
    "server pricing, validation, retries and private lookup",
    async () => {
      const body = {
        requestId: crypto.randomUUID(),
        items: [{ id: "DSC08567", qty: 2, price: 1 }],
        name: "Test",
        address: "Test Street",
        phone: "9876543210",
        pincode: "302001",
        total: 5000,
        mode: "full",
        method: "Card",
      };
      assert.equal((await post({ ...body, total: 2 })).status, 409);
      assert.equal(
        (await post({ ...body, items: [{ id: "DSC08567", qty: -1 }] })).status,
        400,
      );
      const response = await post(body);
      assert.equal(response.status, 201);
      const order = await response.json();
      assert.equal(order.paidNow, 5000);
      assert.equal(order.codDue, 0);
      assert.equal((await (await post(body)).json()).id, order.id);
      assert.equal(await db.collection("orders").countDocuments(), 1);
      assert.equal(
        (await post({ id: order.id, phone: "1111111111" }, "/lookup")).status,
        404,
      );
      const tracked = await (
        await post({ id: order.id, phone: body.phone }, "/lookup")
      ).json();
      assert.equal(tracked.id, order.id);
      assert.equal(tracked.address, undefined);
      await db
        .collection("orders")
        .updateOne({ id: order.id }, { $set: { demo: false } });
      assert.equal(
        (await post({ id: order.id, phone: body.phone }, "/lookup")).status,
        404,
      );
    },
  );
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  t.after(() => browser.close());
  await t.test(
    "styled first screen without JavaScript or icon fonts",
    async () => {
      const cold = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      const response = await fetch(url, {
        headers: { "Accept-Encoding": "gzip" },
      });
      assert.equal(response.headers.get("content-encoding"), "gzip");
      assert.doesNotMatch(response.headers.get("cache-control"), /immutable/);
      await response.text();
      await cold.route("**/*.js", (route) => route.abort());
      await cold.goto(url);
      assert.equal(
        await cold
          .locator("header")
          .evaluate((el) => getComputedStyle(el).position),
        "sticky",
      );
      assert.equal(
        await cold
          .locator("h1")
          .evaluate((el) => getComputedStyle(el).fontSize),
        "32px",
      );
      assert.equal(await cold.locator("#header-cart-btn .icon").count(), 1);
      assert.doesNotMatch(
        await cold.locator("header").textContent(),
        /shopping_bag|arrow_forward/,
      );
      const hero = cold.locator("main img").first();
      await hero.evaluate((img) => img.decode());
      const heroUrl = await hero.evaluate((img) => img.currentSrc);
      const photo = await fetch(heroUrl);
      assert.match(photo.headers.get("cache-control"), /immutable/);
      assert.equal(photo.headers.get("content-type"), "image/webp");
      assert.ok(Number(photo.headers.get("content-length")) < 100000);
      await cold.close();
    },
  );
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  page.on("pageerror", console.error);

  await page.goto(url);
  await page.waitForSelector("#products article");
  await t.test(
    "hero fills the first screen on desktop and mobile",
    async () => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        const hero = await page.locator("#top > section").first().boundingBox();
        assert.ok(
          Math.abs(hero.y + hero.height - 900) < 2,
          "hero fills the first screen at " + width,
        );
      }
    },
  );
  await t.test(
    "the talwar and stand fit between the text and stats",
    async () => {
      for (const width of [320, 390, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const photo = page.locator(".hero-photo img");
        await photo.evaluate((img) => img.decode());
        const image = await photo.boundingBox();
        const frame = await page.locator(".hero-photo").boundingBox();
        const text = await page.locator(".hero-copy").boundingBox();
        const stats = await page.locator(".hero-stats").boundingBox();
        // Subject bounds in the supplied 1600 × 900 photograph, including the stand.
        const left = image.x + (image.width * 730) / 1600;
        const right = image.x + (image.width * 1557) / 1600;
        const top = image.y + (image.height * 234) / 900;
        const bottom = image.y + (image.height * 480) / 900;
        assert.ok(left >= 0 && right <= width, "uncropped ends at " + width);
        assert.ok(top >= frame.y && bottom <= frame.y + frame.height);
        assert.ok(text.x + text.width <= left || text.y + text.height <= top);
        assert.ok(bottom <= stats.y);
      }
    },
  );
  await t.test(
    "original text and section geometry at desktop and mobile sizes",
    async () => {
      const ref = await browser.newPage({ reducedMotion: "reduce" });
      const css = readdirSync("client/dist/assets").find((f) =>
        /^store-.*\.css$/.test(f),
      );
      const products = await (await fetch(url + "/api/products")).json();
      let priceIndex = 0;
      const source = readFileSync("tests/fixtures/storefront.html", "utf8")
        // The reference uses icon ligature names where the site renders SVGs.
        .replace(
          /<span class="material-symbols-outlined([^"]*)" aria-hidden="true">\w+<\/span>/g,
          '<svg class="icon$1" aria-hidden="true"></svg>',
        )
        .replace(
          />₹[0-9,]+<\/p>/g,
          () =>
            ">₹" +
            products[priceIndex++].price.toLocaleString("en-IN") +
            "</p>",
        )
        .replace(
          /<script[\s\S]*?<\/script>|<link[^>]*>|<style>[\s\S]*?<\/style>/g,
          "",
        )
        .replace(
          "</head>",
          '<base href="' +
            url +
            '/"><link rel="stylesheet" href="/assets/' +
            css +
            '"></head>',
        );
      await ref.route(url + "/original", (route) =>
        route.fulfill({ contentType: "text/html", body: source }),
      );
      await ref.goto(url + "/original");
      const snapshot = (p) =>
        p.evaluate(() =>
          [
            ...document.querySelectorAll(
              ".announcement-maroon,header,main section,footer",
            ),
          ].map((el) => [
            el.textContent.replace(/\s+/g, ""),
            el.offsetHeight,
            el.offsetWidth,
          ]),
        );
      for (const width of [1440, 390]) {
        for (const p of [page, ref])
          await p.setViewportSize({ width, height: 900 });
        await Promise.all(
          [page, ref].map((p) =>
            p.evaluate(async () => {
              await document.fonts.ready;
            }),
          ),
        );
        const a = await snapshot(page),
          b = await snapshot(ref);
        assert.equal(a.length, b.length);
        a.forEach((section, i) => {
          assert.equal(section[0], b[i][0], "section text " + i);
          assert.equal(section[2], b[i][2], "section width " + i);
          // The new full-screen hero replaces the reference's content-height banner.
          if (i === 2) assert.equal(section[1], 900 - a[0][1] - a[1][1]);
          else if (i !== 0)
            assert.equal(section[1], b[i][1], "section height " + i);
        });
      }
      await ref.close();
    },
  );
  await t.test(
    "search, wishlist, bag, advance checkout and tracking",
    async () => {
      const click = (s) => page.locator(s).first().click();
      await page.setViewportSize({ width: 390, height: 900 });
      await click("#mobile-menu-btn");
      await click("#mobile-menu-panel a");
      await click("#search-toggle-btn");
      await page.fill("#store-search-input", "khanda sword");
      assert.equal(await page.locator("#products article").count(), 1);
      await click("#search-close-btn");
      await click(".wishlist-toggle");
      await click(".quick-view-btn");
      await page.locator("#qv-img").evaluate((img) => img.decode());
      await click("#qv-add-cart");
      await click("#cart-choice-close");
      await page.reload();
      await page.waitForSelector("#products article");
      assert.equal(
        await page
          .locator(".wishlist-toggle")
          .first()
          .getAttribute("aria-pressed"),
        "true",
      );
      await click("#header-cart-btn");
      await click('[aria-label="Increase quantity"]');
      assert.equal(await page.innerText("#cart-subtotal"), "₹5,000");
      await click("#cart-checkout-btn");
      await click("#checkout-pay-btn");
      assert.ok(await page.isVisible("#checkout-form-error"));
      for (const [key, value] of Object.entries({
        name: "Test",
        phone: "9876543210",
        address: "Test Street",
        pincode: "302001",
      }))
        await page.fill("#chk-" + key, value);
      await click("[data-mode=advance]");
      await click("#checkout-pay-btn");
      await click("[data-method=Card]");
      await click("#rzp-confirm-btn");
      await page.waitForSelector("#success-order-id");
      const id = await page.innerText("#success-order-id");
      assert.equal(await page.innerText("#success-cod-due"), "₹4,750");
      await click("#success-done-btn");
      await page.getByText("Track Order", { exact: true }).click();
      await page.fill("#orders-lookup-id", id);
      await page.fill("#orders-lookup-phone", "9876543210");
      await click("#orders-lookup-form button");
      await page.waitForSelector("#orders-lookup-result");
      assert.match(await page.innerText("#orders-lookup-result"), /₹4,750/);
    },
  );
  await t.test(
    "local photographs, collection filtering and full demo payment",
    async () => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.reload();
      await page.waitForSelector("#products article");
      assert.equal(await page.locator("#products article").count(), 8);
      // Verify even the off-screen images without forcing eager loading in the app.
      await page.locator("main img, footer img").evaluateAll((images) =>
        Promise.all(
          images.map((img) => {
            img.loading = "eager";
            return img.decode();
          }),
        ),
      );
      await page.locator("#collections article").nth(2).click();
      await page.waitForSelector("#products article:only-child");
      assert.match(await page.innerText("#products article"), /Khanda/);
      await page.click(".add-to-cart-btn");
      await page.click("#view-bag");
      await page.click("#cart-checkout-btn");
      for (const [key, value] of Object.entries({
        name: "Test",
        address: "Sample Street",
        phone: "9876543210",
        pincode: "302001",
      }))
        await page.fill("#chk-" + key, value);
      await page.click("#checkout-pay-btn");
      await page.click("#rzp-confirm-btn");
      await page.waitForSelector("#success-order-id");
      assert.equal(await page.innerText("#success-cod-due"), "₹0");
      assert.equal(await page.innerText("#cart-count-badge"), "0");
    },
  );
});
