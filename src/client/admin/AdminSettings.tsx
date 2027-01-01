import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { ErrorBox, Loading, SectionCard } from "../components/ui";

interface SiteSettings {
  siteTitle: string;
  siteDescription: string;
  registrationEnabled: boolean;
  commentsEnabled: boolean;
}

export function AdminSettings() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => apiGet<{ settings: SiteSettings }>("/admin/settings"),
  });

  const [siteTitle, setSiteTitle] = useState("");
  const [siteDescription, setSiteDescription] = useState("");
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const settings = query.data?.settings;
    if (!settings) return;
    setSiteTitle(settings.siteTitle);
    setSiteDescription(settings.siteDescription);
    setRegistrationEnabled(settings.registrationEnabled);
    setCommentsEnabled(settings.commentsEnabled);
  }, [query.data]);

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiPatch("/admin/settings", { siteTitle: siteTitle.trim(), siteDescription: siteDescription.trim(), registrationEnabled, commentsEnabled });
      notify("Paramètres enregistrés.", "success");
      queryClient.setQueryData<{ settings: SiteSettings }>(["admin-settings"], {
        settings: { siteTitle: siteTitle.trim(), siteDescription: siteDescription.trim(), registrationEnabled, commentsEnabled },
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Paramètres du site</h1>
      </header>
      <SectionCard title="Réglages généraux" id="settings-title">
        <form className="form" onSubmit={submit}>
          <label className="field">
            <span>Titre du site</span>
            <input type="text" value={siteTitle} onChange={(event) => setSiteTitle(event.target.value)} maxLength={100} required />
          </label>
          <label className="field">
            <span>Description du site</span>
            <textarea value={siteDescription} onChange={(event) => setSiteDescription(event.target.value)} maxLength={300} rows={3} required />
            <span className="hint">Utilisée dans les balises meta et le plan de site.</span>
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={registrationEnabled} onChange={(event) => setRegistrationEnabled(event.target.checked)} />
            Autoriser la création de nouveaux comptes
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={commentsEnabled} onChange={(event) => setCommentsEnabled(event.target.checked)} />
            Autoriser les commentaires sur les contenus publiés
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={saving}>
              {saving ? "Enregistrement…" : "Enregistrer les paramètres"}
            </button>
          </div>
        </form>
      </SectionCard>
    </>
  );
}
