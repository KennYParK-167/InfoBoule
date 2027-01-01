import { afterAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";
import type { Env } from "../../src/worker/env";
import { withDb } from "../../src/worker/db/client";
import { computeTotp } from "../../src/worker/lib/totp";
import { createBenchmarkJpeg } from "../../src/worker/lib/jpeg";
import { hashPassword } from "../../src/worker/lib/password";

const testEnv = env as unknown as Env;
const hasLocalHyperdrive = env.HYPERDRIVE.connectionString.includes("hyperdrive.local");

const runId = Math.random().toString(36).slice(2, 8);
const password = "MotDePasse!2027";
const startedAt = new Date();

const app = createApp();
const createdPremiumCodeIds: string[] = [];
const createdUserIds: string[] = [];

interface ApiResult<T = any> {
  status: number;
  body: T;
  cookie: string | null;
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
  options: { cookie?: string | null; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Origin: testEnv.APP_URL.replace(/\/$/, "") };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await app.request(
    path,
    {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    },
    testEnv,
  );
  let body: any = null;
  const text = await response.text();
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, cookie: extractSessionCookie(response) };
}

async function registerUser(suffix: string) {
  return api("POST", "/api/auth/register", {
    body: {
      username: `test${runId}${suffix}`,
      displayName: `Test ${runId} ${suffix}`,
      birthDate: "1990-05-15",
      sex: "unspecified",
      password,
    },
  });
}

