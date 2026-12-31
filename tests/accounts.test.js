import test from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { createApp } from "../server/app.js";
import { serveStorefront } from "../server/static.js";

test("Super Admin manages staff, profiles and access revocation", async (t) => {
  const mongo = await MongoMemoryServer.create();
  const client = await new MongoClient(mongo.getUri()).connect();
  const db = client.db("accounts");
  const adminPassword = crypto.randomUUID().slice(0, 12),
    password = crypto.randomUUID().slice(0, 8),
    replacement = crypto.randomUUID().repeat(9);
  const app = await createApp(db, { adminPassword });
  serveStorefront(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  t.after(async () => {
    server.close();
    await client.close();
    await mongo.stop();
  });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  t.after(() => browser.close());
  const owner = await browser.newPage(),
    staff = await browser.newPage();
  const api = (p, path, method = "GET", data) =>
    p.request.fetch(url + "api/admin/" + path, {
      method,
      data,
      headers: { "X-Admin-Request": "1" },
    });
  async function signIn(page, username, password) {
    page.setDefaultTimeout(6000);
    await page.goto(url + "admin/");
    await page.fill("[name=username]", username);
    await page.fill("#password", password);
    await page.click("button.primary");
    await page.getByText("My Profile", { exact: true }).first().waitFor();
  }
  await signIn(owner, "admin", adminPassword);
  await owner.click('a[href="#admins"]');
  await owner.getByText("Add admin").click();
  await owner.fill("dialog [name=name]", "Shop team");
  await owner.fill("dialog [name=username]", "team+shop@example.org");
  await owner.fill("dialog [name=password]", password);
  await owner.check("dialog [value=inventory]");
  await owner.getByText("Create admin").click();
  await owner.getByText("Shop team").waitFor();
  const rows = await (await api(owner, "accounts")).json();
  const id = rows.find((u) => u.username === "team+shop@example.org").id;
  assert.equal((await api(owner, "accounts/owner", "DELETE")).status(), 403);
  assert.equal(
    (
      await api(owner, "accounts", "POST", {
        name: "Other",
        username: "TEAM+Shop@Example.org",
        permissions: [],
        password,
      })
    ).status(),
    409,
  );
  await signIn(staff, "Team+Shop@Example.org", password);
  assert.equal(
    (
      await api(staff, "profile", "PATCH", {
        name: "Shop team",
        username: "bad@@example.org",
      })
    ).status(),
    400,
  );
  assert.equal(
    await staff.locator('a[href="#admins"],a[href="#orders"]').count(),
    0,
  );
  for (const [path, method] of [
    ["accounts", "GET"],
    ["orders", "POST"],
    ["products", "POST"],
    ["accounts/owner", "DELETE"],
  ]) {
    assert.equal((await api(staff, path, method)).status(), 403);
  }
  await staff.click('a[href="#profile"]');
  for (const width of [320, 390, 760, 940, 1280]) {
    for (const p of [owner, staff]) {
      await p.setViewportSize({ width, height: 800 });
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
    }
  }
  await staff.fill("[name=username]", "staff01@example.org");
  await staff.fill("[name=email]", "staff@example.org");
  await staff.fill("[name=mobile]", "9876543210");
  await staff.setInputFiles("input[type=file]", "client/src/images/hero.webp");
  await staff.locator(".avatar[src]").waitFor();
  await staff.getByText("Save profile").click();
  await staff.getByText("Profile saved.").waitFor();
  await staff.reload();
  await staff.locator(".avatar[src]").waitFor();
  assert.equal(
    await staff.inputValue("[name=username]"),
    "staff01@example.org",
  );
  assert.equal(
    (
      await api(staff, "password", "POST", {
        currentPassword: "wrong",
        password: replacement,
      })
    ).status(),
    400,
  );
  await staff.fill("[name=currentPassword]", password);
  await staff.fill("[name=password]", replacement);
  await staff.fill("[name=confirm]", replacement);
  await staff.getByRole("button", { name: "Change password" }).click();
  await staff.getByText(/Password changed/).waitFor();
  const user = (await (await api(staff, "session")).json()).user;
  assert.equal(user.superAdmin, false);
  assert.deepEqual(user.permissions, ["inventory"]);
  const patch = (data) =>
    api(owner, "accounts/" + id, "PATCH", {
      permissions: ["orders"],
      enabled: true,
      ...data,
    });
  const login = (password, username = "staff01@example.org") =>
    api(staff, "login", "POST", { username, password });
  assert.equal((await login(password)).status(), 401);
  assert.equal((await login(replacement)).status(), 200);
  assert.equal((await patch({ password: "   " })).status(), 400);
  assert.equal((await patch({ password })).status(), 200);
  assert.equal((await api(staff, "orders")).status(), 401);
  assert.equal((await login(replacement)).status(), 401);
  assert.equal((await login(password)).status(), 200);
  assert.equal((await api(staff, "orders")).status(), 200);
  assert.equal(
    (
      await api(staff, "products/example", "PATCH", { available: false })
    ).status(),
    403,
  );
  await patch({ enabled: false });
  assert.equal((await api(staff, "orders")).status(), 401);
  assert.equal((await login(password)).status(), 401);
  await patch({});
  assert.equal((await login(password)).status(), 200);
  assert.equal((await api(owner, "accounts/" + id, "DELETE")).status(), 204);
  assert.equal((await api(staff, "orders")).status(), 401);
  assert.equal(
    (
      await api(owner, "password", "POST", {
        currentPassword: adminPassword,
        password: replacement,
      })
    ).status(),
    204,
  );
  await createApp(db, { adminPassword });
  assert.equal((await login(adminPassword, "admin")).status(), 401);
  assert.equal((await login(replacement, "admin")).status(), 200);
});
