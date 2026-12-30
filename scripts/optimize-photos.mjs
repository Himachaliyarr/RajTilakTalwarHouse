import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Keep source JPEGs intact. Only run when the product photography changes.
const cwd = fileURLToPath(new URL("../client/public/images/", import.meta.url));
const output = new URL("../client/src/images/", import.meta.url);
mkdirSync(output, { recursive: true });
function encode(source, target, width, quality) {
  execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      source,
      "-vf",
      `scale='min(iw,${width})':-2:flags=lanczos:out_range=tv,format=yuv420p`,
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-compression_level",
      "5",
      "-quality",
      String(quality),
      fileURLToPath(new URL(target, output)),
    ],
    { cwd, stdio: "inherit" },
  );
}
for (const source of readdirSync(cwd).filter((name) =>
  /^DSC\d+\.JPG$/.test(name),
)) {
  const id = source.slice(0, -4);
  encode(source, id + ".webp", 720, 86);
  encode(source, id + "-large.webp", 1280, 87);
}
encode("DSC08594.JPG", "hero.webp", 1920, 85);
encode("darbar.jpg", "darbar.webp", 1600, 90);
encode("bg0.jpg", "bg0.webp", 1376, 80);
