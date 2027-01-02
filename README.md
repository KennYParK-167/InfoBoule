# Infoboule

Plateforme de documentation technique pour développeurs : documentations structurées
(technologies → documentations → chapitres → pages), articles, accès Public / Membre /
Premium, commentaires et administration.

- **Hébergement** : Cloudflare Workers (URL cible : `https://infoboule.app-on.workers.dev`)
- **Base et stockage** : Supabase (PostgreSQL + Storage), accès base via le pooler
  Supabase en mode session et le binding Hyperdrive
- **Runtime** : TypeScript partout — Worker Hono, client React 19 + Vite, React Router,
  TanStack Query, Zod, `pg`, Argon2id (WASM), `@jsquash/jpeg` (WASM)

## Démarrage local

Prérequis : Node.js ≥ 20, `psql` (facultatif, pour inspecter la base).

```sh
npm install
cp .dev.vars.example .dev.vars   # puis renseigner les valeurs locales (ne jamais committer .dev.vars)
npm run dev:worker               # Worker + assets sur http://localhost:8787
npm run dev:client               # serveur Vite avec proxy /api sur http://localhost:5173 (optionnel)
```

Vérifications :

```sh
npm run typecheck
npm run build
npm test                         # tests unitaires + intégration (base réelle via .dev.vars)
```

## Structure

```
src/
  client/          SPA React (index.html, styles, composants, pages)
  worker/          Worker Cloudflare (Hono, accès PostgreSQL, Argon2id, JPEG)
  shared/          Constantes et types partagés client/serveur
supabase/
  migrations/      Migrations SQL appliquées via le MCP Supabase
tests/
  unit/            Tests unitaires exécutés dans workerd
  integration/     Tests d'intégration (bindings réels, base Supabase)
public/            Fichiers statiques servis tels quels
```

## Base de données

Le schéma `infoboule` est privé : il n'est pas exposé par l'API Data de Supabase.
Seul le rôle `infoboule_app` (aucun droit DDL, DML uniquement sur le schéma) y accède,
via le pooler Supabase en mode session :

```
postgresql://infoboule_app.<project-ref>:<mot-de-passe>@aws-1-<region>.pooler.supabase.com:5432/postgres?sslmode=require
```

- Le mot de passe du rôle n'est **jamais** stocké dans les migrations : il est défini
  hors migration (`ALTER ROLE ... PASSWORD`) et conservé uniquement dans `.dev.vars`
  en local, dans Hyperdrive et les secrets Cloudflare en production.
- Les migrations sont dans `supabase/migrations/` et ont été appliquées une par une via
  le MCP Supabase.
- RLS est activée sur toutes les tables avec une politique unique réservant l'accès à
  `infoboule_app` ; les rôles `anon` et `authenticated` n'ont aucun privilège.

## Variables et secrets

| Nom | Nature | Rôle |
| --- | --- | --- |
| `APP_ENV` | variable | `development` ou `production` |
| `APP_URL` | variable | URL publique de l'application |
| `TOTP_ISSUER` | variable | Émetteur TOTP (`Infoboule`) |
| `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` | local uniquement | Chaîne PostgreSQL de remplacement de Hyperdrive sous `wrangler dev` |
| `TOTP_ENCRYPTION_KEY` | secret | Chiffrement des secrets TOTP (32 octets, base64) |
| `IP_HASH_KEY` | secret | Hachage des adresses IP dans l'audit |
| `CODE_HMAC_KEY` | secret | HMAC des codes Premium et de récupération |
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | secret | Accès Storage côté Worker |

Les secrets de production sont injectés avec `wrangler secret put <NOM>` (saisie
interactive) et ne transitent jamais par le dépôt.

## Déploiement

Le déploiement se fait manuellement :

```sh
npx wrangler login
npx wrangler hyperdrive create infoboule-db --connection-string "<chaîne pooler>"
# reporter l'identifiant Hyperdrive dans wrangler.jsonc
npx wrangler secret put TOTP_ENCRYPTION_KEY
npx wrangler secret put IP_HASH_KEY
npx wrangler secret put CODE_HMAC_KEY
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SECRET_KEY
npm run deploy
```

