import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { COMMENT_MAX_LENGTH } from "@shared/constants";
import type { CommentItem } from "@shared/types";
import { useAuth } from "../auth";
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from "../lib/api";
import { formatRelative } from "../lib/format";
import { useToast } from "../lib/toast";
import { Avatar, ErrorBox, Loading } from "./ui";

interface CommentsResponse {
  comments: CommentItem[];
  target: { title: string; urlPath: string };
  commentsEnabled: boolean;
}

export function Comments({
  targetType,
  targetId,
}: {
  targetType: "page" | "article";
  targetId: string;
}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["comments", targetType, targetId];

  const query = useQuery({
    queryKey,
    queryFn: () => apiGet<CommentsResponse>("/comments", { targetType, targetId }),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  if (query.isLoading) return <Loading label="Chargement des commentaires…" />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;

  const data = query.data!;
  const count = countComments(data.comments);

  return (
    <section className="comments" aria-labelledby="comments-title">
      <h2 id="comments-title" className="comments-title">
        Commentaires <span className="comments-count">{count}</span>
      </h2>

      {!data.commentsEnabled ? (
        <p className="muted">Les commentaires sont désactivés pour le moment.</p>
      ) : (
        <>
          {user ? (
            <CommentForm targetType={targetType} targetId={targetId} onDone={invalidate} />
          ) : (
            <p className="comments-login muted">
              <Link to="/connexion">Connectez-vous</Link> pour participer à la discussion.
            </p>
          )}

          {data.comments.length === 0 ? (
            <p className="muted comments-empty">Aucun commentaire pour l'instant.</p>
          ) : (
            <ul className="comment-list">
              {data.comments.map((comment) => (
                <CommentThread
                  key={comment.id}
                  comment={comment}
                  targetType={targetType}
                  targetId={targetId}
                  onChanged={invalidate}
                  notify={notify}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function countComments(items: CommentItem[]): number {
  let total = 0;
  for (const item of items) {
    if (item.status !== "deleted") total += 1;
    for (const reply of item.replies ?? []) {
      if (reply.status !== "deleted") total += 1;
    }
  }
  return total;
}

function CommentForm({
  targetType,
  targetId,
  parentId,
  onDone,
  onCancel,
}: {
  targetType: "page" | "article";
  targetId: string;
  parentId?: string;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { notify } = useToast();
  const [body, setBody] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      apiPost("/comments", {
        targetType,
        targetId,
        body: body.trim(),
        isAnonymous,
        parentId: parentId ?? null,
      }),
    onSuccess: () => {
      setBody("");
      setIsAnonymous(false);
      setError(null);
      onDone();
      notify("Commentaire publié.", "success");
      onCancel?.();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (body.trim().length === 0) {
      setError("Le commentaire ne peut pas être vide.");
      return;
    }
    mutation.mutate();
  };

  return (
    <form className="comment-form" onSubmit={submit}>
      <label htmlFor={`comment-${parentId ?? "root"}`} className="sr-only">
        {parentId ? "Votre réponse" : "Votre commentaire"}
      </label>
      <textarea
        id={`comment-${parentId ?? "root"}`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={COMMENT_MAX_LENGTH}
        rows={parentId ? 3 : 4}
        placeholder={parentId ? "Écrire une réponse…" : "Écrire un commentaire…"}
        required
      />
      <div className="comment-form-footer">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={isAnonymous}
            onChange={(event) => setIsAnonymous(event.target.checked)}
          />
          Commenter anonymement
        </label>
        <span className="muted comment-length">
          {body.length}/{COMMENT_MAX_LENGTH}
        </span>
        <div className="comment-form-actions">
          {onCancel && (
            <button type="button" className="button button-ghost button-sm" onClick={onCancel}>
              Annuler
            </button>
          )}
          <button type="submit" className="button button-primary button-sm" disabled={mutation.isPending}>
            {mutation.isPending ? "Envoi…" : parentId ? "Répondre" : "Publier"}
          </button>
        </div>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function CommentThread({
  comment,
  targetType,
  targetId,
  onChanged,
  notify,
}: {
  comment: CommentItem;
  targetType: "page" | "article";
  targetId: string;
  onChanged: () => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const [replying, setReplying] = useState(false);
  return (
    <li className="comment">
      <CommentBody comment={comment} onChanged={onChanged} notify={notify} onReply={() => setReplying((v) => !v)} />
      {replying && (
        <div className="comment-replies">
          <CommentForm
            targetType={targetType}
            targetId={targetId}
            parentId={comment.id}
            onDone={onChanged}
            onCancel={() => setReplying(false)}
          />
        </div>
      )}
      {comment.replies && comment.replies.length > 0 && (
        <ul className="comment-replies">
          {comment.replies.map((reply) => (
            <li key={reply.id} className="comment comment-reply">
              <CommentBody comment={reply} onChanged={onChanged} notify={notify} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function CommentBody({
  comment,
  onChanged,
  notify,
  onReply,
}: {
  comment: CommentItem;
  onChanged: () => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
  onReply?: () => void;
}) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body ?? "");
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("spam");
  const [reportDetails, setReportDetails] = useState("");

  const likeMutation = useMutation({
    mutationFn: () => apiPost<{ liked: boolean; likeCount: number }>(`/comments/${comment.id}/like`),
    onSuccess: onChanged,
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const editMutation = useMutation({
    mutationFn: () => apiPatch(`/comments/${comment.id}`, { body: draft.trim() }),
    onSuccess: () => {
      setEditing(false);
      onChanged();
      notify("Commentaire modifié.", "success");
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiDelete(`/comments/${comment.id}`),
    onSuccess: () => {
      onChanged();
      notify("Commentaire supprimé.", "success");
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const reportMutation = useMutation({
    mutationFn: () =>
      apiPost(`/comments/${comment.id}/report`, {
        reason: reportReason,
        details: reportDetails.trim() || null,
      }),
    onSuccess: () => {
      setReporting(false);
      setReportDetails("");
      notify("Signalement transmis à la modération.", "success");
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  if (comment.status === "deleted" || comment.author.deleted) {
    return (
      <div className="comment-content">
        <p className="comment-deleted muted">Ce commentaire a été supprimé.</p>
      </div>
    );
  }

  return (
    <article className="comment-content">
      <header className="comment-header">
        <Avatar url={comment.author.avatarUrl} name={comment.author.displayName} size={28} />
        <div className="comment-meta">
          {comment.author.profileUrl ? (
            <Link to={comment.author.profileUrl} className="comment-author">
              {comment.author.displayName}
            </Link>
          ) : (
            <span className="comment-author">{comment.author.displayName}</span>
          )}
          <span className="muted comment-date">
            {formatRelative(comment.createdAt)}
            {comment.editedAt ? " · modifié" : ""}
          </span>
        </div>
      </header>

      {editing ? (
        <form
          className="comment-edit"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) editMutation.mutate();
          }}
        >
          <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={COMMENT_MAX_LENGTH} />
          <div className="comment-form-actions">
            <button type="button" className="button button-ghost button-sm" onClick={() => setEditing(false)}>
              Annuler
            </button>
            <button type="submit" className="button button-primary button-sm" disabled={editMutation.isPending}>
              Enregistrer
            </button>
          </div>
        </form>
      ) : (
        <p className="comment-body">{comment.body}</p>
      )}

      {reporting && (
        <form
          className="report-form"
          onSubmit={(event) => {
            event.preventDefault();
            reportMutation.mutate();
          }}
        >
          <label className="field">
            <span>Motif du signalement</span>
            <select value={reportReason} onChange={(event) => setReportReason(event.target.value)}>
              <option value="spam">Spam</option>
              <option value="abuse">Abus / harcèlement</option>
              <option value="off_topic">Hors sujet</option>
              <option value="other">Autre</option>
            </select>
          </label>
          <label className="field">
            <span>Détails (facultatif)</span>
            <textarea
              value={reportDetails}
              onChange={(event) => setReportDetails(event.target.value)}
              rows={2}
              maxLength={1000}
            />
          </label>
          <div className="comment-form-actions">
            <button type="button" className="button button-ghost button-sm" onClick={() => setReporting(false)}>
              Annuler
            </button>
            <button type="submit" className="button button-danger button-sm" disabled={reportMutation.isPending}>
              Signaler
            </button>
          </div>
        </form>
      )}

      <div className="comment-actions">
        {user && comment.status === "visible" && (
          <button
            type="button"
            className={`link-button${comment.liked ? " active" : ""}`}
            onClick={() => likeMutation.mutate()}
            disabled={likeMutation.isPending}
            aria-pressed={comment.liked}
          >
            {comment.liked ? "♥" : "♡"} J'aime ({comment.likeCount})
          </button>
        )}
        {user && onReply && comment.status === "visible" && (
          <button type="button" className="link-button" onClick={onReply}>
            Répondre
          </button>
        )}
        {comment.canEdit && !editing && (
          <button type="button" className="link-button" onClick={() => setEditing(true)}>
            Modifier
          </button>
        )}
        {comment.canDelete && (
          <button
            type="button"
            className="link-button link-danger"
            onClick={() => {
              if (window.confirm("Supprimer ce commentaire ?")) deleteMutation.mutate();
            }}
            disabled={deleteMutation.isPending}
          >
            Supprimer
          </button>
        )}
        {user && comment.status === "visible" && !comment.canEdit && !reporting && (
          <button type="button" className="link-button" onClick={() => setReporting(true)}>
            Signaler
          </button>
        )}
      </div>
    </article>
  );
}
