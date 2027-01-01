import type { Client } from "pg";
import type { Env } from "../env";
import { withDb, withTransaction } from "../db/client";
import { audit } from "./audit";
import { notifyAllActiveMembers } from "./notifications";

interface DuePageRow {
  id: string;
  title: string;
  slug: string;
  chapter_id: string;
}

interface DueArticleRow {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
}

/**
 * Publie les pages et articles programmés dont l'échéance est atteinte.
 * Appelé par le cron Worker (toutes les 5 minutes) et testable directement.
 */
export async function publishDueContent(
  client: Client,
): Promise<{ pages: number; articles: number }> {
  let pageCount = 0;
  let articleCount = 0;
  await withTransaction(client, async () => {
    const duePages = await client.query<DuePageRow>(
      `WITH due AS (
         SELECT id FROM infoboule.pages
          WHERE status = 'draft' AND scheduled_at IS NOT NULL AND scheduled_at <= now()
          FOR UPDATE SKIP LOCKED
       )
       UPDATE infoboule.pages p
          SET status = 'published', published_at = now(), scheduled_at = NULL
         FROM due
        WHERE p.id = due.id
       RETURNING p.id, p.title, p.slug::text AS slug, p.chapter_id`,
    );
    pageCount = duePages.rowCount ?? 0;
    for (const page of duePages.rows) {
      const context = await client.query<{
        tech_slug: string;
        doc_id: string;
        doc_slug: string;
        doc_title: string;
        doc_status: string;
        chapter_slug: string;
        page_title: string;
        page_slug: string;
      }>(
        `SELECT t.slug::text AS tech_slug, d.id AS doc_id, d.slug::text AS doc_slug,
                d.title AS doc_title, d.status AS doc_status, c.slug::text AS chapter_slug,
                p.title AS page_title, p.slug::text AS page_slug
           FROM infoboule.pages p
           JOIN infoboule.chapters c ON c.id = p.chapter_id
           JOIN infoboule.documentations d ON d.id = c.documentation_id
           JOIN infoboule.technologies t ON t.id = d.technology_id
          WHERE p.id = $1`,
        [page.id],
      );
      const row = context.rows[0];
      if (!row) continue;
      if (row.doc_status === "published") {
        const url = `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`;
        try {
          await notifyAllActiveMembers(client, {
            type: "content_published",
            actorUserId: null,
            resourceType: "page",
            resourceId: page.id,
            url,
            title: `Nouvelle page : ${row.page_title}`,
            body: `Dans ${row.doc_title}`,
          });
        } catch (error) {
          console.error("scheduled_page_notification_failed", error);
        }
      }
      await audit(client, {
        category: "content",
        action: "content.scheduled_published",
        actorUserId: null,
        targetType: "page",
        targetId: page.id,
        metadata: { duration: "scheduled" },
      });
    }

    const dueArticles = await client.query<DueArticleRow>(
      `WITH due AS (
         SELECT id FROM infoboule.articles
          WHERE status = 'draft' AND scheduled_at IS NOT NULL AND scheduled_at <= now()
          FOR UPDATE SKIP LOCKED
       )
       UPDATE infoboule.articles a
          SET status = 'published', published_at = now(), scheduled_at = NULL
         FROM due
        WHERE a.id = due.id
       RETURNING a.id, a.title, a.slug::text AS slug, a.excerpt`,
    );
    articleCount = dueArticles.rowCount ?? 0;
    for (const article of dueArticles.rows) {
      try {
        await notifyAllActiveMembers(client, {
          type: "content_published",
          actorUserId: null,
          resourceType: "article",
          resourceId: article.id,
          url: `/articles/${article.slug}`,
          title: `Nouvel article : ${article.title}`,
          body: article.excerpt ? article.excerpt.slice(0, 180) : null,
        });
      } catch (error) {
        console.error("scheduled_article_notification_failed", error);
      }
      await audit(client, {
        category: "content",
        action: "content.scheduled_published",
        actorUserId: null,
        targetType: "article",
        targetId: article.id,
        metadata: { duration: "scheduled" },
      });
    }
  });
  return { pages: pageCount, articles: articleCount };
}

/** Point d'entrée du cron Worker pour la publication programmée. */
export async function runScheduledPublishing(env: Env): Promise<void> {
  await withDb(env, (db) => publishDueContent(db));
}
