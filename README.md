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

### Module 0 — Socle et preuves (terminé côté local, déploiement en attente)

- [x] Dépôt initialisé : TypeScript strict (projets client / worker / node), Vite, Wrangler.
- [x] Worker Hono avec `/api/health` et service des assets statiques (repli SPA).
- [x] Accès Supabase via le pooler (mode session) validé avec `pg` sous workerd
      (`/api/health` retourne `{"ok":true,"db":true}`).
- [x] Argon2id (m=19456 Kio, t=2, p=1) mesuré dans workerd : ~90–115 ms pour un
      hachage ou une vérification (hash PHC `$argon2id$v=19$m=19456,t=2,p=1$…`).
- [x] JPEG : inspection binaire (signature + dimensions SOF) et réencodage WASM
      (`@jsquash/jpeg`) validés dans workerd (~30 ms pour 320×240 en régime chaud).
- [x] Base de données : 8 migrations appliquées (23 tables, 78 index, 4 fonctions,
      RLS sur toutes les tables, aucun privilège pour `anon`/`authenticated`).
      Vérifié avec les advisors de sécurité Supabase : aucun avertissement.
- [x] Tests : 7 tests Vitest dans workerd (Argon2id, JPEG, santé API réelle) au vert.
- [x] Déploiement Cloudflare effectué sur `https://infoboule.app-on.workers.dev`
      (Worker `infoboule`, Hyperdrive `infoboule-db` → pooler Supabase session).
      `/api/health` en production : `{"ok":true,"db":true,"env":"production"}`.
- [x] Secrets posés : `TOTP_ENCRYPTION_KEY`, `IP_HASH_KEY`, `CODE_HMAC_KEY`.
      `SUPABASE_SECRET_KEY` sera ajouté avant le module médias/avatars.
- [ ] Plan Workers Paid à confirmer (l'Argon2id dépasse le CPU de 10 ms du plan Free).

### Modules suivants

1. Migrations (faites) — 2. Auth et sécurité — 3. Interface et navigation —
4. Lecture des contenus — 5. Administration et éditeur — 6. Recherche et SEO —
7. Communauté — 8. Premium — 9. Espace personnel et administration —
10. Accueil, finitions, audits, déploiement final.

V2 et V3 ne seront pas entamées sans « GO V2 » / « GO V3 » explicite.