## État d'avancement

### V3 — IDE rédactionnel Infoboule Developer (développée localement)

- [x] **Base** : migration `0012_v3.sql` appliquée (12 migrations au total) —
      table `content_revisions` (historique des versions, RLS/grants, trigger
      `updated_at`), colonnes `scheduled_at` sur `pages` et `articles` avec index
      partiels pour la publication programmée.
- [x] **IDE rédactionnel** (`/admin/ide`, réservé aux administrateurs avec 2FA) :
      explorateur latéral hiérarchique Technologies → Documentations → Chapitres →
      Pages, section Articles et accès médias, développement/réduction, recherche,
      création, renommage, déplacement, duplication, suppression avec confirmation,
      réorganisation par montée/descente.
- [x] **Zone centrale à onglets** : multi-documents, indicateur de modifications non
      enregistrées, fermeture, ouverture rapide (Ctrl/Cmd+P), documents récents,
      restauration des onglets ouverts et des panneaux redimensionnés, panneau
      contextuel (Propriétés, Médias, Historique, Récents).
- [x] **Éditeur Markdown avancé** : titres, paragraphes, listes, tableaux, liens,
      images, citations, blocs de code, blocs spéciaux (`:::info`, `:::tip`,
      `:::warning`, `:::danger`, `:::note` + titre), barre d'outils, modes source /
      partagé / aperçu rendu côté serveur.
- [x] **Sauvegarde automatique et récupération** : autosave debounce (1,4 s) des
      champs de contenu, coalescence des versions d'autosave, sauvegardes locales
      `localStorage` proposées à la récupération après interruption, sauvegarde
      explicite Ctrl/Cmd+S, raccourcis Ctrl/Cmd+W, Ctrl/Cmd+B, Ctrl/Cmd+J, F2.
- [x] **Gestion des contenus** : création de technologies, documentations, chapitres,
      pages et articles depuis l'explorateur, métadonnées, slugs, catégories/tags,
      niveaux d'accès, brouillon/publié, publication programmée « lorsque
      disponibles » (`scheduled_at`), publication automatique par le cron Worker
      (`*/5 * * * *`) avec notification interne et audit
      `content.scheduled_published`.
- [x] **Historique des versions** : instantanés à la création, aux sauvegardes
      manuelles, aux restaurations et aux duplications ; coalescence des autosaves
      par auteur ; liste, aperçu source/rendu et restauration d'une version
      antérieure (re-rendu Markdown, médias, catégories/tags, audit).
- [x] **Bibliothèque média intégrée** : recherche, filtre « non utilisés »,
      import, prévisualisation, insertion dans le document actif, réutilisation
      dans plusieurs contenus, alt/légende/nom, utilisations, remplacement à URL
      stable, suppression bloquée pour tout média référencé. Détection SHA-256 des
      doublons avant import (409 `duplicate_media` avec détails) proposant la
      réutilisation du média existant sans créer de nouvel objet de stockage, avec
      possibilité de mettre à jour ses métadonnées.
- [x] **API V3** : `GET /admin/ide/tree`, `POST /admin/ide/reorder`,
      `POST /admin/ide/duplicate`, révisions (`GET .../revisions`,
      `GET .../revisions/:id`, `POST .../revisions/:id/restore`), `PATCH
      /admin/chapters/:id` acceptant `documentationId`, `scheduledAt` et `autosave`
      sur pages/articles ; opérations sensibles validées et autorisées côté serveur.
- [x] **Tests d'intégration V3** : `tests/integration/v3.test.ts` (base réelle,
      stockage Supabase simulé) — explorateur, création/renommage/déplacement/
      duplication/réorganisation, permissions, Markdown avancé, médias/doublons/
      réutilisation/suppression sécurisée, autosave/révisions/restauration,
      sauvegarde locale, publication programmée.
