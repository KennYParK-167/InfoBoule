import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";
import type { Env } from "../../src/worker/env";
import { withDb } from "../../src/worker/db/client";
import { computeTotp } from "../../src/worker/lib/totp";
import { bytesToHex, hashIp } from "../../src/worker/lib/crypto";
import { publishDueContent } from "../../src/worker/lib/schedule";
import {
  buildAutoPayload,
  clearRecent,
  defaultDataForKind,
  isDirty,
  loadBackups,
  loadRecent,
  pushRecent,
  removeBackup,
  saveBackup,
  snapshot,
  storageGet,
  storageSet,
  tabKey,
  type IdePageData,
  type IdeTab,
} from "../../src/client/admin/ide/ideModel";

const testEnv = env as unknown as Env;
const hasLocalHyperdrive = env.HYPERDRIVE.connectionString.includes("hyperdrive.local");

const runId = Math.random().toString(36).slice(2, 8);
const password = "MotDePasse!2027";
const testIp = `198.51.101.${1 + (Number.parseInt(runId, 36) % 250)}`;

const app = createApp();

interface ApiResult<T = any> {
  status: number;
  body: T;
  cookie: string | null;
  setCookies: string[];
}

interface TestUser {
  id: string;
  username: string;
  displayName: string;
  cookie: string;
  totpSecret: string;
}

const member: TestUser = { id: "", username: "", displayName: "", cookie: "", totpSecret: "" };
const admin: TestUser = { id: "", username: "", displayName: "", cookie: "", totpSecret: "" };

const createdUserIds: string[] = [];
const createdTechIds: string[] = [];
const createdDocIds: string[] = [];
const createdChapterIds: string[] = [];
const createdPageIds: string[] = [];
const createdArticleIds: string[] = [];
const createdMediaIds: string[] = [];

let techSlug = "";
let docSlug = "";
let chapterId = "";
let chapter2Id = "";
let docBId = "";
let page1Id = "";
let page2Id = "";
let page3Id = "";
let article1Id = "";

// --- Stub du stockage Supabase (aucune écriture réelle dans le projet) -----
interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
}
const storageStore = new Map<string, StoredObject>();
const storageLog: Array<{ method: string; bucket: string; key: string }> = [];
const originalFetch = globalThis.fetch.bind(globalThis);

