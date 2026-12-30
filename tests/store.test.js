import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import express from "express";
import { createApp } from "../server/app.js";

test("storefront", async (t) => {
  const local = await MongoMemoryServer.create();
  const client = await new MongoClient(local.getUri()).connect();
  const db = client.db("test");
  const app = await createApp(db, { demo: true });
  app.use(express.static("client/dist"));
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
    },
  );
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  page.on("pageerror", console.error);

  await page.goto(url);
  await page.waitForSelector("#products article");
  await t.test(
    "original text and section geometry at desktop and mobile sizes",
    async () => {
      const ref = await browser.newPage({ reducedMotion: "reduce" });
      const css = readdirSync("client/dist/assets").find((f) =>
        f.endsWith(".css"),
      );
      const source = readFileSync(
        "raj_tilak_talwar_house_royal_darbar_hero.html",
        "utf8",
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
        a.forEach((section, i) =>
          assert.deepEqual(section, b[i], "section " + i + " at " + width),
        );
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
});