- [x] **Fiabilité d'édition** : sauvegarde automatique de tous les onglets modifiés
      (pas seulement l'onglet actif), file d'enregistrement sérialisée par onglet,
      reprise automatique après erreur réseau ou 5xx, état de sauvegarde explicite
      (enregistrement, enregistré, échec, conflit), conservation de la sauvegarde
      locale lors d'une fermeture sans enregistrement, avertissement avant suppression
      d'un contenu dont des onglets contiennent des modifications non enregistrées.
- [x] **Gestion des conflits** : contrôle de version optimiste `expectedUpdatedAt`
      sur `PATCH /admin/pages/:id` et `PATCH /admin/articles/:id` (comparaison
      atomique en base, réponse `409 edit_conflict` avec `details.currentUpdatedAt`).
      L'IDE affiche un bandeau permettant de recharger la version serveur ou
      d'écraser explicitement avec les modifications locales.
- [x] **Médiathèque IDE** : liste paginée (`GET /admin/media?limit=&offset=`, chargement
      progressif), validation client partagée (`src/shared/media.ts`), vue des
      orphelins (`GET /admin/media/orphans?minAgeDays=`) et nettoyage contrôlé
      (`POST /admin/media/cleanup` avec sélection explicite, confirmation
      `SUPPRIMER`, nouvelle vérification serveur des références et de l'âge, audit
      `content.media_cleanup`, suppression des objets de stockage).
- [x] **Ergonomie et accessibilité** : onglets navigables au clavier
      (flèches, Début/Fin), panneaux redimensionnables au clavier avec valeurs ARIA
      et double-clic de réinitialisation, arborescence activable au clavier,
      mémoïsation des options et filtres, messages d'aide cohérents.

### IDE rédactionnel — architecture et fonctionnement

- **Client** (`src/client/admin/ide/`) : `AdminIde.tsx` orchestre l'état des onglets,
  la sauvegarde, les dialogues et les raccourcis ; `ideModel.ts` contient les types
  de données, conversions API, payloads, empreintes de comparaison et sauvegardes
  locales ; `IdeExplorer.tsx`, `IdeProperties.tsx`, `IdeMarkdownEditor.tsx`,
  `IdeMediaPanel.tsx`, `IdeHistoryPanel.tsx` et `IdeDialogs.tsx` sont les panneaux
  spécialisés. L'API HTTP est centralisée dans `src/client/lib/api.ts` (les erreurs
  réseau sont normalisées en `ApiError` de code `network_error`).
- **Serveur** (`src/worker/routes/admin-content.ts`) : l'arborescence
  `GET /admin/ide/tree` ne charge pas les contenus Markdown ; pages et articles sont
  chargés à l'ouverture d'un onglet. Les écritures passent par une transaction,
  mettent à jour `media_links`, créent/coalescent les révisions et journalisent
  l'audit. Seul le serveur valide les fichiers binaires des médias.
- **Sauvegarde et conflits** : les modifications sont enregistrées localement après
  350 ms (récupération après interruption) puis envoyées automatiquement après 1,4 s
  d'inactivité pour chaque onglet modifié. `Ctrl/Cmd+S` effectue une sauvegarde
  explicite complète (statut, métadonnées, contenu). Chaque PATCH page/article
  transporte `expectedUpdatedAt` (horodatage serveur) ; en cas de version dépassée,
  le serveur répond `409 edit_conflict` sans rien écrire et l'IDE propose de
  recharger ou d'écraser. Les erreurs réseau/5xx déclenchent une nouvelle tentative
  automatique (5 s) en conservant les modifications localement.
