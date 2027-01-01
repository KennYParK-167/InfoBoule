import { useEffect, type ReactNode } from "react";
import { ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import { errorMessage } from "../lib/api";

export function Loading({ label = "Chargement…" }: { label?: string }) {
  return (
    <div className="state-box" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="state-box state-error" role="alert">
      <p>{errorMessage(error)}</p>
      {onRetry && (
        <button type="button" className="button" onClick={onRetry}>
          Réessayer
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <p className="empty-title">{title}</p>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

const ACCESS_CLASS: Record<AccessLevel, string> = {
  public: "badge badge-public",
  member: "badge badge-member",
  premium: "badge badge-premium",
};

export function AccessBadge({ level }: { level: AccessLevel }) {
  return <span className={ACCESS_CLASS[level]}>{ACCESS_LABELS[level]}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string }> = {
    published: { label: "Publié", className: "badge badge-success" },
    draft: { label: "Brouillon", className: "badge badge-muted" },
    archived: { label: "Archivé", className: "badge badge-muted" },
    visible: { label: "Visible", className: "badge badge-success" },
    hidden: { label: "Masqué", className: "badge badge-warning" },
    deleted: { label: "Supprimé", className: "badge badge-danger" },
    active: { label: "Actif", className: "badge badge-success" },
    suspended: { label: "Suspendu", className: "badge badge-danger" },
    unused: { label: "Non utilisé", className: "badge badge-success" },
    redeemed: { label: "Utilisé", className: "badge badge-muted" },
    revoked: { label: "Révoqué", className: "badge badge-danger" },
    expired: { label: "Expiré", className: "badge badge-warning" },
    open: { label: "Ouvert", className: "badge badge-warning" },
    resolved: { label: "Résolu", className: "badge badge-success" },
    dismissed: { label: "Rejeté", className: "badge badge-muted" },
  };
  const entry = map[status] ?? { label: status, className: "badge badge-muted" };
  return <span className={entry.className}>{entry.label}</span>;
}

export function Modal({
  open,
  title,
  onClose,
  children,
  wide,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Fermer" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function RecoveryCodesBox({ codes }: { codes: string[] }) {
  return (
    <div className="recovery-box">
      <p className="recovery-warning">
        Conservez ces codes hors ligne, dans un endroit sûr. Ils ne seront plus jamais affichés et
        chacun ne peut être utilisé qu'une seule fois.
      </p>
      <ol className="recovery-codes">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SectionCard({
  title,
  actions,
  children,
  id,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="card" aria-labelledby={id}>
      <div className="card-header">
        <h2 id={id}>{title}</h2>
        {actions && <div className="card-actions">{actions}</div>}
      </div>
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Avatar({ url, name, size = 32 }: { url: string | null; name: string; size?: number }) {
  if (url) {
    return (
      <img
        className="avatar"
        src={url}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span className="avatar avatar-fallback" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
