import type { AccessLevel, PremiumLabel, Role, SexValue } from "./constants";

export interface SessionInfo {
  expiresAt: string;
  absoluteExpiresAt: string;
}

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  sex: SexValue;
  role: Role;
  premiumUntil: string | null;
  premiumLabel: PremiumLabel | null;
  profileVisibility: "public" | "private";
  bio: string | null;
  statusText: string | null;
  avatarUrl: string | null;
  totpEnabled: boolean;
  needs2faSetup: boolean;
  createdAt: string;
  recoveryCodesRemaining: number;
  session: SessionInfo;
}

export interface AuthMeResponse {
  user: SessionUser | null;
}

export interface LoginResponse {
  requires2fa?: boolean;
  user?: SessionUser;
}

export interface RegisterResponse {
  user: SessionUser;
  recoveryCodes: string[];
}

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export interface TechnologyItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder?: number;
  docCount?: number;
  pageCount?: number;
}

export interface DocumentationSummary {
  id: string;
  technologyId?: string;
  title: string;
  slug: string;
  description: string | null;
  accessLevel: AccessLevel;
  status?: "draft" | "published" | "archived";
  publishedAt: string | null;
  sortOrder?: number;
  pageCount?: number;
  chapterCount?: number;
  techName?: string;
  techSlug?: string;
}

export interface PageSummary {
  id: string;
  title: string;
  slug: string;
  accessLevel: AccessLevel;
  status?: string;
  sortOrder?: number;
  accessible?: boolean;
}

export interface ChapterSummary {
  id: string;
  title: string;
  slug: string;
  sortOrder: number;
  pages: PageSummary[];
}

export interface DocumentationTree {
  documentation: DocumentationSummary & { techName: string; techSlug: string };
  chapters: ChapterSummary[];
}

export interface Breadcrumb {
  tech: { name: string; slug: string };
  doc: { title: string; slug: string };
  chapter: { title: string; slug: string };
}

export interface PageLink {
  id: string;
  title: string;
  slug: string;
  chapterSlug: string;
  accessLevel: AccessLevel;
  accessible: boolean;
}

export interface PageDetail {
  id: string;
  title: string;
  slug: string;
  accessLevel: AccessLevel;
  contentHtml: string;
  toc: TocItem[];
  updatedAt: string;
  publishedAt: string | null;
  breadcrumb: Breadcrumb;
  prev: PageLink | null;
  next: PageLink | null;
}

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  articleCount?: number;
}

export interface TagItem {
  id: string;
  name: string;
  slug: string;
  articleCount?: number;
}

export interface ArticleSummary {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  accessLevel: AccessLevel;
  status?: "draft" | "published";
  publishedAt: string | null;
  updatedAt?: string;
  categories: CategoryItem[];
  tags: TagItem[];
}

export interface ArticleDetail {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  accessLevel: AccessLevel;
  contentHtml: string;
  toc: TocItem[];
  publishedAt: string | null;
  updatedAt: string;
  categories: CategoryItem[];
  tags: TagItem[];
}

export interface ResumeItem {
  resourceType: "page" | "article";
  resourceId: string;
  title: string;
  url: string;
  progress: number | null;
  lastReadAt: string;
}

export interface HomePayload {
  technologies: TechnologyItem[];
  recentDocumentations: DocumentationSummary[];
  recentArticles: ArticleSummary[];
  resume: ResumeItem[];
}

export interface SearchResult {
  type: "page" | "article" | "technology";
  title: string;
  url: string;
  snippet: string;
  accessLevel?: AccessLevel;
  context?: string | null;
}

export interface PublicProfile {
  username: string;
  displayName?: string;
  avatarUrl: string | null;
  private: boolean;
  bio?: string | null;
  statusText?: string | null;
  role?: Role;
  premiumLabel?: PremiumLabel | null;
  createdAt?: string;
}

export interface CommentAuthor {
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  profileUrl: string | null;
  anonymous: boolean;
  deleted?: boolean;
}

export interface CommentItem {
  id: string;
  parentId: string | null;
  body: string | null;
  status: "visible" | "hidden" | "deleted";
  isAnonymous: boolean;
  createdAt: string;
  editedAt: string | null;
  author: CommentAuthor;
  likeCount: number;
  liked: boolean;
  canEdit: boolean;
  canDelete: boolean;
  replies?: CommentItem[];
}

export interface PremiumCodeItem {
  id: string;
  hint: string;
  durationDays: 60 | 365;
  status: "unused" | "redeemed" | "revoked" | "expired";
  createdAt: string;
  activationDeadline: string;
  activatedAt: string | null;
  activatedByUsername: string | null;
  subscriptionEndAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface AdminUserItem {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  accountStatus: "active" | "suspended";
  premiumUntil: string | null;
  profileVisibility: "public" | "private";
  totpEnabled: boolean;
  createdAt: string;
  activeSessionId: string | null;
  sessionLastSeenAt: string | null;
  sessionExpiresAt: string | null;
}

export interface AdminStats {
  usersTotal: number;
  admins: number;
  premiumActive: number;
  suspended: number;
  pagesPublished: number;
  articlesPublished: number;
  commentsVisible: number;
  reportsOpen: number;
  codesUnused: number;
}

export interface AuditEntry {
  id: string;
  category: string;
  action: string;
  actorUserId: string | null;
  actorUsername: string | null;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminCommentItem {
  id: string;
  body: string;
  status: "visible" | "hidden" | "deleted";
  isAnonymous: boolean;
  createdAt: string;
  username: string;
  displayName: string;
  targetType: "page" | "article";
  targetTitle: string | null;
  reportsCount: number;
  likeCount: number;
}

export interface AdminReportItem {
  id: string;
  reason: "spam" | "abuse" | "off_topic" | "other";
  details: string | null;
  status: "open" | "resolved" | "dismissed";
  createdAt: string;
  resolutionNote: string | null;
  resolvedAt: string | null;
  commentId: string;
  commentBody: string;
  commentStatus: string;
  reporterUsername: string;
}

export interface AdminPageDetail {
  id: string;
  chapterId: string;
  chapterTitle: string;
  chapterSlug: string;
  documentationId: string;
  documentationTitle: string;
  docSlug: string;
  technologyId: string;
  technologyName: string;
  techSlug: string;
  title: string;
  slug: string;
  contentMd: string;
  contentHtml: string;
  toc: TocItem[];
  accessLevel: AccessLevel;
  status: "draft" | "published";
  sortOrder: number;
  publishedAt: string | null;
  updatedAt: string;
}

export interface AdminDocumentationDetail {
  documentation: DocumentationSummary & { technologyId: string };
  chapters: Array<{
    id: string;
    title: string;
    slug: string;
    sortOrder: number;
    pages: Array<PageSummary & { status: string; updatedAt: string }>;
  }>;
}

export interface AdminMediaItem {
  id: string;
  storageKey: string;
  mime: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  altText: string | null;
  caption: string | null;
  createdAt: string;
  uploadedByUsername: string | null;
  usageCount: number;
  url: string;
}

export interface ApiErrorShape {
  error: string;
  message?: string;
  details?: unknown;
}

export interface CommentTarget {
  targetType: "page" | "article";
  targetId: string;
}
