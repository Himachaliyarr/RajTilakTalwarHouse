import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { PDFDocument, PDFName } from "pdf-lib";
import { loadEnv } from "vite";
import { createApp } from "../server/app.js";
import { serveStorefront } from "../server/static.js";
import { paymentFixture } from "./payment-fixture.js";

test("confirmed orders download a PDF and allow another copy without paying again", async (t) => {
  const mongo = await MongoMemoryServer.create();
  const client = await new MongoClient(mongo.getUri()).connect();
  const db = client.db("receipts");
  const fixture = paymentFixture();
  const app = await createApp(db, { payment: fixture.payment });
  serveStorefront(app);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await client.close();
    await mongo.stop();
  });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  t.after(() => browser.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  for (const mode of ["advance", "full"]) {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    await fixture.attach(page);
    // Keep API calls on the fixture even when the build targets a separate server.
    const site =
      loadEnv("production", "client", "VITE_").VITE_API_BASE_URL || origin;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(site).origin) return route.abort();
      const response = await route.fetch({
        url: origin + url.pathname + url.search,
      });
      await route.fulfill({ response });
    });
    await page.goto(site);
    await page.locator(".add-to-cart-btn").first().click();
    await page.click("#view-bag");
    await page.fill("#chk-name", "Test Customer");
    await page.fill("#chk-address", "१२, जयपुर, राजस्थान");
    await page.fill("#chk-phone", "9876543210");
    await page.fill("#chk-pincode", "302001");
    if (mode === "advance") await page.click("[data-mode=advance]");
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#checkout-pay-btn"),
    ]);
    const id = await page.innerText("#success-order-id");
    assert.equal(file.suggestedFilename(), id + ".pdf");
    const bytes = await readFile(await file.path());
    const pdf = await PDFDocument.load(bytes);
    assert.ok(pdf.getTitle().includes(id));
    assert.equal(pdf.getPageCount(), 1);
    const images = pdf
      .getPage(0)
      .node.Resources()
      .lookup(PDFName.of("XObject"));
    assert.ok(
      images.values().some((ref) => {
        const image = pdf.context.lookup(ref);
        return (
          image.dict.get(PDFName.of("Width"))?.asNumber() === 600 &&
          image.dict.get(PDFName.of("Height"))?.asNumber() === 199
        );
      }),
      "Receipt embeds the original brand logo",
    );
    const [copy] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#success-download"),
    ]);
    assert.deepEqual(await readFile(await copy.path()), bytes);
    assert.equal(
      await db.collection("orders").countDocuments({ paymentMode: mode }),
      1,
    );
    await page.close();
  }
});
