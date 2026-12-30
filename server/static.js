import compression from "compression";
import express from "express";

export function serveStorefront(app) {
  app.use(compression());
  // Only Vite's content-hashed assets can be cached across deployments.
  app.use(
    "/assets",
    express.static("client/dist/assets", {
      maxAge: "1y",
      immutable: true,
    }),
  );
  app.use(express.static("client/dist"));
}
