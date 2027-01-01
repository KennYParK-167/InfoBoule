import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "./types";
import { withDb } from "./db/client";
import { applySecurityHeaders } from "./lib/headers";
import { ApiError } from "./lib/errors";
import { hashPassword, verifyPassword } from "./lib/password";
import { createBenchmarkJpeg, inspectJpeg, reencodeJpeg } from "./lib/jpeg";
import { csrfProtection, requestContext } from "./middleware";
import { authRoutes } from "./routes/auth";
import { contentRoutes } from "./routes/content";
import { profileRoutes } from "./routes/profile";
import { meRoutes } from "./routes/me";
import { communityRoutes, adminCommunityRoutes } from "./routes/community";
import { adminPremiumRoutes, premiumRoutes } from "./routes/premium";
import { adminRoutes } from "./routes/admin";
import { adminContentRoutes } from "./routes/admin-content";

export function createApp() {
  const app = new Hono<AppEnv>();

  // En-têtes de sécurité sur toutes les réponses API.
  app.use("/api/*", async (c, next) => {
    await next();
    if (c.res) applySecurityHeaders(c.res.headers, c.env);
  });

  // --- Santé (avant le middleware de connexion : doit répondre même si la base est KO)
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

  // --- API applicative ----------------------------------------------------
  app.use("/api/*", csrfProtection);
  app.use("/api/*", requestContext);

  app.route("/api/auth", authRoutes);
  app.route("/api", contentRoutes);
  app.route("/api", profileRoutes);
  app.route("/api", meRoutes);
  app.route("/api", communityRoutes);
  app.route("/api/premium", premiumRoutes);
  app.route("/api/admin", adminRoutes);
  app.route("/api/admin", adminContentRoutes);
  app.route("/api/admin", adminCommunityRoutes);
  app.route("/api/admin", adminPremiumRoutes);

  app.notFound((c) => c.json({ error: "not_found", message: "Ressource introuvable." }, 404));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json(
        { error: error.code, message: error.message, details: error.details },
        error.status as ContentfulStatusCode,
      );
    }
    console.error("unhandled_error", error);
    if (c.env.APP_ENV === "development") {
      return c.json({ error: "internal_error", detail: String(error) }, 500);
    }
    return c.json({ error: "internal_error", message: "Erreur interne du serveur." }, 500);
  });

  return app;
}
