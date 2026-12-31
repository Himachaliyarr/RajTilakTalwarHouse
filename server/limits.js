import { createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";

const counterId = (prefix, key) =>
  prefix + ":" + createHash("sha256").update(key).digest("hex");

export function loginFailures(db, limit) {
  const counters = db.collection("request_limits");
  return {
    async record(req) {
      const { key, resetTime } = req.rateLimit;
      const username = req.body?.username;
      // Match the same window so an in-flight failure cannot restore a reset block.
      await counters.updateOne(
        { _id: counterId("admin-login", key), resetTime },
        {
          $inc: { failedLogins: 1 },
          $set: {
            loginIp: req.ip,
            attemptedUsername:
              username === undefined
                ? "admin"
                : typeof username === "string"
                  ? username.trim().slice(0, 254)
                  : "",
          },
        },
      );
    },
    async list(page) {
      const size = 25;
      const rows = await counters
        .find(
          {
            _id: /^admin-login:/,
            loginIp: { $exists: true },
            totalHits: { $gte: limit },
            resetTime: { $gt: new Date() },
          },
          {
            projection: {
              loginIp: 1,
              attemptedUsername: 1,
              failedLogins: 1,
              resetTime: 1,
            },
          },
        )
        .sort({ resetTime: -1, _id: 1 })
        .skip((page - 1) * size)
        .limit(size + 1)
        .toArray();
      return {
        now: Date.now(),
        more: rows.length > size,
        rows: rows.slice(0, size).map((row) => ({
          ip: row.loginIp,
          username: row.attemptedUsername,
          // Further requests receive 429 without checking credentials.
          attempts: row.failedLogins,
          resetAt: +row.resetTime,
        })),
      };
    },
  };
}

// All server instances share counters. MongoDB removes expired buckets asynchronously.
export async function createLimiter(db) {
  const counters = db.collection("request_limits");
  await counters.createIndex({ resetTime: 1 }, { expireAfterSeconds: 0 });
  return (prefix, limit, windowMs, skipSuccessfulRequests = false) => {
    const id = (key) => counterId(prefix, key);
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
                  ...(prefix === "admin-login" && {
                    failedLogins: {
                      $cond: [expired, "$$REMOVE", "$failedLogins"],
                    },
                    loginIp: { $cond: [expired, "$$REMOVE", "$loginIp"] },
                    attemptedUsername: {
                      $cond: [expired, "$$REMOVE", "$attemptedUsername"],
                    },
                  }),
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
