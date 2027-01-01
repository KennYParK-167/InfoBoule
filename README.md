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
      articles, taxonomies, médiathèque (bucket privé servi par le Worker), aperçu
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

V2 et V3 ne seront pas entamées sans « GO V2 » / « GO V3 » explicite.
