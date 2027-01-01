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

// Blocs spéciaux (callouts) : :::info Titre … :::
const CALLOUT_TYPES = ["info", "tip", "warning", "danger", "note"] as const;
const CALLOUT_OPEN = new RegExp(`^:::(${CALLOUT_TYPES.join("|")})(?:[ \\t]+(.+))?$`);

md.block.ruler.before("fence", "callout", (state: any, startLine: number, endLine: number, silent: boolean) => {
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  const start = state.bMarks[startLine]! + state.tShift[startLine]!;
  const end = state.eMarks[startLine]!;
  const match = CALLOUT_OPEN.exec(state.src.slice(start, end).trim());
  if (!match) return false;
  let nextLine = startLine + 1;
  let closed = false;
  while (nextLine < endLine) {
    const lineStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
    const lineEnd = state.eMarks[nextLine]!;
    if (state.sCount[nextLine]! < state.blkIndent) break;
    const content = state.src.slice(lineStart, lineEnd).trim();
    if (content === ":::") {
      closed = true;
      break;
    }
    if (CALLOUT_OPEN.test(content)) break;
    nextLine += 1;
  }
  if (!closed) return false;
  if (silent) return true;
  const oldParent = state.parentType;
  const oldLineMax = state.lineMax;
  state.parentType = "container";
  state.lineMax = nextLine;
  const type = match[1]!;
  const open = state.push("callout_open", "aside", 1);
  open.block = true;
  open.info = type;
  open.attrSet("class", `callout callout-${type}`);
  open.meta = { title: (match[2] ?? "").trim() };
  state.md.block.tokenize(state, startLine + 1, nextLine);
  const close = state.push("callout_close", "aside", -1);
  close.block = true;
  state.parentType = oldParent;
  state.lineMax = oldLineMax;
  state.line = nextLine + 1;
  return true;
});

const CALLOUT_LABELS: Record<string, string> = {
  info: "Information",
  tip: "Astuce",
  warning: "Attention",
  danger: "Danger",
  note: "Note",
};

md.renderer.rules.callout_open = (tokens: any[], idx: number) => {
  const token = tokens[idx]!;
  const info = String(token.info ?? "info");
  const title = String(token.meta?.title ?? "").trim() || CALLOUT_LABELS[info] || "Note";
  return `<aside class="callout callout-${md.utils.escapeHtml(info)}"><p class="callout-title">${md.utils.escapeHtml(title)}</p>`;
};
md.renderer.rules.callout_close = () => `</aside>`;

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