describe.skipIf(!hasLocalHyperdrive)("V1 — parcours complets (base réelle)", () => {
  let userAId = "";
  let userACookie = "";
  let userAUsername = "";
  let adminId = "";
  let adminCookie = "";
  let adminUsername = "";
  let totpSecret = "";
  let pagePublicPath = "";
  let pageMemberPath = "";
  let pagePremiumPath = "";
  let publicPageId = "";
  let techId = "";
  let docId = "";
  let chapterId = "";
  let articleId = "";

  afterAll(async () => {
    try {
      await withDb(testEnv, async (db) => {
        if (createdUserIds.length > 0) {
          await db.query(
            `DELETE FROM infoboule.reading_progress WHERE user_id = ANY($1::uuid[])`,
            [createdUserIds],
          );
        }
        if (techId) await db.query(`DELETE FROM infoboule.technologies WHERE id = $1`, [techId]);
        if (articleId) await db.query(`DELETE FROM infoboule.articles WHERE id = $1`, [articleId]);
        await db.query(`DELETE FROM infoboule.categories WHERE slug LIKE $1`, [`test-${runId}%`]);
        await db.query(`DELETE FROM infoboule.tags WHERE slug LIKE $1`, [`test-${runId}%`]);
        if (createdPremiumCodeIds.length > 0) {
          await db.query(`DELETE FROM infoboule.premium_codes WHERE id = ANY($1::uuid[])`, [
            createdPremiumCodeIds,
          ]);
        }
        if (createdUserIds.length > 0) {
          await db.query(`DELETE FROM infoboule.users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
        }
        await db.query(`DELETE FROM infoboule.audit_logs WHERE created_at >= $1`, [startedAt]);
        await db.query(`DELETE FROM infoboule.auth_throttle WHERE updated_at >= $1`, [startedAt]);
      });
    } catch (error) {
      console.error("cleanup_failed", error);
    }
  });

  it("inscrit un membre, expose la session et refuse une seconde connexion simultanée", async () => {
    const reg = await registerUser("a");
    expect(reg.status).toBe(201);
    expect(reg.body.user.username).toBe(`test${runId}a`);
    expect(reg.body.user.role).toBe("member");
    expect(reg.body.recoveryCodes).toHaveLength(10);
    expect(reg.cookie).toBeTruthy();

    userAId = reg.body.user.id;
    createdUserIds.push(userAId);
    userACookie = reg.cookie!;
    userAUsername = reg.body.user.username;

    const me = await api("GET", "/api/auth/me", { cookie: userACookie });
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(userAId);

    // Nouvelle connexion refusée tant que la session active n'est pas fermée.
    const second = await api("POST", "/api/auth/login", {
      body: { identifier: userAUsername, password },
    });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("session_active");

    // Mauvais mot de passe
    const bad = await api("POST", "/api/auth/login", {
      body: { identifier: userAUsername, password: "MauvaisMotDePasse!2027" },
    });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe("invalid_credentials");

    // Déconnexion puis reconnexion
    const logout = await api("POST", "/api/auth/logout", { cookie: userACookie });
    expect(logout.status).toBe(200);
    const loggedOut = await api("GET", "/api/auth/me", { cookie: userACookie });
    expect(loggedOut.body.user).toBeNull();

    const login = await api("POST", "/api/auth/login", {
      body: { identifier: userAUsername, password },
    });
    expect(login.status).toBe(200);
    expect(login.body.user.id).toBe(userAId);
    userACookie = login.cookie!;
  }, 60_000);

  it("refuse une inscription de moins de 14 ans et les doublons", async () => {
    const young = await api("POST", "/api/auth/register", {
      body: {
        username: `test${runId}young`,
        displayName: `Test ${runId} Young`,
        birthDate: "2018-01-01",
        sex: "unspecified",
        password,
      },
    });
    expect(young.status).toBe(400);
    expect(young.body.error).toBe("age_requirement");

    const duplicate = await api("POST", "/api/auth/register", {
      body: {
        username: userAUsername.toUpperCase(),
        displayName: `Autre ${runId} Nom`,
        birthDate: "1990-05-15",
        sex: "unspecified",
        password,
      },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe("username_taken");
  }, 30_000);

  it("réinitialise le mot de passe avec un code de récupération à usage unique", async () => {
    const reg = await registerUser("b");
    expect(reg.status).toBe(201);
    createdUserIds.push(reg.body.user.id);
    const recoveryCode: string = reg.body.recoveryCodes[0];
    const username = reg.body.user.username;

    const reset = await api("POST", "/api/auth/recovery/reset", {
      body: { identifier: username, recoveryCode, newPassword: "NouveauMotDePasse!2027" },
    });
    expect(reset.status).toBe(200);

    // L'ancienne session a été révoquée.
    const oldSession = await api("GET", "/api/auth/me", { cookie: reg.cookie });
    expect(oldSession.body.user).toBeNull();

    // Le code ne peut pas servir deux fois.
    const reuse = await api("POST", "/api/auth/recovery/reset", {
      body: { identifier: username, recoveryCode, newPassword: "EncoreUnAutre!2027" },
    });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error).toBe("invalid_recovery");

    const login = await api("POST", "/api/auth/login", {
      body: { identifier: username, password: "NouveauMotDePasse!2027" },
    });
    expect(login.status).toBe(200);
    await api("POST", "/api/auth/logout", { cookie: login.cookie });
  }, 60_000);

  it("impose la 2FA à l'administrateur : setup, activation, connexion en deux étapes", async () => {
    const reg = await registerUser("adm");
    expect(reg.status).toBe(201);
    adminId = reg.body.user.id;
    createdUserIds.push(adminId);
    adminUsername = reg.body.user.username;
    adminCookie = reg.cookie!;
    await withDb(testEnv, (db) =>
      db.query(`UPDATE infoboule.users SET role = 'admin' WHERE id = $1`, [adminId]),
    );

    // Tant que la 2FA n'est pas activée, les routes admin sont bloquées.
    const blocked = await api("GET", "/api/admin/stats", { cookie: adminCookie });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toBe("two_factor_setup_required");

    const setup = await api("POST", "/api/auth/2fa/setup", {
      cookie: adminCookie,
      body: { password },
    });
    expect(setup.status).toBe(200);
    expect(setup.body.otpauthUri).toContain("otpauth://totp/");
    totpSecret = setup.body.secret;

    const counter = Math.floor(Date.now() / 1000 / 30);
    const code = await computeTotp(totpSecret, counter);
    const enable = await api("POST", "/api/auth/2fa/enable", {
      cookie: adminCookie,
      body: { code },
    });
    expect(enable.status).toBe(200);
    expect(enable.body.recoveryCodes).toHaveLength(10);
    expect(enable.body.user.totpEnabled).toBe(true);
    expect(enable.body.user.needs2faSetup).toBe(false);

    const stats = await api("GET", "/api/admin/stats", { cookie: adminCookie });
    expect(stats.status).toBe(200);
    expect(stats.body.stats.usersTotal).toBeGreaterThanOrEqual(2);

    // Déconnexion puis connexion en deux étapes.
    await api("POST", "/api/auth/logout", { cookie: adminCookie });
    const login = await api("POST", "/api/auth/login", {
      body: { identifier: adminUsername, password },
    });
    expect(login.status).toBe(200);
    expect(login.body.requires2fa).toBe(true);
    expect(login.cookie).toBeNull(); // pas de session tant que le code n'est pas vérifié

    // Le code 2FA est demandé via le cookie ib_2fa : on le récupère du navigateur simulé.
    const pendingResponse = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: testEnv.APP_URL },
        body: JSON.stringify({ identifier: adminUsername, password }),
      },
      testEnv,
    );
    const cookies = pendingResponse.headers.getSetCookie?.() ?? [];
    const pendingCookie = cookies.map((c) => c.split(";")[0]).find((c) => c?.startsWith("ib_2fa="));
    expect(pendingCookie).toBeTruthy();

    const badTotp = await api("POST", "/api/auth/login/totp", {
      cookie: pendingCookie,
      body: { code: "000000" },
    });
    expect([401, 429]).toContain(badTotp.status);

    const freshCode = await computeTotp(totpSecret, Math.floor(Date.now() / 1000 / 30));
    const totpLogin = await api("POST", "/api/auth/login/totp", {
      cookie: pendingCookie,
      body: { code: freshCode },
    });
    expect(totpLogin.status).toBe(200);
    expect(totpLogin.body.user.id).toBe(adminId);
    adminCookie = totpLogin.cookie!;
  }, 90_000);

  it("publie une documentation avec niveaux Public / Membre / Premium et applique les accès", async () => {
    // Préparer un techId existant ou en créer un via l'API admin.
    const tech = await api("POST", "/api/admin/technologies", {
      cookie: adminCookie,
      body: { name: `Test${runId}`, slug: `test-${runId}-tech`, description: "Technologie de test" },
    });
    expect(tech.status).toBe(201);
    techId = tech.body.id;

    const doc = await api("POST", "/api/admin/documentations", {
      cookie: adminCookie,
      body: {
        technologyId: techId,
        title: "Documentation de test",
        slug: `test-${runId}-doc`,
        description: "Doc de test",
        accessLevel: "public",
      },
    });
    expect(doc.status).toBe(201);
    docId = doc.body.id;
    const publishDoc = await api("PATCH", `/api/admin/documentations/${docId}`, {
      cookie: adminCookie,
      body: { status: "published" },
    });
    expect(publishDoc.status).toBe(200);

    const chapter = await api("POST", `/api/admin/documentations/${docId}/chapters`, {
      cookie: adminCookie,
      body: { title: "Chapitre 1", slug: "chapitre-1" },
    });
    expect(chapter.status).toBe(201);
    chapterId = chapter.body.id;

    const markdown = "# Introduction\n\nDu **contenu** public.\n\n## Détails\n\n```ts\nconst x = 1;\n```\n\n### Sous-section\n\n<script>alert('xss')</script>";
    const p1 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: adminCookie,
      body: {
        title: "Page publique",
        slug: "page-publique",
        contentMd: markdown,
        accessLevel: "public",
        status: "published",
      },
    });
    expect(p1.status).toBe(201);
    expect(p1.body.page.contentHtml).not.toContain("<script");
    expect(p1.body.page.toc.length).toBeGreaterThanOrEqual(2);
    publicPageId = p1.body.page.id;

    const p2 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: adminCookie,
      body: { title: "Page membre", slug: "page-membre", contentMd: "Réservé membres", accessLevel: "member", status: "published" },
    });
    expect(p2.status).toBe(201);
    const p3 = await api("POST", `/api/admin/chapters/${chapterId}/pages`, {
      cookie: adminCookie,
      body: { title: "Page premium", slug: "page-premium", contentMd: "Réservé premium", accessLevel: "premium", status: "published" },
    });
    expect(p3.status).toBe(201);

    pagePublicPath = `/api/docs/test-${runId}-tech/test-${runId}-doc/chapitre-1/page-publique`;
    pageMemberPath = `/api/docs/test-${runId}-tech/test-${runId}-doc/chapitre-1/page-membre`;
    pagePremiumPath = `/api/docs/test-${runId}-tech/test-${runId}-doc/chapitre-1/page-premium`;

    const publicPage = await api("GET", pagePublicPath);
    expect(publicPage.status).toBe(200);
    expect(publicPage.body.contentHtml).toContain("<strong>contenu</strong>");
    expect(publicPage.body.toc[0].text).toBe("Détails");
    expect(publicPage.body.next?.title).toBe("Page membre");

    const anonymousMember = await api("GET", pageMemberPath);
    expect(anonymousMember.status).toBe(401);
    expect(anonymousMember.body.error).toBe("auth_required");

    const memberPage = await api("GET", pageMemberPath, { cookie: userACookie });
    expect(memberPage.status).toBe(200);

    const memberPremium = await api("GET", pagePremiumPath, { cookie: userACookie });
    expect(memberPremium.status).toBe(403);
    expect(memberPremium.body.error).toBe("premium_required");

    // Arborescence
    const tree = await api("GET", `/api/docs/test-${runId}-tech/test-${runId}-doc`, { cookie: userACookie });
    expect(tree.status).toBe(200);
    expect(tree.body.chapters[0].pages).toHaveLength(3);
    expect(tree.body.chapters[0].pages[0].accessible).toBe(true);
    expect(tree.body.chapters[0].pages[1].accessible).toBe(true);
    expect(tree.body.chapters[0].pages[2].accessible).toBe(false);
  }, 90_000);

  it("génère, active et révoque des codes Premium (durée cumulable)", async () => {
    const gen = await api("POST", "/api/admin/premium-codes", {
      cookie: adminCookie,
      body: { durationDays: 60, count: 2 },
    });
    expect(gen.status).toBe(201);
    expect(gen.body.codes).toHaveLength(2);
    for (const code of gen.body.codes) createdPremiumCodeIds.push(code.id);
    const code60 = gen.body.codes[0].code as string;
    expect(code60).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);

    const redeem = await api("POST", "/api/premium/redeem", {
      cookie: userACookie,
      body: { code: code60 },
    });
    expect(redeem.status).toBe(200);
    expect(redeem.body.days).toBe(60);
    expect(redeem.body.premiumLabel).toBe("Premium (60J)");

    const premiumPage = await api("GET", pagePremiumPath, { cookie: userACookie });
    expect(premiumPage.status).toBe(200);

    // Réutilisation interdite.
    const reuse = await api("POST", "/api/premium/redeem", {
      cookie: userACookie,
      body: { code: code60 },
    });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error).toBe("code_already_used");

    // Révocation avant activation.
    const codeRevoked = gen.body.codes[1].code as string;
    const revoke = await api("POST", `/api/admin/premium-codes/${gen.body.codes[1].id}/revoke`, {
      cookie: adminCookie,
      body: { reason: "Test de révocation" },
    });
    expect(revoke.status).toBe(200);
    const redeemRevoked = await api("POST", "/api/premium/redeem", {
      cookie: userACookie,
      body: { code: codeRevoked },
    });
    expect(redeemRevoked.status).toBe(410);
    expect(redeemRevoked.body.error).toBe("code_revoked");

    // Liste admin
    const list = await api("GET", "/api/admin/premium-codes", { cookie: adminCookie });
    expect(list.status).toBe(200);
    expect(list.body.codes.length).toBeGreaterThanOrEqual(2);
  }, 90_000);

  it("gère articles, catégories, tags et recherche", async () => {
    const category = await api("POST", "/api/admin/categories", {
      cookie: adminCookie,
      body: { name: `Catégorie ${runId}`, slug: `test-${runId}-cat` },
    });
    expect(category.status).toBe(201);
    const tag = await api("POST", "/api/admin/tags", {
      cookie: adminCookie,
      body: { name: `tag${runId}`, slug: `test-${runId}-tag` },
    });
    expect(tag.status).toBe(201);

    const article = await api("POST", "/api/admin/articles", {
      cookie: adminCookie,
      body: {
        title: `Article de test ${runId}`,
        slug: `test-${runId}-article`,
        excerpt: "Un article de démonstration.",
        contentMd: "# Titre\n\nContenu de **test** avec le mot clé unique zébulonique.\n\n## Section\n\nTexte.",
        accessLevel: "public",
        status: "published",
        categoryIds: [category.body.id],
        tagIds: [tag.body.id],
      },
    });
    expect(article.status).toBe(201);
    articleId = article.body.article.id;
    expect(article.body.article.categoryIds).toEqual([category.body.id]);
    expect(article.body.article.tagIds).toEqual([tag.body.id]);

    const detail = await api("GET", `/api/articles/test-${runId}-article`);
    expect(detail.status).toBe(200);
    expect(detail.body.categories[0].slug).toBe(`test-${runId}-cat`);
    expect(detail.body.tags[0].slug).toBe(`test-${runId}-tag`);

    const filtered = await api("GET", `/api/articles?category=test-${runId}-cat`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.articles.some((a: any) => a.id === articleId)).toBe(true);

    const search = await api("GET", "/api/search?q=zébulonique");
    expect(search.status).toBe(200);
    expect(search.body.results.some((r: any) => r.url === `/articles/test-${runId}-article`)).toBe(true);

    // Aperçu Markdown admin
    const preview = await api("POST", "/api/admin/markdown/preview", {
      cookie: adminCookie,
      body: { markdown: "## Aperçu\n\n**gras**" },
    });
    expect(preview.status).toBe(200);
    expect(preview.body.html).toContain("<strong>gras</strong>");
  }, 90_000);

  it("gère commentaires (anonymat, réponses, likes, signalements, modération)", async () => {
    const root = await api("POST", "/api/comments", {
      cookie: userACookie,
      body: { targetType: "page", targetId: publicPageId, body: "Premier commentaire", isAnonymous: true },
    });
    expect(root.status).toBe(201);
    const rootId = root.body.id as string;

    const reply = await api("POST", "/api/comments", {
      cookie: userACookie,
      body: { targetType: "page", targetId: publicPageId, body: "Une réponse", parentId: rootId },
    });
    expect(reply.status).toBe(201);

    const nested = await api("POST", "/api/comments", {
      cookie: userACookie,
      body: { targetType: "page", targetId: publicPageId, body: "Réponse imbriquée", parentId: reply.body.id },
    });
    expect(nested.status).toBe(400);
    expect(nested.body.error).toBe("invalid_parent");

    // Vu par un anonyme : identité masquée.
    const anonymousView = await api("GET", `/api/comments?targetType=page&targetId=${publicPageId}`);
    expect(anonymousView.status).toBe(200);
    const rootItem = anonymousView.body.comments.find((c: any) => c.id === rootId);
    expect(rootItem.author.displayName).toBe("Anonyme");
    expect(rootItem.author.username).toBeNull();
    expect(rootItem.replies).toHaveLength(1);

    // Vu par un administrateur : identité réelle conservée.
    const adminView = await api("GET", `/api/comments?targetType=page&targetId=${publicPageId}`, {
      cookie: adminCookie,
    });
    const adminRoot = adminView.body.comments.find((c: any) => c.id === rootId);
    expect(adminRoot.author.username).toBe(userAUsername);

    const like = await api("POST", `/api/comments/${rootId}/like`, { cookie: userACookie });
    expect(like.status).toBe(200);
    expect(like.body.liked).toBe(true);
    expect(like.body.likeCount).toBe(1);

    const report = await api("POST", `/api/comments/${rootId}/report`, {
      cookie: userACookie,
      body: { reason: "spam", details: "Test" },
    });
    expect(report.status).toBe(201);
    const reportAgain = await api("POST", `/api/comments/${rootId}/report`, {
      cookie: userACookie,
      body: { reason: "spam" },
    });
    expect(reportAgain.status).toBe(409);

    const reports = await api("GET", "/api/admin/reports", { cookie: adminCookie });
    expect(reports.status).toBe(200);
    const reportItem = reports.body.reports.find((r: any) => r.commentId === rootId);
    expect(reportItem).toBeTruthy();

    const resolve = await api("PATCH", `/api/admin/reports/${reportItem.id}`, {
      cookie: adminCookie,
      body: { status: "resolved", note: "Traité" },
    });
    expect(resolve.status).toBe(200);

    const hide = await api("PATCH", `/api/admin/comments/${rootId}`, {
      cookie: adminCookie,
      body: { status: "hidden" },
    });
    expect(hide.status).toBe(200);
    const afterHide = await api("GET", `/api/comments?targetType=page&targetId=${publicPageId}`);
    expect(afterHide.body.comments.some((c: any) => c.id === rootId)).toBe(false);
  }, 90_000);

  it("gère profil, avatar (refus des faux JPEG) et administration des utilisateurs", async () => {
    const profile = await api("PATCH", "/api/me/profile", {
      cookie: userACookie,
      body: {
        displayName: `Profil ${runId} A`,
        bio: "Développeuse curieuse",
        statusText: "En train de lire",
        profileVisibility: "public",
      },
    });
    expect(profile.status).toBe(200);
    expect(profile.body.user.displayName).toBe(`Profil ${runId} A`);

    const publicProfile = await api("GET", `/api/users/${userAUsername}`);
    expect(publicProfile.status).toBe(200);
    expect(publicProfile.body.profile.bio).toBe("Développeuse curieuse");
    expect(publicProfile.body.profile.private).toBe(false);

    // PNG minimal renommé en .jpg : refusé (signature binaire).
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const pngForm = new FormData();
    pngForm.append("file", new File([pngBytes], "avatar.jpg", { type: "image/jpeg" }));
    const pngResponse = await app.request(
      "/api/me/avatar",
      { method: "POST", headers: { Origin: testEnv.APP_URL, Cookie: userACookie }, body: pngForm },
      testEnv,
    );
    const pngBody = (await pngResponse.json()) as { error?: string };
    expect(pngResponse.status).toBe(400);
    expect(pngBody.error).toBe("invalid_avatar_format");

    // Vrai JPEG mais > 1 Mo : refusé.
    const jpeg = await createBenchmarkJpeg(64, 48);
    const big = new Uint8Array(1024 * 1024 + 10);
    big.set(jpeg);
    const bigForm = new FormData();
    bigForm.append("file", new File([big], "big.jpg", { type: "image/jpeg" }));
    const bigResponse = await app.request(
      "/api/me/avatar",
      { method: "POST", headers: { Origin: testEnv.APP_URL, Cookie: userACookie }, body: bigForm },
      testEnv,
    );
    expect(bigResponse.status).toBe(413);

    const users = await api("GET", `/api/admin/users?q=${encodeURIComponent(`Profil ${runId}`)}`, {
      cookie: adminCookie,
    });
    expect(users.status).toBe(200);
    expect(users.body.users.some((u: any) => u.id === userAId)).toBe(true);

    const detail = await api("GET", `/api/admin/users/${userAId}`, { cookie: adminCookie });
    expect(detail.status).toBe(200);
    expect(detail.body.user.username).toBe(userAUsername);
    expect(detail.body.activeSession).toBeTruthy();

    // Révocation de session par l'admin : l'utilisateur est déconnecté.
    const revoke = await api("POST", `/api/admin/users/${userAId}/revoke-session`, {
      cookie: adminCookie,
    });
    expect(revoke.status).toBe(200);
    const afterRevoke = await api("GET", "/api/auth/me", { cookie: userACookie });
    expect(afterRevoke.body.user).toBeNull();

    // Réactiver une session pour la suite des tests.
    const login = await api("POST", "/api/auth/login", {
      body: { identifier: userAUsername, password },
    });
    expect(login.status).toBe(200);
    userACookie = login.cookie!;

    // L'admin ne peut pas se suspendre lui-même.
    const selfSuspend = await api("PATCH", `/api/admin/users/${adminId}`, {
      cookie: adminCookie,
      body: { accountStatus: "suspended" },
    });
    expect(selfSuspend.status).toBe(400);

    // Suspension d'un utilisateur : sa session est révoquée et la connexion refusée.
    const suspend = await api("PATCH", `/api/admin/users/${userAId}`, {
      cookie: adminCookie,
      body: { accountStatus: "suspended", reason: "Test" },
    });
    expect(suspend.status).toBe(200);
    const suspendedLogin = await api("POST", "/api/auth/login", {
      body: { identifier: userAUsername, password },
    });
    expect(suspendedLogin.status).toBe(403);
    const reactivate = await api("PATCH", `/api/admin/users/${userAId}`, {
      cookie: adminCookie,
      body: { accountStatus: "active" },
    });
    expect(reactivate.status).toBe(200);
  }, 120_000);

  it("journalise les actions sensibles dans l'audit et protège les réglages", async () => {
    const audit = await api("GET", "/api/admin/audit?category=auth", { cookie: adminCookie });
    expect(audit.status).toBe(200);
    expect(audit.body.total).toBeGreaterThan(0);
    expect(audit.body.entries.some((e: any) => e.action === "auth.register")).toBe(true);

    const settings = await api("PATCH", "/api/admin/settings", {
      cookie: adminCookie,
      body: { commentsEnabled: true },
    });
    expect(settings.status).toBe(200);
    expect(settings.body.settings.commentsEnabled).toBe(true);

    const home = await api("GET", "/api/home");
    expect(home.status).toBe(200);
    expect(home.body.technologies.some((t: any) => t.id === techId)).toBe(true);

    const docs = await api("GET", `/api/technologies`);
    expect(docs.status).toBe(200);

    const nonAdmin = await api("POST", "/api/auth/login", {
      body: { identifier: userAUsername, password },
    });
    // Suspension levée : la session a été révoquée par la suspension, la connexion doit réussir.
    expect(nonAdmin.status).toBe(200);

    const forbidden = await api("GET", "/api/admin/stats", { cookie: nonAdmin.cookie });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe("forbidden");

    const noAuth = await api("GET", "/api/admin/stats");
    expect(noAuth.status).toBe(401);

    // Profil privé masqué aux visiteurs anonymes.
    const privateUpdate = await api("PATCH", "/api/me/profile", {
      cookie: nonAdmin.cookie,
      body: { profileVisibility: "private" },
    });
    expect(privateUpdate.status).toBe(200);
    const hidden = await api("GET", `/api/users/${userAUsername}`);
    expect(hidden.status).toBe(200);
    expect(hidden.body.profile.private).toBe(true);
    expect(hidden.body.profile.bio).toBeUndefined();
  }, 60_000);
});
