import type { Client } from "pg";
import type { Env } from "./env";

export interface PageMeta {
  title: string;
  description: string;
  robots: "index" | "noindex";
  canonicalPath: string | null;
  ogType: "website" | "article" | "profile";
  siteName: string;
  jsonLd?: Record<string, unknown>;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeXml(value: string): string {
  return escapeHtml(value);
}

/** Retire le balisage Markdown/HTML grossier pour un extrait meta propre. */
function toPlainExcerpt(source: string, maxLength = 160): string {
  const text = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_>~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

async function getSiteIdentity(db: Client): Promise<{ title: string; description: string }> {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM infoboule.settings WHERE key IN ('site.title', 'site.description')`,
  );
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const title = typeof map.get("site.title") === "string" ? (map.get("site.title") as string) : "Infoboule";
  const description =
    typeof map.get("site.description") === "string"
      ? (map.get("site.description") as string)
      : "Documentation technique et articles pratiques pour développeurs.";
  return { title, description };
}

function baseMeta(
  site: { title: string; description: string },
  overrides: Partial<PageMeta> = {},
): PageMeta {
  return {
    title: site.title,
    description: site.description,
    robots: "noindex",
    canonicalPath: null,
    ogType: "website",
    siteName: site.title,
    ...overrides,
  };
}

/** Calcule les métadonnées SEO d'une route publique à partir de la base. */
export async function resolveMeta(env: Env, db: Client, pathname: string): Promise<PageMeta> {
  const site = await getSiteIdentity(db);
  const notFound = baseMeta(site, { title: `Page introuvable — ${site.title}` });

  // Accueil
  if (pathname === "/" || pathname === "") {
    return baseMeta(site, {
      title: `${site.title} — Documentation technique et articles pratiques pour développeurs`,
      description: site.description,
      robots: "index",
      canonicalPath: "/",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: site.title,
        description: site.description,
        url: env.APP_URL,
        potentialAction: {
          "@type": "SearchAction",
          target: `${env.APP_URL}/recherche?q={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      },
    });
  }

  if (pathname === "/technologies") {
    return baseMeta(site, {
      title: `Technologies — ${site.title}`,
      description: `Parcourez les technologies documentées sur ${site.title} : documentations structurées et guides pratiques.`,
      robots: "index",
      canonicalPath: "/technologies",
    });
  }

  if (pathname === "/articles") {
    return baseMeta(site, {
      title: `Articles — ${site.title}`,
      description: `Articles techniques et retours pratiques pour développeurs publiés sur ${site.title}.`,
      robots: "index",
      canonicalPath: "/articles",
    });
  }

  // Technologies : /technologies/:slug
  const techMatch = /^\/technologies\/([^/]+)\/?$/.exec(pathname);
  if (techMatch) {
    const slug = decodeURIComponent(techMatch[1]!);
    const { rows } = await db.query<{
      name: string;
      slug: string;
      description: string | null;
    }>(`SELECT name::text AS name, slug::text AS slug, description FROM infoboule.technologies WHERE slug = $1`, [slug]);
    const tech = rows[0];
    if (!tech) return notFound;
    const description = tech.description ?? `Documentations, chapitres et pages techniques sur ${tech.name}.`;
    return baseMeta(site, {
      title: `${tech.name} — Documentation technique — ${site.title}`,
      description,
      robots: "index",
      canonicalPath: `/technologies/${tech.slug}`,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: tech.name,
        description,
        url: `${env.APP_URL}/technologies/${tech.slug}`,
      },
    });
  }

  // Documentation : /docs/:tech/:doc[/:chapter/:page]
  const pageMatch = /^\/docs\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (pageMatch) {
    const [techSlug, docSlug, chapterSlug, pageSlug] = pageMatch.slice(1).map((part) => decodeURIComponent(part!)) as [
      string,
      string,
      string,
      string,
    ];
    const { rows } = await db.query<{
      title: string;
      content_md: string;
      access_level: string;
      page_status: string;
      doc_status: string;
      published_at: Date | null;
      updated_at: Date;
      doc_title: string;
      tech_slug: string;
      doc_slug: string;
      chapter_slug: string;
      page_slug: string;
    }>(
      `SELECT p.title, p.content_md, p.access_level, p.status AS page_status, d.status AS doc_status,
              p.published_at, p.updated_at, d.title AS doc_title,
              t.slug::text AS tech_slug, d.slug::text AS doc_slug,
              c.slug::text AS chapter_slug, p.slug::text AS page_slug
         FROM infoboule.pages p
         JOIN infoboule.chapters c ON c.id = p.chapter_id
         JOIN infoboule.documentations d ON d.id = c.documentation_id
         JOIN infoboule.technologies t ON t.id = d.technology_id
        WHERE t.slug = $1 AND d.slug = $2 AND c.slug = $3 AND p.slug = $4`,
      [techSlug, docSlug, chapterSlug, pageSlug],
    );
    const page = rows[0];
    if (!page || page.page_status !== "published" || page.doc_status !== "published") {
      return notFound;
    }
    const isPublic = page.access_level === "public";
    const canonicalPath = `/docs/${page.tech_slug}/${page.doc_slug}/${page.chapter_slug}/${page.page_slug}`;
    const description =
      toPlainExcerpt(page.content_md) || `${page.title} — documentation ${page.doc_title} sur ${site.title}.`;
    return baseMeta(site, {
      title: `${page.title} — ${page.doc_title} — ${site.title}`,
      description,
      robots: isPublic ? "index" : "noindex",
      canonicalPath,
      ogType: "article",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "TechArticle",
        headline: page.title,
        description,
        inLanguage: "fr",
        url: `${env.APP_URL}${canonicalPath}`,
        datePublished: page.published_at ? new Date(page.published_at).toISOString() : undefined,
        dateModified: new Date(page.updated_at).toISOString(),
        publisher: { "@type": "Organization", name: site.title },
      },
    });
  }

  const docMatch = /^\/docs\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (docMatch) {
    const [techSlug, docSlug] = docMatch.slice(1).map((part) => decodeURIComponent(part!)) as [string, string];
    const { rows } = await db.query<{
      title: string;
      description: string | null;
      status: string;
      tech_slug: string;
      doc_slug: string;
      public_pages: number;
    }>(
      `SELECT d.title, d.description, d.status, t.slug::text AS tech_slug, d.slug::text AS doc_slug,
              (SELECT count(*)::int FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
                WHERE c.documentation_id = d.id AND p.status = 'published' AND p.access_level = 'public') AS public_pages
         FROM infoboule.documentations d
         JOIN infoboule.technologies t ON t.id = d.technology_id
        WHERE t.slug = $1 AND d.slug = $2`,
      [techSlug, docSlug],
    );
    const doc = rows[0];
    if (!doc || doc.status !== "published") return notFound;
    const description = doc.description ?? `Documentation ${doc.title} : chapitres et pages de référence.`;
    return baseMeta(site, {
      title: `${doc.title} — Documentation — ${site.title}`,
      description: toPlainExcerpt(description, 180),
      robots: doc.public_pages > 0 ? "index" : "noindex",
      canonicalPath: `/docs/${doc.tech_slug}/${doc.doc_slug}`,
    });
  }

  // Articles : /articles/:slug
  const articleMatch = /^\/articles\/([^/]+)\/?$/.exec(pathname);
  if (articleMatch) {
    const slug = decodeURIComponent(articleMatch[1]!);
    const { rows } = await db.query<{
      title: string;
      slug: string;
      excerpt: string | null;
      content_md: string;
      access_level: string;
      status: string;
      published_at: Date | null;
      updated_at: Date;
    }>(
      `SELECT title, slug::text AS slug, excerpt, content_md, access_level, status, published_at, updated_at
         FROM infoboule.articles WHERE slug = $1`,
      [slug],
    );
    const article = rows[0];
    if (!article || article.status !== "published") return notFound;
    const description =
      article.excerpt ?? toPlainExcerpt(article.content_md) ?? `${article.title} — article sur ${site.title}.`;
    const isPublic = article.access_level === "public";
    const canonicalPath = `/articles/${article.slug}`;
    return baseMeta(site, {
      title: `${article.title} — ${site.title}`,
      description,
      robots: isPublic ? "index" : "noindex",
      canonicalPath,
      ogType: "article",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: article.title,
        description,
        inLanguage: "fr",
        url: `${env.APP_URL}${canonicalPath}`,
        datePublished: article.published_at ? new Date(article.published_at).toISOString() : undefined,
        dateModified: new Date(article.updated_at).toISOString(),
        publisher: { "@type": "Organization", name: site.title },
      },
    });
  }

  // Profils publics : /@pseudonyme
  const profileMatch = /^\/@([^/]+)\/?$/.exec(pathname);
  if (profileMatch) {
    const username = decodeURIComponent(profileMatch[1]!);
    const { rows } = await db.query<{
      username: string;
      display_name: string;
      profile_visibility: string;
      bio: string | null;
    }>(
      `SELECT username::text AS username, display_name::text AS display_name, profile_visibility, bio
         FROM infoboule.users WHERE username = $1`,
      [username],
    );
    const profile = rows[0];
    if (!profile) return notFound;
    if (profile.profile_visibility !== "public") {
      return baseMeta(site, {
        title: `${profile.display_name} (@${profile.username}) — ${site.title}`,
        description: `Profil de ${profile.display_name} sur ${site.title}.`,
        robots: "noindex",
        canonicalPath: `/@${profile.username}`,
        ogType: "profile",
      });
    }
    const description = profile.bio ?? `Profil de ${profile.display_name} (@${profile.username}) sur ${site.title}.`;
    return baseMeta(site, {
      title: `${profile.display_name} (@${profile.username}) — ${site.title}`,
      description: toPlainExcerpt(description, 180),
      robots: "index",
      canonicalPath: `/@${profile.username}`,
      ogType: "profile",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Person",
        name: profile.display_name,
        alternateName: `@${profile.username}`,
        description: profile.bio ?? undefined,
        url: `${env.APP_URL}/@${profile.username}`,
      },
    });
  }

  return notFound;
}

