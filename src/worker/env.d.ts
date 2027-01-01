/// <reference types="@cloudflare/workers-types" />

/**
 * Variables et bindings disponibles dans le Worker.
 * Les secrets (jamais commités) sont injectés via `.dev.vars` en local et
 * `wrangler secret put` en production.
 */
export interface Env {
  ASSETS: Fetcher;
  HYPERDRIVE: Hyperdrive;
  APP_ENV: "development" | "production";
  APP_URL: string;
  TOTP_ISSUER: string;

  // Secrets (optionnels tant que les modules correspondants ne sont pas développés)
  TOTP_ENCRYPTION_KEY?: string;
  IP_HASH_KEY?: string;
  CODE_HMAC_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
}
