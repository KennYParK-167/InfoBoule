import type { Env } from "./env";
import { createApp } from "./app";

const app = createApp();

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Les routes API sont toujours traitées par Hono.
    if (url.pathname.startsWith("/api/")) {
      return app.fetch(request, env, ctx);
    }

    // Tout le reste est servi par les Static Assets (avec repli SPA).
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
