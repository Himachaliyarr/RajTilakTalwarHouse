import { databaseClient } from "./database.js";
import { createApp } from "./app.js";
import { storeConfig } from "./config.js";
if (process.argv.some((arg) => ["--dev", "--demo"].includes(arg)))
  throw Error("Only the main store is available. Run npm start.");

// Hostinger loads this entry point with require(), which cannot use top-level await.
async function start() {
  const config = storeConfig(process.env);
  if (!config.payment.keyId)
    console.warn("Online checkout disabled. Check server payment credentials.");
  const uri = process.env.MONGODB_URI.trim();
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
  const port = Number(process.env.PORT || 5001);
  const localOnly = process.argv.includes("--local");
  const server = app.listen(port, localOnly ? "127.0.0.1" : "0.0.0.0", () =>
    console.log("Backend listening on port " + port),
  );
  async function stop() {
    clearInterval(timer);
    server.close();
    await client.close();
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

start().catch((error) => {
  console.error("Backend startup failed.", error.code ?? error.name);
  process.exit(1);
});
