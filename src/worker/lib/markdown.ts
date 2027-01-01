import MarkdownIt from "markdown-it";
import hljs from "highlight.js";
import type { TocItem } from "../../shared/types";
import { slugifyHeading } from "./slug";

interface RenderEnv {
  toc: TocItem[];
  usedIds: Map<string, number>;
}

/**
 * Le HTML brut dans le Markdown est désactivé (`html: false`) : markdown-it
 * échappe toute balise saisie par l'auteur. Le HTML produit ne provient donc
 * que du moteur Markdown, de highlight.js (généré à partir du texte) et de nos
 * règles ci-dessous — il est sûr par construction, sans bibliothèque externe.
 */
const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
  highlight(code: string, language: string): string {
    const lang = language.trim().toLowerCase();
    if (lang && hljs.getLanguage(lang)) {
      try {
        const highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        return `<pre><code class="hljs language-${md.utils.escapeHtml(lang)}">${highlighted}</code></pre>`;
      } catch {
        // Repli sur le texte échappé ci-dessous.
      }
    }
    return `<pre><code class="hljs">${md.utils.escapeHtml(code)}</code></pre>`;
  },
});

function inlineText(token: { children?: Array<{ type: string; content: string }> } | null): string {
  if (!token?.children) return "";
  return token.children
    .map((child) => (child.type === "text" || child.type === "code_inline" ? child.content : ""))
    .join("")
    .trim();
}

// Identifiants d'ancre + collecte du sommaire (h2 et h3).
const defaultHeadingOpen =
  md.renderer.rules.heading_open ??
  ((tokens: any[], idx: number, options: any, _env: unknown, self: any) =>
    self.renderToken(tokens, idx, options));

md.renderer.rules.heading_open = (tokens: any[], idx: number, options: any, env: any, self: any) => {
  const renderEnv = env as RenderEnv;
  const token = tokens[idx]!;
  const level = Number(token.tag.slice(1));
  const text = inlineText(tokens[idx + 1] ?? null) || "Section";
  let id = slugifyHeading(text);
  const seen = renderEnv.usedIds.get(id) ?? 0;
  renderEnv.usedIds.set(id, seen + 1);
  if (seen > 0) id = `${id}-${seen + 1}`;
  token.attrSet("id", id);
  if (level === 2 || level === 3) {
    renderEnv.toc.push({ id, text, level });
  }
  return defaultHeadingOpen(tokens, idx, options, env, self);
};

// Liens : externes en nouvel onglet avec rel de sécurité, schémas contrôlés.
const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens: any[], idx: number, options: any, _env: unknown, self: any) =>
    self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens: any[], idx: number, options: any, env: any, self: any) => {
  const token = tokens[idx]!;
  const href = String(token.attrGet("href") ?? "");
  const safe = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(href);
  if (!safe) {
    token.attrSet("href", "#");
  } else if (/^https?:\/\//i.test(href)) {
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// Images : uniquement les médias internes (/api/media/...) ou des URL https.
const defaultImage =
  md.renderer.rules.image ??
  ((tokens: any[], idx: number, options: any, _env: unknown, self: any) =>
    self.renderToken(tokens, idx, options));

md.renderer.rules.image = (tokens: any[], idx: number, options: any, env: any, self: any) => {
  const token = tokens[idx]!;
  const src = String(token.attrGet("src") ?? "");
  if (!/^(\/(?!\/)|https:\/\/)/i.test(src)) {
    return "";
  }
  token.attrSet("loading", "lazy");
  return defaultImage(tokens, idx, options, env, self);
};

export interface RenderedMarkdown {
  html: string;
  toc: TocItem[];
}

/** Rend le Markdown en HTML sûr (côté serveur, à l'enregistrement). */
export function renderMarkdown(source: string): RenderedMarkdown {
  const env: RenderEnv = { toc: [], usedIds: new Map() };
  const html = md.render(source ?? "", env as any);
  return { html, toc: env.toc };
}

/**
 * Nettoie un fragment de surlignage de recherche renvoyé par `ts_headline`
 * (seule la paire de balises <mark>…</mark> est conservée, tout le reste est
 * échappé).
 */
export function sanitizeHighlight(fragment: string): string {
  return fragment
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/&lt;mark&gt;/g, "<mark>")
    .replace(/&lt;\/mark&gt;/g, "</mark>");
}

const MEDIA_ID_PATTERN =
  /\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

/** Liste les identifiants de médias référencés dans un HTML rendu. */
export function extractMediaIds(html: string): string[] {
  const ids = new Set<string>();
  for (const match of html.matchAll(MEDIA_ID_PATTERN)) {
    if (match[1]) ids.add(match[1].toLowerCase());
  }
  return [...ids];
}
