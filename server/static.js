import compression from "compression";
import express from "express";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../client/dist/", import.meta.url));

export function serveStorefront(app) {
  app.use(compression());
  // Only Vite's content-hashed assets can be cached across deployments.
  app.use(
    "/assets",
    express.static(dist + "assets", {
      maxAge: "1y",
      immutable: true,
    }),
  );
  app.use(express.static(dist));
}
