import { databaseClient } from "./database.js";
import { mkdir } from "node:fs/promises";
import { serveStorefront } from "./static.js";
import { createApp } from "./app.js";
const dev = process.argv.includes("--dev");
const preview = dev && process.argv.includes("--demo");
let uri = process.env.MONGODB_URI?.trim(),
  local,
  vite;
if (!uri) {
  if (!dev) throw Error("Set MONGODB_URI for production");
  const { MongoMemoryServer } = await import("mongodb-memory-server-core");
  const dbPath = preview ? ".data/demo" : ".data";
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
const demo =
  preview || process.env.DEMO_CHECKOUT === undefined
    ? dev
    : process.env.DEMO_CHECKOUT === "true";
if (!dev && demo)
  throw Error("DEMO_CHECKOUT must not be enabled in production");
if (!dev && (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET))
  throw Error("Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET for production");
const app = await createApp(client.db(), {
  demo,
  dev,
  payment: {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
  },
});
if (dev && !preview) {
  vite = await (
    await import("vite")
  ).createServer({ server: { middlewareMode: true } });
  app.use(vite.middlewares);
} else serveStorefront(app);
const port = Number(
  preview ? process.env.DEMO_PORT || 3010 : process.env.PORT || 3000,
);
const server = app.listen(port, dev ? "127.0.0.1" : "0.0.0.0", () =>
  console.log(
    "http://127.0.0.1:" + port,
    "MongoDB database",
    client.db().databaseName,
    demo ? "Demo checkout only" : "Razorpay checkout",
  ),
);
async function stop() {
  server.close();
  await vite?.close();
  await client.close();
  await local?.stop({ doCleanup: false });
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
