import type {
  AccessLevel,
  DashboardWidgetId,
  FavoriteType,
  NotificationType,
  PremiumLabel,
  ReadingCodeSize,
  ReadingFontSize,
  ReadingLineHeight,
  ReadingMeasure,
  ReadingSpacing,
  Role,
  SexValue,
} from "./constants";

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

export interface DocProgress {
  totalPages: number;
  completedPages: number;
  startedPages: number;
  percent: number;
  status: "not_started" | "in_progress" | "completed";
  resumeUrl: string | null;
  resumeTitle: string | null;
  completedPageIds: string[];
}

export interface DocumentationTree {
  documentation: DocumentationSummary & { techName: string; techSlug: string };
  chapters: ChapterSummary[];
  favoriteId: string | null;
  myProgress: DocProgress | null;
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
  favoriteId: string | null;
  completed: boolean;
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
  favoriteId: string | null;
  completed: boolean;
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
  username: string | null;
  displayName: string | null;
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
  scheduledAt: string | null;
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
  name: string;
  originalName: string | null;
  storageKey: string;
  mime: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  altText: string | null;
  caption: string | null;
  createdAt: string;
  updatedAt: string;
  uploadedByUsername: string | null;
  usageCount: number;
  url: string;
  thumbUrl: string | null;
  checksum: string | null;
}

export interface MediaUsageItem {
  type: "page" | "article";
  id: string;
  title: string;
  status: "draft" | "published";
  context: string;
  url: string;
}

export interface FavoriteItem {
  id: string;
  resourceType: FavoriteType;
  resourceId: string;
  folderId: string | null;
  createdAt: string;
  title: string;
  url: string;
  context: string;
  accessLevel: AccessLevel;
  accessible: boolean;
  available: boolean;
}

export interface FavoriteFolder {
  id: string;
  name: string;
  favoriteCount: number;
  createdAt: string;
}

export interface FavoritesPayload {
  favorites: FavoriteItem[];
  folders: FavoriteFolder[];
}

export interface HistoryItem {
  id: string;
  resourceType: FavoriteType;
  resourceId: string;
  title: string;
  url: string;
  context: string;
  accessLevel: AccessLevel;
  accessible: boolean;
  lastViewedAt: string;
  completed: boolean;
}

export interface HistoryPayload {
  items: HistoryItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  url: string;
  readAt: string | null;
  createdAt: string;
  actorDisplayName: string | null;
}

export interface NotificationsPayload {
  notifications: NotificationItem[];
  unreadCount: number;
  total: number;
  page: number;
  pageSize: number;
}

export interface ReadingSettings {
  fontSize: ReadingFontSize;
  lineHeight: ReadingLineHeight;
  spacing: ReadingSpacing;
  measure: ReadingMeasure;
  codeWrap: boolean;
  codeSize: ReadingCodeSize;
}

export interface DashboardWidgetPreference {
  id: DashboardWidgetId;
  visible: boolean;
}

export interface DashboardPreferences {
  widgets: DashboardWidgetPreference[];
}

export interface UserPreferences {
  reading: ReadingSettings;
  dashboard: DashboardPreferences;
  accentColor: string | null;
}

export interface DocProgressItem {
  documentationId: string;
  title: string;
  techName: string;
  techSlug: string;
  docSlug: string;
  totalPages: number;
  completedPages: number;
  startedPages: number;
  percent: number;
  status: "not_started" | "in_progress" | "completed";
  lastReadAt: string | null;
  resumeUrl: string | null;
}

export interface DashboardPayload {
  preferences: DashboardPreferences;
  resume: Array<{
    resourceType: "page" | "article";
    resourceId: string;
    title: string;
    url: string;
    context: string;
    progress: number | null;
    lastReadAt: string;
  }>;
  recentDocuments: DocProgressItem[];
  recentArticles: Array<{
    resourceType: "article";
    resourceId: string;
    title: string;
    url: string;
    context: string;
    lastViewedAt: string;
  }>;
  favorites: FavoriteItem[];
  favoriteTotal: number;
  progress: DocProgressItem[];
  activity: HistoryItem[];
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

// --- V3 : IDE rédactionnel ------------------------------------------------

export interface IdePageNode {
  id: string;
  chapterId: string;
  title: string;
  slug: string;
  accessLevel: AccessLevel;
  status: "draft" | "published";
  sortOrder: number;
  scheduledAt: string | null;
  updatedAt: string;
}

export interface IdeChapterNode {
  id: string;
  documentationId: string;
  title: string;
  slug: string;
  sortOrder: number;
  pages: IdePageNode[];
}

export interface IdeDocumentationNode {
  id: string;
  technologyId: string;
  title: string;
  slug: string;
  description: string | null;
  accessLevel: AccessLevel;
  status: "draft" | "published" | "archived";
  sortOrder: number;
  publishedAt: string | null;
  chapters: IdeChapterNode[];
}

export interface IdeTechnologyNode {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  documentations: IdeDocumentationNode[];
}

export interface IdeArticleNode {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  accessLevel: AccessLevel;
  status: "draft" | "published";
  publishedAt: string | null;
  scheduledAt: string | null;
  updatedAt: string;
  categoryIds: string[];
  tagIds: string[];
}

export interface IdeTreePayload {
  technologies: IdeTechnologyNode[];
  articles: IdeArticleNode[];
  mediaCount: number;
  mediaUnusedCount: number;
}

export interface AdminArticleDetail {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  contentMd: string;
  contentHtml: string;
  toc: TocItem[];
  accessLevel: AccessLevel;
  status: "draft" | "published";
  publishedAt: string | null;
  scheduledAt: string | null;
  updatedAt: string;
  categoryIds: string[];
  tagIds: string[];
}

export interface ContentRevision {
  id: string;
  resourceType: "page" | "article";
  resourceId: string;
  title: string;
  slug: string;
  excerpt: string | null;
  contentMd: string;
  accessLevel: AccessLevel;
  status: "draft" | "published";
  sortOrder: number;
  chapterId: string | null;
  categoryIds: string[];
  tagIds: string[];
  authorName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReorderPayload {
  type: "technology" | "documentation" | "chapter" | "page";
  parentId: string | null;
  ids: string[];
}