- **Médiathèque** : import validé côté client puis détecté côté serveur par SHA-256
  (doublon → 409 avec le média existant à réutiliser), remplacement à URL stable,
  suppression d'un média référencé bloquée (`409 media_in_use`). Pour nettoyer les
  orphelins : ouvrir « Nettoyer les orphelins » dans le panneau Médias, choisir
  l'âge minimal (par défaut 7 jours), sélectionner les médias, saisir `SUPPRIMER`
  puis valider. Le serveur revérifie dans une transaction qu'aucun lien n'existe,
  supprime les lignes et les objets de stockage, et journalise l'opération ; les
  médias devenus référencés entre-temps sont ignorés et signalés. Les opérations
  d'import, de remplacement, d'édition et de suppression attendent la
  revalidation des listes avant de fermer leur modale ou d'afficher le toast de
  succès ; le média importé est injecté immédiatement dans les caches compatibles
  avec les filtres actifs. Une barre de progression globale signale toute requête
  API en cours, et les boutons concernés affichent un état « en cours ».
- **Ergonomie** : panneaux latéraux redimensionnables (souris, flèches clavier,
  double-clic), onglets au clavier, recherche d'arborescence et ouverture rapide,
  thèmes clair/sombre existants, aperçu Markdown identique au rendu public via
  `/admin/markdown/preview`. Les vues étroites empilent les panneaux et passent
  l'éditeur partagé en colonne unique.
- **Vérifications** : `npm run typecheck`, `npm run build`, tests unitaires
  (`tests/unit/media.test.ts` pour la validation des médias) et intégration
  (`tests/integration/v3.test.ts` pour conflits, pagination, orphelins et nettoyage).

### V2 — développée localement (à committer, pousser et déployer)

- [x] **Base** : migrations `0010_v2.sql` et `0011_v2_account_delete_fixes.sql`
      appliquées (11 migrations au total) — tables `user_preferences`, `favorites`,
      `favorite_folders`, `reading_progress`, `reading_history`, `notifications`,
      `media_links`, colonnes/contraintes associées, RLS et grants `infoboule_app`.
- [x] **A — Favoris** : documentations, pages et articles (`/api/me/favorites`),
      ajout/retrait, filtres par type, vérification serveur de l'accès au contenu.
- [x] **B — Dossiers de favoris** : dossiers virtuels par utilisateur, dossier
      « Non classés » (`folder_id NULL`), déplacement/retrait sans supprimer le favori,
      noms uniques par utilisateur insensibles à la casse, suppression du dossier
      conservant les favoris.
- [x] **C — Progression de lecture** : marquage explicite de complétion
      (pages/articles), pourcentage et statut par documentation, reprise rapide,
      jamais de complétion automatique depuis une simple consultation.
- [x] **D — Historique de lecture** : documentations, pages et articles consultés,
      tri chronologique, dernière date, suppression d'une entrée ou de tout
      l'historique, reprise rapide, limitation des mises à jour rapprochées (5 min).
- [x] **E — Notifications internes** : réponses et réactions sur commentaires,
      réponse d'un administrateur, publication/mise à jour de contenus suivis,
      compteur non lues, marquage lu / tout lu, suppression, anonymat préservé,
      déduplication.
- [x] **F — Tableau de bord personnalisable** : widgets reprise, documents récents,
      articles récents, favoris, progression et activité récente ; ordre et visibilité
      persistés par utilisateur.
- [x] **G — Paramètres de lecture** : taille du texte, largeur de colonne, espacement
      des paragraphes, interligne et blocs de code appliqués via variables CSS.
- [x] **H — Couleur d'accent** : préréglages et code hexadécimal personnalisé,
      aperçu, réinitialisation, thèmes clair/sombre, contraste WCAG ≥ 4.5:1 garanti
      par dérivation serveur/client.
- [x] **I — Médiathèque centralisée** : upload vérifié sur le contenu binaire
      (JPEG/PNG/WebP ≤ 5 Mo), déduplication SHA-256, compression/ré-encodage JPEG
      et vignettes, recherche, renommage, alt/légende, usage, remplacement à
      identifiant/URL stable, détection des médias non utilisés, suppression refusée
      pour tout média référencé, accès admin serveur.
