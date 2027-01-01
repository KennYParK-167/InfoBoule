import { Hono } from "hono";
import type { Env } from "./env";
import { withDb } from "./db/client";
import { hashPassword, verifyPassword } from "./lib/password";
import { createBenchmarkJpeg, inspectJpeg, reencodeJpeg } from "./lib/jpeg";

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  // --- Santé -------------------------------------------------------------
  app.get("/api/health", async (c) => {
    try {
      const { rows } = await withDb(c.env, (client) =>
        client.query<{ ok: number; now: string }>("select 1 as ok, now() as now"),
      );
      return c.json({
        ok: true,
        db: true,
        env: c.env.APP_ENV,
        time: rows[0]?.now ?? null,
      });
    } catch (error) {
      console.error("health check failed", error);
      return c.json({ ok: false, db: false }, 503);
    }
  });

  // --- Outils de développement uniquement --------------------------------
  // Renvoie 404 en production (APP_ENV=production dans wrangler.jsonc).
  app.get("/api/dev/bench/argon2", async (c) => {
    if (c.env.APP_ENV !== "development") {
      return c.json({ error: "not_found" }, 404);
    }
    const password = "correct horse battery staple";
    const runsMs: number[] = [];
    let hash = "";
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now();
      hash = await hashPassword(password);
      runsMs.push(Math.round((performance.now() - start) * 10) / 10);
    }
    const verifyStart = performance.now();
    const verified = await verifyPassword(password, hash);
    const verifyMs = Math.round((performance.now() - verifyStart) * 10) / 10;
    return c.json({
      algorithm: "argon2id",
      params: { m: 19456, t: 2, p: 1 },
      hash,
      runsMs,
      verifyMs,
      verified,
    });
  });

  app.get("/api/dev/bench/jpeg", async (c) => {
    if (c.env.APP_ENV !== "development") {
      return c.json({ error: "not_found" }, 404);
    }
    const t0 = performance.now();
    const original = await createBenchmarkJpeg();
    const t1 = performance.now();
    const info = inspectJpeg(original);
    const reencoded = await reencodeJpeg(original);
    const t2 = performance.now();
    const roundTrip = inspectJpeg(reencoded.bytes);
    return c.json({
      originalBytes: original.length,
      originalInfo: info,
      reencodedBytes: reencoded.bytes.length,
      reencodedInfo: roundTrip,
      timings: {
        generateMs: Math.round((t1 - t0) * 10) / 10,
        reencodeMs: Math.round((t2 - t1) * 10) / 10,
      },
    });
  });

  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.onError((error, c) => {
    console.error("unhandled_error", error);
    if (c.env.APP_ENV === "development") {
      return c.json({ error: "internal_error", detail: String(error) }, 500);
    }
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
}
