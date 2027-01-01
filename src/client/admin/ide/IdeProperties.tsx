import { useMemo } from "react";
import type { CategoryItem, IdeTreePayload, TagItem } from "@shared/types";
import { ACCESS_LEVELS, ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import { Link } from "react-router";
import { formatDateTime } from "../../lib/format";
import {
  chapterOptions,
  documentationOptions,
  formatDateTimeLocal,
  technologyOptions,
  type IdeChapterData,
  type IdeData,
  type IdeDocumentationData,
  type IdeTechnologyData,
  type IdeTab,
} from "./ideModel";

interface IdePropertiesProps {
  tab: IdeTab;
  tree: IdeTreePayload | undefined;
  categories: CategoryItem[] | undefined;
  tags: TagItem[] | undefined;
  categoriesLoading: boolean;
  onChange: (updater: (data: IdeData) => IdeData) => void;
  onSave: () => void;
  saving: boolean;
  dirty: boolean;
}

export function IdeProperties({
  tab,
  tree,
  categories,
  tags,
  categoriesLoading,
  onChange,
  onSave,
  saving,
  dirty,
}: IdePropertiesProps) {
  const data = tab.data;
  const chapterOpts = useMemo(() => (tree ? chapterOptions(tree) : []), [tree]);
  const documentationOpts = useMemo(() => (tree ? documentationOptions(tree) : []), [tree]);
  const technologyOpts = useMemo(() => (tree ? technologyOptions(tree) : []), [tree]);

  const patch = (values: Record<string, unknown>) => {
    onChange((current) => ({ ...current, ...values }) as IdeData);
  };

  return (
    <div className="ide-properties">
      <div className="ide-properties-section">
        <p className="ide-panel-subtitle">Métadonnées</p>
        {tab.kind === "technology" ? (
          <>
            <label className="field">
              <span>Nom</span>
              <input
                type="text"
                value={(data as IdeTechnologyData).name}
                onChange={(event) => patch({ name: event.target.value })}
                maxLength={80}
              />
            </label>
            <label className="field">
              <span>Slug</span>
              <input
                type="text"
                value={data.slug}
                onChange={(event) => patch({ slug: event.target.value })}
                maxLength={100}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
              />
            </label>
            <label className="field">
              <span>Description</span>
              <textarea
                rows={4}
                value={(data as IdeTechnologyData).description}
                onChange={(event) => patch({ description: event.target.value })}
                maxLength={500}
              />
            </label>
            <label className="field">
              <span>Ordre d'affichage</span>
              <input
                type="number"
                value={(data as IdeTechnologyData).sortOrder}
                onChange={(event) => patch({ sortOrder: Number(event.target.value) || 0 })}
              />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span>Titre</span>
              <input
                type="text"
                value={(data as { title: string }).title}
                onChange={(event) => patch({ title: event.target.value })}
                maxLength={160}
              />
            </label>
            <label className="field">
              <span>Slug</span>
              <input
                type="text"
                value={data.slug}
                onChange={(event) => patch({ slug: event.target.value })}
                maxLength={100}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
              />
            </label>
          </>
        )}
      </div>

      {tab.kind === "page" && (
        <>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Emplacement</p>
            <label className="field">
              <span>Chapitre</span>
              <select
                value={(data as { chapterId: string }).chapterId}
                onChange={(event) => patch({ chapterId: event.target.value })}
              >
                {chapterOpts.length > 0 ? (
                  chapterOpts.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))
                ) : (
                  <option value={(data as { chapterId: string }).chapterId}>Chapitre actuel</option>
                )}
              </select>
            </label>
            <label className="field">
              <span>Ordre d'affichage</span>
              <input
                type="number"
                value={(data as { sortOrder: number }).sortOrder}
                onChange={(event) => patch({ sortOrder: Number(event.target.value) || 0 })}
              />
            </label>
          </div>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Publication</p>
            <AccessStatusSchedule data={data as { accessLevel: AccessLevel; status: "draft" | "published"; scheduledAt: string }} onPatch={patch} />
          </div>
        </>
      )}

      {tab.kind === "article" && (
        <>
          <div className="ide-properties-section">
            <label className="field">
              <span>Extrait</span>
              <textarea
                rows={3}
                value={(data as { excerpt: string }).excerpt}
                onChange={(event) => patch({ excerpt: event.target.value })}
                maxLength={500}
                placeholder="Résumé affiché dans les listes et résultats de recherche"
              />
            </label>
          </div>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Publication</p>
            <AccessStatusSchedule data={data as { accessLevel: AccessLevel; status: "draft" | "published"; scheduledAt: string }} onPatch={patch} />
          </div>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Catégories</p>
            {categoriesLoading && <p className="small muted">Chargement…</p>}
            {categories && categories.length === 0 && <p className="small muted">Aucune catégorie.</p>}
            {categories && categories.length > 0 && (
              <div className="ide-checkbox-grid">
                {categories.map((category) => {
                  const selected = (data as { categoryIds: string[] }).categoryIds.includes(category.id);
                  return (
                    <label key={category.id} className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) => {
                          const current = (data as { categoryIds: string[] }).categoryIds;
                          const next = event.target.checked
                            ? [...current, category.id]
                            : current.filter((id) => id !== category.id);
                          patch({ categoryIds: next });
                        }}
                      />
                      {category.name}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Tags</p>
            {categoriesLoading && <p className="small muted">Chargement…</p>}
            {tags && tags.length === 0 && <p className="small muted">Aucun tag.</p>}
            {tags && tags.length > 0 && (
              <div className="ide-checkbox-grid">
                {tags.map((tag) => {
                  const selected = (data as { tagIds: string[] }).tagIds.includes(tag.id);
                  return (
                    <label key={tag.id} className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) => {
                          const current = (data as { tagIds: string[] }).tagIds;
                          const next = event.target.checked
                            ? [...current, tag.id]
                            : current.filter((id) => id !== tag.id);
                          patch({ tagIds: next });
                        }}
                      />
                      {tag.name}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {tab.kind === "chapter" && (
        <div className="ide-properties-section">
          <p className="ide-panel-subtitle">Emplacement</p>
          <label className="field">
            <span>Documentation</span>
            <select
              value={(data as IdeChapterData).documentationId}
              onChange={(event) => patch({ documentationId: event.target.value })}
            >
              {documentationOpts.length > 0 ? (
                documentationOpts.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))
              ) : (
                <option value={(data as IdeChapterData).documentationId}>Documentation actuelle</option>
              )}
            </select>
          </label>
          <label className="field">
            <span>Ordre d'affichage</span>
            <input
              type="number"
              value={(data as IdeChapterData).sortOrder}
              onChange={(event) => patch({ sortOrder: Number(event.target.value) || 0 })}
            />
          </label>
        </div>
      )}

      {tab.kind === "documentation" && (
        <>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Emplacement</p>
            <label className="field">
              <span>Technologie</span>
              <select
                value={(data as IdeDocumentationData).technologyId}
                onChange={(event) => patch({ technologyId: event.target.value })}
              >
                {technologyOpts.length > 0 ? (
                  technologyOpts.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))
                ) : (
                  <option value={(data as IdeDocumentationData).technologyId}>Technologie actuelle</option>
                )}
              </select>
            </label>
            <label className="field">
              <span>Description</span>
              <textarea
                rows={4}
                value={(data as IdeDocumentationData).description}
                onChange={(event) => patch({ description: event.target.value })}
                maxLength={1000}
              />
            </label>
            <label className="field">
              <span>Ordre d'affichage</span>
              <input
                type="number"
                value={(data as IdeDocumentationData).sortOrder}
                onChange={(event) => patch({ sortOrder: Number(event.target.value) || 0 })}
              />
            </label>
          </div>
          <div className="ide-properties-section">
            <p className="ide-panel-subtitle">Publication</p>
            <label className="field">
              <span>Niveau d'accès</span>
              <select
                value={(data as IdeDocumentationData).accessLevel}
                onChange={(event) => patch({ accessLevel: event.target.value as AccessLevel })}
              >
                {ACCESS_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {ACCESS_LABELS[level]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Statut</span>
              <select
                value={(data as IdeDocumentationData).status}
                onChange={(event) => patch({ status: event.target.value })}
              >
                <option value="draft">Brouillon</option>
                <option value="published">Publié</option>
                <option value="archived">Archivé</option>
              </select>
            </label>
          </div>
        </>
      )}

      <div className="ide-properties-section ide-properties-actions">
        <button
          type="button"
          className="button button-primary"
          disabled={saving}
          onClick={onSave}
          title="Ctrl/Cmd + S"
        >
          {saving ? "Enregistrement…" : dirty ? "Enregistrer les modifications" : "Enregistrer"}
        </button>
        <p className="small muted">
          {tab.saveState === "saved" && tab.savedAt
            ? `Dernier enregistrement : ${formatDateTime(new Date(tab.savedAt).toISOString())}`
            : dirty
              ? "Modifications non enregistrées."
              : "Aucune modification en attente."}
        </p>
        {tab.saveError && <p className="form-error">{tab.saveError}</p>}
      </div>

      <div className="ide-properties-section ide-properties-meta">
        <p className="small muted">
          Mis à jour : {formatDateTime((data as { updatedAt?: string }).updatedAt ?? new Date().toISOString())}
        </p>
        {(data as { publishedAt?: string | null }).publishedAt && (
          <p className="small muted">
            Publié : {formatDateTime((data as { publishedAt: string }).publishedAt)}
          </p>
        )}
        {tab.kind === "page" &&
          (data as { status: string; techSlug: string; docSlug: string; chapterSlug: string }).status === "published" &&
          (data as { techSlug: string }).techSlug && (
            <p className="small">
              <Link
                to={`/docs/${(data as { techSlug: string }).techSlug}/${(data as { docSlug: string }).docSlug}/${(data as { chapterSlug: string }).chapterSlug}/${data.slug}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Voir la page publiée
              </Link>
            </p>
          )}
        {tab.kind === "article" && (data as { status: string }).status === "published" && (
          <p className="small">
            <Link to={`/articles/${data.slug}`} target="_blank" rel="noopener noreferrer">
              Voir l'article publié
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

function AccessStatusSchedule({
  data,
  onPatch,
}: {
  data: { accessLevel: AccessLevel; status: "draft" | "published"; scheduledAt: string };
  onPatch: (values: Record<string, unknown>) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Niveau d'accès</span>
        <select
          value={data.accessLevel}
          onChange={(event) => onPatch({ accessLevel: event.target.value as AccessLevel })}
        >
          {ACCESS_LEVELS.map((level) => (
            <option key={level} value={level}>
              {ACCESS_LABELS[level]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Statut</span>
        <select
          value={data.status}
          onChange={(event) => onPatch({ status: event.target.value as "draft" | "published" })}
        >
          <option value="draft">Brouillon</option>
          <option value="published">Publié</option>
        </select>
      </label>
      {data.status === "draft" && (
        <label className="field">
          <span>Publication programmée (lorsque disponible)</span>
          <input
            type="datetime-local"
            value={formatDateTimeLocal(data.scheduledAt)}
            onChange={(event) => onPatch({ scheduledAt: event.target.value })}
          />
          <span className="hint">
            Le brouillon sera publié automatiquement à cette date par le planificateur du Worker
            (vérification toutes les 5 minutes, au déploiement du cron). Laissez vide pour une
            publication manuelle.
          </span>
        </label>
      )}
      {data.status === "published" && (
        <p className="small muted">La programmation est désactivée pour un contenu publié.</p>
      )}
    </>
  );
}
