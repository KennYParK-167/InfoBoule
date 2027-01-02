import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";
import type { Env } from "../../src/worker/env";
import { withDb } from "../../src/worker/db/client";
import { computeTotp } from "../../src/worker/lib/totp";
import { createBenchmarkJpeg } from "../../src/worker/lib/jpeg";
import { bytesToHex, hashIp } from "../../src/worker/lib/crypto";
import { DASHBOARD_WIDGET_IDS } from "../../src/shared/constants";
import { contrastRatio, deriveAccent, parseHex, THEME_BACKGROUNDS } from "../../src/shared/accent";

const testEnv = env as unknown as Env;
const hasLocalHyperdrive = env.HYPERDRIVE.connectionString.includes("hyperdrive.local");

const runId = Math.random().toString(36).slice(2, 8);
const password = "MotDePasse!2027";
const startedAt = new Date();
const testIp = `198.51.100.${1 + (Number.parseInt(runId, 36) % 250)}`;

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

const memberA: TestUser = { id: "", username: "", displayName: "", cookie: "", totpSecret: "" };
const memberB: TestUser = { id: "", username: "", displayName: "", cookie: "", totpSecret: "" };
const admin: TestUser = { id: "", username: "", displayName: "", cookie: "", totpSecret: "" };
const deleteMember: TestUser & { avatarKey: string; premiumCodeId: string } = {
  id: "",
  username: "",
  displayName: "",
  cookie: "",
  totpSecret: "",
  avatarKey: "",
  premiumCodeId: "",
};

const createdUserIds: string[] = [];
const createdPremiumCodeIds: string[] = [];
const createdMediaIds: string[] = [];
const createdArticleIds: string[] = [];
const createdAuditIds: string[] = [];

let techId = "";
const techSlug = `test-${runId}-tech`;
let docId = "";
const docSlug = `test-${runId}-doc`;
let chapterId = "";
let publicPageId = "";
let memberPageId = "";
let premiumPageId = "";
let articleId = "";
const articleSlug = `test-${runId}-article`;
let articlePublishedId = "";
let rootCommentAId = "";
let rootAnonCommentAId = "";
let replyPreservedId = "";
let folderAId = "";
let folderBId = "";
let favoritePageId = "";
let favoriteArticleId = "";
let pngMediaId = "";
let smallMediaId = "";
let largeMediaId = "";
let otherMediaId = "";
let mediaPageId = "";

const pageUrl = `/docs/${techSlug}/${docSlug}/chapitre-1/page-publique`;
const pagePublicPath = `/api${pageUrl}`;
const pageMemberPath = `/api/docs/${techSlug}/${docSlug}/chapitre-1/page-membre`;
const docPath = `/api/docs/${techSlug}/${docSlug}`;
const articlePath = `/api/articles/${articleSlug}`;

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

async function binaryGet(
  path: string,
  cookie?: string | null,
): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> {
  const headers: Record<string, string> = {};
  if (cookie) headers.Cookie = cookie;
  const response = await app.request(path, { method: "GET", headers }, testEnv);
  return {
    status: response.status,
    headers: response.headers,
    bytes: new Uint8Array(await response.arrayBuffer()),
  };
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
      username: `test${runId}${suffix}`,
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
  // Longueur du chunk IHDR (13) + type "IHDR".
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes.set([0x08, 0x02, 0x00, 0x00, 0x00], 24);
  bytes.set(tagBytes, 33);
  return bytes;
}

function clearCookies(setCookies: string[], name: string): boolean {
  return setCookies.some((cookie) => {
    const lower = cookie.toLowerCase();
    return (
      cookie.startsWith(`${name}=`) &&
      (lower.includes("max-age=0") || lower.includes("expires=thu, 01 jan 1970"))
    );
  });
}

