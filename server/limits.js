import { createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";

// All server instances share counters. MongoDB removes expired buckets asynchronously.
export async function createLimiter(db) {
  const counters = db.collection("request_limits");
  await counters.createIndex({ resetTime: 1 }, { expireAfterSeconds: 0 });
  return (prefix, limit, windowMs, skipSuccessfulRequests = false) => {
    const id = (key) =>
      prefix + ":" + createHash("sha256").update(key).digest("hex");
    return rateLimit({
      windowMs,
      limit,
      skipSuccessfulRequests,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { error: "Too many requests. Please wait before retrying." },
      store: {
        prefix,
        async increment(key) {
          const now = new Date();
          const expired = { $lte: [{ $ifNull: ["$resetTime", now] }, now] };
          return counters.findOneAndUpdate(
            { _id: id(key) },
            [
              {
                $set: {
                  totalHits: {
                    $cond: [expired, 1, { $add: ["$totalHits", 1] }],
                  },
                  resetTime: {
                    $cond: [expired, new Date(+now + windowMs), "$resetTime"],
                  },
                },
              },
            ],
            { upsert: true, returnDocument: "after" },
          );
        },
        async decrement(key) {
          await counters.updateOne(
            { _id: id(key), totalHits: { $gt: 0 } },
            { $inc: { totalHits: -1 } },
          );
        },
        async resetKey(key) {
          await counters.deleteOne({ _id: id(key) });
        },
      },
    });
  };
}
