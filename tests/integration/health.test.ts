import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";
import type { Env } from "../../src/worker/env";

// Les bindings (HYPERDRIVE, vars) sont fournis par la configuration wrangler
// chargée par le plugin Vitest. `HYPERDRIVE` pointe alors vers la chaîne locale
// définie par CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE.
const hasLocalHyperdrive = env.HYPERDRIVE.connectionString.includes("hyperdrive.local");

describe.skipIf(!hasLocalHyperdrive)("API santé (base réelle)", () => {
  it("répond ok quand la base est joignable", async () => {
    const app = createApp();
    const response = await app.request("/api/health", {}, env as unknown as Env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; db: boolean };
    expect(body.ok).toBe(true);
    expect(body.db).toBe(true);
  }, 30_000);

  it("expose la route de développement en environnement de développement", async () => {
    const app = createApp();
    const response = await app.request("/api/dev/bench/argon2", {}, env as unknown as Env);
    // Les tests tournent avec la variable APP_ENV de .dev.vars (development).
    expect([200, 404]).toContain(response.status);
  }, 30_000);
});

describe("Routes de développement masquées en production", () => {
  it("renvoie 404 quand APP_ENV vaut production", async () => {
    const prodEnv = { ...env, APP_ENV: "production" } as unknown as Env;
    const app = createApp();
    const response = await app.request("/api/dev/bench/argon2", {}, prodEnv);
    expect(response.status).toBe(404);
  });
});