describe.skipIf(!hasLocalHyperdrive)("V2 — parcours complets (base réelle)", () => {
  beforeAll(() => {
    installStorageStub();
  });

  afterAll(async () => {
    try {
      const targetIds = [
        techId,
        docId,
        chapterId,
        publicPageId,
        memberPageId,
        premiumPageId,
        articleId,
        articlePublishedId,
        mediaPageId,
        pngMediaId,
        smallMediaId,
        largeMediaId,
        otherMediaId,
        folderAId,
        folderBId,
        rootCommentAId,
        rootAnonCommentAId,
        replyPreservedId,
        deleteMember.id,
        deleteMember.premiumCodeId,
        ...createdPremiumCodeIds,
        ...createdMediaIds,
        ...createdArticleIds,
        ...createdUserIds,
      ].filter(Boolean);
      const usernames = [memberA.username, memberB.username, admin.username, deleteMember.username].filter(
        Boolean,
      );
      const registerKey = `register:ip:${bytesToHex(await hashIp(testEnv, testIp))}`;
      await withDb(testEnv, async (db) => {
        // Journal d'audit : supprimer uniquement nos lignes (avant les utilisateurs).
        await db.query(
          `DELETE FROM infoboule.audit_logs
            WHERE id = ANY($1::bigint[])
               OR actor_user_id = ANY($2::uuid[])
               OR target_id = ANY($3::text[])
               OR metadata->>'username' = ANY($4::text[])`,
          [createdAuditIds, createdUserIds, targetIds, usernames],
        );
        if (techId) await db.query(`DELETE FROM infoboule.technologies WHERE id = $1`, [techId]);
        for (const id of [articleId, articlePublishedId, ...createdArticleIds].filter(Boolean)) {
          await db.query(`DELETE FROM infoboule.articles WHERE id = $1`, [id]);
        }
        if (createdMediaIds.length > 0) {
          await db.query(`DELETE FROM infoboule.media WHERE id = ANY($1::uuid[])`, [createdMediaIds]);
        }
        if (createdPremiumCodeIds.length > 0) {
          await db.query(`DELETE FROM infoboule.premium_codes WHERE id = ANY($1::uuid[])`, [
            createdPremiumCodeIds,
          ]);
        }
        if (createdUserIds.length > 0) {
          await db.query(`DELETE FROM infoboule.users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
        }
        const throttleKeys = [
          registerKey,
          ...createdUserIds.flatMap((id) => [
            `delete-account:user:${id}`,
            `comment:user:${id}`,
            `report:user:${id}`,
            `premium:user:${id}`,
          ]),
          ...usernames.flatMap((username) => [
            `login:user:${username.toLowerCase()}`,
            `reset:user:${username.toLowerCase()}`,
          ]),
        ];
        if (throttleKeys.length > 0) {
          await db.query(`DELETE FROM infoboule.auth_throttle WHERE key = ANY($1::text[])`, [
            throttleKeys,
          ]);
        }
        // Nettoyage éventuel des lignes créées après la capture (suppression admin).
        await db.query(
          `DELETE FROM infoboule.audit_logs
            WHERE target_id = ANY($1::text[]) OR metadata->>'username' = ANY($2::text[])`,
          [targetIds, usernames],
        );
      });
    } catch (error) {
      console.error("v2_cleanup_failed", error);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prépare les comptes, la 2FA admin et un contenu publiable", async () => {
    const regA = await registerUser("a", `Membre A ${runId}`);
    expect(regA.status).toBe(201);
    memberA.id = regA.body.user.id;
    memberA.username = regA.body.user.username;
    memberA.displayName = regA.body.user.displayName;
    memberA.cookie = regA.cookie!;
    createdUserIds.push(memberA.id);

    const regB = await registerUser("b", `Membre B ${runId}`);
    expect(regB.status).toBe(201);
    memberB.id = regB.body.user.id;
    memberB.username = regB.body.user.username;
    memberB.displayName = regB.body.user.displayName;
    memberB.cookie = regB.cookie!;
    createdUserIds.push(memberB.id);

    const regAdmin = await registerUser("adm", `Admin ${runId}`);
    expect(regAdmin.status).toBe(201);
    admin.id = regAdmin.body.user.id;
    admin.username = regAdmin.body.user.username;
    admin.displayName = regAdmin.body.user.displayName;
    admin.cookie = regAdmin.cookie!;
    createdUserIds.push(admin.id);

    await withDb(testEnv, (db) =>
      db.query(`UPDATE infoboule.users SET role = 'admin' WHERE id = $1`, [admin.id]),
    );

    const blocked = await api("GET", "/api/admin/stats", { cookie: admin.cookie });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toBe("two_factor_setup_required");

    const setup = await api("POST", "/api/auth/2fa/setup", {
      cookie: admin.cookie,
      body: { password },
    });
    expect(setup.status).toBe(200);
    admin.totpSecret = setup.body.secret;
    expect(setup.body.otpauthUri).toContain("otpauth://totp/");

    const code = await computeTotp(admin.totpSecret, Math.floor(Date.now() / 1000 / 30));
    const enable = await api("POST", "/api/auth/2fa/enable", {
      cookie: admin.cookie,
      body: { code },
    });
    expect(enable.status).toBe(200);
    expect(enable.body.user.totpEnabled).toBe(true);
    expect(enable.body.recoveryCodes).toHaveLength(10);

    const stats = await api("GET", "/api/admin/stats", { cookie: admin.cookie });
    expect(stats.status).toBe(200);

    const tech = await api("POST", "/api/admin/technologies", {
      cookie: admin.cookie,
      body: { name: `Tech${runId}`, slug: techSlug, description: "Technologie de test V2" },
    });
    expect(tech.status).toBe(201);
    techId = tech.body.id;

    const doc = await api("POST", "/api/admin/documentations", {
      cookie: admin.cookie,
      body: {
        technologyId: techId,
        title: `Documentation ${runId}`,
        slug: docSlug,
        description: "Documentation de test V2",
        accessLevel: "public",
      },
    });
    expect(doc.status).toBe(201);
    docId = doc.body.id;
    const publishDoc = await api("PATCH", `/api/admin/documentations/${docId}`, {
      cookie: admin.cookie,
      body: { status: "published" },
    });
    expect(publishDoc.status).toBe(200);

    const chapter = await api("POST", `/api/admin/documentations/${docId}/chapters`, {
      cookie: admin.cookie,
      body: { title: "Chapitre 1", slug: "chapitre-1" },
    });
    expect(chapter.status).toBe(201);
    chapterId = chapter.body.id;

    const p1 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: {
        title: "Page publique",
        slug: "page-publique",
        contentMd: "# Introduction\n\nContenu **public** de test.",
        accessLevel: "public",
        status: "published",
      },
    });
    expect(p1.status).toBe(201);
    publicPageId = p1.body.page.id;

    const p2 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: {
        title: "Page membre",
        slug: "page-membre",
        contentMd: "Contenu réservé aux membres.",
        accessLevel: "member",
        status: "published",
      },
    });
    expect(p2.status).toBe(201);
    memberPageId = p2.body.page.id;

    const p3 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: {
        title: "Page premium",
        slug: "page-premium",
        contentMd: "Contenu réservé aux premium.",
        accessLevel: "premium",
        status: "published",
      },
    });
    expect(p3.status).toBe(201);
    premiumPageId = p3.body.page.id;

    const article = await api("POST", "/api/admin/articles", {
      cookie: admin.cookie,
      body: {
        title: `Article ${runId}`,
        slug: articleSlug,
        excerpt: "Article de test V2",
        contentMd: "# Article\n\nContenu de **test**.",
        accessLevel: "public",
        status: "published",
      },
    });
    expect(article.status).toBe(201);
    articleId = article.body.article.id;
    createdArticleIds.push(articleId);
  }, 240_000);

  it("isole les préférences de lecture, le dashboard et la couleur d'accent par utilisateur", async () => {
    const unauth = await api("GET", "/api/me/preferences");
    expect(unauth.status).toBe(401);

    const defaults = await api("GET", "/api/me/preferences", { cookie: memberA.cookie });
    expect(defaults.status).toBe(200);
    expect(defaults.body.preferences.reading).toEqual({
      fontSize: "md",
      lineHeight: "normal",
      spacing: "normal",
      measure: "normal",
      codeWrap: false,
      codeSize: "md",
    });
    expect(defaults.body.preferences.accentColor).toBeNull();
    expect(defaults.body.preferences.dashboard.widgets).toEqual(
      DASHBOARD_WIDGET_IDS.map((id) => ({ id, visible: true })),
    );

    const reading = {
      fontSize: "lg",
      lineHeight: "relaxed",
      spacing: "relaxed",
      measure: "narrow",
      codeWrap: true,
      codeSize: "lg",
    };
    const updated = await api("PATCH", "/api/me/preferences", {
      cookie: memberA.cookie,
      body: { reading },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.preferences.reading).toEqual(reading);

    const invalidReading = await api("PATCH", "/api/me/preferences", {
      cookie: memberA.cookie,
      body: { reading: { fontSize: "huge" } },
    });
    expect(invalidReading.status).toBe(400);
    expect(invalidReading.body.error).toBe("validation_error");

    const accent = await api("PATCH", "/api/me/preferences", {
      cookie: memberA.cookie,
      body: { accentColor: "#2563EB" },
    });
    expect(accent.status).toBe(200);
    expect(accent.body.preferences.accentColor).toBe("#2563eb");

    const badAccent = await api("PATCH", "/api/me/preferences", {
      cookie: memberA.cookie,
      body: { accentColor: "#12345" },
    });
    expect(badAccent.status).toBe(400);
    expect(badAccent.body.error).toBe("invalid_accent");

    const lowContrast = await api("PATCH", "/api/me/preferences", {
      cookie: memberA.cookie,
      body: { accentColor: "#FFFF00" },
    });
    expect(lowContrast.status).toBe(200);
    expect(lowContrast.body.preferences.accentColor).toBe("#ffff00");
    const derived = deriveAccent("#ffff00");
    expect(derived).not.toBeNull();
    expect(
      contrastRatio(parseHex(derived!.light.accent)!, parseHex(THEME_BACKGROUNDS.light)!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(parseHex(derived!.dark.accent)!, parseHex(THEME_BACKGROUNDS.dark)!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(parseHex(derived!.light.fg)!, parseHex(derived!.light.accent)!),
    ).toBeGreaterThanOrEqual(4.5);

    const resetAccent = await api("PATCH", "/api/me/preferences", {
      cookie: memberA.cookie,
      body: { accentColor: null },
    });
    expect(resetAccent.status).toBe(200);
    expect(resetAccent.body.preferences.accentColor).toBeNull();

    const expectedWidgets = [
      { id: "favorites", visible: false },
      { id: "resume", visible: true },
      ...DASHBOARD_WIDGET_IDS.filter((id) => id !== "favorites" && id !== "resume").map((id) => ({
        id,
        visible: true,
      })),
    ];
    const dashboardPrefs = await api("PATCH", "/api/me/preferences/dashboard", {
      cookie: memberA.cookie,
      body: {
        widgets: [
          { id: "favorites", visible: false },
          { id: "resume", visible: true },
          { id: "inconnu", visible: true },
        ],
      },
    });
    expect(dashboardPrefs.status).toBe(200);
    expect(dashboardPrefs.body.dashboard.widgets).toEqual(expectedWidgets);

    const dashboard = await api("GET", "/api/me/dashboard", { cookie: memberA.cookie });
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.preferences.widgets).toEqual(expectedWidgets);
    expect(Array.isArray(dashboard.body.resume)).toBe(true);
    expect(Array.isArray(dashboard.body.recentDocuments)).toBe(true);
    expect(Array.isArray(dashboard.body.recentArticles)).toBe(true);
    expect(Array.isArray(dashboard.body.favorites)).toBe(true);
    expect(Array.isArray(dashboard.body.activity)).toBe(true);

    // Les préférences de B restent aux valeurs par défaut.
    const prefsB = await api("GET", "/api/me/preferences", { cookie: memberB.cookie });
    expect(prefsB.status).toBe(200);
    expect(prefsB.body.preferences.reading.fontSize).toBe("md");
    expect(prefsB.body.preferences.accentColor).toBeNull();
    expect(prefsB.body.preferences.dashboard.widgets).toEqual(
      DASHBOARD_WIDGET_IDS.map((id) => ({ id, visible: true })),
    );
  }, 60_000);

  it("gère favoris, dossiers, déplacement, retrait et isolation croisée", async () => {
    const unauth = await api("GET", "/api/me/favorites");
    expect(unauth.status).toBe(401);

    const favDoc = await api("POST", "/api/me/favorites", {
      cookie: memberA.cookie,
      body: { resourceType: "documentation", resourceId: docId },
    });
    expect(favDoc.status).toBe(201);
    const favDocId = favDoc.body.favoriteId as string;

    const favPage = await api("POST", "/api/me/favorites", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: publicPageId },
    });
    expect(favPage.status).toBe(201);
    favoritePageId = favPage.body.favoriteId;

    const favArticle = await api("POST", "/api/me/favorites", {
      cookie: memberA.cookie,
      body: { resourceType: "article", resourceId: articleId },
    });
    expect(favArticle.status).toBe(201);
    favoriteArticleId = favArticle.body.favoriteId;

    const folderA = await api("POST", "/api/me/favorite-folders", {
      cookie: memberA.cookie,
      body: { name: "Tutoriels" },
    });
    expect(folderA.status).toBe(201);
    folderAId = folderA.body.folder.id;

    const duplicateFolder = await api("POST", "/api/me/favorite-folders", {
      cookie: memberA.cookie,
      body: { name: "  tutoriels  " },
    });
    expect(duplicateFolder.status).toBe(409);
    expect(duplicateFolder.body.error).toBe("folder_name_taken");

    // Le même nom est autorisé pour un autre utilisateur.
    const folderB = await api("POST", "/api/me/favorite-folders", {
      cookie: memberB.cookie,
      body: { name: "Tutoriels" },
    });
    expect(folderB.status).toBe(201);
    folderBId = folderB.body.folder.id;

    // Ranger un favori existant dans un dossier.
    const movedIn = await api("POST", "/api/me/favorites", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: publicPageId, folderId: folderAId },
    });
    expect(movedIn.status).toBe(201);
    expect(movedIn.body.favoriteId).toBe(favoritePageId);

    const inFolder = await api(
      "GET",
      `/api/me/favorites?folderMode=folder&folderId=${folderAId}`,
      { cookie: memberA.cookie },
    );
    expect(inFolder.status).toBe(200);
    expect(inFolder.body.favorites).toHaveLength(1);
    expect(inFolder.body.favorites[0].id).toBe(favoritePageId);
    expect(inFolder.body.favorites[0].folderId).toBe(folderAId);

    const unclassified = await api("GET", "/api/me/favorites?folderMode=none", {
      cookie: memberA.cookie,
    });
    expect(unclassified.status).toBe(200);
    expect(unclassified.body.favorites.map((item: any) => item.id).sort()).toEqual(
      [favDocId, favoriteArticleId].sort(),
    );

    const moveArticle = await api("PATCH", `/api/me/favorites/${favoriteArticleId}`, {
      cookie: memberA.cookie,
      body: { folderId: folderAId },
    });
    expect(moveArticle.status).toBe(200);
    expect(moveArticle.body.folderId).toBe(folderAId);

    const folders = await api("GET", "/api/me/favorite-folders", { cookie: memberA.cookie });
    expect(folders.status).toBe(200);
    const folderAItem = folders.body.folders.find((item: any) => item.id === folderAId);
    expect(folderAItem.favoriteCount).toBe(2);

    // Retirer des favoris sans supprimer le favori.
    const removeFromFolder = await api("PATCH", `/api/me/favorites/${favoritePageId}`, {
      cookie: memberA.cookie,
      body: { folderId: null },
    });
    expect(removeFromFolder.status).toBe(200);
    expect(removeFromFolder.body.folderId).toBeNull();
    const allAfterRemove = await api("GET", "/api/me/favorites", { cookie: memberA.cookie });
    expect(allAfterRemove.body.favorites.map((item: any) => item.id)).toContain(favoritePageId);

    // Déplacement vers le dossier d'un autre utilisateur refusé.
    const crossFolder = await api("PATCH", `/api/me/favorites/${favoritePageId}`, {
      cookie: memberA.cookie,
      body: { folderId: folderBId },
    });
    expect(crossFolder.status).toBe(404);

    const crossFolderAdd = await api("POST", "/api/me/favorites", {
      cookie: memberB.cookie,
      body: { resourceType: "page", resourceId: publicPageId, folderId: folderAId },
    });
    expect(crossFolderAdd.status).toBe(404);

    // Isolation croisée : B ne voit ni ne modifie les favoris/dossiers de A.
    const favB = await api("GET", "/api/me/favorites", { cookie: memberB.cookie });
    expect(favB.status).toBe(200);
    expect(favB.body.favorites).toHaveLength(0);
    expect(favB.body.folders.map((item: any) => item.id)).toEqual([folderBId]);

    const patchOther = await api("PATCH", `/api/me/favorites/${favoritePageId}`, {
      cookie: memberB.cookie,
      body: { folderId: null },
    });
    expect(patchOther.status).toBe(404);

    const deleteOther = await api("DELETE", `/api/me/favorites/${favoritePageId}`, {
      cookie: memberB.cookie,
    });
    expect(deleteOther.status).toBe(404);

    const deleteOtherFolder = await api("DELETE", `/api/me/favorite-folders/${folderAId}`, {
      cookie: memberB.cookie,
    });
    expect(deleteOtherFolder.status).toBe(404);

    // Contenu inaccessible ou inexistant refusé.
    const premiumFav = await api("POST", "/api/me/favorites", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: premiumPageId },
    });
    expect(premiumFav.status).toBe(403);
    expect(premiumFav.body.error).toBe("premium_required");

    const missingFav = await api("POST", "/api/me/favorites", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: crypto.randomUUID() },
    });
    expect(missingFav.status).toBe(404);

    // Filtre par type.
    const articlesOnly = await api("GET", "/api/me/favorites?type=article", {
      cookie: memberA.cookie,
    });
    expect(articlesOnly.status).toBe(200);
    expect(articlesOnly.body.favorites).toHaveLength(1);
    expect(articlesOnly.body.favorites[0].id).toBe(favoriteArticleId);

    // Supprimer le dossier ne supprime pas les favoris (retour dans « Non classés »).
    const deleteFolder = await api("DELETE", `/api/me/favorite-folders/${folderAId}`, {
      cookie: memberA.cookie,
    });
    expect(deleteFolder.status).toBe(200);
    folderAId = "";
    const allAfterFolderDelete = await api("GET", "/api/me/favorites", {
      cookie: memberA.cookie,
    });
    expect(allAfterFolderDelete.body.favorites).toHaveLength(3);
    for (const item of allAfterFolderDelete.body.favorites) {
      expect(item.folderId).toBeNull();
    }

    const deleteDocFav = await api("DELETE", `/api/me/favorites/${favDocId}`, {
      cookie: memberA.cookie,
    });
    expect(deleteDocFav.status).toBe(200);
    const afterDocDelete = await api("GET", "/api/me/favorites", { cookie: memberA.cookie });
    expect(afterDocDelete.body.favorites.map((item: any) => item.id).sort()).toEqual(
      [favoritePageId, favoriteArticleId].sort(),
    );
  }, 300_000);

  it("gère progression explicite, reprise, historique, dashboard et isolation", async () => {
    const firstPage = await api("GET", pagePublicPath, { cookie: memberA.cookie });
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.favoriteId).toBe(favoritePageId);
    expect(firstPage.body.completed).toBe(false);

    const tree = await api("GET", docPath, { cookie: memberA.cookie });
    expect(tree.status).toBe(200);
    expect(tree.body.documentation.id).toBe(docId);
    expect(tree.body.myProgress.totalPages).toBe(2);
    expect(tree.body.myProgress.completedPages).toBe(0);
    expect(tree.body.myProgress.percent).toBe(0);
    expect(tree.body.myProgress.status).toBe("in_progress");
    expect(tree.body.myProgress.startedPages).toBeGreaterThanOrEqual(1);
    expect(tree.body.myProgress.resumeUrl).toBe(pageUrl);
    expect(tree.body.myProgress.resumeTitle).toBe("Page publique");

    const article = await api("GET", articlePath, { cookie: memberA.cookie });
    expect(article.status).toBe(200);
    expect(article.body.favoriteId).toBe(favoriteArticleId);
    expect(article.body.completed).toBe(false);

    const history = await api("GET", "/api/me/history?pageSize=50", { cookie: memberA.cookie });
    expect(history.status).toBe(200);
    const types = new Set(history.body.items.map((item: any) => item.resourceType));
    expect(types.has("documentation")).toBe(true);
    expect(types.has("page")).toBe(true);
    expect(types.has("article")).toBe(true);
    const pageHistoryItem = history.body.items.find(
      (item: any) => item.resourceType === "page" && item.resourceId === publicPageId,
    );
    expect(pageHistoryItem).toBeTruthy();
    expect(pageHistoryItem.url).toBe(pageUrl);
    expect(pageHistoryItem.completed).toBe(false);

    const articlesOnly = await api("GET", "/api/me/history?type=article", {
      cookie: memberA.cookie,
    });
    expect(articlesOnly.status).toBe(200);
    expect(articlesOnly.body.items).toHaveLength(1);
    expect(articlesOnly.body.items[0].resourceId).toBe(articleId);

    const paged = await api("GET", "/api/me/history?page=1&pageSize=1", { cookie: memberA.cookie });
    expect(paged.status).toBe(200);
    expect(paged.body.items).toHaveLength(1);
    expect(paged.body.pageSize).toBe(1);
    expect(paged.body.total).toBeGreaterThanOrEqual(3);

    // Throttle 5 minutes : une consultation rapprochée ne modifie pas la date.
    const firstViewedAt = pageHistoryItem.lastViewedAt as string;
    const revisit = await api("GET", pagePublicPath, { cookie: memberA.cookie });
    expect(revisit.status).toBe(200);
    const historyAfterRevisit = await api("GET", "/api/me/history?pageSize=50", {
      cookie: memberA.cookie,
    });
    const pageItemAfterRevisit = historyAfterRevisit.body.items.find(
      (item: any) => item.resourceType === "page" && item.resourceId === publicPageId,
    );
    expect(pageItemAfterRevisit.lastViewedAt).toBe(firstViewedAt);

    // Au-delà de 5 minutes, la date est bien actualisée.
    const oldDate = await withDb(testEnv, async (db) => {
      const result = await db.query<{ last_viewed_at: Date }>(
        `UPDATE infoboule.reading_history
            SET last_viewed_at = now() - interval '10 minutes'
          WHERE user_id = $1 AND resource_type = 'page' AND resource_id = $2
          RETURNING last_viewed_at`,
        [memberA.id, publicPageId],
      );
      return result.rows[0]!.last_viewed_at;
    });
    await api("GET", pagePublicPath, { cookie: memberA.cookie });
    const historyAfterOld = await api("GET", "/api/me/history?type=page", {
      cookie: memberA.cookie,
    });
    const pageItemAfterOld = historyAfterOld.body.items.find(
      (item: any) => item.resourceId === publicPageId,
    );
    expect(new Date(pageItemAfterOld.lastViewedAt).getTime()).toBeGreaterThan(oldDate.getTime());

    // Validation explicite de la page : jamais déduite de la simple consultation.
    const complete = await api("POST", "/api/me/progress/complete", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: publicPageId, completed: true },
    });
    expect(complete.status).toBe(200);
    expect(complete.body.completed).toBe(true);
    const completedPage = await api("GET", pagePublicPath, { cookie: memberA.cookie });
    expect(completedPage.body.completed).toBe(true);

    const treeAfterComplete = await api("GET", docPath, { cookie: memberA.cookie });
    expect(treeAfterComplete.body.myProgress.completedPages).toBe(1);
    expect(treeAfterComplete.body.myProgress.percent).toBe(50);
    expect(treeAfterComplete.body.myProgress.status).toBe("in_progress");
    expect(treeAfterComplete.body.myProgress.completedPageIds).toContain(publicPageId);

    const completedAt = await withDb(testEnv, async (db) => {
      const result = await db.query<{ completed_at: Date }>(
        `SELECT completed_at FROM infoboule.reading_progress
          WHERE user_id = $1 AND resource_type = 'page' AND resource_id = $2`,
        [memberA.id, publicPageId],
      );
      return result.rows[0]!.completed_at;
    });
    const reComplete = await api("POST", "/api/me/progress/complete", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: publicPageId, completed: true },
    });
    expect(reComplete.status).toBe(200);
    const completedAtAgain = await withDb(testEnv, async (db) => {
      const result = await db.query<{ completed_at: Date }>(
        `SELECT completed_at FROM infoboule.reading_progress
          WHERE user_id = $1 AND resource_type = 'page' AND resource_id = $2`,
        [memberA.id, publicPageId],
      );
      return result.rows[0]!.completed_at;
    });
    expect(completedAtAgain.getTime()).toBe(completedAt.getTime());

    // Dévalider une page.
    const uncomplete = await api("POST", "/api/me/progress/complete", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: publicPageId, completed: false },
    });
    expect(uncomplete.status).toBe(200);
    expect(uncomplete.body.completed).toBe(false);
    const uncompletedPage = await api("GET", pagePublicPath, { cookie: memberA.cookie });
    expect(uncompletedPage.body.completed).toBe(false);
    const treeAfterUncomplete = await api("GET", docPath, { cookie: memberA.cookie });
    expect(treeAfterUncomplete.body.myProgress.completedPages).toBe(0);
    expect(treeAfterUncomplete.body.myProgress.percent).toBe(0);

    // Terminer les deux pages accessibles et l'article.
    await api("POST", "/api/me/progress/complete", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: publicPageId, completed: true },
    });
    await api("POST", "/api/me/progress/complete", {
      cookie: memberA.cookie,
      body: { resourceType: "page", resourceId: memberPageId, completed: true },
    });
    const finalTree = await api("GET", docPath, { cookie: memberA.cookie });
    expect(finalTree.body.myProgress.completedPages).toBe(2);
    expect(finalTree.body.myProgress.percent).toBe(100);
    expect(finalTree.body.myProgress.status).toBe("completed");

    const completeArticle = await api("POST", "/api/me/progress/complete", {
      cookie: memberA.cookie,
      body: { resourceType: "article", resourceId: articleId, completed: true },
    });
    expect(completeArticle.status).toBe(200);
    const completedArticle = await api("GET", articlePath, { cookie: memberA.cookie });
    expect(completedArticle.body.completed).toBe(true);
    const articleHistory = await api("GET", "/api/me/history?type=article", {
      cookie: memberA.cookie,
    });
    expect(articleHistory.body.items[0].completed).toBe(true);

    const dashboardA = await api("GET", "/api/me/dashboard", { cookie: memberA.cookie });
    expect(dashboardA.status).toBe(200);
    expect(dashboardA.body.recentDocuments.some((item: any) => item.documentationId === docId)).toBe(
      true,
    );
    expect(dashboardA.body.recentArticles.some((item: any) => item.resourceId === articleId)).toBe(
      true,
    );
    expect(dashboardA.body.favoriteTotal).toBe(2);
    expect(dashboardA.body.favorites.map((item: any) => item.id)).toContain(favoriteArticleId);
    expect(dashboardA.body.progress.some((item: any) => item.documentationId === docId)).toBe(true);
    expect(
      dashboardA.body.activity.some(
        (item: any) => item.resourceType === "article" && item.resourceId === articleId,
      ),
    ).toBe(true);
    expect(
      dashboardA.body.resume.some(
        (item: any) => item.resourceType === "article" && item.resourceId === articleId,
      ),
    ).toBe(true);

    // Isolation : B ne voit ni la progression, ni les favoris, ni l'historique de A.
    const historyBEmpty = await api("GET", "/api/me/history", { cookie: memberB.cookie });
    expect(historyBEmpty.status).toBe(200);
    expect(historyBEmpty.body.items).toHaveLength(0);

    const pageB = await api("GET", pagePublicPath, { cookie: memberB.cookie });
    expect(pageB.status).toBe(200);
    expect(pageB.body.completed).toBe(false);
    expect(pageB.body.favoriteId).toBeNull();

    const historyB = await api("GET", "/api/me/history", { cookie: memberB.cookie });
    expect(historyB.body.total).toBe(1);
    expect(historyB.body.items[0].resourceId).toBe(publicPageId);

    const treeB = await api("GET", docPath, { cookie: memberB.cookie });
    expect(treeB.body.myProgress.completedPages).toBe(0);
    expect(treeB.body.myProgress.completedPageIds).toEqual([]);
    expect(treeB.body.favoriteId).toBeNull();

    const dashboardB = await api("GET", "/api/me/dashboard", { cookie: memberB.cookie });
    expect(dashboardB.body.favorites).toHaveLength(0);
    expect(dashboardB.body.favoriteTotal).toBe(0);
    expect(
      dashboardB.body.activity.some(
        (item: any) => item.resourceType === "article" && item.resourceId === articleId,
      ),
    ).toBe(false);

    // Suppression d'une entrée puis de tout l'historique de A.
    const historyAll = await api("GET", "/api/me/history?pageSize=50", {
      cookie: memberA.cookie,
    });
    const firstHistoryId = historyAll.body.items[0].id as string;
    const deleteEntry = await api("DELETE", `/api/me/history/${firstHistoryId}`, {
      cookie: memberA.cookie,
    });
    expect(deleteEntry.status).toBe(200);
    const historyAfterDelete = await api("GET", "/api/me/history?pageSize=50", {
      cookie: memberA.cookie,
    });
    expect(
      historyAfterDelete.body.items.some((item: any) => item.id === firstHistoryId),
    ).toBe(false);

    const clearHistory = await api("DELETE", "/api/me/history", { cookie: memberA.cookie });
    expect(clearHistory.status).toBe(200);
    expect(clearHistory.body.cleared).toBeGreaterThanOrEqual(2);
    const historyCleared = await api("GET", "/api/me/history", { cookie: memberA.cookie });
    expect(historyCleared.body.items).toHaveLength(0);
    expect(historyCleared.body.total).toBe(0);
  }, 360_000);

  it("déclenche, déduplique et isole les notifications internes", async () => {
    await withDb(testEnv, (db) =>
      db.query(`DELETE FROM infoboule.notifications WHERE user_id = ANY($1::uuid[])`, [
        [memberA.id, memberB.id, admin.id],
      ]),
    );

    const root = await api("POST", "/api/comments", {
      cookie: memberA.cookie,
      body: { targetType: "page", targetId: publicPageId, body: "Question de A" },
    });
    expect(root.status).toBe(201);
    rootCommentAId = root.body.id;

    const reply = await api("POST", "/api/comments", {
      cookie: memberB.cookie,
      body: {
        targetType: "page",
        targetId: publicPageId,
        body: "Réponse de B",
        parentId: rootCommentAId,
      },
    });
    expect(reply.status).toBe(201);

    const count = await api("GET", "/api/me/notifications/unread-count", {
      cookie: memberA.cookie,
    });
    expect(count.status).toBe(200);
    expect(count.body.unreadCount).toBe(1);

    const list = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.unreadCount).toBe(1);
    const replyNotif = list.body.notifications.find((item: any) => item.type === "comment_reply");
    expect(replyNotif).toBeTruthy();
    expect(replyNotif.actorDisplayName).toBe(memberB.displayName);
    expect(replyNotif.title).toContain(memberB.displayName);
    expect(replyNotif.url).toBe(pageUrl);
    expect(replyNotif.readAt).toBeNull();

    const unreadOnly = await api("GET", "/api/me/notifications?unread=1", {
      cookie: memberA.cookie,
    });
    expect(unreadOnly.body.total).toBe(1);
    expect(unreadOnly.body.notifications).toHaveLength(1);

    // Isolation croisée.
    const readOther = await api("POST", `/api/me/notifications/${replyNotif.id}/read`, {
      cookie: memberB.cookie,
    });
    expect(readOther.status).toBe(404);
    const deleteOther = await api("DELETE", `/api/me/notifications/${replyNotif.id}`, {
      cookie: memberB.cookie,
    });
    expect(deleteOther.status).toBe(404);

    const markRead = await api("POST", `/api/me/notifications/${replyNotif.id}/read`, {
      cookie: memberA.cookie,
    });
    expect(markRead.status).toBe(200);
    expect(markRead.body.unreadCount).toBe(0);
    const unreadAfterRead = await api("GET", "/api/me/notifications?unread=1", {
      cookie: memberA.cookie,
    });
    expect(unreadAfterRead.body.total).toBe(0);
    const allAfterRead = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    expect(
      allAfterRead.body.notifications.find((item: any) => item.id === replyNotif.id).readAt,
    ).toBeTruthy();

    // Réponse anonyme : acteur masqué et titre/corps génériques.
    const anonReply = await api("POST", "/api/comments", {
      cookie: memberB.cookie,
      body: {
        targetType: "page",
        targetId: publicPageId,
        body: "Réponse anonyme de B",
        parentId: rootCommentAId,
        isAnonymous: true,
      },
    });
    expect(anonReply.status).toBe(201);
    const anonList = await api("GET", "/api/me/notifications?unread=1", {
      cookie: memberA.cookie,
    });
    const anonNotif = anonList.body.notifications.find(
      (item: any) => item.type === "comment_reply" && item.actorDisplayName === null,
    );
    expect(anonNotif).toBeTruthy();
    expect(anonNotif.title).toBe("Nouvelle réponse à votre commentaire");
    expect(anonNotif.body).toContain("anonyme");

    // Réponse d'un administrateur : type admin_reply.
    const adminReply = await api("POST", "/api/comments", {
      cookie: admin.cookie,
      body: {
        targetType: "page",
        targetId: publicPageId,
        body: "Réponse de l'admin",
        parentId: rootCommentAId,
      },
    });
    expect(adminReply.status).toBe(201);
    const adminReplyList = await api("GET", "/api/me/notifications?unread=1", {
      cookie: memberA.cookie,
    });
    const adminReplyNotif = adminReplyList.body.notifications.find(
      (item: any) => item.type === "admin_reply",
    );
    expect(adminReplyNotif).toBeTruthy();
    expect(adminReplyNotif.actorDisplayName).toBe(admin.displayName);
    expect(adminReplyNotif.title).toContain(admin.displayName);

    // Like sur un commentaire : notification unique par acteur, même après retrait/re-ajout.
    const likeB = await api("POST", `/api/comments/${rootCommentAId}/like`, {
      cookie: memberB.cookie,
    });
    expect(likeB.status).toBe(200);
    expect(likeB.body.liked).toBe(true);
    const reactionCountBefore = await withDb(testEnv, async (db) => {
      const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.notifications
          WHERE user_id = $1 AND type = 'comment_reaction' AND resource_id = $2`,
        [memberA.id, rootCommentAId],
      );
      return result.rows[0]!.count;
    });
    expect(reactionCountBefore).toBe(1);

    const unlikeB = await api("POST", `/api/comments/${rootCommentAId}/like`, {
      cookie: memberB.cookie,
    });
    expect(unlikeB.body.liked).toBe(false);
    const relikeB = await api("POST", `/api/comments/${rootCommentAId}/like`, {
      cookie: memberB.cookie,
    });
    expect(relikeB.body.liked).toBe(true);
    const reactionCountAfter = await withDb(testEnv, async (db) => {
      const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.notifications
          WHERE user_id = $1 AND type = 'comment_reaction' AND resource_id = $2`,
        [memberA.id, rootCommentAId],
      );
      return result.rows[0]!.count;
    });
    expect(reactionCountAfter).toBe(1);

    const reactionNotifs = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    const reactionNotif = reactionNotifs.body.notifications.find(
      (item: any) => item.type === "comment_reaction",
    );
    expect(reactionNotif.actorDisplayName).toBe(memberB.displayName);
    expect(reactionNotif.title).toContain(memberB.displayName);

    // Un autre acteur crée une seconde notification, l'auto-like n'en crée aucune.
    await api("POST", `/api/comments/${rootCommentAId}/like`, { cookie: admin.cookie });
    await api("POST", `/api/comments/${rootCommentAId}/like`, { cookie: memberA.cookie });
    const reactionCountTwo = await withDb(testEnv, async (db) => {
      const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.notifications
          WHERE user_id = $1 AND type = 'comment_reaction' AND resource_id = $2`,
        [memberA.id, rootCommentAId],
      );
      return result.rows[0]!.count;
    });
    expect(reactionCountTwo).toBe(2);

    // Commentaire anonyme liké : acteur masqué, déduplication aussi pour acteur nul.
    const anonRoot = await api("POST", "/api/comments", {
      cookie: memberA.cookie,
      body: {
        targetType: "page",
        targetId: publicPageId,
        body: "Commentaire anonyme de A",
        isAnonymous: true,
      },
    });
    expect(anonRoot.status).toBe(201);
    rootAnonCommentAId = anonRoot.body.id;
    await api("POST", `/api/comments/${rootAnonCommentAId}/like`, { cookie: memberB.cookie });
    await api("POST", `/api/comments/${rootAnonCommentAId}/like`, { cookie: memberB.cookie });
    await api("POST", `/api/comments/${rootAnonCommentAId}/like`, { cookie: memberB.cookie });
    const anonReactionCount = await withDb(testEnv, async (db) => {
      const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.notifications
          WHERE user_id = $1 AND type = 'comment_reaction' AND resource_id = $2`,
        [memberA.id, rootAnonCommentAId],
      );
      return result.rows[0]!.count;
    });
    expect(anonReactionCount).toBe(1);
    const anonReactionList = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    const anonReactionNotif = anonReactionList.body.notifications.find(
      (item: any) =>
        item.type === "comment_reaction" && item.title === "Nouvelle réaction à votre commentaire",
    );
    expect(anonReactionNotif).toBeTruthy();
    expect(anonReactionNotif.actorDisplayName).toBeNull();
    expect(anonReactionNotif.body).toContain("anonyme");

    // Publication d'un contenu : notification pour les membres actifs, jamais l'auteur.
    const pubArticle = await api("POST", "/api/admin/articles", {
      cookie: admin.cookie,
      body: {
        title: `Nouvel article notif ${runId}`,
        slug: `test-${runId}-notif`,
        excerpt: "Annonce de test",
        contentMd: "Contenu de l'annonce.",
        accessLevel: "public",
        status: "published",
      },
    });
    expect(pubArticle.status).toBe(201);
    articlePublishedId = pubArticle.body.article.id;
    createdArticleIds.push(articlePublishedId);
    const publishedRows = await withDb(testEnv, async (db) => {
      const result = await db.query<{ user_id: string; title: string }>(
        `SELECT user_id, title FROM infoboule.notifications
          WHERE type = 'content_published' AND resource_type = 'article' AND resource_id = $1`,
        [articlePublishedId],
      );
      return result.rows;
    });
    expect(publishedRows.some((row) => row.user_id === memberA.id)).toBe(true);
    expect(publishedRows.some((row) => row.user_id === memberB.id)).toBe(true);
    expect(publishedRows.some((row) => row.user_id === admin.id)).toBe(false);
    const pubList = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    const pubNotif = pubList.body.notifications.find(
      (item: any) => item.type === "content_published",
    );
    expect(pubNotif.title).toBe(`Nouvel article : Nouvel article notif ${runId}`);
    expect(pubNotif.actorDisplayName).toBe(admin.displayName);
    expect(pubNotif.url).toBe(`/articles/test-${runId}-notif`);

    // Mise à jour d'un article favori : seul le favori est notifié, dédupliqué 24 h.
    const updateArticle = await api("PATCH", `/api/admin/articles/${articleId}`, {
      cookie: admin.cookie,
      body: { title: `Article mis à jour ${runId}` },
    });
    expect(updateArticle.status).toBe(200);
    const countUpdate = async (userId: string) =>
      withDb(testEnv, async (db) => {
        const result = await db.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM infoboule.notifications
            WHERE user_id = $1 AND type = 'content_updated'
              AND resource_type = 'article' AND resource_id = $2`,
          [userId, articleId],
        );
        return result.rows[0]!.count;
      });
    expect(await countUpdate(memberA.id)).toBe(1);
    expect(await countUpdate(memberB.id)).toBe(0);
    const secondUpdate = await api("PATCH", `/api/admin/articles/${articleId}`, {
      cookie: admin.cookie,
      body: { excerpt: "Extrait mis à jour" },
    });
    expect(secondUpdate.status).toBe(200);
    expect(await countUpdate(memberA.id)).toBe(1);

    // Mise à jour d'une page favorite (union page/documentation sans doublon).
    const updatePage = await api("PATCH", `/api/admin/pages/${publicPageId}`, {
      cookie: admin.cookie,
      body: { title: "Page publique mise à jour" },
    });
    expect(updatePage.status).toBe(200);
    const pageUpdateRows = await withDb(testEnv, async (db) => {
      const result = await db.query<{ user_id: string }>(
        `SELECT user_id FROM infoboule.notifications
          WHERE type = 'content_updated' AND resource_type = 'page' AND resource_id = $1`,
        [publicPageId],
      );
      return result.rows;
    });
    expect(pageUpdateRows.filter((row) => row.user_id === memberA.id)).toHaveLength(1);
    expect(pageUpdateRows.some((row) => row.user_id === memberB.id)).toBe(false);

    // Tout marquer comme lu puis supprimer une notification.
    const readAll = await api("POST", "/api/me/notifications/read-all", {
      cookie: memberA.cookie,
    });
    expect(readAll.status).toBe(200);
    expect(readAll.body.unreadCount).toBe(0);
    const unreadFinal = await api("GET", "/api/me/notifications/unread-count", {
      cookie: memberA.cookie,
    });
    expect(unreadFinal.body.unreadCount).toBe(0);

    const beforeDelete = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    const toDeleteId = beforeDelete.body.notifications[0].id as string;
    const totalBefore = beforeDelete.body.total as number;
    const deleteNotif = await api("DELETE", `/api/me/notifications/${toDeleteId}`, {
      cookie: memberA.cookie,
    });
    expect(deleteNotif.status).toBe(200);
    const afterDeleteList = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    expect(afterDeleteList.body.total).toBe(totalBefore - 1);
    expect(
      afterDeleteList.body.notifications.some((item: any) => item.id === toDeleteId),
    ).toBe(false);

    // Supprimer le contenu publié nettoie ses notifications.
    const deletePublished = await api("DELETE", `/api/admin/articles/${articlePublishedId}`, {
      cookie: admin.cookie,
    });
    expect(deletePublished.status).toBe(200);
    const leftover = await withDb(testEnv, async (db) => {
      const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.notifications
          WHERE resource_type = 'article' AND resource_id = $1`,
        [articlePublishedId],
      );
      return result.rows[0]!.count;
    });
    expect(leftover).toBe(0);

    // Tout supprimer vide les notifications de l'utilisateur.
    const clearNotifications = await api("DELETE", "/api/me/notifications", {
      cookie: memberA.cookie,
    });
    expect(clearNotifications.status).toBe(200);
    expect(clearNotifications.body.unreadCount).toBe(0);
    const afterClear = await api("GET", "/api/me/notifications?pageSize=100", {
      cookie: memberA.cookie,
    });
    expect(afterClear.body.total).toBe(0);
    expect(afterClear.body.notifications).toHaveLength(0);
  }, 300_000);

  it("gère la médiathèque centralisée (upload, doublon, vignette, usage, remplacement, suppression)", async () => {
    const forbidden = await api("GET", "/api/admin/media", { cookie: memberA.cookie });
    expect(forbidden.status).toBe(403);
    const unauth = await api("GET", "/api/admin/media");
    expect(unauth.status).toBe(401);

    // Fichier non image refusé.
    const badUpload = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(new TextEncoder().encode("pas une image"), "faux.png", "image/png"),
    });
    expect(badUpload.status).toBe(400);
    expect(badUpload.body.error).toBe("invalid_image");

    // Upload PNG (signature + IHDR vérifiés à partir du contenu réel).
    const pngBytes = makePng(2, 2, `png-${runId}`);
    const pngName = `Capture ${runId}`;
    const pngUpload = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(pngBytes, `capture-${runId}.png`, "image/png", {
        name: pngName,
        altText: `Texte alternatif ${runId}`,
        caption: "Légende initiale",
      }),
    });
    expect(pngUpload.status).toBe(201);
    const pngMedia = pngUpload.body.media;
    pngMediaId = pngMedia.id;
    createdMediaIds.push(pngMediaId);
    expect(pngMedia.name).toBe(pngName);
    expect(pngMedia.originalName).toBe(`capture-${runId}.png`);
    expect(pngMedia.mime).toBe("image/png");
    expect(pngMedia.width).toBe(2);
    expect(pngMedia.height).toBe(2);
    expect(pngMedia.altText).toBe(`Texte alternatif ${runId}`);
    expect(pngMedia.caption).toBe("Légende initiale");
    expect(pngMedia.thumbUrl).toBeNull();
    expect(pngMedia.usageCount).toBe(0);
    expect(pngMedia.url).toBe(`/api/media/${pngMediaId}`);
    expect(pngMedia.checksum).toMatch(/^[0-9a-f]{64}$/);
    const pngStorageKey = pngMedia.storageKey as string;

    // Doublon exact : 409 avec référence au média existant.
    const duplicate = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(pngBytes, "copie.png", "image/png", { name: `Copie ${runId}` }),
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe("duplicate_media");
    expect(duplicate.body.details.mediaId).toBe(pngMediaId);
    expect(duplicate.body.details.name).toBe(pngName);

    // Upload JPEG simple.
    const smallWidth = 64 + ((Number.parseInt(runId, 36) % 17) + 1);
    const smallHeight = 48 + ((Number.parseInt(runId.slice(-2), 36) % 11) + 1);
    const smallJpeg = await createBenchmarkJpeg(smallWidth, smallHeight);
    const smallUpload = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(smallJpeg, "photo.jpg", "image/jpeg", {
        name: `Photo ${runId}`,
        altText: "Photo de test",
      }),
    });
    expect(smallUpload.status).toBe(201);
    const smallMedia = smallUpload.body.media;
    smallMediaId = smallMedia.id;
    createdMediaIds.push(smallMediaId);
    expect(smallMedia.mime).toBe("image/jpeg");
    expect(smallMedia.width).toBe(smallWidth);
    expect(smallMedia.height).toBe(smallHeight);
    expect(smallMedia.thumbUrl).toBeNull();

    // Upload JPEG volumineux en dimensions : redimensionné à 1920 px + vignette.
    const largeJpeg = await createBenchmarkJpeg(2000, 300);
    const largeUpload = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(largeJpeg, "grande.jpg", "image/jpeg", {
        name: `Grande ${runId}`,
        altText: "Grande photo",
      }),
    });
    expect(largeUpload.status).toBe(201);
    const largeMedia = largeUpload.body.media;
    largeMediaId = largeMedia.id;
    createdMediaIds.push(largeMediaId);
    expect(largeMedia.width).toBe(1920);
    expect(largeMedia.height).toBe(288);
    expect(largeMedia.thumbUrl).toBeTruthy();
    const largeKeys = await withDb(testEnv, async (db) => {
      const result = await db.query<{ storage_key: string; thumb_key: string | null }>(
        `SELECT storage_key, thumb_key FROM infoboule.media WHERE id = $1`,
        [largeMediaId],
      );
      return result.rows[0]!;
    });
    expect(largeKeys.thumb_key).toMatch(/^thumb-[0-9a-f-]{36}\.jpg$/);
    expect(storageStore.has(`media/${largeKeys.storage_key}`)).toBe(true);
    expect(storageStore.has(`media/${largeKeys.thumb_key}`)).toBe(true);

    const mainObject = await binaryGet(`/api/media/${largeMediaId}`, admin.cookie);
    expect(mainObject.status).toBe(200);
    expect(mainObject.headers.get("Content-Type")).toBe("image/jpeg");
    expect(mainObject.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(mainObject.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(mainObject.bytes.length).toBeGreaterThan(0);
    const thumbObject = await binaryGet(`/api/media/${largeMediaId}?variant=thumb`, admin.cookie);
    expect(thumbObject.status).toBe(200);
    expect(thumbObject.headers.get("Content-Type")).toBe("image/jpeg");
    expect(thumbObject.bytes.length).toBeGreaterThan(0);
    expect(thumbObject.bytes.length).toBe(storageStore.get(`media/${largeKeys.thumb_key}`)!.bytes.length);

    // Recherche et détection des médias non utilisés.
    const search = await api("GET", `/api/admin/media?q=${encodeURIComponent(runId)}`, {
      cookie: admin.cookie,
    });
    expect(search.status).toBe(200);
    const searchIds = search.body.media.map((item: any) => item.id);
    expect(searchIds).toContain(pngMediaId);
    expect(searchIds).toContain(smallMediaId);
    expect(searchIds).toContain(largeMediaId);

    const searchAlt = await api(
      "GET",
      `/api/admin/media?q=${encodeURIComponent(`Texte alternatif ${runId}`)}`,
      { cookie: admin.cookie },
    );
    expect(searchAlt.body.media.map((item: any) => item.id)).toContain(pngMediaId);

    const unused = await api("GET", "/api/admin/media?unused=1", { cookie: admin.cookie });
    expect(unused.status).toBe(200);
    const unusedIds = unused.body.media.map((item: any) => item.id);
    expect(unusedIds).toContain(pngMediaId);
    expect(unusedIds).toContain(largeMediaId);

    // Renommer, modifier alt/légende.
    const renamedName = `Capture renommée ${runId}`;
    const patchMedia = await api("PATCH", `/api/admin/media/${pngMediaId}`, {
      cookie: admin.cookie,
      body: { name: renamedName, altText: `Alt modifié ${runId}`, caption: null },
    });
    expect(patchMedia.status).toBe(200);
    expect(patchMedia.body.media.name).toBe(renamedName);
    expect(patchMedia.body.media.altText).toBe(`Alt modifié ${runId}`);
    expect(patchMedia.body.media.caption).toBeNull();
    const invalidName = await api("PATCH", `/api/admin/media/${pngMediaId}`, {
      cookie: admin.cookie,
      body: { name: "   " },
    });
    expect(invalidName.status).toBe(400);
    const missingPatch = await api("PATCH", `/api/admin/media/${crypto.randomUUID()}`, {
      cookie: admin.cookie,
      body: { name: "Absent" },
    });
    expect(missingPatch.status).toBe(404);

    // Utilisation dans une page publiée.
    const mediaPage = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: admin.cookie,
      body: {
        title: `Page média ${runId}`,
        slug: "page-media",
        contentMd: `# Média\n\n![Grand](/api/media/${largeMediaId}?variant=thumb)\n\n![Capture](/api/media/${pngMediaId})`,
        accessLevel: "public",
        status: "published",
      },
    });
    expect(mediaPage.status).toBe(201);
    mediaPageId = mediaPage.body.page.id;

    const pngUsage = await api("GET", `/api/admin/media/${pngMediaId}/usage`, {
      cookie: admin.cookie,
    });
    expect(pngUsage.status).toBe(200);
    expect(pngUsage.body.usage).toHaveLength(1);
    expect(pngUsage.body.usage[0].type).toBe("page");
    expect(pngUsage.body.usage[0].id).toBe(mediaPageId);
    expect(pngUsage.body.usage[0].title).toBe(`Page média ${runId}`);
    expect(pngUsage.body.usage[0].status).toBe("published");

    const largeUsage = await api("GET", `/api/admin/media/${largeMediaId}/usage`, {
      cookie: admin.cookie,
    });
    expect(largeUsage.body.usage).toHaveLength(1);

    const usedSearch = await api("GET", `/api/admin/media?q=${encodeURIComponent(renamedName)}`, {
      cookie: admin.cookie,
    });
    expect(usedSearch.body.media.find((item: any) => item.id === pngMediaId).usageCount).toBe(1);

    // Média référencé dans une page publique : servi aux visiteurs, refusé sinon.
    const publicMedia = await binaryGet(`/api/media/${pngMediaId}`);
    expect(publicMedia.status).toBe(200);
    expect(publicMedia.headers.get("Content-Type")).toBe("image/png");
    expect(publicMedia.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(publicMedia.bytes).toEqual(pngBytes);

    const unusedByMember = await binaryGet(`/api/media/${smallMediaId}`, memberB.cookie);
    expect(unusedByMember.status).toBe(404);
    const unusedByAdmin = await binaryGet(`/api/media/${smallMediaId}`, admin.cookie);
    expect(unusedByAdmin.status).toBe(200);
    expect(unusedByAdmin.headers.get("Content-Type")).toBe("image/jpeg");

    // Suppression d'un média utilisé refusée.
    const deleteUsed = await api("DELETE", `/api/admin/media/${pngMediaId}`, {
      cookie: admin.cookie,
    });
    expect(deleteUsed.status).toBe(409);
    expect(deleteUsed.body.error).toBe("media_in_use");

    // Retirer l'image de la page libère le média, puis suppression possible.
    const updatePage = await api("PATCH", `/api/admin/pages/${mediaPageId}`, {
      cookie: admin.cookie,
      body: { contentMd: `# Média\n\n![Grand](/api/media/${largeMediaId})` },
    });
    expect(updatePage.status).toBe(200);
    const pngUsageAfter = await api("GET", `/api/admin/media/${pngMediaId}/usage`, {
      cookie: admin.cookie,
    });
    expect(pngUsageAfter.body.usage).toHaveLength(0);
    const unusedAfter = await api("GET", "/api/admin/media?unused=1", { cookie: admin.cookie });
    expect(unusedAfter.body.media.map((item: any) => item.id)).toContain(pngMediaId);

    const deletePng = await api("DELETE", `/api/admin/media/${pngMediaId}`, {
      cookie: admin.cookie,
    });
    expect(deletePng.status).toBe(200);
    expect(storageStore.has(`media/${pngStorageKey}`)).toBe(false);
    expect(
      storageLog.some(
        (entry) => entry.method === "DELETE" && entry.bucket === "media" && entry.key === pngStorageKey,
      ),
    ).toBe(true);
    const pngGone = await binaryGet(`/api/media/${pngMediaId}`);
    expect(pngGone.status).toBe(404);
    const searchAfterDelete = await api(
      "GET",
      `/api/admin/media?q=${encodeURIComponent(renamedName)}`,
      { cookie: admin.cookie },
    );
    expect(searchAfterDelete.body.media.some((item: any) => item.id === pngMediaId)).toBe(false);

    // Remplacement : même identifiant et même URL, nouvelle clé stockage, ancienne supprimée.
    const oldSmallKey = smallMedia.storageKey as string;
    const smallWidth2 = 80 + ((Number.parseInt(runId, 36) % 13) + 1);
    const smallHeight2 = 60 + ((Number.parseInt(runId.slice(-2), 36) % 9) + 1);
    const replacedJpeg = await createBenchmarkJpeg(smallWidth2, smallHeight2);
    const replace = await api("POST", `/api/admin/media/${smallMediaId}/replace`, {
      cookie: admin.cookie,
      body: uploadFile(replacedJpeg, "photo-remplacee.jpg", "image/jpeg"),
    });
    expect(replace.status).toBe(200);
    const replacedMedia = replace.body.media;
    expect(replacedMedia.id).toBe(smallMediaId);
    expect(replacedMedia.url).toBe(`/api/media/${smallMediaId}`);
    expect(replacedMedia.storageKey).not.toBe(oldSmallKey);
    expect(replacedMedia.width).toBe(smallWidth2);
    expect(replacedMedia.height).toBe(smallHeight2);
    expect(storageStore.has(`media/${oldSmallKey}`)).toBe(false);
    expect(
      storageLog.some(
        (entry) =>
          entry.method === "DELETE" && entry.bucket === "media" && entry.key === oldSmallKey,
      ),
    ).toBe(true);
    const replacedObject = await binaryGet(`/api/media/${smallMediaId}`, admin.cookie);
    expect(replacedObject.status).toBe(200);
    expect(replacedObject.bytes).toEqual(replacedJpeg);

    // Remplacer par un fichier déjà présent dans la médiathèque est refusé.
    const otherJpeg = await createBenchmarkJpeg(smallWidth2 + 5, smallHeight2 + 7);
    const otherUpload = await api("POST", "/api/admin/media", {
      cookie: admin.cookie,
      body: uploadFile(otherJpeg, "autre.jpg", "image/jpeg", { name: `Autre ${runId}` }),
    });
    expect(otherUpload.status).toBe(201);
    otherMediaId = otherUpload.body.media.id;
    createdMediaIds.push(otherMediaId);
    const duplicateReplace = await api("POST", `/api/admin/media/${smallMediaId}/replace`, {
      cookie: admin.cookie,
      body: uploadFile(otherJpeg, "autre.jpg", "image/jpeg"),
    });
    expect(duplicateReplace.status).toBe(409);
    expect(duplicateReplace.body.error).toBe("duplicate_media");
    expect(duplicateReplace.body.details.mediaId).toBe(otherMediaId);

    const deleteOther = await api("DELETE", `/api/admin/media/${otherMediaId}`, {
      cookie: admin.cookie,
    });
    expect(deleteOther.status).toBe(200);
    const deleteSmall = await api("DELETE", `/api/admin/media/${smallMediaId}`, {
      cookie: admin.cookie,
    });
    expect(deleteSmall.status).toBe(200);

    // Supprimer la page puis le média restant : les liens d'usage disparaissent.
    const deleteMediaPage = await api("DELETE", `/api/admin/pages/${mediaPageId}`, {
      cookie: admin.cookie,
    });
    expect(deleteMediaPage.status).toBe(200);
    const largeUsageAfter = await api("GET", `/api/admin/media/${largeMediaId}/usage`, {
      cookie: admin.cookie,
    });
    expect(largeUsageAfter.body.usage).toHaveLength(0);
    const deleteLarge = await api("DELETE", `/api/admin/media/${largeMediaId}`, {
      cookie: admin.cookie,
    });
    expect(deleteLarge.status).toBe(200);
    expect(storageStore.has(`media/${largeKeys.storage_key}`)).toBe(false);
    expect(storageStore.has(`media/${largeKeys.thumb_key}`)).toBe(false);
    const largeGone = await binaryGet(`/api/media/${largeMediaId}`, admin.cookie);
    expect(largeGone.status).toBe(404);
  }, 420_000);

  it("supprime un compte membre : anonymisation des commentaires, avatar, premium, audit, cookies", async () => {
    const reg = await registerUser("del", `Membre supprimé ${runId}`);
    expect(reg.status).toBe(201);
    deleteMember.id = reg.body.user.id;
    deleteMember.username = reg.body.user.username;
    deleteMember.displayName = reg.body.user.displayName;
    deleteMember.cookie = reg.cookie!;
    createdUserIds.push(deleteMember.id);

    // Avatar réel (stockage stubé).
    const avatarJpeg = await createBenchmarkJpeg(72, 54);
    const avatarUpload = await api("POST", "/api/me/avatar", {
      cookie: deleteMember.cookie,
      body: uploadFile(avatarJpeg, "avatar.jpg", "image/jpeg"),
    });
    expect(avatarUpload.status).toBe(200);
    expect(avatarUpload.body.avatarUrl).toContain("/storage/v1/object/public/avatars/");
    deleteMember.avatarKey = await withDb(testEnv, async (db) => {
      const result = await db.query<{ avatar_key: string | null }>(
        `SELECT avatar_key FROM infoboule.users WHERE id = $1`,
        [deleteMember.id],
      );
      return result.rows[0]!.avatar_key!;
    });
    expect(deleteMember.avatarKey).toBeTruthy();
    expect(storageStore.has(`avatars/${deleteMember.avatarKey}`)).toBe(true);

    // Code Premium activé par le compte qui sera supprimé.
    const premiumGen = await api("POST", "/api/admin/premium-codes", {
      cookie: admin.cookie,
      body: { durationDays: 60, count: 1 },
    });
    expect(premiumGen.status).toBe(201);
    const premiumCode = premiumGen.body.codes[0];
    createdPremiumCodeIds.push(premiumCode.id);
    deleteMember.premiumCodeId = premiumCode.id;
    const redeem = await api("POST", "/api/premium/redeem", {
      cookie: deleteMember.cookie,
      body: { code: premiumCode.code },
    });
    expect(redeem.status).toBe(200);
    expect(redeem.body.days).toBe(60);

    // Préférences, favori, historique et progression.
    await api("PATCH", "/api/me/preferences", {
      cookie: deleteMember.cookie,
      body: { reading: { fontSize: "sm" }, accentColor: "#2563eb" },
    });
    const fav = await api("POST", "/api/me/favorites", {
      cookie: deleteMember.cookie,
      body: { resourceType: "page", resourceId: publicPageId },
    });
    expect(fav.status).toBe(201);
    await api("GET", pagePublicPath, { cookie: deleteMember.cookie });
    await api("POST", "/api/me/progress/complete", {
      cookie: deleteMember.cookie,
      body: { resourceType: "page", resourceId: publicPageId, completed: true },
    });

    // Commentaire du membre supprimé + réponse conservée d'un autre membre.
    const rootDel = await api("POST", "/api/comments", {
      cookie: deleteMember.cookie,
      body: {
        targetType: "page",
        targetId: publicPageId,
        body: "Commentaire à supprimer",
      },
    });
    expect(rootDel.status).toBe(201);
    const rootDelId = rootDel.body.id as string;
    const replyPreserved = await api("POST", "/api/comments", {
      cookie: memberA.cookie,
      body: {
        targetType: "page",
        targetId: publicPageId,
        body: "Réponse conservée",
        parentId: rootDelId,
      },
    });
    expect(replyPreserved.status).toBe(201);
    replyPreservedId = replyPreserved.body.id;

    const beforeDeleteNotifications = await withDb(testEnv, async (db) => {
      const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM infoboule.notifications WHERE user_id = $1`,
        [deleteMember.id],
      );
      return result.rows[0]!.count;
    });
    expect(beforeDeleteNotifications).toBeGreaterThanOrEqual(1);

    // Confirmation incorrecte.
    const wrongConfirmation = await api("POST", "/api/auth/delete-account", {
      cookie: deleteMember.cookie,
      body: { password, confirmation: "supprimer" },
    });
    expect(wrongConfirmation.status).toBe(400);
    expect(wrongConfirmation.body.error).toBe("confirmation_mismatch");

    // Mauvais mot de passe.
    const wrongPassword = await api("POST", "/api/auth/delete-account", {
      cookie: deleteMember.cookie,
      body: { password: "MauvaisMotDePasse!2027", confirmation: "SUPPRIMER" },
    });
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.error).toBe("invalid_password");

    // Suppression effective.
    const deleted = await api("POST", "/api/auth/delete-account", {
      cookie: deleteMember.cookie,
      body: { password, confirmation: "SUPPRIMER" },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.ok).toBe(true);
    expect(clearCookies(deleted.setCookies, "ib_session")).toBe(true);
    expect(clearCookies(deleted.setCookies, "ib_2fa")).toBe(true);

    const meAfter = await api("GET", "/api/auth/me", { cookie: deleteMember.cookie });
    expect(meAfter.status).toBe(200);
    expect(meAfter.body.user).toBeNull();

    expect(storageStore.has(`avatars/${deleteMember.avatarKey}`)).toBe(false);
    expect(
      storageLog.some(
        (entry) =>
          entry.method === "DELETE" &&
          entry.bucket === "avatars" &&
          entry.key === deleteMember.avatarKey,
      ),
    ).toBe(true);

    await withDb(testEnv, async (db) => {
      const userRow = await db.query(`SELECT 1 FROM infoboule.users WHERE id = $1`, [
        deleteMember.id,
      ]);
      expect(userRow.rowCount).toBe(0);

      const comments = await db.query<{
        id: string;
        user_id: string | null;
        status: string;
        body: string;
        deleted_at: Date | null;
        deleted_by: string | null;
        parent_id: string | null;
      }>(
        `SELECT id, user_id, status, body, deleted_at, deleted_by, parent_id
           FROM infoboule.comments WHERE id = ANY($1::uuid[])`,
        [[rootDelId, replyPreservedId]],
      );
      const deletedComment = comments.rows.find((row) => row.id === rootDelId)!;
      expect(deletedComment.status).toBe("deleted");
      expect(deletedComment.user_id).toBeNull();
      expect(deletedComment.body).toBe("[Commentaire supprimé]");
      expect(deletedComment.deleted_at).not.toBeNull();
      expect(deletedComment.deleted_by).toBeNull();
      const preservedReply = comments.rows.find((row) => row.id === replyPreservedId)!;
      expect(preservedReply.status).toBe("visible");
      expect(preservedReply.user_id).toBe(memberA.id);
      expect(preservedReply.body).toBe("Réponse conservée");
      expect(preservedReply.parent_id).toBe(rootDelId);

      const cascadeTables = [
        "favorites",
        "reading_progress",
        "reading_history",
        "notifications",
        "user_preferences",
        "sessions",
      ];
      for (const table of cascadeTables) {
        const result = await db.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM infoboule.${table} WHERE user_id = $1`,
          [deleteMember.id],
        );
        expect(result.rows[0]!.count, table).toBe(0);
      }

      const code = await db.query<{
        status: string;
        activated_by: string | null;
        activated_at: Date | null;
        subscription_end_at: Date | null;
      }>(
        `SELECT status, activated_by, activated_at, subscription_end_at
           FROM infoboule.premium_codes WHERE id = $1`,
        [deleteMember.premiumCodeId],
      );
      expect(code.rows[0]!.status).toBe("redeemed");
      expect(code.rows[0]!.activated_by).toBeNull();
      expect(code.rows[0]!.activated_at).not.toBeNull();
      expect(code.rows[0]!.subscription_end_at).not.toBeNull();

      const audit = await db.query<{
        actor_user_id: string | null;
        metadata: { username?: string };
      }>(
        `SELECT actor_user_id, metadata FROM infoboule.audit_logs
          WHERE action = 'auth.account_deleted' AND target_id = $1`,
        [deleteMember.id],
      );
      expect(audit.rowCount).toBeGreaterThanOrEqual(1);
      expect(audit.rows[0]!.actor_user_id).toBeNull();
      expect(audit.rows[0]!.metadata.username).toBe(deleteMember.username);
    });

    // Les commentaires restent visibles dans le fil, anonymisés, réponses préservées.
    const thread = await api(
      "GET",
      `/api/comments?targetType=page&targetId=${publicPageId}`,
    );
    expect(thread.status).toBe(200);
    const threadRoot = thread.body.comments.find((item: any) => item.id === rootDelId);
    expect(threadRoot).toBeTruthy();
    expect(threadRoot.status).toBe("deleted");
    expect(threadRoot.author.deleted).toBe(true);
    expect(threadRoot.body).toBeNull();
    expect(threadRoot.replies).toHaveLength(1);
    expect(threadRoot.replies[0].id).toBe(replyPreservedId);
    expect(threadRoot.replies[0].body).toBe("Réponse conservée");
    expect(threadRoot.replies[0].author.username).toBe(memberA.username);
  }, 300_000);

  it("exige le code 2FA pour supprimer un compte administrateur et journalise la suppression", async () => {
    // Capture des lignes d'audit sans cible avant la suppression de l'admin.
    await withDb(testEnv, async (db) => {
      const rows = await db.query<{ id: string }>(
        `SELECT id::text AS id FROM infoboule.audit_logs
          WHERE actor_user_id = ANY($1::uuid[]) OR metadata->>'username' = ANY($2::text[])`,
        [
          createdUserIds,
          [memberA.username, memberB.username, admin.username, deleteMember.username].filter(Boolean),
        ],
      );
      createdAuditIds.push(...rows.rows.map((row) => row.id));
    });

    const missingCode = await api("POST", "/api/auth/delete-account", {
      cookie: admin.cookie,
      body: { password, confirmation: "SUPPRIMER" },
    });
    expect(missingCode.status).toBe(400);
    expect(missingCode.body.error).toBe("code_required");

    const step = Math.floor(Date.now() / 1000 / 30);
    const validCodes = new Set<string>();
    for (const delta of [-2, -1, 0, 1, 2]) {
      validCodes.add(await computeTotp(admin.totpSecret, step + delta));
    }
    let invalidCode = "000000";
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
      if (!validCodes.has(candidate)) {
        invalidCode = candidate;
        break;
      }
    }
    const badCode = await api("POST", "/api/auth/delete-account", {
      cookie: admin.cookie,
      body: { password, confirmation: "SUPPRIMER", code: invalidCode },
    });
    expect(badCode.status).toBe(401);
    expect(badCode.body.error).toBe("invalid_code");

    const freshCode = await computeTotp(admin.totpSecret, Math.floor(Date.now() / 1000 / 30));
    const deleted = await api("POST", "/api/auth/delete-account", {
      cookie: admin.cookie,
      body: { password, confirmation: "SUPPRIMER", code: freshCode },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.ok).toBe(true);
    expect(clearCookies(deleted.setCookies, "ib_session")).toBe(true);
    expect(clearCookies(deleted.setCookies, "ib_2fa")).toBe(true);

    const meAfter = await api("GET", "/api/auth/me", { cookie: admin.cookie });
    expect(meAfter.status).toBe(200);
    expect(meAfter.body.user).toBeNull();

    await withDb(testEnv, async (db) => {
      const userRow = await db.query(`SELECT 1 FROM infoboule.users WHERE id = $1`, [admin.id]);
      expect(userRow.rowCount).toBe(0);

      const audit = await db.query<{
        actor_user_id: string | null;
        metadata: { username?: string };
      }>(
        `SELECT actor_user_id, metadata FROM infoboule.audit_logs
          WHERE action = 'auth.account_deleted' AND target_id = $1`,
        [admin.id],
      );
      expect(audit.rowCount).toBeGreaterThanOrEqual(1);
      expect(audit.rows[0]!.actor_user_id).toBeNull();
      expect(audit.rows[0]!.metadata.username).toBe(admin.username);
    });
  }, 180_000);
});
