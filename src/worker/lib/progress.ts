import type { Client } from "pg";
import type { AccessLevel } from "../../shared/constants";
import type { DocProgress, DocProgressItem } from "../../shared/types";
import type { AuthUser } from "../types";
import { canAccess } from "./access";

interface DocPageProgressRow {
  id: string;
  title: string;
  slug: string;
  chapter_slug: string;
  access_level: AccessLevel;
  completed: boolean;
  viewed: boolean;
  last_read_at: Date | string | null;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Progression d'un utilisateur sur une documentation publiée :
 * seules les pages publiées et accessibles à l'utilisateur sont comptées.
 * Une page est « terminée » uniquement après validation explicite (completed_at).
 * La documentation est « terminée » si toutes ses pages accessibles le sont.
 */
export async function getDocProgress(
  client: Client,
  user: AuthUser,
  docId: string,
  techSlug: string,
  docSlug: string,
): Promise<DocProgress> {
  const { rows } = await client.query<DocPageProgressRow>(
    `SELECT p.id, p.title, p.slug::text AS slug, c.slug::text AS chapter_slug, p.access_level,
            (rp.completed_at IS NOT NULL) AS completed,
            (rp.user_id IS NOT NULL) AS viewed,
            rp.last_read_at
       FROM infoboule.pages p
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       LEFT JOIN infoboule.reading_progress rp
         ON rp.user_id = $2::uuid AND rp.resource_type = 'page' AND rp.resource_id = p.id
      WHERE c.documentation_id = $1::uuid AND p.status = 'published'
      ORDER BY c.sort_order, c.title, p.sort_order, p.title`,
    [docId, user.id],
  );

  const accessible = rows.filter((row) => canAccess(user, row.access_level));
  const completedPageIds: string[] = [];
  let completed = 0;
  let started = 0;
  let resume: { url: string; title: string; at: number } | null = null;

  for (const row of accessible) {
    if (row.completed) {
      completed += 1;
      completedPageIds.push(row.id);
    }
    if (row.viewed || row.completed) {
      started += 1;
      const at = row.last_read_at ? new Date(row.last_read_at).getTime() : 0;
      if (at > 0 && (!resume || at > resume.at)) {
        resume = {
          at,
          title: row.title,
          url: `/docs/${techSlug}/${docSlug}/${row.chapter_slug}/${row.slug}`,
        };
      }
    }
  }

  const total = accessible.length;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  const status: DocProgress["status"] =
    total > 0 && completed === total ? "completed" : started > 0 ? "in_progress" : "not_started";

  return {
    totalPages: total,
    completedPages: completed,
    startedPages: started,
    percent,
    status,
    resumeUrl: resume?.url ?? null,
    resumeTitle: resume?.title ?? null,
    completedPageIds,
  };
}

interface UserDocProgressRow {
  documentation_id: string;
  title: string;
  doc_slug: string;
  tech_name: string;
  tech_slug: string;
  page_id: string;
  page_title: string;
  page_slug: string;
  chapter_slug: string;
  access_level: AccessLevel;
  completed: boolean;
  viewed: boolean;
  last_read_at: Date | string | null;
}

/** Progression de l'utilisateur sur toutes les documentations commencées. */
export async function listUserDocProgress(client: Client, user: AuthUser): Promise<DocProgressItem[]> {
  const { rows } = await client.query<UserDocProgressRow>(
    `SELECT d.id AS documentation_id, d.title, d.slug::text AS doc_slug,
            t.name::text AS tech_name, t.slug::text AS tech_slug,
            p.id AS page_id, p.title AS page_title, p.slug::text AS page_slug,
            c.slug::text AS chapter_slug, p.access_level,
            (rp.completed_at IS NOT NULL) AS completed,
            (rp.user_id IS NOT NULL) AS viewed,
            rp.last_read_at
       FROM infoboule.documentations d
       JOIN infoboule.technologies t ON t.id = d.technology_id
       JOIN infoboule.chapters c ON c.documentation_id = d.id
       JOIN infoboule.pages p ON p.chapter_id = c.id AND p.status = 'published'
       LEFT JOIN infoboule.reading_progress rp
         ON rp.user_id = $1::uuid AND rp.resource_type = 'page' AND rp.resource_id = p.id
      WHERE d.status = 'published'
      ORDER BY d.id, c.sort_order, c.title, p.sort_order, p.title`,
    [user.id],
  );

  interface Accumulator {
    documentationId: string;
    title: string;
    techName: string;
    techSlug: string;
    docSlug: string;
    totalPages: number;
    completedPages: number;
    startedPages: number;
    lastReadAt: number;
    resumeUrl: string | null;
  }

  const docs = new Map<string, Accumulator>();
  for (const row of rows) {
    if (!canAccess(user, row.access_level)) continue;
    let doc = docs.get(row.documentation_id);
    if (!doc) {
      doc = {
        documentationId: row.documentation_id,
        title: row.title,
        techName: row.tech_name,
        techSlug: row.tech_slug,
        docSlug: row.doc_slug,
        totalPages: 0,
        completedPages: 0,
        startedPages: 0,
        lastReadAt: 0,
        resumeUrl: null,
      };
      docs.set(row.documentation_id, doc);
    }
    doc.totalPages += 1;
    if (row.completed) doc.completedPages += 1;
    if (row.viewed || row.completed) {
      doc.startedPages += 1;
      const at = row.last_read_at ? new Date(row.last_read_at).getTime() : 0;
      if (at > doc.lastReadAt) {
        doc.lastReadAt = at;
        doc.resumeUrl = `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`;
      }
    }
  }

  const items: DocProgressItem[] = [];
  for (const doc of docs.values()) {
    if (doc.startedPages === 0 && doc.completedPages === 0) continue;
    const percent = doc.totalPages > 0 ? Math.round((doc.completedPages / doc.totalPages) * 100) : 0;
    const status: DocProgressItem["status"] =
      doc.totalPages > 0 && doc.completedPages === doc.totalPages
        ? "completed"
        : "in_progress";
    items.push({
      documentationId: doc.documentationId,
      title: doc.title,
      techName: doc.techName,
      techSlug: doc.techSlug,
      docSlug: doc.docSlug,
      totalPages: doc.totalPages,
      completedPages: doc.completedPages,
      startedPages: doc.startedPages,
      percent,
      status,
      lastReadAt: doc.lastReadAt > 0 ? new Date(doc.lastReadAt).toISOString() : null,
      resumeUrl: doc.resumeUrl,
    });
  }
  items.sort((a, b) => (iso(b.lastReadAt) ?? "").localeCompare(iso(a.lastReadAt) ?? ""));
  return items;
}
