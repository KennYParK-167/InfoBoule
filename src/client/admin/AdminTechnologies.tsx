import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LEVELS, ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import type { TechnologyItem } from "@shared/types";
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { AccessBadge, EmptyState, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";

interface AdminDocumentationRow {
  id: string;
  technologyId: string;
  title: string;
  slug: string;
  description: string | null;
  accessLevel: AccessLevel;
  status: "draft" | "published" | "archived";
  publishedAt: string | null;
  sortOrder: number;
  techName: string;
  techSlug: string;
  chapterCount: number;
  pageCount: number;
  publishedPageCount: number;
}

export function AdminTechnologies() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useToast();

  const techQuery = useQuery({
    queryKey: ["admin-technologies"],
    queryFn: () => apiGet<{ technologies: TechnologyItem[] }>("/admin/technologies"),
  });
  const docQuery = useQuery({
    queryKey: ["admin-documentations"],
    queryFn: () => apiGet<{ documentations: AdminDocumentationRow[] }>("/admin/documentations"),
  });

  const [techName, setTechName] = useState("");
  const [techSlug, setTechSlug] = useState("");
  const [techDescription, setTechDescription] = useState("");
  const [techError, setTechError] = useState<string | null>(null);

  const [docTechId, setDocTechId] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [docSlug, setDocSlug] = useState("");
  const [docDescription, setDocDescription] = useState("");
  const [docAccess, setDocAccess] = useState<AccessLevel>("public");
  const [docError, setDocError] = useState<string | null>(null);

  const createTech = useMutation({
    mutationFn: () =>
      apiPost<{ id: string }>("/admin/technologies", {
        name: techName.trim(),
        slug: techSlug.trim() || undefined,
        description: techDescription.trim() || null,
      }),
    onSuccess: async () => {
      setTechName("");
      setTechSlug("");
      setTechDescription("");
      setTechError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-technologies"] }),
        queryClient.invalidateQueries({ queryKey: ["technologies"] }),
      ]);
      notify("Technologie créée.", "success");
    },
    onError: (err) => setTechError(errorMessage(err)),
  });

  const deleteTech = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/technologies/${id}`),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-technologies"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-documentations"] }),
        queryClient.invalidateQueries({ queryKey: ["technologies"] }),
      ]);
      notify("Technologie supprimée.", "success");
    },
    onError: (err) => notify(errorMessage(err), "error"),
  });

  const createDoc = useMutation({
    mutationFn: () =>
      apiPost<{ id: string }>("/admin/documentations", {
        technologyId: docTechId,
        title: docTitle.trim(),
        slug: docSlug.trim() || undefined,
        description: docDescription.trim() || null,
        accessLevel: docAccess,
      }),
    onSuccess: (data) => {
      notify("Documentation créée. Ajoutez vos chapitres et pages.", "success");
      navigate(`/admin/documentations/${data.id}`);
    },
    onError: (err) => setDocError(errorMessage(err)),
  });

  const deleteDoc = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/documentations/${id}`),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-documentations"] }),
        queryClient.invalidateQueries({ queryKey: ["technologies"] }),
      ]);
      notify("Documentation supprimée.", "success");
    },
    onError: (err) => notify(errorMessage(err), "error"),
  });

  const onTechSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTechError(null);
    createTech.mutate();
  };
  const onDocSubmit = (event: FormEvent) => {
    event.preventDefault();
    setDocError(null);
    if (!docTechId) {
      setDocError("Choisissez une technologie.");
      return;
    }
    createDoc.mutate();
  };

  const technologies = techQuery.data?.technologies ?? [];

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Technologies &amp; documentations</h1>
      </header>

      <SectionCard title="Nouvelle technologie" id="new-tech-title">
        <form className="form" onSubmit={onTechSubmit}>
          <div className="form-grid">
            <label className="field">
              <span>Nom</span>
              <input type="text" value={techName} onChange={(event) => setTechName(event.target.value)} maxLength={80} required />
            </label>
            <label className="field">
              <span>Slug (facultatif)</span>
              <input type="text" value={techSlug} onChange={(event) => setTechSlug(event.target.value)} maxLength={100} placeholder="généré depuis le nom" />
            </label>
          </div>
          <label className="field">
            <span>Description (facultatif)</span>
            <textarea value={techDescription} onChange={(event) => setTechDescription(event.target.value)} rows={2} maxLength={500} />
          </label>
          {techError && <p className="form-error" role="alert">{techError}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={createTech.isPending}>
              {createTech.isPending ? "Création en cours…" : "Créer la technologie"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Technologies existantes" id="tech-list-title">
        {techQuery.isLoading && <Loading />}
        {techQuery.isError && <ErrorBox error={techQuery.error} onRetry={() => void techQuery.refetch()} />}
        {techQuery.data && technologies.length === 0 && <EmptyState title="Aucune technologie." />}
        {technologies.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Nom</th><th>Slug</th><th>Description</th><th>Docs</th><th>Pages</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {technologies.map((tech) => (
                  <tr key={tech.id}>
                    <td>
                      <TechNameEditor
                        tech={tech}
                        onSaved={() => queryClient.invalidateQueries({ queryKey: ["admin-technologies"] })}
                      />
                    </td>
                    <td><code>{tech.slug}</code></td>
                    <td className="small">{tech.description ?? "—"}</td>
                    <td>{tech.docCount ?? 0}</td>
                    <td>{tech.pageCount ?? 0}</td>
                    <td>
                      <button
                        type="button"
                        className="button button-danger button-sm"
                        disabled={deleteTech.isPending}
                        onClick={() => {
                          if (window.confirm(`Supprimer la technologie « ${tech.name} » et toutes ses documentations ?`)) deleteTech.mutate(tech.id);
                        }}
                      >
                        {deleteTech.isPending && deleteTech.variables === tech.id ? "Suppression…" : "Supprimer"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Nouvelle documentation" id="new-doc-title">
        {technologies.length === 0 ? (
          <p className="muted">Créez d'abord une technologie.</p>
        ) : (
          <form className="form" onSubmit={onDocSubmit}>
            <div className="form-grid">
              <label className="field">
                <span>Technologie</span>
                <select value={docTechId} onChange={(event) => setDocTechId(event.target.value)} required>
                  <option value="">— Choisir —</option>
                  {technologies.map((tech) => (
                    <option key={tech.id} value={tech.id}>{tech.name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Titre</span>
                <input type="text" value={docTitle} onChange={(event) => setDocTitle(event.target.value)} maxLength={160} required />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>Slug (facultatif)</span>
                <input type="text" value={docSlug} onChange={(event) => setDocSlug(event.target.value)} maxLength={100} placeholder="généré depuis le titre" />
              </label>
              <label className="field">
                <span>Niveau d'accès par défaut</span>
                <select value={docAccess} onChange={(event) => setDocAccess(event.target.value as AccessLevel)}>
                  {ACCESS_LEVELS.map((level) => (
                    <option key={level} value={level}>{ACCESS_LABELS[level]}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Description (facultatif)</span>
              <textarea value={docDescription} onChange={(event) => setDocDescription(event.target.value)} rows={2} maxLength={1000} />
            </label>
            {docError && <p className="form-error" role="alert">{docError}</p>}
            <div className="form-actions">
              <button type="submit" className="button button-primary" disabled={createDoc.isPending}>
                {createDoc.isPending ? "Création en cours…" : "Créer la documentation"}
              </button>
            </div>
          </form>
        )}
      </SectionCard>

      <SectionCard title="Toutes les documentations" id="doc-list-title">
        {docQuery.isLoading && <Loading />}
        {docQuery.isError && <ErrorBox error={docQuery.error} onRetry={() => void docQuery.refetch()} />}
        {docQuery.data && docQuery.data.documentations.length === 0 && <EmptyState title="Aucune documentation." />}
        {docQuery.data && docQuery.data.documentations.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Titre</th><th>Technologie</th><th>Accès</th><th>Statut</th><th>Chapitres</th><th>Pages</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {docQuery.data.documentations.map((doc) => (
                  <tr key={doc.id}>
                    <td><Link to={`/admin/documentations/${doc.id}`}>{doc.title}</Link><div className="small muted"><code>{doc.slug}</code></div></td>
                    <td>{doc.techName}</td>
                    <td><AccessBadge level={doc.accessLevel} /></td>
                    <td><StatusBadge status={doc.status} /></td>
                    <td>{doc.chapterCount}</td>
                    <td>{doc.publishedPageCount}/{doc.pageCount} publiées</td>
                    <td>
                      <div className="button-row">
                        <Link to={`/admin/documentations/${doc.id}`} className="button button-sm">Structurer</Link>
                        <button
                          type="button"
                          className="button button-danger button-sm"
                          disabled={deleteDoc.isPending}
                          onClick={() => {
                            if (window.confirm(`Supprimer la documentation « ${doc.title} » et tout son contenu ?`)) deleteDoc.mutate(doc.id);
                          }}
                        >
                          {deleteDoc.isPending && deleteDoc.variables === doc.id ? "Suppression…" : "Supprimer"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  );
}

function TechNameEditor({ tech, onSaved }: { tech: TechnologyItem; onSaved: () => Promise<void> }) {
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(tech.name);
  const [description, setDescription] = useState(tech.description ?? "");
  const [error, setError] = useState<string | null>(null);

  if (!editing) {
    return (
      <div className="button-row">
        <strong>{tech.name}</strong>
        <button type="button" className="button button-ghost button-sm" onClick={() => setEditing(true)}>Modifier</button>
      </div>
    );
  }

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      await apiPatch(`/admin/technologies/${tech.id}`, { name: name.trim(), description: description.trim() || null });
      await onSaved();
      setEditing(false);
      notify("Technologie mise à jour.", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="inline-edit">
      <input type="text" value={name} onChange={(event) => setName(event.target.value)} aria-label="Nom de la technologie" maxLength={80} />
      <input type="text" value={description} onChange={(event) => setDescription(event.target.value)} aria-label="Description de la technologie" placeholder="Description" maxLength={500} />
      <div className="button-row">
        <button type="button" className="button button-primary button-sm" disabled={saving} onClick={() => void save()}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </button>
        <button type="button" className="button button-ghost button-sm" disabled={saving} onClick={() => setEditing(false)}>Annuler</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
