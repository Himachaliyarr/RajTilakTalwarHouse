import { MongoClient } from "mongodb";
import { mkdir } from "node:fs/promises";
import express from "express";
import { createApp } from "./app.js";
const dev = process.argv.includes("--dev");
let uri = process.env.MONGODB_URI,
  local,
  vite;
if (!uri) {
  if (!dev) throw Error("Set MONGODB_URI for production");
  const { MongoMemoryServer } = await import("mongodb-memory-server-core");
  await mkdir(".data", { recursive: true });
  local = await MongoMemoryServer.create({
    instance: { dbPath: ".data", storageEngine: "wiredTiger" },
  });
  uri = local.getUri("rtth");
}
const client = await new MongoClient(uri).connect();
const demo =
  process.env.DEMO_CHECKOUT === undefined
    ? dev
    : process.env.DEMO_CHECKOUT === "true";
const app = await createApp(client.db(), { demo });
if (dev) {
  vite = await (
    await import("vite")
  ).createServer({ server: { middlewareMode: true } });
  app.use(vite.middlewares);
} else app.use(express.static("client/dist"));
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, dev ? "127.0.0.1" : "0.0.0.0", () =>
  console.log(
    "http://127.0.0.1:" + port,
    demo ? "Demo checkout only" : "Checkout disabled",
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
