import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CategoryItem, TagItem } from "@shared/types";
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { ErrorBox, Loading, SectionCard } from "../components/ui";

export function AdminTaxonomies() {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const categoriesQuery = useQuery({
    queryKey: ["admin-categories"],
    queryFn: () => apiGet<{ categories: CategoryItem[] }>("/admin/categories"),
  });
  const tagsQuery = useQuery({
    queryKey: ["admin-tags"],
    queryFn: () => apiGet<{ tags: TagItem[] }>("/admin/tags"),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-tags"] });
    void queryClient.invalidateQueries({ queryKey: ["categories"] });
    void queryClient.invalidateQueries({ queryKey: ["tags"] });
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Taxonomies</h1>
        <p className="lead">Catégories et tags utilisés pour classer les articles.</p>
      </header>

      <SectionCard title="Catégories" id="categories-title">
        <CategoryManager
          query={categoriesQuery}
          onChanged={refresh}
          notify={notify}
        />
      </SectionCard>

      <SectionCard title="Tags" id="tags-title">
        <TagManager query={tagsQuery} onChanged={refresh} notify={notify} />
      </SectionCard>
    </>
  );
}

type Notify = (message: string, kind?: "success" | "error" | "info") => void;

function CategoryManager({
  query,
  onChanged,
  notify,
}: {
  query: { isLoading: boolean; isError: boolean; error: unknown; data?: { categories: CategoryItem[] }; refetch: () => unknown };
  onChanged: () => void;
  notify: Notify;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await apiPost("/admin/categories", {
        name: name.trim(),
        slug: slug.trim() || undefined,
        description: description.trim() || null,
      });
      setName("");
      setSlug("");
      setDescription("");
      notify("Catégorie créée.", "success");
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const startEdit = (category: CategoryItem) => {
    setEditingId(category.id);
    setEditName(category.name);
    setEditSlug(category.slug);
    setEditDescription(category.description ?? "");
  };

  const saveEdit = async (id: string) => {
    try {
      await apiPatch(`/admin/categories/${id}`, {
        name: editName.trim(),
        slug: editSlug.trim(),
        description: editDescription.trim() || null,
      });
      setEditingId(null);
      notify("Catégorie mise à jour.", "success");
      onChanged();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const remove = async (category: CategoryItem) => {
    if (!window.confirm(`Supprimer la catégorie « ${category.name} » ?`)) return;
    try {
      await apiDelete(`/admin/categories/${category.id}`);
      notify("Catégorie supprimée.", "success");
      onChanged();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  return (
    <>
      <form className="form" onSubmit={create}>
        <div className="form-grid">
          <label className="field">
            <span>Nom</span>
            <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required />
          </label>
          <label className="field">
            <span>Slug (facultatif)</span>
            <input type="text" value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={100} />
          </label>
        </div>
        <label className="field">
          <span>Description (facultatif)</span>
          <input type="text" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="button button-primary button-sm">Ajouter la catégorie</button>
        </div>
      </form>

      <hr className="divider" />
      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && query.data.categories.length === 0 && <p className="muted">Aucune catégorie.</p>}
      {query.data && query.data.categories.length > 0 && (
        <ul className="term-list">
          {query.data.categories.map((category) => (
            <li key={category.id}>
              {editingId === category.id ? (
                <div className="inline-edit">
                  <input type="text" value={editName} onChange={(event) => setEditName(event.target.value)} aria-label="Nom" maxLength={60} />
                  <input type="text" value={editSlug} onChange={(event) => setEditSlug(event.target.value)} aria-label="Slug" maxLength={100} />
                  <input type="text" value={editDescription} onChange={(event) => setEditDescription(event.target.value)} aria-label="Description" maxLength={500} placeholder="Description" />
                  <div className="button-row">
                    <button type="button" className="button button-primary button-sm" onClick={() => void saveEdit(category.id)}>Enregistrer</button>
                    <button type="button" className="button button-ghost button-sm" onClick={() => setEditingId(null)}>Annuler</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="term-info">
                    <strong>{category.name}</strong> <code>{category.slug}</code>
                    <span className="muted small"> · {category.articleCount ?? 0} article(s)</span>
                    {category.description && <div className="small muted">{category.description}</div>}
                  </div>
                  <div className="button-row">
                    <button type="button" className="button button-ghost button-sm" onClick={() => startEdit(category)}>Modifier</button>
                    <button type="button" className="button button-danger button-sm" onClick={() => void remove(category)}>Supprimer</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function TagManager({
  query,
  onChanged,
  notify,
}: {
  query: { isLoading: boolean; isError: boolean; error: unknown; data?: { tags: TagItem[] }; refetch: () => unknown };
  onChanged: () => void;
  notify: Notify;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await apiPost("/admin/tags", { name: name.trim(), slug: slug.trim() || undefined });
      setName("");
      setSlug("");
      notify("Tag créé.", "success");
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const saveEdit = async (id: string) => {
    try {
      await apiPatch(`/admin/tags/${id}`, { name: editName.trim(), slug: editSlug.trim() });
      setEditingId(null);
      notify("Tag mis à jour.", "success");
      onChanged();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const remove = async (tag: TagItem) => {
    if (!window.confirm(`Supprimer le tag « ${tag.name} » ?`)) return;
    try {
      await apiDelete(`/admin/tags/${tag.id}`);
      notify("Tag supprimé.", "success");
      onChanged();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  return (
    <>
      <form className="form" onSubmit={create}>
        <div className="form-grid">
          <label className="field">
            <span>Nom</span>
            <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={40} required />
          </label>
          <label className="field">
            <span>Slug (facultatif)</span>
            <input type="text" value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={100} />
          </label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="button button-primary button-sm">Ajouter le tag</button>
        </div>
      </form>

      <hr className="divider" />
      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && query.data.tags.length === 0 && <p className="muted">Aucun tag.</p>}
      {query.data && query.data.tags.length > 0 && (
        <ul className="term-list">
          {query.data.tags.map((tag) => (
            <li key={tag.id}>
              {editingId === tag.id ? (
                <div className="inline-edit">
                  <input type="text" value={editName} onChange={(event) => setEditName(event.target.value)} aria-label="Nom" maxLength={40} />
                  <input type="text" value={editSlug} onChange={(event) => setEditSlug(event.target.value)} aria-label="Slug" maxLength={100} />
                  <div className="button-row">
                    <button type="button" className="button button-primary button-sm" onClick={() => void saveEdit(tag.id)}>Enregistrer</button>
                    <button type="button" className="button button-ghost button-sm" onClick={() => setEditingId(null)}>Annuler</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="term-info">
                    <strong>#{tag.name}</strong> <code>{tag.slug}</code>
                    <span className="muted small"> · {tag.articleCount ?? 0} article(s)</span>
                  </div>
                  <div className="button-row">
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      onClick={() => {
                        setEditingId(tag.id);
                        setEditName(tag.name);
                        setEditSlug(tag.slug);
                      }}
                    >
                      Modifier
                    </button>
                    <button type="button" className="button button-danger button-sm" onClick={() => void remove(tag)}>Supprimer</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