/** Injecte titre, description, canonical, Open Graph, Twitter et JSON-LD dans le HTML. */
export function injectMeta(html: string, meta: PageMeta, appUrl: string): string {
  const canonicalUrl = meta.canonicalPath ? `${appUrl}${meta.canonicalPath}` : null;
  const description = meta.description.slice(0, 300);
  let output = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`);
  output = output.replace(/<meta\s+name="description"[\s\S]*?>/i, "");
  const tags: string[] = [
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<meta name="robots" content="${meta.robots === "index" ? "index, follow" : "noindex, nofollow"}" />`,
    `<meta property="og:site_name" content="${escapeHtml(meta.siteName)}" />`,
    `<meta property="og:type" content="${meta.ogType === "article" ? "article" : meta.ogType === "profile" ? "profile" : "website"}" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
  ];
  if (canonicalUrl) {
    tags.push(`<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`);
    tags.push(`<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`);
  }
  if (meta.jsonLd) {
    const json = JSON.stringify(meta.jsonLd).replace(/</g, "\\u003c");
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  output = output.replace(/<\/head>/i, `${tags.join("\n    ")}\n  </head>`);
  return output;
}

/** Plan de site XML : uniquement les contenus Public indexables. */
export async function buildSitemap(env: Env, db: Client): Promise<string> {
  const urls: Array<{ loc: string; lastmod?: string | null }> = [
    { loc: `${env.APP_URL}/` },
    { loc: `${env.APP_URL}/technologies` },
    { loc: `${env.APP_URL}/articles` },
  ];

  const technologies = await db.query<{ slug: string; updated_at: Date }>(
    `SELECT slug::text AS slug, updated_at FROM infoboule.technologies ORDER BY sort_order, name`,
  );
  for (const row of technologies.rows) {
    urls.push({ loc: `${env.APP_URL}/technologies/${row.slug}`, lastmod: row.updated_at.toISOString() });
  }

  const docs = await db.query<{ tech_slug: string; doc_slug: string; published_at: Date | null; updated_at: Date }>(
    `SELECT t.slug::text AS tech_slug, d.slug::text AS doc_slug, d.published_at, d.updated_at
       FROM infoboule.documentations d
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE d.status = 'published'
        AND EXISTS (SELECT 1 FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
                     WHERE c.documentation_id = d.id AND p.status = 'published' AND p.access_level = 'public')`,
  );
  for (const row of docs.rows) {
    urls.push({
      loc: `${env.APP_URL}/docs/${row.tech_slug}/${row.doc_slug}`,
      lastmod: row.updated_at.toISOString(),
    });
  }

  const pages = await db.query<{
    tech_slug: string;
    doc_slug: string;
    chapter_slug: string;
    page_slug: string;
    updated_at: Date;
  }>(
    `SELECT t.slug::text AS tech_slug, d.slug::text AS doc_slug,
            c.slug::text AS chapter_slug, p.slug::text AS page_slug, p.updated_at
       FROM infoboule.pages p
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE p.status = 'published' AND d.status = 'published' AND p.access_level = 'public'
      ORDER BY p.updated_at DESC
      LIMIT 5000`,
  );
  for (const row of pages.rows) {
    urls.push({
      loc: `${env.APP_URL}/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`,
      lastmod: row.updated_at.toISOString(),
    });
  }

  const articles = await db.query<{ slug: string; updated_at: Date }>(
    `SELECT slug::text AS slug, updated_at FROM infoboule.articles
      WHERE status = 'published' AND access_level = 'public'
      ORDER BY updated_at DESC LIMIT 5000`,
  );
  for (const row of articles.rows) {
    urls.push({ loc: `${env.APP_URL}/articles/${row.slug}`, lastmod: row.updated_at.toISOString() });
  }

  const profiles = await db.query<{ username: string }>(
    `SELECT username::text AS username FROM infoboule.users
      WHERE profile_visibility = 'public' AND account_status = 'active'
      ORDER BY created_at LIMIT 2000`,
  );
  for (const row of profiles.rows) {
    urls.push({ loc: `${env.APP_URL}/@${row.username}` });
  }

  const body = urls
    .map(
      (entry) =>
        `  <url><loc>${escapeXml(entry.loc)}</loc>${
          entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""
        }</url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function buildRobots(env: Env): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /compte",
    "Disallow: /favoris",
    "Disallow: /historique",
    "Disallow: /notifications",
    "Disallow: /api/",
    "Disallow: /recherche",
    "Disallow: /connexion",
    "Disallow: /inscription",
    "Disallow: /recuperation",
    "Disallow: /premium",
    "",
    `Sitemap: ${env.APP_URL}/sitemap.xml`,
    "",
  ].join("\n");
}
