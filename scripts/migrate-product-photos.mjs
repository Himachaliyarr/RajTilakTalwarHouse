import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import catalog from "../server/catalog.json" with { type: "json" };
import { databaseClient } from "../server/database.js";

const photos = await Promise.all(
  catalog.map(async ({ id, img }) => {
    if (!/^DSC\d+$/u.test(id) || img !== id + ".JPG")
      throw Error("Unexpected catalog entry");
    async function read(suffix, width) {
      const bytes = await readFile(
        new URL(
          "../client/src/images/" + id + suffix + ".webp",
          import.meta.url,
        ),
      );
      const image = sharp(bytes);
      const meta = await image.metadata();
      if (meta.format !== "webp" || meta.width !== width)
        throw Error("Check " + id);
      await image.raw().toBuffer();
      return bytes;
    }
    return {
      id,
      img,
      photoSmall: await read("", 720),
      photoLarge: await read("-large", 1280),
    };
  }),
);
console.log("Validated image pairs:", photos.length);
if (process.argv.includes("--apply")) {
  const client = databaseClient(
    process.env.MONGODB_URI,
    process.env.MONGODB_DNS_SERVERS,
  );
  try {
    await client.connect();
    const products = client.db().collection("products");
    const result = await products.bulkWrite(
      photos.map(({ id, img, photoSmall, photoLarge }) => ({
        updateOne: {
          filter: {
            _id: id,
            img,
            deleted: { $ne: true },
            photoId: { $exists: false },
            photoSmall: { $exists: false },
            photoLarge: { $exists: false },
          },
          update: { $set: { photoId: randomUUID(), photoSmall, photoLarge } },
        },
      })),
      { writeConcern: { w: "majority" } },
    );
    console.log("Updated:", result.modifiedCount);
    const rows = await products
      .find(
        { _id: { $in: photos.map((p) => p.id) } },
        { projection: { photoId: 1, photoSmall: 1, photoLarge: 1 } },
      )
      .toArray();
    for (const p of photos) {
      const row = rows.find((r) => r._id === p.id);
      const matched =
        row?.photoId &&
        ["photoSmall", "photoLarge"].every(
          (key) => row[key] && p[key].equals(row[key].buffer),
        );
      console.log(
        p.id,
        matched ? "both sizes verified" : "missing or different",
      );
      if (!matched) process.exitCode = 1;
    }
  } catch (e) {
    console.error(e.name, e.code, e.cause?.code);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}
