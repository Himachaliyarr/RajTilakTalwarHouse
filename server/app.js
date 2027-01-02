import { prepareAccounts } from "./accounts.js";
import express from "express";
import { createLimiter, loginFailures } from "./limits.js";
import { loginSettings } from "./config.js";
import { checkoutRouter } from "./checkout.js";
import helmet from "helmet";
import catalog from "./catalog.json" with { type: "json" };
import {
  activeProduct,
  productFields,
  adminRouter,
  productPhoto,
} from "./admin.js";

export async function createApp(
  db,
  {
    payment = {},
    adminPassword,
    adminLogin = loginSettings(),
    trustProxy = false,
    clientOrigin = "http://localhost:5173",
  } = {},
) {
  const products = db.collection("products"),
    orders = db.collection("orders");
  const limitRequests = await createLimiter(db);
  await products.bulkWrite(
    catalog.map((product, position) => ({
      updateOne: {
        filter: { _id: product.id },
        update: { $setOnInsert: { ...product, position } },
        upsert: true,
      },
    })),
  );
  // Backfill older catalogs once. An explicitly cleared measurement stays null.
  await products.bulkWrite(
    catalog.flatMap((product) =>
      ["lengthInches", "bladeThicknessMm"].map((field) => ({
        updateOne: {
          filter: {
            _id: product.id,
            ...activeProduct,
            [field]: { $exists: false },
          },
          update: { $set: { [field]: product[field] } },
        },
      })),
    ),
  );
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = new Set([clientOrigin]);
    if (clientOrigin === "http://localhost:5173")
      allowedOrigins.add("http://127.0.0.1:5173");
    if (origin && allowedOrigins.has(origin)) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Allow-Credentials", "true");
      res.set("Vary", "Origin");
      res.set(
        "Access-Control-Allow-Headers",
        "Content-Type, X-Admin-Request, If-Match",
      );
      res.set(
        "Access-Control-Allow-Methods",
        "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      );
    }
    if (req.method === "OPTIONS" && origin) return res.sendStatus(204);
    next();
  });
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: {
        directives: {
          "script-src": [
            "'self'",
            "https://sdk.cashfree.com",
            "https://*.cashfree.com",
          ],
          "frame-src": ["'self'", "https://*.cashfree.com"],
          "connect-src": ["'self'", "https://*.cashfree.com"],
          "img-src": ["'self'", "data:", "https://*.cashfree.com"],
        },
      },
    }),
  );
  app.set("trust proxy", trustProxy);
  app.get(/^\/admin$/, (req, res) => res.redirect("/admin/"));
  const checkoutAvailable = payment.provider || payment.appId;
  const checkout = checkoutAvailable ? "live" : "unavailable";
  app.get("/api/health", (req, res) =>
    res.set("Cache-Control", "no-store").json({
      status: "ok",
      checkout,
      ...(checkoutAvailable
        ? { paymentMode: payment.environment ?? "sandbox" }
        : {}),
    }),
  );
  const api = express.Router();
  app.use("/api", api);
  api.use(
    "/admin",
    adminRouter({
      accounts: await prepareAccounts(db, adminPassword),
      products,
      orders,
      password: adminPassword,
      adminLogin,
      failures: loginFailures(db, adminLogin.limit),
      limitRequests,
      audit: db.collection("admin_audit"),
    }),
  );

  api.get("/products/:id/photos/:photoId/:size", (req, res) =>
    productPhoto(products, req, res),
  );
  api.get("/products", async (req, res) =>
    res
      .set("Cache-Control", "no-cache")
      .json(
        await products
          .find(activeProduct, { projection: productFields })
          .sort({ position: 1 })
          .toArray(),
      ),
  );
  api.use(
    await checkoutRouter({ db, payment, limitRequests, app, clientOrigin }),
  );
  api.use((req, res) => res.sendStatus(404));
  api.use((err, req, res, next) => {
    res
      .status(err.status || 500)
      .json({ error: "Request failed. Please try again." });
  });
  return app;
}