- [x] **Suppression de compte** : action « Supprimer mon compte » dans `/compte`
      avec réauthentification (mot de passe + TOTP/code de récupération si 2FA),
      confirmation `SUPPRIMER`, anonymisation des commentaires en préservant les
      réponses, blocage de la suppression du dernier administrateur actif, audit
      `auth.account_deleted`, suppression de l'avatar, cookies effacés.
- [x] **Client V2** : pages Favoris, Historique, Notifications, cloche avec badge,
      actions de lecture dans les lecteurs, réglages lecture/accent/suppression dans
      le compte, refonte de la médiathèque d'administration, styles dédiés.
- [x] **SEO** : `/favoris`, `/historique` et `/notifications` exclus de l'indexation
      dans `robots.txt`.
- [x] **Tests d'intégration V2** : scénarios de bout en bout dans
      `tests/integration/v2.test.ts` (base réelle, stockage Supabase simulé par stub
      `fetch` pour ne rien écrire dans le projet partagé).

### V1 — développée localement (à committer, pousser et déployer)

- [x] **Base** : 9 migrations appliquées (23 tables, RLS, rôle `infoboule_app`),
      buckets Storage `avatars` (public) et `media` (privé).
- [x] **Authentification** : inscription/connexion par pseudonyme (sans e-mail ni
      téléphone), âge ≥ 14 vérifié serveur, nom affiché unique insensible à la casse,
      Argon2id, session unique active, cookies HttpOnly/Secure/SameSite, CSRF,
      limitation de débit, journal d'audit, réauthentification pour les opérations
      sensibles, codes de récupération à usage unique hachés, TOTP 2FA (obligatoire
      pour les administrateurs, facultative pour les membres) + codes de secours.
- [x] **Contenus** : technologies → documentations → chapitres → pages, articles,
      catégories et tags, statuts brouillon/publié/archivé, accès Public / Membre /
      Premium contrôlé côté serveur, rendu Markdown sécurisé (HTML brut échappé,
      coloration syntaxique, sommaire, liens externes sûrs).
- [x] **Éditeur d'administration** : technologies, documentations, chapitres, pages,
      articles (avec catégories et tags), médiathèque (bucket privé servi par le Worker), aperçu
      Markdown rendu côté serveur, insertion de médias.
- [x] **Communauté** : commentaires (réponses, likes, édition, suppression, mode
      anonyme), signalements et modération.
- [x] **Premium** : codes 60 jours / 365 jours générés par lots, stockés hachés
      (HMAC), à usage unique, limite d'activation 90 jours, révocables avant
      activation, cumul des durées, historique des activations.
- [x] **Espace personnel** : profil (nom affiché, sexe, bio, statut, visibilité),
      avatar JPG/JPEG ≤ 1 Mo vérifié sur le contenu binaire et réencodé, mot de
      passe, 2FA, codes de récupération, session.
- [x] **Administration** : tableau de bord, utilisateurs (rôle, suspension,
      révocation de session/2FA), modération, codes Premium, journal d'audit,
      paramètres du site.
- [x] **Recherche & SEO** : recherche plein texte française filtrée par droits,
      balises meta/canonical/OG/Twitter/JSON-LD injectées côté serveur, `sitemap.xml`
      et `robots.txt` dynamiques.
- [x] **Interface** : SPA React 19, thème clair/sombre manuel persistant, barre
      latérale redimensionnable et persistante, responsive, accessibilité
      (lien d'évitement, focus visible, libellés, contrastes AA), tableau de bord
      d'accueil développeur.
- [x] **Tests d'intégration** : 10 scénarios de bout en bout contre la base réelle
      Supabase au vert (`tests/integration/v1.test.ts`).
- [x] **Vérifications locales** : `npm run typecheck` et `npm run build` sans erreur.
- [ ] `SUPABASE_SECRET_KEY` à poser en local (`.dev.vars`) et en production
      (`wrangler secret put SUPABASE_SECRET_KEY`) pour activer avatars et médias.
- [ ] Plan Workers Paid à confirmer (l'Argon2id dépasse le CPU de 10 ms du plan Free).
- [ ] Commit, push et déploiement final à faire par le mainteneur.
