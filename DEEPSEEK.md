# DEEPSEEK.md — Contexte projet Infoboule

Fichier de contexte destiné aux assistants IA travaillant sur ce dépôt.
Il résume le projet, l'architecture et les préférences de travail à respecter.

## Résumé du projet

**Infoboule** est une plateforme de documentation technique pour développeurs :
documentations structurées (Technologies → Documentations → Chapitres → Pages),
articles indépendants, niveaux d'accès Public / Membre / Premium, commentaires
(modération, réactions, signalements), administration et IDE rédactionnel.

- **Production** : Cloudflare Workers — https://infoboule.app-on.workers.dev
- **Base + stockage** : Supabase (PostgreSQL + Storage), projet `tptnfglbdavciwmmpxnu`
- **Schéma** : `infoboule` (privé, accès applicatif via le rôle `infoboule_app`)
- **Historique** :
  - **V1** : socle (auth, sessions, 2FA admin, contenus, commentaires, premium, SEO).
  - **V2** : favoris + dossiers, progression/validation explicite, historique de
    lecture, notifications internes, dashboard personnalisable, préférences de
    lecture, couleur d'accent, médiathèque centrale, suppression de compte.
  - **V3** : IDE rédactionnel admin `/admin/ide` (explorateur hiérarchique,
    onglets multi-documents, éditeur Markdown avancé avec callouts `:::info` /
    `:::tip` / `:::warning` / `:::danger` / `:::note`, autosave + backups locaux,
    historique des versions, médiathèque intégrée avec détection SHA-256 des
    doublons, publication programmée par cron).

Le détail d'avancement et les checklists sont dans `README.md`.

## Stack technique

- **Worker** : Hono + `pg` via binding Hyperdrive, TypeScript strict, Zod 4.
- **Client** : React 19 + Vite + React Router 8 + TanStack Query, sans framework UI
  (CSS maison dans `src/client/styles/app.css`), `highlight.js`.
- **Sécurité** : Argon2id (`argon2-wasm-edge`), TOTP admin obligatoire, sessions
  mono-actives, RLS + grants, chiffrement/HMAC via secrets Worker.
- **Médias** : `@jsquash/jpeg` (WASM), stockage Supabase Storage privé.
- **Tests** : Vitest + `@cloudflare/vitest-plugin` dans workerd, unitaires +
  intégration sur base réelle.
- **Aucun service externe supplémentaire** : pas d'email, SMTP, push ni paiement.

## Structure

```
src/
  client/          SPA React (pages, composants, admin, styles)
    admin/ide/     IDE rédactionnel V3 (AdminIde, IdeExplorer, IdeMediaPanel, …)
  worker/          Worker Hono (routes, libs, middleware, db)
    routes/        auth, content, community, admin-content, me, …
    lib/           markdown, revisions, schedule, media, notifications, …
  shared/          types et constantes partagés client/serveur
supabase/
  migrations/      0001 → 0012 (appliquées via MCP Supabase)
tests/
  unit/            tests unitaires
  integration/     v1/v2/v3 — base Supabase réelle, stockage stubé
public/            fichiers statiques
```

## Commandes utiles

```sh
npm run dev:worker   # Worker + assets sur http://localhost:8787 (charge .dev.vars)
npm run dev:client   # Vite sur http://localhost:5173
npm run typecheck    # tsc -b --pretty false
npm run build        # build production dans dist/client
npm test             # vitest run (charge .dev.vars ; base réelle, lent : ~12 min)
npm run deploy       # build + wrangler deploy
```

## Base de données et migrations

- Migrations dans `supabase/migrations/`, **déjà appliquées** (0001 à 0012) sur le
  projet Supabase via le MCP ; ne pas les réappliquer.
- Toute nouvelle évolution de schéma : créer une migration numérotée suivante
  (`0013_…`), avec RLS activée, politique `app_role_full_access`, grants pour
  `infoboule_app`, trigger `updated_at` si pertinent, puis l'appliquer.
- Ne jamais écrire de secret (mot de passe de rôle, clé, token) dans une migration
  ou dans le dépôt. Les secrets vivent dans `.dev.vars` (local) et les secrets
  Cloudflare / Hyperdrive (production).
- Ne jamais afficher le contenu de `.dev.vars` ni aucun secret.

## Préférences de travail

- **Langue** : échanges et interface utilisateur en **français**. Messages,
  libellés, erreurs et documentation en français.
- **Vérifier avant d'affirmer** : ne jamais dire qu'une chose fonctionne sans
  l'avoir testée/constatée (typecheck, build, tests, smoke test, logs). En cas
  d'échec, le signaler honnêtement et corriger.
- **Sécurité d'abord** : isolation et autorisations validées **côté serveur** ;
  ne pas se fier au client. Préserver la sécurité V1/V2 (RLS, grants, sessions,
  TOTP admin, contrôles d'accès, suppression de compte).
- **Pas de régression** : conserver les comportements V1/V2 et leurs tests. Une
  fonctionnalité n'est pas terminée sans tests réels et fonctionnement validé.
- **TypeScript strict**, code cohérent avec le style existant, pas de framework UI
  additionnel, pas de dépendance à un service externe.
- **Tests** : privilégier des tests d'intégration réels avec la base Supabase et
  le stockage simulé, en créant/nettoyant leurs propres données (comptes, contenus,
  médias, audit) dans `afterAll`. Attention : la base est partagée et lente
  (timeouts généreux nécessaires). Données de production à ne pas altérer :
  l'admin unique `ANTHONY-S_6870` (`a39c937d-3732-482a-b2d6-6ae31e321d9c`) ne doit
  jamais être suspendu/supprimé ; le cas `last_admin` n'est pas testé pour cette
  raison.
- **Git / déploiement** : l'utilisateur commit/pousse lui-même, sauf demande
  explicite contraire. Ne pas faire de `git add` / `commit` / `push` ni de
  déploiement sans demande explicite. Quand un déploiement est demandé, vérifier
  d'abord tests/build puis faire un smoke test des endpoints publics (`/`,
  `/api/health`, `/robots.txt`, `/sitemap.xml`).
- **Réponses** : claires, concises, en français, avec chemins de fichiers précis
  et résumé des vérifications effectuées.
- **Données de démo / prod** : ne pas modifier les contenus ou comptes réels sans
  nécessité ; le nettoyage des tests doit être ciblé et complet.
- **Nouveautés produit** : réutiliser les briques existantes (contenus,
  permissions admin, brouillons/publication, historique des versions, médiathèque
  V2, blocs Markdown avancés) plutôt que dupliquer la logique ; les opérations
  sensibles (suppression, déplacement, remplacement de média, réorganisation,
  restauration, publication) sont validées côté serveur et auditées.
