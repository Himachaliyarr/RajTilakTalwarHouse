import { databaseClient } from "./database.js";
import { mkdir } from "node:fs/promises";
import { serveStorefront } from "./static.js";
import { createApp } from "./app.js";
import { storeConfig } from "./config.js";
const dev = process.argv.includes("--dev");
const config = storeConfig(process.env, dev);
if (!dev && !config.payment.keyId)
  console.warn("Online checkout disabled. Check server payment credentials.");
let uri = dev ? undefined : process.env.MONGODB_URI.trim(),
  local,
  vite;
if (dev) {
  const { MongoMemoryServer } = await import("mongodb-memory-server-core");
  const dbPath = ".data/dev";
  await mkdir(dbPath, { recursive: true });
  local = await MongoMemoryServer.create({
    instance: { dbPath, storageEngine: "wiredTiger" },
  });
  uri = local.getUri("rtth");
}
let client;
try {
  client = databaseClient(uri, process.env.MONGODB_DNS_SERVERS);
  await client.connect();
} catch (error) {
  // A configured URI must never silently fall back to a different database.
  console.error(
    "MongoDB connection failed. Check MONGODB_URI, DNS and network access.",
    error.code ?? error.name,
  );
  process.exit(1);
}
const app = await createApp(client.db(), config);
const reconciliation = app.locals.reconcilePayments;
const timer = reconciliation && setInterval(reconciliation, 60_000);
if (reconciliation) void reconciliation();
if (dev) {
  vite = await (
    await import("vite")
  ).createServer({ server: { middlewareMode: true } });
  app.use(vite.middlewares);
} else serveStorefront(app);
const port = Number(process.env.PORT || 3000);
const localOnly = dev || process.argv.includes("--local");
const server = app.listen(port, localOnly ? "127.0.0.1" : "0.0.0.0", () =>
  console.log("Open in browser: http://127.0.0.1:" + port),
);
async function stop() {
  clearInterval(timer);
  server.close();
  await vite?.close();
  await client.close();
  await local?.stop({ doCleanup: false });
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
