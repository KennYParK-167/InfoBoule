import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  ACCENT_PRESETS,
  BIO_MAX_LENGTH,
  DELETE_ACCOUNT_CONFIRMATION,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  READING_CODE_SIZES,
  READING_FONT_SIZES,
  READING_LABELS,
  READING_LINE_HEIGHTS,
  READING_MEASURES,
  READING_SPACINGS,
  SEX_LABELS,
  SEX_VALUES,
  STATUS_TEXT_MAX_LENGTH,
  type SexValue,
} from "@shared/constants";
import { ACCENT_HEX_PATTERN, deriveAccent } from "@shared/accent";
import type { ReadingSettings, SessionUser } from "@shared/types";
import { useAuth } from "../auth";
import { apiDelete, apiPatch, apiPost, apiUpload, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { usePreferences } from "../lib/preferences";
import { useToast } from "../lib/toast";
import { Avatar, Loading, RecoveryCodesBox, SectionCard, StatusBadge } from "../components/ui";

export function AccountPage() {
  const { user, loading, setUser, logout } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/connexion" state={{ from: "/compte" }} replace />;

  return (
    <div className="page account-page">
      <header className="page-header">
        <p className="eyebrow">Mon espace</p>
        <div className="account-heading">
          <Avatar url={user.avatarUrl} name={user.displayName} size={56} />
          <div>
            <h1>{user.displayName}</h1>
            <p className="muted">
              @{user.username} · {user.role === "admin" ? "Administrateur" : "Membre"}
              {user.premiumUntil && new Date(user.premiumUntil).getTime() > Date.now() && (
                <>
                  {" "}
                  · <span className="badge badge-premium">{user.premiumLabel ?? "Premium"}</span>
                </>
              )}
            </p>
          </div>
        </div>
      </header>

      {user.needs2faSetup && (
        <div className="alert alert-warning" role="alert">
          <strong>Double authentification obligatoire.</strong> Votre compte administrateur doit
          activer la 2FA avant d'accéder aux fonctions d'administration. Configurez-la dans la section
          « Sécurité » ci-dessous.
        </div>
      )}

      <ProfileSection user={user} onUpdated={setUser} notify={notify} />
      <AvatarSection user={user} onUpdated={setUser} notify={notify} />
      <ReadingAppearanceSection notify={notify} />
      <SubscriptionSection user={user} />
      <PasswordSection onDone={() => {
        setUser(null);
        void navigate("/connexion", { replace: true });
      }} notify={notify} />
      <TwoFactorSection user={user} onUpdated={setUser} notify={notify} />
      <SessionSection onLogout={() => void logout().then(() => navigate("/"))} />
      <DeleteAccountSection
        user={user}
        onDeleted={() => {
          setUser(null);
          queryClient.clear();
          void navigate("/", { replace: true });
        }}
      />
    </div>
  );
}

type Notify = (message: string, kind?: "success" | "error" | "info") => void;

function ProfileSection({
  user,
  onUpdated,
  notify,
}: {
  user: SessionUser;
  onUpdated: (user: SessionUser) => void;
  notify: Notify;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [sex, setSex] = useState<SexValue>(user.sex);
  const [bio, setBio] = useState(user.bio ?? "");
  const [statusText, setStatusText] = useState(user.statusText ?? "");
  const [visibility, setVisibility] = useState<"public" | "private">(user.profileVisibility);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await apiPatch<{ user: SessionUser }>("/me/profile", {
        displayName: displayName.trim(),
        sex,
        bio: bio.trim() || null,
        statusText: statusText.trim() || null,
        profileVisibility: visibility,
      });
      onUpdated(response.user);
      notify("Profil mis à jour.", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <SectionCard title="Profil" id="profile-title">
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <label className="field">
            <span>Nom affiché</span>
            <input
              type="text"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              minLength={DISPLAY_NAME_MIN_LENGTH}
              maxLength={DISPLAY_NAME_MAX_LENGTH}
              required
            />
            <span className="hint">Visible publiquement, unique (insensible à la casse) et différent du pseudonyme.</span>
          </label>
          <label className="field">
            <span>Sexe</span>
            <select value={sex} onChange={(event) => setSex(event.target.value as SexValue)}>
              {SEX_VALUES.map((value) => (
                <option key={value} value={value}>
                  {SEX_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Statut (facultatif)</span>
          <input
            type="text"
            value={statusText}
            onChange={(event) => setStatusText(event.target.value)}
            maxLength={STATUS_TEXT_MAX_LENGTH}
            placeholder="Ex. : En train de migrer une base…"
          />
        </label>
        <label className="field">
          <span>Bio (facultatif)</span>
          <textarea value={bio} onChange={(event) => setBio(event.target.value)} rows={4} maxLength={BIO_MAX_LENGTH} />
          <span className="hint">
            {bio.length}/{BIO_MAX_LENGTH}
          </span>
        </label>
        <fieldset className="field radio-fieldset">
          <legend>Visibilité du profil</legend>
          <label className="checkbox-label">
            <input
              type="radio"
              name="visibility"
              checked={visibility === "public"}
              onChange={() => setVisibility("public")}
            />
            Public — votre nom affiché, votre bio et votre statut sont visibles sur /@{user.username}.
          </label>
          <label className="checkbox-label">
            <input
              type="radio"
              name="visibility"
              checked={visibility === "private"}
              onChange={() => setVisibility("private")}
            />
            Privé — seuls vous et les administrateurs voyez ces informations.
          </label>
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={pending}>
            {pending ? "Enregistrement…" : "Enregistrer le profil"}
          </button>
          <Link to={`/@${encodeURIComponent(user.username)}`} className="button button-ghost">
            Voir mon profil public
          </Link>
        </div>
      </form>
    </SectionCard>
  );
}

function AvatarSection({
  user,
  onUpdated,
  notify,
}: {
  user: SessionUser;
  onUpdated: (user: SessionUser) => void;
  notify: Notify;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const onFileChange = (next: File | null) => {
    setError(null);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    if (!next) {
      setFile(null);
      return;
    }
    if (!/\.(jpe?g)$/i.test(next.name)) {
      setError("Seuls les fichiers .jpg / .jpeg sont acceptés.");
      setFile(null);
      return;
    }
    if (next.size > 1024 * 1024) {
      setError("L'image ne doit pas dépasser 1 Mo.");
      setFile(null);
      return;
    }
    setFile(next);
    setPreview(URL.createObjectURL(next));
  };

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("Choisissez une image JPG/JPEG.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await apiUpload<{ avatarUrl: string | null; user: SessionUser }>("/me/avatar", form);
      onUpdated(response.user);
      setFile(null);
      if (preview) URL.revokeObjectURL(preview);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      notify("Avatar mis à jour.", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Supprimer votre avatar ?")) return;
    setError(null);
    setPending(true);
    try {
      const response = await apiDelete<{ user: SessionUser }>("/me/avatar");
      onUpdated(response.user);
      notify("Avatar supprimé.", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <SectionCard title="Avatar" id="avatar-title">
      <p className="muted small">
        Format JPG/JPEG uniquement, 1 Mo maximum. Le contenu réel du fichier est vérifié : un fichier
        d'un autre format simplement renommé en .jpg est refusé. L'image est réencodée et stockée sous
        un nom sûr.
      </p>
      <form className="avatar-form" onSubmit={upload}>
        <div className="avatar-preview">
          {preview ? (
            <img src={preview} alt="Aperçu du nouvel avatar" className="avatar avatar-lg" />
          ) : (
            <Avatar url={user.avatarUrl} name={user.displayName} size={72} />
          )}
        </div>
        <div className="avatar-controls">
          <label className="field">
            <span>Choisir une image</span>
            <input
              ref={inputRef}
              type="file"
              accept=".jpg,.jpeg,image/jpeg"
              onChange={(event) => onFileChange(event.target.files?.[0] ?? null)}
            />
          </label>
          <div className="form-actions">
            <button type="submit" className="button button-primary button-sm" disabled={pending || !file}>
              {pending ? "Envoi…" : "Envoyer l'avatar"}
            </button>
            {user.avatarUrl && (
              <button type="button" className="button button-danger button-sm" onClick={() => void remove()} disabled={pending}>
                Supprimer l'avatar
              </button>
            )}
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </form>
    </SectionCard>
  );
}

function SubscriptionSection({ user }: { user: SessionUser }) {
  const active = Boolean(user.premiumUntil && new Date(user.premiumUntil).getTime() > Date.now());
  return (
    <SectionCard title="Abonnement" id="subscription-title">
      <p>
        Statut :{" "}
        {active ? (
          <>
            <span className="badge badge-premium">{user.premiumLabel ?? "Premium"}</span> actif jusqu'au{" "}
            <strong>{formatDateTime(user.premiumUntil)}</strong>
          </>
        ) : (
          <span className="badge badge-member">Membre</span>
        )}
      </p>
      <div className="form-actions">
        <Link to="/premium" className="button button-primary button-sm">
          Activer un code Premium
        </Link>
      </div>
    </SectionCard>
  );
}

function PasswordSection({ onDone, notify }: { onDone: () => void; notify: Notify }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (newPassword !== confirm) {
      setError("Les deux nouveaux mots de passe ne correspondent pas.");
      return;
    }
    setPending(true);
    try {
      await apiPost("/auth/password", { currentPassword, newPassword });
      notify("Mot de passe modifié. Reconnectez-vous avec le nouveau mot de passe.", "success");
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <SectionCard title="Mot de passe" id="password-title">
      <p className="muted small">
        La modification du mot de passe ferme toutes les sessions actives, y compris celle-ci.
      </p>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Mot de passe actuel</span>
          <input
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>Nouveau mot de passe</span>
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
          </label>
          <label className="field">
            <span>Confirmation</span>
            <input
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
          </label>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={pending}>
            {pending ? "Modification…" : "Modifier le mot de passe"}
          </button>
        </div>
      </form>
    </SectionCard>
  );
}

function TwoFactorSection({
  user,
  onUpdated,
  notify,
}: {
  user: SessionUser;
  onUpdated: (user: SessionUser) => void;
  notify: Notify;
}) {
  // --- Activation
  const [setupPassword, setSetupPassword] = useState("");
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [enableCode, setEnableCode] = useState("");
  const [enableError, setEnableError] = useState<string | null>(null);
  const [enablePending, setEnablePending] = useState(false);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);

  // --- Désactivation
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disableError, setDisableError] = useState<string | null>(null);

  // --- Régénération des codes
  const [regenPassword, setRegenPassword] = useState("");
  const [regenError, setRegenError] = useState<string | null>(null);
  const [regenCodes, setRegenCodes] = useState<string[] | null>(null);

  const startSetup = async (event: FormEvent) => {
    event.preventDefault();
    setEnableError(null);
    setSetupPassword("");
    try {
      const response = await apiPost<{ secret: string; otpauthUri: string }>("/auth/2fa/setup", {
        password: setupPassword,
      });
      setSetup(response);
    } catch (err) {
      setEnableError(errorMessage(err));
    }
  };

  const enable = async (event: FormEvent) => {
    event.preventDefault();
    setEnableError(null);
    setEnablePending(true);
    try {
      const response = await apiPost<{ user: SessionUser; recoveryCodes: string[] }>("/auth/2fa/enable", {
        code: enableCode.trim(),
      });
      onUpdated(response.user);
      setSetup(null);
      setEnableCode("");
      setNewCodes(response.recoveryCodes);
      notify("Double authentification activée.", "success");
    } catch (err) {
      setEnableError(errorMessage(err));
    } finally {
      setEnablePending(false);
    }
  };

  const disable = async (event: FormEvent) => {
    event.preventDefault();
    setDisableError(null);
    try {
      const response = await apiPost<{ user: SessionUser }>("/auth/2fa/disable", {
        password: disablePassword,
        code: disableCode.trim(),
      });
      onUpdated(response.user);
      setDisablePassword("");
      setDisableCode("");
      notify("Double authentification désactivée.", "success");
    } catch (err) {
      setDisableError(errorMessage(err));
    }
  };

  const regenerate = async (event: FormEvent) => {
    event.preventDefault();
    setRegenError(null);
    setRegenCodes(null);
    try {
      const response = await apiPost<{ recoveryCodes: string[]; user: SessionUser }>(
        "/auth/recovery-codes/regenerate",
        { password: regenPassword },
      );
      onUpdated(response.user);
      setRegenPassword("");
      setRegenCodes(response.recoveryCodes);
      notify("Nouveaux codes de récupération générés.", "success");
    } catch (err) {
      setRegenError(errorMessage(err));
    }
  };

  return (
    <SectionCard title="Double authentification (2FA) et codes de récupération" id="twofa-title">
      <p className="muted small">
        La 2FA ajoute un code à 6 chiffres (TOTP, compatible Google Authenticator, Authy, 1Password…)
        à la connexion. Obligatoire pour les administrateurs, facultative pour les membres.
      </p>

      {user.totpEnabled ? (
        <>
          <p>
            <StatusBadge status="active" /> 2FA activée · {user.recoveryCodesRemaining} code(s) de
            récupération restant(s).
          </p>
          {user.role === "admin" ? (
            <p className="small muted">
              En tant qu'administrateur, la 2FA ne peut pas être désactivée. Contactez un autre
              administrateur en cas de perte d'accès.
            </p>
          ) : (
            <details className="disclosure">
              <summary>Désactiver la 2FA</summary>
              <form className="form" onSubmit={disable}>
                <div className="form-grid">
                  <label className="field">
                    <span>Mot de passe</span>
                    <input
                      type="password"
                      value={disablePassword}
                      onChange={(event) => setDisablePassword(event.target.value)}
                      autoComplete="current-password"
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Code TOTP actuel</span>
                    <input
                      type="text"
                      value={disableCode}
                      onChange={(event) => setDisableCode(event.target.value)}
                      inputMode="numeric"
                      maxLength={6}
                      required
                    />
                  </label>
                </div>
                {disableError && <p className="form-error" role="alert">{disableError}</p>}
                <div className="form-actions">
                  <button type="submit" className="button button-danger button-sm">
                    Désactiver la 2FA
                  </button>
                </div>
              </form>
            </details>
          )}
        </>
      ) : setup ? (
        <div className="twofa-setup">
          <p>
            <strong>1.</strong> Ajoutez ce compte dans votre application d'authentification avec la clé
            suivante :
          </p>
          <p className="secret-box">
            <code>{setup.secret}</code>
          </p>
          <p className="small muted">
            Ou ouvrez directement le lien <code>otpauth://</code> :{" "}
            <a href={setup.otpauthUri}>ajouter dans l'application d'authentification</a>.
          </p>
          <form className="form" onSubmit={enable}>
            <label className="field">
              <span>2. Saisissez le code à 6 chiffres généré</span>
              <input
                type="text"
                value={enableCode}
                onChange={(event) => setEnableCode(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                className="code-input"
              />
            </label>
            {enableError && <p className="form-error" role="alert">{enableError}</p>}
            <div className="form-actions">
              <button type="submit" className="button button-primary" disabled={enablePending}>
                {enablePending ? "Vérification…" : "Activer la 2FA"}
              </button>
              <button type="button" className="button button-ghost" onClick={() => setSetup(null)}>
                Annuler
              </button>
            </div>
          </form>
        </div>
      ) : (
        <form className="form" onSubmit={startSetup}>
          <p>Pour configurer la 2FA, confirmez votre mot de passe :</p>
          <label className="field">
            <span>Mot de passe actuel</span>
            <input
              type="password"
              value={setupPassword}
              onChange={(event) => setSetupPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          {enableError && <p className="form-error" role="alert">{enableError}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary button-sm">
              Configurer la 2FA
            </button>
          </div>
        </form>
      )}

      {newCodes && (
        <div className="codes-result">
          <h3>Vos nouveaux codes de récupération</h3>
          <RecoveryCodesBox codes={newCodes} />
          <button type="button" className="button button-sm" onClick={() => setNewCodes(null)}>
            J'ai conservé ces codes
          </button>
        </div>
      )}

      <hr className="divider" />

      <details className="disclosure">
        <summary>Régénérer mes codes de récupération</summary>
        <form className="form" onSubmit={regenerate}>
          <p className="muted small">
            Génère 10 nouveaux codes et invalide définitivement tous les anciens codes.
          </p>
          <label className="field">
            <span>Mot de passe actuel</span>
            <input
              type="password"
              value={regenPassword}
              onChange={(event) => setRegenPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          {regenError && <p className="form-error" role="alert">{regenError}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-sm">
              Générer de nouveaux codes
            </button>
          </div>
        </form>
        {regenCodes && <RecoveryCodesBox codes={regenCodes} />}
      </details>
    </SectionCard>
  );
}

function SessionSection({ onLogout }: { onLogout: () => void }) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <SectionCard title="Session" id="session-title">
      <dl className="meta-list">
        <div>
          <dt>Session valable jusqu'au</dt>
          <dd>{formatDateTime(user.session.expiresAt)}</dd>
        </div>
        <div>
          <dt>Limite absolue</dt>
          <dd>{formatDateTime(user.session.absoluteExpiresAt)}</dd>
        </div>
        <div>
          <dt>Compte créé le</dt>
          <dd>{formatDateTime(user.createdAt)}</dd>
        </div>
      </dl>
      <p className="muted small">
        Une seule session active est autorisée par compte : vous connecter ailleurs ferme cette
        session.
      </p>
      <div className="form-actions">
        <button type="button" className="button button-danger button-sm" onClick={onLogout}>
          Se déconnecter
        </button>
        <a href="#delete-account-title" className="button button-danger button-sm">
          Supprimer mon compte
        </a>
      </div>
    </SectionCard>
  );
}

function ReadingAppearanceSection({ notify }: { notify: Notify }) {
  const { preferences, savePreferences } = usePreferences();
  const [draftColor, setDraftColor] = useState(preferences.accentColor ?? "#1d4ed8");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (preferences.accentColor) setDraftColor(preferences.accentColor);
  }, [preferences.accentColor]);

  const updateReading = async (patch: Partial<ReadingSettings>) => {
    try {
      await savePreferences({ reading: { ...preferences.reading, ...patch } });
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const applyAccent = async (color: string | null) => {
    setError(null);
    if (color !== null) {
      if (!ACCENT_HEX_PATTERN.test(color)) {
        setError("Format de couleur invalide : utilisez #RRGGBB.");
        return;
      }
      if (!deriveAccent(color)) {
        setError("Cette couleur ne garantit pas un contraste suffisant (WCAG AA) dans les deux thèmes.");
        return;
      }
    }
    try {
      await savePreferences({ accentColor: color === null ? null : color.toLowerCase() });
      notify(color === null ? "Couleur d'accent réinitialisée." : "Couleur d'accent enregistrée.", "success");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const derivedPreview = ACCENT_HEX_PATTERN.test(draftColor) ? deriveAccent(draftColor) : null;

  const selectField = (
    label: string,
    value: string,
    options: readonly string[],
    labels: Record<string, string>,
    onChange: (value: string) => void,
  ) => (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {labels[option] ?? option}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      <SectionCard title="Réglages de lecture" id="reading-title">
        <p className="muted small">
          Ces préférences sont appliquées à toutes les pages de documentation et à tous les articles
          lorsque vous êtes connecté.
        </p>
        <div className="form-grid">
          {selectField(
            "Taille du texte",
            preferences.reading.fontSize,
            READING_FONT_SIZES,
            READING_LABELS.fontSize,
            (value) => void updateReading({ fontSize: value as ReadingSettings["fontSize"] }),
          )}
          {selectField(
            "Interlignage",
            preferences.reading.lineHeight,
            READING_LINE_HEIGHTS,
            READING_LABELS.lineHeight,
            (value) => void updateReading({ lineHeight: value as ReadingSettings["lineHeight"] }),
          )}
          {selectField(
            "Espacement des paragraphes",
            preferences.reading.spacing,
            READING_SPACINGS,
            READING_LABELS.spacing,
            (value) => void updateReading({ spacing: value as ReadingSettings["spacing"] }),
          )}
          {selectField(
            "Largeur de lecture",
            preferences.reading.measure,
            READING_MEASURES,
            READING_LABELS.measure,
            (value) => void updateReading({ measure: value as ReadingSettings["measure"] }),
          )}
          {selectField(
            "Taille des blocs de code",
            preferences.reading.codeSize,
            READING_CODE_SIZES,
            READING_LABELS.codeSize,
            (value) => void updateReading({ codeSize: value as ReadingSettings["codeSize"] }),
          )}
          <label className="field checkbox-label">
            <input
              type="checkbox"
              checked={preferences.reading.codeWrap}
              onChange={(event) => void updateReading({ codeWrap: event.target.checked })}
            />
            Retour à la ligne des blocs de code
          </label>
        </div>
      </SectionCard>

      <SectionCard title="Couleur d'accent" id="accent-title">
        <p className="muted small">
          Personnalisez la couleur d'accent de l'interface. Les contrastes sont ajustés pour rester
          lisibles (WCAG AA, ratio ≥ 4,5:1) en thème clair comme en thème sombre, sans modifier
          l'identité visuelle du site.
        </p>
        <div className="accent-presets" role="group" aria-label="Couleurs prédéfinies">
          {ACCENT_PRESETS.map((preset) => {
            const active = (preferences.accentColor ?? "").toLowerCase() === preset.value.toLowerCase();
            return (
              <button
                key={preset.value}
                type="button"
                className={`accent-preset${active ? " active" : ""}`}
                onClick={() => {
                  setDraftColor(preset.value);
                  void applyAccent(preset.value);
                }}
              >
                <span className="accent-swatch" style={{ background: preset.value }} aria-hidden="true" />
                {preset.name}
              </button>
            );
          })}
        </div>
        <div className="form-grid">
          <label className="field">
            <span>Couleur personnalisée</span>
            <div className="accent-custom-row">
              <input
                type="color"
                value={ACCENT_HEX_PATTERN.test(draftColor) ? draftColor : "#1d4ed8"}
                onChange={(event) => setDraftColor(event.target.value)}
                aria-label="Sélecteur de couleur"
              />
              <input
                type="text"
                value={draftColor}
                onChange={(event) => setDraftColor(event.target.value.trim())}
                maxLength={7}
                pattern="^#[0-9a-fA-F]{6}$"
                aria-label="Code hexadécimal de la couleur"
              />
              <button
                type="button"
                className="button button-primary button-sm"
                onClick={() => void applyAccent(draftColor)}
              >
                Appliquer
              </button>
              <button
                type="button"
                className="button button-ghost button-sm"
                onClick={() => {
                  setDraftColor("#1d4ed8");
                  void applyAccent(null);
                }}
                disabled={!preferences.accentColor}
              >
                Réinitialiser
              </button>
            </div>
          </label>
        </div>
        {derivedPreview && (
          <div className="accent-preview">
            <span className="small muted">Aperçu :</span>
            <span
              className="accent-preview-chip"
              style={{
                background: derivedPreview.light.accent,
                color: derivedPreview.light.fg,
              }}
            >
              Bouton (thème clair)
            </span>
            <span
              className="accent-preview-chip"
              style={{
                background: derivedPreview.dark.accent,
                color: derivedPreview.dark.fg,
              }}
            >
              Bouton (thème sombre)
            </span>
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </SectionCard>
    </>
  );
}

function DeleteAccountSection({
  user,
  onDeleted,
}: {
  user: SessionUser;
  onDeleted: () => void;
}) {
  const { notify } = useToast();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (confirmation !== DELETE_ACCOUNT_CONFIRMATION) {
      setError(`Saisissez exactement « ${DELETE_ACCOUNT_CONFIRMATION} » pour confirmer.`);
      return;
    }
    setPending(true);
    try {
      await apiPost("/auth/delete-account", {
        password,
        confirmation,
        ...(user.totpEnabled ? { code: code.trim() } : {}),
      });
      notify("Votre compte a été supprimé.", "success");
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <SectionCard title="Supprimer mon compte" id="delete-account-title">
      <div className="alert alert-danger" role="note">
        <strong>Action définitive et irréversible.</strong> La suppression efface votre profil, votre
        avatar, vos favoris, votre progression, votre historique, vos notifications et vos
        préférences. Vos commentaires sont conservés mais anonymisés (seuls les autres membres
        voient leurs propres réponses).
      </div>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Mot de passe actuel</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {user.totpEnabled && (
          <label className="field">
            <span>Code 2FA (TOTP) ou code de récupération</span>
            <input
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="one-time-code"
              placeholder="123456 ou XXXXX-XXXXX"
              required
            />
          </label>
        )}
        <label className="field">
          <span>
            Saisissez <code>{DELETE_ACCOUNT_CONFIRMATION}</code> pour confirmer
          </span>
          <input
            type="text"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off"
            placeholder={DELETE_ACCOUNT_CONFIRMATION}
            required
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button
            type="submit"
            className="button button-danger"
            disabled={pending || confirmation !== DELETE_ACCOUNT_CONFIRMATION || !password}
          >
            {pending ? "Suppression…" : "Supprimer définitivement mon compte"}
          </button>
        </div>
      </form>
    </SectionCard>
  );
}
