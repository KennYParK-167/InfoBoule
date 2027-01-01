import type { Env } from "./env";
import { createApp } from "./app";
import { withDb } from "./db/client";
import { applySecurityHeaders } from "./lib/headers";
import { runMaintenance } from "./maintenance";
import { runScheduledPublishing } from "./lib/schedule";
import { buildRobots, buildSitemap, injectMeta, resolveMeta } from "./seo";

const app = createApp();

function isHtmlRequest(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/html") || accept.includes("*/*");
}

async function handleHtml(request: Request, env: Env, url: URL): Promise<Response> {
  const assetResponse = await env.ASSETS.fetch(request);
  const contentType = assetResponse.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html")) {
    return assetResponse;
  }
  const headers = new Headers(assetResponse.headers);
  applySecurityHeaders(headers, env);
  headers.set("Cache-Control", "no-cache");
  headers.delete("content-length");
  try {
    const meta = await withDb(env, (db) => resolveMeta(env, db, url.pathname));
    let html = await assetResponse.text();
    html = injectMeta(html, meta, env.APP_URL);
    return new Response(request.method === "HEAD" ? null : html, {
      status: assetResponse.status,
      headers,
    });
  } catch (error) {
    console.error("seo_injection_failed", error);
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      headers,
    });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Toutes les routes API passent par Hono.
    if (url.pathname.startsWith("/api/")) {
      return app.fetch(request, env, ctx);
    }

    const isRead = request.method === "GET" || request.method === "HEAD";

    // Plan de site et robots.txt générés dynamiquement.
    if (url.pathname === "/sitemap.xml" && isRead) {
      try {
        const xml = await withDb(env, (db) => buildSitemap(env, db));
        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=600",
          },
        });
      } catch (error) {
        console.error("sitemap_failed", error);
        return new Response("Sitemap indisponible", { status: 503 });
      }
    }
    if (url.pathname === "/robots.txt" && isRead) {
      return new Response(buildRobots(env), {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // Pages HTML publiques : injection des balises SEO côté serveur.
    if (isRead && !/\.[a-z0-9]+$/i.test(url.pathname) && isHtmlRequest(request)) {
      return handleHtml(request, env, url);
    }

    // Tout le reste (assets statiques) est servi par les Static Assets.
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runScheduledPublishing(env).catch((error) => {
        console.error("scheduled_publishing_failed", error);
      }),
    );
    if (controller.cron === "15 3 * * *") {
      ctx.waitUntil(
        runMaintenance(env).catch((error) => {
          console.error("maintenance_failed", error);
        }),
      );
    }
  },
} satisfies ExportedHandler<Env>;