function installStorageStub() {
  vi.stubGlobal(
    "fetch",
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const base = `${(testEnv.SUPABASE_URL ?? "").replace(/\/$/, "")}/storage/v1/object/`;
      if (rawUrl.startsWith(base)) {
        const url = new URL(rawUrl);
        const rest = url.pathname.slice("/storage/v1/object/".length);
        const slash = rest.indexOf("/");
        const bucket = rest.slice(0, slash);
        const key = decodeURIComponent(rest.slice(slash + 1));
        const method = (init?.method ?? "GET").toUpperCase();
        storageLog.push({ method, bucket, key });
        const storeKey = `${bucket}/${key}`;
        if (method === "POST") {
          const body = init?.body;
          let bytes: Uint8Array;
          if (body instanceof Uint8Array) bytes = body;
          else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
          else if (ArrayBuffer.isView(body)) {
            bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
          } else if (typeof body === "string") bytes = new TextEncoder().encode(body);
          else bytes = new Uint8Array();
          const headers = new Headers(init?.headers);
          storageStore.set(storeKey, {
            bytes: new Uint8Array(bytes),
            contentType: headers.get("Content-Type") ?? "application/octet-stream",
          });
          return new Response(JSON.stringify({ Key: storeKey }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (method === "GET") {
          const entry = storageStore.get(storeKey);
          if (!entry) return new Response("Not found", { status: 404 });
          return new Response(entry.bytes as unknown as BodyInit, {
            status: 200,
            headers: { "Content-Type": entry.contentType },
          });
        }
        if (method === "DELETE") {
          storageStore.delete(storeKey);
          return new Response(null, { status: 200 });
        }
      }
      return originalFetch(input as RequestInfo, init);
    },
  );
}

function extractSessionCookie(response: Response): string | null {
  const cookies = response.headers.getSetCookie?.() ?? [];
  for (const cookie of cookies) {
    const match = /^ib_session=([^;]+)/.exec(cookie);
    if (match && match[1]) return `ib_session=${match[1]}`;
  }
  return null;
}

async function api<T = any>(
  method: string,
  path: string,
  options: {
    cookie?: string | null;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    Origin: testEnv.APP_URL.replace(/\/$/, ""),
    ...(options.headers ?? {}),
  };
  if (options.cookie) headers.Cookie = options.cookie;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await app.request(path, { method, headers, body }, testEnv);
  const setCookies = response.headers.getSetCookie?.() ?? [];
  let parsed: any = null;
  const text = await response.text();
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed, cookie: extractSessionCookie(response), setCookies };
}

function uploadFile(
  fileBytes: Uint8Array,
  fileName: string,
  mime: string,
  fields: Record<string, string> = {},
): FormData {
  const form = new FormData();
  form.append("file", new File([fileBytes as unknown as BlobPart], fileName, { type: mime }));
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

async function registerUser(suffix: string, displayName: string) {
  return api("POST", "/api/auth/register", {
    headers: { "cf-connecting-ip": testIp },
    body: {
      username: `v3${runId}${suffix}`,
      displayName,
      birthDate: "1990-05-15",
      sex: "unspecified",
      password,
    },
  });
}

function makePng(width: number, height: number, tag: string): Uint8Array {
  const tagBytes = new TextEncoder().encode(tag);
  const bytes = new Uint8Array(33 + tagBytes.length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes.set([0x08, 0x02, 0x00, 0x00, 0x00], 24);
  bytes.set(tagBytes, 33);
  return bytes;
}

function findNode(tree: any, kind: "technology" | "documentation" | "chapter" | "page", id: string) {
  if (kind === "technology") return tree.technologies.find((item: any) => item.id === id) ?? null;
  for (const tech of tree.technologies ?? []) {
    for (const doc of tech.documentations ?? []) {
      if (kind === "documentation" && doc.id === id) return doc;
      for (const chapter of doc.chapters ?? []) {
        if (kind === "chapter" && chapter.id === id) return chapter;
        for (const page of chapter.pages ?? []) {
          if (kind === "page" && page.id === id) return page;
        }
      }
    }
  }
  return null;
}

describe.skipIf(!hasLocalHyperdrive)("V3 — IDE rédactionnel (base réelle)", () => {
  beforeAll(() => {
    installStorageStub();
  });

  afterAll(async () => {
    try {
      const usernames = [member.username, admin.username].filter(Boolean);
      const registerKey = `register:ip:${bytesToHex(await hashIp(testEnv, testIp))}`;
      await withDb(testEnv, async (db) => {
        const pageRows = createdTechIds.length
          ? await db.query<{ id: string }>(
              `SELECT p.id FROM infoboule.pages p
                 JOIN infoboule.chapters c ON c.id = p.chapter_id
                 JOIN infoboule.documentations d ON d.id = c.documentation_id
                WHERE d.technology_id = ANY($1::uuid[])`,
              [createdTechIds],
            )
          : { rows: [] as Array<{ id: string }> };
        const pageIds = [...new Set([...createdPageIds, ...pageRows.rows.map((row) => row.id)])].filter(
          Boolean,
        );
        const articleIds = [...new Set(createdArticleIds)].filter(Boolean);
        const allTargetIds = [
          ...new Set([
            ...createdTechIds,
            ...createdDocIds,
            ...createdChapterIds,
            ...pageIds,
            ...articleIds,
            ...createdMediaIds,
          ]),
        ].filter(Boolean);
        const targetText = allTargetIds.map(String);

        await db.query(
          `DELETE FROM infoboule.audit_logs
            WHERE actor_user_id = ANY($1::uuid[])
               OR target_id = ANY($2::text[])
               OR metadata->>'username' = ANY($3::text[])`,
          [createdUserIds, targetText, usernames],
        );
        if (createdUserIds.length > 0 || allTargetIds.length > 0) {
          await db.query(
            `DELETE FROM infoboule.notifications
              WHERE user_id = ANY($1::uuid[])
                 OR ($2::uuid[] IS NOT NULL AND resource_id = ANY($2::uuid[]))`,
            [createdUserIds, allTargetIds],
          );
        }
        await db.query(
          `DELETE FROM infoboule.content_revisions
            WHERE created_by = ANY($1::uuid[])
               OR resource_id = ANY($2::uuid[])`,
          [createdUserIds, [...pageIds, ...articleIds]],
        );
        await db.query(
          `DELETE FROM infoboule.media_links
            WHERE media_id = ANY($1::uuid[])
               OR page_id = ANY($2::uuid[])
               OR article_id = ANY($3::uuid[])`,
          [createdMediaIds, pageIds, articleIds],
        );
        if (createdTechIds.length > 0) {
          await db.query(`DELETE FROM infoboule.technologies WHERE id = ANY($1::uuid[])`, [
            createdTechIds,
          ]);
        }
        if (articleIds.length > 0) {
          await db.query(`DELETE FROM infoboule.articles WHERE id = ANY($1::uuid[])`, [articleIds]);
        }
        if (createdMediaIds.length > 0) {
          await db.query(`DELETE FROM infoboule.media WHERE id = ANY($1::uuid[])`, [createdMediaIds]);
        }
        if (createdUserIds.length > 0) {
          await db.query(`DELETE FROM infoboule.users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
        }
        const throttleKeys = [
          registerKey,
          ...usernames.flatMap((username) => [
            `login:user:${username.toLowerCase()}`,
            `reset:user:${username.toLowerCase()}`,
          ]),
          ...createdUserIds.flatMap((id) => [
            `delete-account:user:${id}`,
            `comment:user:${id}`,
            `report:user:${id}`,
            `premium:user:${id}`,
          ]),
        ];
        await db.query(`DELETE FROM infoboule.auth_throttle WHERE key = ANY($1::text[])`, [
          throttleKeys,
        ]);
        await db.query(
          `DELETE FROM infoboule.audit_logs
            WHERE target_id = ANY($1::text[]) OR metadata->>'username' = ANY($2::text[])`,
          [targetText, usernames],
        );
      });
    } catch (error) {
      console.error("v3_cleanup_failed", error);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prépare les comptes admin/membre et la 2FA admin", async () => {
    const regMember = await registerUser("m", `Membre V3 ${runId}`);
    expect(regMember.status).toBe(201);
    member.id = regMember.body.user.id;
    member.username = regMember.body.user.username;
    member.displayName = regMember.body.user.displayName;
    member.cookie = regMember.cookie!;
    createdUserIds.push(member.id);

    const regAdmin = await registerUser("adm", `Admin V3 ${runId}`);
    expect(regAdmin.status).toBe(201);
    admin.id = regAdmin.body.user.id;
    admin.username = regAdmin.body.user.username;
    admin.displayName = regAdmin.body.user.displayName;
    admin.cookie = regAdmin.cookie!;
    createdUserIds.push(admin.id);

    await withDb(testEnv, (db) =>
      db.query(`UPDATE infoboule.users SET role = 'admin' WHERE id = $1`, [admin.id]),
    );

    const blocked = await api("GET", "/api/admin/ide/tree", { cookie: admin.cookie });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toBe("two_factor_setup_required");

    const setup = await api("POST", "/api/auth/2fa/setup", {
      cookie: admin.cookie,
      body: { password },
    });
    expect(setup.status).toBe(200);
    admin.totpSecret = setup.body.secret;

    const code = await computeTotp(admin.totpSecret, Math.floor(Date.now() / 1000 / 30));
    const enable = await api("POST", "/api/auth/2fa/enable", {
      cookie: admin.cookie,
      body: { code },
    });
    expect(enable.status).toBe(200);
    expect(enable.body.user.totpEnabled).toBe(true);

    const tree = await api("GET", "/api/admin/ide/tree", { cookie: admin.cookie });
    expect(tree.status).toBe(200);
    expect(Array.isArray(tree.body.technologies)).toBe(true);
    expect(Array.isArray(tree.body.articles)).toBe(true);
    expect(typeof tree.body.mediaCount).toBe("number");
    expect(typeof tree.body.mediaUnusedCount).toBe("number");
  }, 240_000);

  it("explorateur : arborescence, création, renommage, déplacement, réordonnancement, duplication, permissions", async () => {
    // Permissions : un membre ne peut ni lire ni réorganiser via l'IDE.
    const forbiddenTree = await api("GET", "/api/admin/ide/tree", { cookie: member.cookie });
    expect(forbiddenTree.status).toBe(403);
    const unauthenticated = await api("GET", "/api/admin/ide/tree");
    expect(unauthenticated.status).toBe(401);
    const forbiddenReorder = await api("POST", "/api/admin/ide/reorder", {
      cookie: member.cookie,
      body: { type: "technology", parentId: null, ids: [] },
    });
    expect(forbiddenReorder.status).toBe(403);

    const techSlug1 = `v3-${runId}-t1`;
    const techSlug2 = `v3-${runId}-t2`;
    techSlug = techSlug1;
    docSlug = `v3-${runId}-doca`;

    const tech1 = await api("POST", "/api/admin/technologies", {
      cookie: admin.cookie,
      body: { name: `V3 Tech 1 ${runId}`, slug: techSlug1, description: "Technologie V3" },
    });
    expect(tech1.status).toBe(201);
    createdTechIds.push(tech1.body.id);
    const tech1Id = tech1.body.id as string;

    const tech2 = await api("POST", "/api/admin/technologies", {
      cookie: admin.cookie,
      body: { name: `V3 Tech 2 ${runId}`, slug: techSlug2 },
    });
    expect(tech2.status).toBe(201);
    createdTechIds.push(tech2.body.id);
    const tech2Id = tech2.body.id as string;

    const docA = await api("POST", "/api/admin/documentations", {
      cookie: admin.cookie,
      body: {
        technologyId: tech1Id,
        title: `V3 Doc A ${runId}`,
        slug: docSlug,
        description: "Documentation A",
        accessLevel: "public",
        status: "draft",
      },
    });
    expect(docA.status).toBe(201);
    createdDocIds.push(docA.body.id);
    const docAId = docA.body.id as string;

    const docB = await api("POST", "/api/admin/documentations", {
      cookie: admin.cookie,
      body: {
        technologyId: tech2Id,
        title: `V3 Doc B ${runId}`,
        slug: `v3-${runId}-docb`,
        accessLevel: "public",
        status: "draft",
      },
    });
    expect(docB.status).toBe(201);
    createdDocIds.push(docB.body.id);
    docBId = docB.body.id;

    const ch1 = await api("POST", `/api/admin/documentations/${docAId}/chapters`, {
      cookie: admin.cookie,
      body: { title: "Chapitre 1", slug: "chapitre-1" },
    });
    expect(ch1.status).toBe(201);
    createdChapterIds.push(ch1.body.id);
    chapterId = ch1.body.id;

    const ch2 = await api("POST", `/api/admin/documentations/${docAId}/chapters`, {
      cookie: admin.cookie,
      body: { title: "Chapitre 2", slug: "chapitre-2" },
    });
    expect(ch2.status).toBe(201);
    createdChapterIds.push(ch2.body.id);
    chapter2Id = ch2.body.id;

    const p1 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: {
        title: "Page 1",
        slug: "page-1",
        contentMd: "# Page 1\n\nContenu initial.",
        accessLevel: "public",
        status: "draft",
      },
    });
    expect(p1.status).toBe(201);
    createdPageIds.push(p1.body.page.id);
    page1Id = p1.body.page.id;
    expect(p1.body.page.scheduledAt).toBeNull();

    const p2 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: { title: "Page 2", slug: "page-2", contentMd: "Deuxième page.", status: "draft" },
    });
    expect(p2.status).toBe(201);
    createdPageIds.push(p2.body.page.id);
    page2Id = p2.body.page.id;

    const p3 = await api("POST", `/api/admin/chapters/${chapter2Id}/pages`, {
      cookie: admin.cookie,
      body: { title: "Page 3", slug: "page-3", contentMd: "Troisième page.", status: "draft" },
    });
    expect(p3.status).toBe(201);
    createdPageIds.push(p3.body.page.id);
    page3Id = p3.body.page.id;

    const article = await api("POST", "/api/admin/articles", {
      cookie: admin.cookie,
      body: {
        title: `V3 Article ${runId}`,
        slug: `v3-${runId}-article`,
        excerpt: "Article de test V3",
        contentMd: "# Article V3\n\nContenu de test.",
        accessLevel: "public",
        status: "draft",
      },
    });
    expect(article.status).toBe(201);
    createdArticleIds.push(article.body.article.id);
    article1Id = article.body.article.id;

    // Arborescence initiale.
    let treeRes = await api("GET", "/api/admin/ide/tree", { cookie: admin.cookie });
    expect(treeRes.status).toBe(200);
    let tree = treeRes.body;
    const techNode = findNode(tree, "technology", tech1Id);
    expect(techNode).not.toBeNull();
    expect(techNode.documentations.map((item: any) => item.id)).toContain(docAId);
    expect(findNode(tree, "chapter", chapterId).pages.map((item: any) => item.id)).toEqual([
      page1Id,
      page2Id,
    ]);

    // Renommage (page + slug).
    const rename = await api("PATCH", `/api/admin/pages/${page1Id}`, {
      cookie: admin.cookie,
      body: { title: "Page 1 renommée", slug: "page-1-renommee" },
    });
    expect(rename.status).toBe(200);
    expect(rename.body.page.title).toBe("Page 1 renommée");
    expect(rename.body.page.slug).toBe("page-1-renommee");

    // Déplacement : page vers un autre chapitre, chapitre vers une autre doc, doc vers une autre techno.
    const movePage = await api("PATCH", `/api/admin/pages/${page3Id}`, {
      cookie: admin.cookie,
      body: { chapterId },
    });
    expect(movePage.status).toBe(200);
    expect(movePage.body.page.chapterId).toBe(chapterId);

    const moveChapter = await api("PATCH", `/api/admin/chapters/${chapter2Id}`, {
      cookie: admin.cookie,
      body: { documentationId: docBId },
    });
    expect(moveChapter.status).toBe(200);

    const moveDoc = await api("PATCH", `/api/admin/documentations/${docBId}`, {
      cookie: admin.cookie,
      body: { technologyId: tech1Id },
    });
    expect(moveDoc.status).toBe(200);

    // Réorganisation des pages du chapitre 1.
    const reorder = await api("POST", "/api/admin/ide/reorder", {
      cookie: admin.cookie,
      body: { type: "page", parentId: chapterId, ids: [page3Id, page2Id, page1Id] },
    });
    expect(reorder.status).toBe(200);

    // Réorganisation avec un parent incohérent refusée côté serveur.
    const invalidReorder = await api("POST", "/api/admin/ide/reorder", {
      cookie: admin.cookie,
      body: { type: "page", parentId: chapter2Id, ids: [page1Id] },
    });
    expect(invalidReorder.status).toBe(400);
    expect(invalidReorder.body.error).toBe("invalid_reorder");

    treeRes = await api("GET", "/api/admin/ide/tree", { cookie: admin.cookie });
    tree = treeRes.body;
    const tech1After = findNode(tree, "technology", tech1Id);
    expect(tech1After.documentations.map((item: any) => item.id)).toEqual(
      expect.arrayContaining([docAId, docBId]),
    );
    const docBNode = findNode(tree, "documentation", docBId);
    expect(docBNode.technologyId).toBe(tech1Id);
    expect(docBNode.chapters.map((item: any) => item.id)).toEqual([chapter2Id]);
    const ch1Node = findNode(tree, "chapter", chapterId);
    expect(ch1Node.pages.map((item: any) => item.id)).toEqual([page3Id, page2Id, page1Id]);
    expect(ch1Node.pages[2].title).toBe("Page 1 renommée");
    expect(ch1Node.pages[2].slug).toBe("page-1-renommee");

    // Duplication d'une page (brouillon, slug unique, copie du contenu + révision).
    const dupPage = await api("POST", "/api/admin/ide/duplicate", {
      cookie: admin.cookie,
      body: { type: "page", id: page1Id },
    });
    expect(dupPage.status).toBe(201);
    expect(dupPage.body.type).toBe("page");
    createdPageIds.push(dupPage.body.id);
    const dupPageDetail = await api("GET", `/api/admin/pages/${dupPage.body.id}`, {
      cookie: admin.cookie,
    });
    expect(dupPageDetail.status).toBe(200);
    expect(dupPageDetail.body.page.title).toBe("Page 1 renommée (copie)");
    expect(dupPageDetail.body.page.slug).toBe("page-1-renommee-copie");
    expect(dupPageDetail.body.page.status).toBe("draft");
    expect(dupPageDetail.body.page.contentMd).toContain("Contenu initial.");
    const dupPageRevisions = await api("GET", `/api/admin/pages/${dupPage.body.id}/revisions`, {
      cookie: admin.cookie,
    });
    expect(dupPageRevisions.status).toBe(200);
    expect(dupPageRevisions.body.revisions.length).toBe(1);

    // Duplication d'un article (brouillon, slug -copie, contenu conservé).
    const dupArticle = await api("POST", "/api/admin/ide/duplicate", {
      cookie: admin.cookie,
      body: { type: "article", id: article1Id },
    });
    expect(dupArticle.status).toBe(201);
    expect(dupArticle.body.type).toBe("article");
    createdArticleIds.push(dupArticle.body.id);
    const dupArticleDetail = await api("GET", `/api/admin/articles/${dupArticle.body.id}`, {
      cookie: admin.cookie,
    });
    expect(dupArticleDetail.status).toBe(200);
    expect(dupArticleDetail.body.article.slug).toBe(`v3-${runId}-article-copie`);
    expect(dupArticleDetail.body.article.status).toBe("draft");
    expect(dupArticleDetail.body.article.contentMd).toContain("Contenu de test.");

    // Duplication récursive d'un chapitre (pages copiées en brouillon).
    const dupChapter = await api("POST", "/api/admin/ide/duplicate", {
      cookie: admin.cookie,
      body: { type: "chapter", id: chapterId },
    });
    expect(dupChapter.status).toBe(201);
    expect(dupChapter.body.type).toBe("chapter");
    createdChapterIds.push(dupChapter.body.id);
    treeRes = await api("GET", "/api/admin/ide/tree", { cookie: admin.cookie });
    tree = treeRes.body;
    const dupChapterNode = findNode(tree, "chapter", dupChapter.body.id);
    expect(dupChapterNode).not.toBeNull();
    expect(dupChapterNode.title).toBe("Chapitre 1 (copie)");
    const originalPageIds = [page1Id, page2Id, page3Id, dupPage.body.id];
    expect(dupChapterNode.pages).toHaveLength(4);
    for (const copy of dupChapterNode.pages) {
      createdPageIds.push(copy.id);
      expect(copy.status).toBe("draft");
      expect(originalPageIds).not.toContain(copy.id);
    }
    expect(dupChapterNode.pages.map((copy: any) => copy.title)).toEqual(
      expect.arrayContaining([
        "Page 1 renommée",
        "Page 1 renommée (copie)",
        "Page 2",
        "Page 3",
      ]),
    );

    // Suppression d'un chapitre dupliqué (les pages et brouillons associés disparaissent).
    const removeDupChapter = await api("DELETE", `/api/admin/chapters/${dupChapter.body.id}`, {
      cookie: admin.cookie,
    });
    expect(removeDupChapter.status).toBe(200);
    treeRes = await api("GET", "/api/admin/ide/tree", { cookie: admin.cookie });
    expect(findNode(treeRes.body, "chapter", dupChapter.body.id)).toBeNull();
  }, 420_000);

  it("Markdown avancé, médias intégrés : doublons SHA-256, réutilisation multiple, remplacement, suppression sécurisée", async () => {
    // Aperçu Markdown : blocs spéciaux, tableau, code, HTML échappé.
    const preview = await api("POST", "/api/admin/markdown/preview", {
      cookie: admin.cookie,
      body: {
        markdown: [
          "# Titre",
          "",
          ":::info Information",
          "Contenu **important**",
          ":::",
          "",
          ":::warning Attention",
          "Bloc d'alerte",
          ":::",
          "",
          "| A | B |",
          "| --- | --- |",
          "| 1 | 2 |",
          "",
          "```ts",
          "const x = 1;",
          "```",
          "",
          "<script>alert(1)</script>",
        ].join("\n"),
      },
    });
    expect(preview.status).toBe(200);
    expect(preview.body.html).toContain("callout-info");
    expect(preview.body.html).toContain("callout-warning");
    expect(preview.body.html).toContain("<table>");
    expect(preview.body.html).toContain("<pre");
    expect(preview.body.html).toContain("&lt;script&gt;");
    expect(preview.body.html).not.toContain("<script>alert(1)</script>");
    expect(Array.isArray(preview.body.toc)).toBe(true);

    // Contenus qui référenceront le même média.
    const editorPage = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: { title: "Page éditeur", slug: "page-editeur", contentMd: "Brouillon", status: "draft" },
    });
    expect(editorPage.status).toBe(201);
    createdPageIds.push(editorPage.body.page.id);
    const editorPageId = editorPage.body.page.id as string;

    const mediaArticle = await api("POST", "/api/admin/articles", {
      cookie: admin.cookie,
      body: {
        title: `Article média ${runId}`,
        slug: `v3-${runId}-media-article`,
        contentMd: "Article avec média",
        status: "draft",
      },
    });
    expect(mediaArticle.status).toBe(201);
    createdArticleIds.push(mediaArticle.body.article.id);
    const mediaArticleId = mediaArticle.body.article.id as string;
    const mediaArticleSlug = mediaArticle.body.article.slug as string;

    // Import d'un média PNG unique.
    const png1 = makePng(64, 48, `v3-${runId}-media-1`);
    const postsBefore = storageLog.filter(
      (entry) => entry.method === "POST" && entry.bucket === "media",
    ).length;
    const upload1 = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(png1, "schema.png", "image/png", {
        name: "Schéma V3",
        altText: "Schéma de test",
        caption: "Légende initiale",
      }),
    });
    expect(upload1.status).toBe(201);
    const media1 = upload1.body.media;
    createdMediaIds.push(media1.id);
    expect(media1.name).toBe("Schéma V3");
    expect(media1.altText).toBe("Schéma de test");
    expect(media1.url).toBe(`/api/media/${media1.id}`);
    expect(media1.usageCount).toBe(0);
    const postsAfterFirst = storageLog.filter(
      (entry) => entry.method === "POST" && entry.bucket === "media",
    ).length;
    expect(postsAfterFirst).toBe(postsBefore + 1);

    // Doublon exact détecté avant import : 409 + détails, aucun nouvel objet stocké.
    const duplicateUpload = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(png1, "schema-copie.png", "image/png", {
        name: "Autre nom",
        altText: "Autre alt",
      }),
    });
    expect(duplicateUpload.status).toBe(409);
    expect(duplicateUpload.body.error).toBe("duplicate_media");
    expect(duplicateUpload.body.details.mediaId).toBe(media1.id);
    expect(duplicateUpload.body.details.name).toBe("Schéma V3");
    expect(duplicateUpload.body.details.url).toBe(media1.url);
    expect(duplicateUpload.body.details.altText).toBe("Schéma de test");
    const postsAfterDuplicate = storageLog.filter(
      (entry) => entry.method === "POST" && entry.bucket === "media",
    ).length;
    expect(postsAfterDuplicate).toBe(postsAfterFirst);

    // Deuxième média distinct, initialement inutilisé.
    const png2 = makePng(32, 32, `v3-${runId}-media-2`);
    const upload2 = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(png2, "brouillon.png", "image/png", { name: "Média inutilisé" }),
    });
    expect(upload2.status).toBe(201);
    const media2 = upload2.body.media;
    createdMediaIds.push(media2.id);

    // Réutilisation du même média dans une page et un article.
    const imageMarkdown = `![${media1.altText}](${media1.url})`;
    const updatePage = await api("PATCH", `/api/admin/pages/${editorPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page éditeur",
        slug: "page-editeur",
        contentMd: `# Page éditeur\n\n${imageMarkdown}\n\n:::tip Astuce\nRéutilisation.\n:::`,
        status: "draft",
      },
    });
    expect(updatePage.status).toBe(200);
    expect(updatePage.body.page.contentHtml).toContain(media1.url);

    const updateArticle = await api("PATCH", `/api/admin/articles/${mediaArticleId}`, {
      cookie: admin.cookie,
      body: {
        title: `Article média ${runId}`,
        slug: mediaArticleSlug,
        contentMd: `# Article média\n\n${imageMarkdown}`,
        status: "draft",
      },
    });
    expect(updateArticle.status).toBe(200);

    const usage = await api("GET", `/api/admin/media/${media1.id}/usage`, {
      cookie: admin.cookie,
    });
    expect(usage.status).toBe(200);
    expect(usage.body.usage).toHaveLength(2);
    const usageTypes = usage.body.usage.map((item: any) => `${item.type}:${item.id}`).sort();
    expect(usageTypes).toEqual([`article:${mediaArticleId}`, `page:${editorPageId}`].sort());
    const pageUsage = usage.body.usage.find((item: any) => item.id === editorPageId);
    expect(pageUsage.title).toBe("Page éditeur");

    const mediaList = await api("GET", "/api/admin/media?q=Sch%C3%A9ma", { cookie: admin.cookie });
    expect(mediaList.status).toBe(200);
    const listedMedia1 = mediaList.body.media.find((item: any) => item.id === media1.id);
    expect(listedMedia1.usageCount).toBe(2);

    // Filtre « non utilisés » : le média 2 apparaît, le média 1 non.
    const unusedList = await api("GET", "/api/admin/media?unused=1", { cookie: admin.cookie });
    expect(unusedList.status).toBe(200);
    const unusedIds = unusedList.body.media.map((item: any) => item.id);
    expect(unusedIds).toContain(media2.id);
    expect(unusedIds).not.toContain(media1.id);

    // Mise à jour des métadonnées du média existant (partagées par les contenus).
    const updateMedia = await api("PATCH", `/api/admin/media/${media1.id}`, {
      cookie: admin.cookie,
      body: { name: "Schéma V3 mis à jour", altText: "Alt mis à jour", caption: "Nouvelle légende" },
    });
    expect(updateMedia.status).toBe(200);
    expect(updateMedia.body.media.name).toBe("Schéma V3 mis à jour");
    expect(updateMedia.body.media.altText).toBe("Alt mis à jour");
    expect(updateMedia.body.media.caption).toBe("Nouvelle légende");

    // Remplacement du média 2 par un nouveau fichier : même identifiant et même URL.
    const png3 = makePng(40, 40, `v3-${runId}-media-3`);
    const replace = await api("POST", `/api/admin/media/${media2.id}/replace`, {
      cookie: admin.cookie,
      body: uploadFile(png3, "remplacement.png", "image/png"),
    });
    expect(replace.status).toBe(200);
    expect(replace.body.media.id).toBe(media2.id);
    expect(replace.body.media.url).toBe(media2.url);
    expect(replace.body.media.width).toBe(40);

    // Remplacement par un doublon d'un autre média refusé.
    const replaceDuplicate = await api("POST", `/api/admin/media/${media2.id}/replace`, {
      cookie: admin.cookie,
      body: uploadFile(png1, "doublon.png", "image/png"),
    });
    expect(replaceDuplicate.status).toBe(409);
    expect(replaceDuplicate.body.error).toBe("duplicate_media");
    expect(replaceDuplicate.body.details.mediaId).toBe(media1.id);

    // Suppression d'un média encore référencé refusée côté serveur.
    const deleteReferenced = await api("DELETE", `/api/admin/media/${media1.id}`, {
      cookie: admin.cookie,
    });
    expect(deleteReferenced.status).toBe(409);
    expect(deleteReferenced.body.error).toBe("media_in_use");

    // Suppression d'un média inutilisé autorisée.
    const deleteUnused = await api("DELETE", `/api/admin/media/${media2.id}`, {
      cookie: admin.cookie,
    });
    expect(deleteUnused.status).toBe(200);

    // Retrait de la page : l'article continue de référencer le média (usage toujours > 0).
    const removeFromPage = await api("PATCH", `/api/admin/pages/${editorPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page éditeur",
        slug: "page-editeur",
        contentMd: "Contenu sans image.",
        status: "draft",
      },
    });
    expect(removeFromPage.status).toBe(200);
    const usageAfterRemove = await api("GET", `/api/admin/media/${media1.id}/usage`, {
      cookie: admin.cookie,
    });
    expect(usageAfterRemove.status).toBe(200);
    expect(usageAfterRemove.body.usage).toHaveLength(1);
    expect(usageAfterRemove.body.usage[0].id).toBe(mediaArticleId);

    // --- Pagination, orphelins et nettoyage contrôlé ---
    const pngCleanup1 = makePng(24, 24, `v3-${runId}-cleanup-1`);
    const pngCleanup2 = makePng(26, 26, `v3-${runId}-cleanup-2`);
    const uploadCleanup1 = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(pngCleanup1, "orphelin-1.png", "image/png", {
        name: `Orphelin 1 ${runId}`,
      }),
    });
    expect(uploadCleanup1.status).toBe(201);
    const cleanup1 = uploadCleanup1.body.media;
    createdMediaIds.push(cleanup1.id);
    const uploadCleanup2 = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(pngCleanup2, "orphelin-2.png", "image/png", {
        name: `Orphelin 2 ${runId}`,
      }),
    });
    expect(uploadCleanup2.status).toBe(201);
    const cleanup2 = uploadCleanup2.body.media;
    createdMediaIds.push(cleanup2.id);

    const page1 = await api(
      "GET",
      `/api/admin/media?q=${encodeURIComponent(`Orphelin`)}&limit=1&offset=0`,
      { cookie: admin.cookie },
    );
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBeGreaterThanOrEqual(2);
    expect(page1.body.limit).toBe(1);
    expect(page1.body.offset).toBe(0);
    expect(page1.body.media).toHaveLength(1);
    const page2 = await api(
      "GET",
      `/api/admin/media?q=${encodeURIComponent(`Orphelin`)}&limit=1&offset=1`,
      { cookie: admin.cookie },
    );
    expect(page2.status).toBe(200);
    expect(page2.body.media).toHaveLength(1);
    expect(page2.body.media[0].id).not.toBe(page1.body.media[0].id);

    const orphans = await api("GET", "/api/admin/media/orphans?minAgeDays=0", {
      cookie: admin.cookie,
    });
    expect(orphans.status).toBe(200);
    expect(orphans.body.minAgeDays).toBe(0);
    const orphanIds = orphans.body.media.map((item: any) => item.id);
    expect(orphanIds).toContain(cleanup1.id);
    expect(orphanIds).toContain(cleanup2.id);
    expect(orphanIds).not.toContain(media1.id);
    const invalidOrphans = await api("GET", "/api/admin/media/orphans?minAgeDays=abc", {
      cookie: admin.cookie,
    });
    expect(invalidOrphans.status).toBe(400);

    // Confirmation stricte obligatoire.
    const badCleanup = await api("POST", "/api/admin/media/cleanup", {
      cookie: admin.cookie,
      body: { mediaIds: [cleanup1.id], confirm: "oui" },
    });
    expect(badCleanup.status).toBe(400);

    // Un média référencé dans la sélection est ignoré, un orphelin est supprimé.
    const cleanupMixed = await api("POST", "/api/admin/media/cleanup", {
      cookie: admin.cookie,
      body: {
        mediaIds: [media1.id, cleanup1.id],
        confirm: "SUPPRIMER",
        minAgeDays: 0,
      },
    });
    expect(cleanupMixed.status).toBe(200);
    expect(cleanupMixed.body.deleted).toBe(1);
    expect(cleanupMixed.body.skipped).toBe(1);
    expect(cleanupMixed.body.deletedIds).toEqual([cleanup1.id]);

    // Le média trop récent est ignoré si l'âge minimal n'est pas atteint.
    const ageSkipped = await api("POST", "/api/admin/media/cleanup", {
      cookie: admin.cookie,
      body: {
        mediaIds: [cleanup2.id],
        confirm: "SUPPRIMER",
        minAgeDays: 3650,
      },
    });
    expect(ageSkipped.status).toBe(200);
    expect(ageSkipped.body.deleted).toBe(0);
    expect(ageSkipped.body.skipped).toBe(1);

    const cleanupRest = await api("POST", "/api/admin/media/cleanup", {
      cookie: admin.cookie,
      body: { mediaIds: [cleanup2.id], confirm: "SUPPRIMER" },
    });
    expect(cleanupRest.status).toBe(200);
    expect(cleanupRest.body.deleted).toBe(1);
    expect(cleanupRest.body.deletedIds).toEqual([cleanup2.id]);

    // Le média référencé et l'audit de nettoyage sont conservés côté base.
    const cleanupState = await withDb(testEnv, async (db) => {
      const media = await db.query(`SELECT 1 FROM infoboule.media WHERE id = $1`, [media1.id]);
      const gone = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.media WHERE id = ANY($1::uuid[])`,
        [[cleanup1.id, cleanup2.id]],
      );
      const audit = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.audit_logs
          WHERE action = 'content.media_cleanup' AND metadata->'mediaIds' ?| $1::text[]`,
        [[cleanup1.id, cleanup2.id]],
      );
      return {
        media1Exists: (media.rowCount ?? 0) === 1,
        gone: gone.rows[0]?.count ?? -1,
        audit: audit.rows[0]?.count ?? 0,
      };
    });
    expect(cleanupState.media1Exists).toBe(true);
    expect(cleanupState.gone).toBe(0);
    expect(cleanupState.audit).toBeGreaterThanOrEqual(2);

    // Vérifie que les objets de stockage supprimés ne restent pas dans le stub.
    const deletedStorageCalls = storageLog.filter(
      (entry) =>
        entry.method === "DELETE" &&
        entry.bucket === "media" &&
        (entry.key === cleanup1.storageKey || entry.key === cleanup2.storageKey),
    );
    expect(deletedStorageCalls.length).toBeGreaterThanOrEqual(2);
  }, 420_000);

  it("sauvegarde automatique, révisions, restauration, récupération locale et publication programmée", async () => {
    // --- Modèle client : sauvegarde locale, récupération après interruption, autosave ---
    const store = new Map<string, string>();
    const fakeWindow = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    };
    const globalRecord = globalThis as unknown as { window?: unknown };
    const previousWindow = globalRecord.window;
    globalRecord.window = fakeWindow;
    try {
      const base = defaultDataForKind("page") as IdePageData;
      const saved: IdePageData = {
        ...base,
        title: "Guide local",
        slug: "guide-local",
        chapterId,
        contentMd: "Version enregistrée côté serveur",
      };
      const localDraft: IdePageData = {
        ...saved,
        contentMd: "Version locale non enregistrée après interruption",
      };
      const key = tabKey("page", "00000000-0000-4000-8000-000000000001");
      saveBackup(key, localDraft);
      const backups = loadBackups();
      expect(backups[key]).toBeDefined();
      expect((backups[key]!.data as IdePageData).contentMd).toBe(localDraft.contentMd);
      expect(typeof backups[key]!.savedAt).toBe("number");
      // La sauvegarde locale diffère de l'état serveur : elle est proposée à la récupération.
      expect(snapshot("page", localDraft)).not.toBe(snapshot("page", saved));

      const tab: IdeTab = {
        key,
        kind: "page",
        id: "00000000-0000-4000-8000-000000000001",
        title: localDraft.title,
        data: saved,
        saved,
        loading: false,
        error: null,
        saveState: "idle",
        saveError: null,
        savedAt: null,
        recovery: null,
      };
      expect(isDirty(tab)).toBe(false);
      expect(isDirty({ ...tab, data: localDraft })).toBe(true);

      // Payload d'autosave : champs de contenu uniquement + marqueur autosave.
      const auto = buildAutoPayload("page", localDraft);
      expect(auto.valid).toBe(true);
      expect(auto.body.autosave).toBe(true);
      expect(auto.body.title).toBe("Guide local");
      expect(auto.body.slug).toBe("guide-local");
      expect(auto.body.contentMd).toBe(localDraft.contentMd);
      expect(auto.body.status).toBeUndefined();
      const invalidAuto = buildAutoPayload("page", { ...localDraft, slug: "Slug Invalide" });
      expect(invalidAuto.valid).toBe(false);
      const invalidTitle = buildAutoPayload("page", { ...localDraft, title: "   " });
      expect(invalidTitle.valid).toBe(false);

      // Préférences de panneaux et onglets persistés localement.
      storageSet("openTabs", [key]);
      expect(storageGet<string[]>("openTabs", [])).toEqual([key]);

      // Récents : déduplication et ordre du plus récent.
      clearRecent();
      pushRecent({ key: "page:a", kind: "page", id: "a", title: "A" });
      pushRecent({ key: "article:b", kind: "article", id: "b", title: "B" });
      const recent = pushRecent({ key: "page:a", kind: "page", id: "a", title: "A2" });
      expect(recent).toHaveLength(2);
      expect(recent[0]!.key).toBe("page:a");
      expect(recent[0]!.title).toBe("A2");
      expect(loadRecent()[0]!.key).toBe("page:a");
      clearRecent();

      removeBackup(key);
      expect(loadBackups()[key]).toBeUndefined();
    } finally {
      if (previousWindow === undefined) delete globalRecord.window;
      else globalRecord.window = previousWindow;
    }

    // --- Autosave (coalescence) puis sauvegarde explicite (nouvelle version) ---
    const autoPage = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Version création",
        status: "draft",
      },
    });
    expect(autoPage.status).toBe(201);
    createdPageIds.push(autoPage.body.page.id);
    const autoPageId = autoPage.body.page.id as string;

    const rev0 = await api("GET", `/api/admin/pages/${autoPageId}/revisions`, {
      cookie: admin.cookie,
    });
    expect(rev0.status).toBe(200);
    expect(rev0.body.revisions).toHaveLength(1);

    const auto1 = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Autosave v1",
        autosave: true,
      },
    });
    expect(auto1.status).toBe(200);
    expect(auto1.body.page.contentMd).toBe("Autosave v1");

    const auto2 = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Autosave v2",
        autosave: true,
      },
    });
    expect(auto2.status).toBe(200);

    const revAfterAuto = await api("GET", `/api/admin/pages/${autoPageId}/revisions`, {
      cookie: admin.cookie,
    });
    expect(revAfterAuto.status).toBe(200);
    expect(revAfterAuto.body.revisions).toHaveLength(1);
    expect(revAfterAuto.body.revisions[0].contentMd).toBe("Autosave v2");
    const coalescedRevisionId = revAfterAuto.body.revisions[0].id as string;

    // Sauvegarde manuelle explicite : nouvelle version conservée.
    const manual = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Version manuelle v3",
        status: "draft",
      },
    });
    expect(manual.status).toBe(200);
    expect(manual.body.page.contentMd).toBe("Version manuelle v3");

    const revAfterManual = await api("GET", `/api/admin/pages/${autoPageId}/revisions`, {
      cookie: admin.cookie,
    });
    expect(revAfterManual.status).toBe(200);
    expect(revAfterManual.body.revisions).toHaveLength(2);
    expect(revAfterManual.body.revisions[0].contentMd).toBe("Version manuelle v3");
    expect(revAfterManual.body.revisions[1].contentMd).toBe("Autosave v2");

    const singleRevision = await api(
      "GET",
      `/api/admin/pages/${autoPageId}/revisions/${coalescedRevisionId}`,
      { cookie: admin.cookie },
    );
    expect(singleRevision.status).toBe(200);
    expect(singleRevision.body.revision.contentMd).toBe("Autosave v2");

    // Restauration de la version antérieure : contenu rétabli + nouvel instantané.
    const restore = await api(
      "POST",
      `/api/admin/pages/${autoPageId}/revisions/${coalescedRevisionId}/restore`,
      { cookie: admin.cookie },
    );
    expect(restore.status).toBe(200);
    expect(restore.body.page.contentMd).toBe("Autosave v2");

    const pageAfterRestore = await api("GET", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
    });
    expect(pageAfterRestore.status).toBe(200);
    expect(pageAfterRestore.body.page.contentMd).toBe("Autosave v2");

    const revAfterRestore = await api("GET", `/api/admin/pages/${autoPageId}/revisions`, {
      cookie: admin.cookie,
    });
    expect(revAfterRestore.status).toBe(200);
    expect(revAfterRestore.body.revisions).toHaveLength(3);
    expect(revAfterRestore.body.revisions[0].contentMd).toBe("Autosave v2");

    // --- Conflit d'édition optimiste (409) et résolution forcée ---
    const pageAfterRestoreDetail = await api("GET", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
    });
    const staleUpdatedAt = pageAfterRestoreDetail.body.page.updatedAt as string;
    // Laisse passer au moins une milliseconde pour garantir un horodatage distinct
    // (précision ISO milliseconde côté client).
    await new Promise((resolve) => setTimeout(resolve, 20));
    const concurrentSave = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Version concurrente",
        expectedUpdatedAt: staleUpdatedAt,
      },
    });
    expect(concurrentSave.status).toBe(200);
    expect(concurrentSave.body.page.contentMd).toBe("Version concurrente");
    expect(concurrentSave.body.page.updatedAt).not.toBe(staleUpdatedAt);

    const conflictSave = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Version fondée sur une lecture dépassée",
        expectedUpdatedAt: staleUpdatedAt,
      },
    });
    expect(conflictSave.status).toBe(409);
    expect(conflictSave.body.error).toBe("edit_conflict");
    expect(conflictSave.body.details.currentUpdatedAt).toBe(
      concurrentSave.body.page.updatedAt,
    );

    // L'écrasement explicite (sans expectedUpdatedAt) est accepté.
    const forcedSave = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: {
        title: "Page autosave",
        slug: "page-autosave",
        contentMd: "Version forcée après conflit",
      },
    });
    expect(forcedSave.status).toBe(200);
    expect(forcedSave.body.page.contentMd).toBe("Version forcée après conflit");

    // Une date attendue invalide est refusée.
    const invalidExpected = await api("PATCH", `/api/admin/pages/${autoPageId}`, {
      cookie: admin.cookie,
      body: { expectedUpdatedAt: "pas-une-date" },
    });
    expect(invalidExpected.status).toBe(400);

    // Même logique d'historique pour les articles.
    const articleForRevisions = await api("GET", `/api/admin/articles/${article1Id}`, {
      cookie: admin.cookie,
    });
    const articleSlug = articleForRevisions.body.article.slug as string;
    const articleAuto = await api("PATCH", `/api/admin/articles/${article1Id}`, {
      cookie: admin.cookie,
      body: { contentMd: "Article autosave", autosave: true },
    });
    expect(articleAuto.status).toBe(200);
    const articleRevisions1 = await api("GET", `/api/admin/articles/${article1Id}/revisions`, {
      cookie: admin.cookie,
    });
    expect(articleRevisions1.status).toBe(200);
    expect(articleRevisions1.body.revisions).toHaveLength(1);
    expect(articleRevisions1.body.revisions[0].contentMd).toBe("Article autosave");
    const articleManual = await api("PATCH", `/api/admin/articles/${article1Id}`, {
      cookie: admin.cookie,
      body: { title: `V3 Article ${runId}`, slug: articleSlug, contentMd: "Article manuel" },
    });
    expect(articleManual.status).toBe(200);
    const articleRevisions2 = await api("GET", `/api/admin/articles/${article1Id}/revisions`, {
      cookie: admin.cookie,
    });
    expect(articleRevisions2.body.revisions).toHaveLength(2);

    // --- Programmation « lorsque disponibles » et publication ---
    const docDraft = await api("POST", "/api/admin/documentations", {
      cookie: admin.cookie,
      body: {
        technologyId: createdTechIds[0],
        title: `V3 Doc brouillon ${runId}`,
        slug: `v3-${runId}-docdraft`,
        status: "draft",
      },
    });
    expect(docDraft.status).toBe(201);
    createdDocIds.push(docDraft.body.id);
    const chapterDraft = await api("POST", `/api/admin/documentations/${docDraft.body.id}/chapters`, {
      cookie: admin.cookie,
      body: { title: "Chapitre brouillon", slug: "chapitre-brouillon" },
    });
    expect(chapterDraft.status).toBe(201);
    createdChapterIds.push(chapterDraft.body.id);

    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();

    const scheduledPage = await api("POST", `/api/admin/chapters/${chapterDraft.body.id}/pages`, {
      cookie: admin.cookie,
      body: {
        title: "Page programmée",
        slug: "page-programmee",
        contentMd: "Programmée bientôt",
        status: "draft",
        scheduledAt: past,
      },
    });
    expect(scheduledPage.status).toBe(201);
    createdPageIds.push(scheduledPage.body.page.id);
    const scheduledPageId = scheduledPage.body.page.id as string;
    expect(scheduledPage.body.page.status).toBe("draft");
    expect(scheduledPage.body.page.scheduledAt).toBe(past);

    // Un contenu publié ne conserve pas de programmation.
    const publishedScheduled = await api(
      "POST",
      `/api/admin/chapters/${chapterDraft.body.id}/pages`,
      {
        cookie: admin.cookie,
        body: {
          title: "Page publiée",
          slug: "page-publiee",
          contentMd: "Publiée immédiatement",
          status: "published",
          scheduledAt: future,
        },
      },
    );
    expect(publishedScheduled.status).toBe(201);
    createdPageIds.push(publishedScheduled.body.page.id);
    expect(publishedScheduled.body.page.status).toBe("published");
    expect(publishedScheduled.body.page.scheduledAt).toBeNull();
    expect(publishedScheduled.body.page.publishedAt).not.toBeNull();

    // Publication manuelle d'un brouillon.
    const manualDraft = await api("POST", `/api/admin/chapters/${chapterDraft.body.id}/pages`, {
      cookie: admin.cookie,
      body: { title: "Page brouillon", slug: "page-brouillon", contentMd: "Brouillon" },
    });
    expect(manualDraft.status).toBe(201);
    createdPageIds.push(manualDraft.body.page.id);
    expect(manualDraft.body.page.status).toBe("draft");
    const publishManual = await api("PATCH", `/api/admin/pages/${manualDraft.body.page.id}`, {
      cookie: admin.cookie,
      body: { status: "published" },
    });
    expect(publishManual.status).toBe(200);
    expect(publishManual.body.page.status).toBe("published");
    expect(publishManual.body.page.publishedAt).not.toBeNull();

    // Programmation d'un article : enregistrée en brouillon, effacée si publié.
    const scheduledArticle = await api("POST", "/api/admin/articles", {
      cookie: admin.cookie,
      body: {
        title: `Article programmé ${runId}`,
        slug: `v3-${runId}-scheduled-article`,
        contentMd: "Article programmé",
        status: "draft",
        scheduledAt: future,
      },
    });
    expect(scheduledArticle.status).toBe(201);
    createdArticleIds.push(scheduledArticle.body.article.id);
    expect(scheduledArticle.body.article.scheduledAt).toBe(future);
    const clearSchedule = await api("PATCH", `/api/admin/articles/${scheduledArticle.body.article.id}`, {
      cookie: admin.cookie,
      body: { scheduledAt: null },
    });
    expect(clearSchedule.status).toBe(200);
    expect(clearSchedule.body.article.scheduledAt).toBeNull();

    // Le planificateur publie la page due (documentation encore en brouillon : aucune notification).
    const beforeDue = new Date();
    const publishedCounts = await withDb(testEnv, (db) => publishDueContent(db));
    expect(publishedCounts.pages).toBeGreaterThanOrEqual(1);

    const duePageAfter = await api("GET", `/api/admin/pages/${scheduledPageId}`, {
      cookie: admin.cookie,
    });
    expect(duePageAfter.status).toBe(200);
    expect(duePageAfter.body.page.status).toBe("published");
    expect(duePageAfter.body.page.scheduledAt).toBeNull();
    expect(duePageAfter.body.page.publishedAt).not.toBeNull();
    expect(new Date(duePageAfter.body.page.publishedAt).getTime()).toBeGreaterThanOrEqual(
      beforeDue.getTime() - 1000,
    );

    const scheduledAudit = await withDb(testEnv, async (db) => {
      const { rows } = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.audit_logs
          WHERE action = 'content.scheduled_published' AND target_id = $1`,
        [scheduledPageId],
      );
      return rows[0]?.count ?? 0;
    });
    expect(scheduledAudit).toBeGreaterThanOrEqual(1);
  }, 480_000);
});
