import { useEffect, useState, type ChangeEvent } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  READING_CODE_SIZES,
  READING_FONT_SIZES,
  READING_LABELS,
  READING_LINE_HEIGHTS,
  READING_MEASURES,
  READING_SPACINGS,
  type FavoriteType,
} from "@shared/constants";
import type { ReadingSettings } from "@shared/types";
import { useAuth } from "../auth";
import { apiDelete, apiPost, errorMessage } from "../lib/api";
import { usePreferences } from "../lib/preferences";

export function FavoriteButton({
  resourceType,
  resourceId,
  favoriteId,
  onChange,
}: {
  resourceType: FavoriteType;
  resourceId: string;
  favoriteId: string | null;
  onChange?: (favoriteId: string | null) => void;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [currentId, setCurrentId] = useState<string | null>(favoriteId);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentId(favoriteId);
  }, [favoriteId]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["doc-tree"] });
  };

  const add = useMutation({
    mutationFn: () =>
      apiPost<{ favoriteId: string }>("/me/favorites", { resourceType, resourceId }),
    onSuccess: (response) => {
      setCurrentId(response.favoriteId);
      setError(null);
      onChange?.(response.favoriteId);
      invalidate();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/me/favorites/${id}`),
    onSuccess: () => {
      setCurrentId(null);
      setError(null);
      onChange?.(null);
      invalidate();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  if (!user) {
    return (
      <Link
        to="/connexion"
        className="favorite-button"
        title="Connectez-vous pour ajouter ce contenu à vos favoris"
      >
        <span aria-hidden="true">☆</span> Favori
      </Link>
    );
  }

  const active = Boolean(currentId);
  const pending = add.isPending || remove.isPending;

  return (
    <span className="favorite-control">
      <button
        type="button"
        className={`favorite-button${active ? " active" : ""}`}
        aria-pressed={active}
        disabled={pending}
        onClick={() => {
          if (currentId) remove.mutate(currentId);
          else add.mutate();
        }}
      >
        <span aria-hidden="true">{active ? "★" : "☆"}</span>{" "}
        {active ? "Dans mes favoris" : "Ajouter aux favoris"}
      </button>
      {error && (
        <span className="small form-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export function CompleteToggle({
  resourceType,
  resourceId,
  completed,
  onChange,
}: {
  resourceType: "page" | "article";
  resourceId: string;
  completed: boolean;
  onChange?: (completed: boolean) => void;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [done, setDone] = useState(completed);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDone(completed);
  }, [completed, resourceId]);

  const mutation = useMutation({
    mutationFn: (next: boolean) =>
      apiPost("/me/progress/complete", { resourceType, resourceId, completed: next }),
    onSuccess: (_response, next) => {
      setDone(next);
      setError(null);
      onChange?.(next);
      void queryClient.invalidateQueries({ queryKey: ["doc-tree"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  if (!user) return null;

  return (
    <span className="complete-control">
      <button
        type="button"
        className={`complete-button${done ? " active" : ""}`}
        aria-pressed={done}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate(!done)}
      >
        <span aria-hidden="true">{done ? "✓" : "○"}</span>{" "}
        {done ? "Terminé" : "Marquer comme terminé"}
      </button>
      {error && (
        <span className="small form-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export function ReadingTools() {
  const { user } = useAuth();
  const { preferences, savePreferences } = usePreferences();
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;

  const update = async (patch: Partial<ReadingSettings>) => {
    setError(null);
    try {
      await savePreferences({ reading: { ...preferences.reading, ...patch } });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const select = (
    label: string,
    value: string,
    options: readonly string[],
    labels: Record<string, string>,
    onChange: (value: string) => void,
  ) => (
    <label className="reading-tool-field">
      <span>{label}</span>
      <select value={value} onChange={(event: ChangeEvent<HTMLSelectElement>) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {labels[option] ?? option}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <details className="reading-tools">
      <summary className="button button-sm">Réglages de lecture</summary>
      <div className="reading-tools-panel">
        {select(
          "Taille du texte",
          preferences.reading.fontSize,
          READING_FONT_SIZES,
          READING_LABELS.fontSize,
          (value) => void update({ fontSize: value as ReadingSettings["fontSize"] }),
        )}
        {select(
          "Interlignage",
          preferences.reading.lineHeight,
          READING_LINE_HEIGHTS,
          READING_LABELS.lineHeight,
          (value) => void update({ lineHeight: value as ReadingSettings["lineHeight"] }),
        )}
        {select(
          "Espacement des paragraphes",
          preferences.reading.spacing,
          READING_SPACINGS,
          READING_LABELS.spacing,
          (value) => void update({ spacing: value as ReadingSettings["spacing"] }),
        )}
        {select(
          "Largeur de lecture",
          preferences.reading.measure,
          READING_MEASURES,
          READING_LABELS.measure,
          (value) => void update({ measure: value as ReadingSettings["measure"] }),
        )}
        {select(
          "Taille du code",
          preferences.reading.codeSize,
          READING_CODE_SIZES,
          READING_LABELS.codeSize,
          (value) => void update({ codeSize: value as ReadingSettings["codeSize"] }),
        )}
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={preferences.reading.codeWrap}
            onChange={(event) => void update({ codeWrap: event.target.checked })}
          />
          Retour à la ligne des blocs de code
        </label>
        <p className="small muted">
          Ces réglages sont enregistrés sur votre compte et s'appliquent à toutes vos lectures.
        </p>
        {error && (
          <p className="small form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
