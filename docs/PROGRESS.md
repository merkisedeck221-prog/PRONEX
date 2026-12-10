# Journal d'avancement

Tenu par Claude Code. Référence : [cahier-des-charges.md](cahier-des-charges.md), section 12.

## Tableau des phases

| Phase | Livrable | Critère de validation | Statut |
|---|---|---|---|
| 0. Préparation (porteur du projet) | Comptes et clés : GitHub, Vercel, Supabase, API-Football, OpenAI | Toutes les clés sont réunies et Claude Code accède à GitHub, Vercel et Supabase | En cours |
| 1. Initialisation | Projet Next.js, `CLAUDE.md`, dépôt GitHub, déploiement Vercel | L'URL Vercel affiche l'accueil provisoire | Validée |
| 2. Base de données | Les 20 tables, la RLS, les fonctions SQL, les données de départ | Les migrations passent ; les tests de sécurité SQL sont au vert | En validation |
| 3. Authentification | Inscription, connexion, mot de passe, profil, rôles | Un compte se crée avec profil et portefeuille ; les pages privées et admin sont protégées | En validation |
| 4. Synchronisation | Client API-Football, tâches `sync-*`, Supabase Cron, journal | Les matchs des 14 prochains jours apparaissent en base ; le quota est respecté | En cours (code prêt ; découverte et synchro réelle en attente des secrets) |
| 5. Catalogue | Compétitions, matchs à venir, fiche match gratuite | Navigation complète jusqu'à la fiche d'un match réel | En validation (en attente de données réelles, phase 4) |
| 6. Moteur IA | Dossiers, prompt v1, appel OpenAI, validation, stockage | Les matchs à moins de 48 h ont leurs 4 pronostics, cohérents et en français | En cours (code prêt ; génération réelle en attente des secrets et des données) |
| 7. Crédits et déblocage | Portefeuille, prix, déblocage par marché et par match | Les 5 tests obligatoires de la section 11 passent | En validation (SQL vérifié ; tests d'intégration en attente des secrets GitHub) |
| 8. Recharge simulée | Packs, fournisseur `mock`, page de résultat | Une recharge simulée crédite le compte une seule fois | En validation (SQL vérifié ; tests d'intégration en attente des secrets GitHub) |
| 9. Résolution et suivi | `settle-predictions`, remboursements, Mes pronostics, Performances | Un match terminé met à jour les statuts ; les taux affichés sont justes | En validation (SQL vérifié ; tests d'intégration en attente des secrets GitHub ; aucun match réel en base) |
| 10. Administration | Les 13 pages admin et le journal d'audit | Toutes les actions de la section 4 fonctionnent et sont journalisées | En validation (SQL vérifié ; à tester dans l'interface avec un compte admin) |
| 11. Recette | Tests automatisés, audit de sécurité, corrections | Le parcours complet est testé de bout en bout ; aucune faille connue | En validation (audit fait ; Playwright et tests d'intégration en attente des secrets GitHub) |
| 12. Mise en production | Projet Supabase prod, variables Vercel, forfait API-Football Pro, domaine | L'application tourne en production avec de vraies données | En cours (infrastructure prête ; en attente du forfait API-Football Pro) |

Statuts possibles : À faire · En cours · En validation · Validée.

---

## Phase 1 — Initialisation

**Date** : 17 novembre 2026 · **Branche** : `main` (exception accordée pour cette phase)

### Ce qui a été fait

- Cahier des charges converti du PDF en `docs/cahier-des-charges.md`.
- Application Next.js 16.4 (App Router, Turbopack, TypeScript strict, ESLint, Tailwind CSS 4, alias `@/*`).
- shadcn/ui initialisé (style `base-nova`, primitives Base UI) avec : button, input, label, card, dialog, alert-dialog, badge, table, tabs, select, dropdown-menu, sonner, skeleton, separator, field.
- Dépendances : `@supabase/supabase-js`, `@supabase/ssr`, `zod` 4, `openai`, `date-fns`, `date-fns-tz`, `server-only` ; en dev : `vitest`, `@vitest/coverage-v8`.
- Scripts npm : `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:watch`, `test:coverage`.
- Arborescence de la section 9, avec un `README.md` dans chaque dossier de `lib/`.
- Trois clients Supabase : `lib/supabase/client.ts`, `server.ts`, `admin.ts` (`server-only`).
- `lib/env.ts` : validation Zod des variables, séparée client / serveur, message d'erreur listant toutes les variables manquantes ; 6 tests Vitest.
- `.env.example` (toutes les variables de la section 9, commentées), `.env.local` créé à partir de ce modèle (ignoré par Git).
- Accueil provisoire `app/(public)/page.tsx` + pages vides `/inscription` et `/connexion`.
- `CLAUDE.md` (règles du projet, procédure de fin de phase) et ce journal.

### Décisions prises

- **Validation des variables paresseuse** (au premier appel de `getClientEnv()` / `getServerEnv()`) : le build Vercel passe même avant que les variables soient renseignées. Une chaîne vide = variable absente.
- **Valeurs par défaut** : `API_FOOTBALL_DAILY_BUDGET=90`, `AI_DAILY_GENERATION_LIMIT=20`, `PAYMENT_PROVIDER=mock`, `DEFAULT_TIMEZONE=Africa/Porto-Novo`, `ADMIN_EMAILS` vide. `OPENAI_MODEL` est obligatoire (pas de modèle imposé dans le code). `CRON_SECRET` : 32 caractères minimum.
- **`DEFAULT_TIMEZONE`** n'a pas le préfixe `NEXT_PUBLIC_` (nom imposé par le cahier des charges) : elle est exposée au navigateur via `env` dans `next.config.ts`.
- `lib/utils.ts` (créé par shadcn) déplacé en `lib/utils/index.ts` pour respecter le dossier `lib/utils/` ; l'import `@/lib/utils` reste valable.
- `typecheck` lance `next typegen` avant `tsc` pour que les types de routes de Next 16 soient toujours à jour.
- Next 16 active **Cache Components** par défaut : conservé. À surveiller dès qu'on lira des données utilisateur (règle « jamais de cache serveur d'un contenu débloqué »).
- Environnement Claude Code : création d'un environnement cloud « pronostic » autorisant `ui.shadcn.com` (registre shadcn bloqué par défaut). Il faudra y ajouter `v3.football.api-sports.io` et `api.openai.com` pour tester les phases 4 et 6 depuis la session.
- Dépôt GitHub : le dépôt privé `merkisedeck221-prog/pronostic` existait déjà (vide) : il est réutilisé au lieu d'en créer un avec `gh`.

### Écarts avec le cahier des charges / le prompt

- Composant **`form`** : dans le style shadcn actuel (Base UI), `form` n'existe plus et est remplacé par **`field`** (`Field`, `FieldLabel`, `FieldError`…), compatible avec n'importe quelle librairie de formulaire. `field` a été installé à la place.
- La redirection d'un utilisateur connecté de `/` vers `/tableau-de-bord` sera faite en phase 3 (nécessite l'authentification).
- `.env.local` contient deux valeurs par défaut non sensibles (`DEFAULT_TIMEZONE`, `PAYMENT_PROVIDER=mock`) reprises de `.env.example` ; tout le reste est vide.

### Déploiement Vercel

- Projet Vercel `pronostic` (équipe MERKISEDECK, Hobby), relié à `merkisedeck221-prog/pronostic`, branche de production `main`, déploiement automatique à chaque push.
- Premier déploiement `dpl_419Kiqn14998cDZYLMeX7JFNvoad` (commit `88fdb36`) : **READY**, build en 28 s sans erreur.
- URL : https://pronostic-brown.vercel.app (alias : `pronostic-merkisedeck.vercel.app`, `pronostic-git-main-merkisedeck.vercel.app`).
- Vérifié : `/` affiche l'accueil provisoire (titre, 3 lignes, boutons, mention 18 ans), `/inscription` répond 200.
- La première création du projet par Claude Code a été refusée (403) ; le porteur du projet l'a importé, puis a élargi les droits de l'intégration Vercel.

### Dettes techniques

- `npm audit` signale des vulnérabilités « high » dans des dépendances **de développement** d'ESLint (`picomatch` via `eslint-config-next`). Aucun impact en production ; à revoir quand `eslint-config-next` publiera un correctif (ne pas lancer `npm audit fix --force`, qui rétrograde Next).
- Pas encore de types Supabase générés (`types/database.ts`) : à faire en phase 2 ; les clients Supabase seront alors typés avec `Database`.
- **Protection Vercel (SSO) active sur tous les déploiements sauf domaines personnalisés** : il faut être connecté à Vercel pour voir le site. À traiter avant la phase 4, sinon Supabase Cron ne pourra pas appeler `/api/cron/*` (options : domaine personnalisé, *Protection Bypass for Automation*, ou désactivation de la protection en production).
- `engines.node: ">=22"` : Vercel avertit d'une montée de version automatique ; le projet Vercel est réglé sur Node 26.x. À figer si une incompatibilité apparaît.
- Pas encore de `proxy.ts` (rafraîchissement de session Supabase) : phase 3.

### Prochaine phase

**Phase 2 — Base de données** : les 20 tables, la RLS, les fonctions SQL `SECURITY DEFINER`, `seed.sql`, et les tests de sécurité SQL. Prérequis : projet Supabase « dev » accessible.

---

## Phase 2 — Base de données

**Date** : 17 novembre 2026 · **Branche** : `phase-2-database` · **Projet Supabase** : `pronostics` (dev, réf. `pgeytactmugqskdzsxnw`)

### Ce qui a été fait

- 8 migrations SQL commentées dans `supabase/migrations/`, appliquées au projet de dev (noms de fichiers alignés sur les versions distantes) :
  types énumérés, 20 tables en 5 domaines, clés étrangères, `NOT NULL`, valeurs par défaut, `created_at`/`updated_at` + déclencheur générique, index de recherche, contraintes d'intégrité.
- Contraintes clés : `wallets.balance >= 0`, `unlocks UNIQUE NULLS NOT DISTINCT (user_id, fixture_id, market_code)`, `topups.provider_ref UNIQUE`, `predictions UNIQUE (fixture_id, market_code)`, probabilités 0-100 (y compris le JSON 1N2), signe du montant cohérent avec le type de transaction, bonus de bienvenue unique par compte.
- `is_admin()` (`SECURITY DEFINER`, `STABLE`) ; déclencheur de protection de `role`, `is_banned`, `terms_accepted_at`.
- RLS activée sur les 20 tables avec les politiques de la section 10 ; privilèges d'écriture retirés à `anon` et, sur les tables sensibles, à `authenticated` (défense en profondeur).
- Déclencheur `handle_new_user` : profil (nom, pays, téléphone, date CGU depuis les métadonnées), portefeuille à 0, bonus de bienvenue si `welcome_credits > 0`.
- `supabase/seed.sql` idempotent, appliqué : 4 marchés, 5 règles de prix, 3 packs, 6 paramètres.
- `types/database.ts` généré ; script `npm run db:types` (CLI Supabase en dépendance de dev) ; clients Supabase typés.
- Tests d'intégration `tests/security/rls.test.ts` (22 tests) + script `npm run test:security`.
- Workflow GitHub Actions `.github/workflows/ci.yml` : lint, typecheck, tests, build, puis tests de sécurité.
- `docs/database.md` : schéma, relations, politiques par table, commandes.

### Vérifications effectuées

- Simulation SQL (transaction annulée) avec deux utilisateurs, un anonyme et un admin : isolation des profils, portefeuilles et transactions ; écritures directes refusées (`42501`) ; auto-promotion admin refusée ; 0 pronostic visible pour un utilisateur ou un anonyme alors qu'une ligne existe ; lecture publique des marchés, packs, tarifs et paramètres ; un admin ne peut ni se rétrograder lui-même ni modifier un solde directement.
- Bonus de bienvenue testé avec `welcome_credits = 5` (transaction annulée) : solde 5, transaction `bonus` avec `balance_after = 5`.
- Seed relancé : aucun doublon, valeurs existantes conservées.
- Conseiller de sécurité Supabase : seule alerte, `is_admin()` exécutable par `anon`/`authenticated` (voulu, nécessaire à la RLS) et `rls_auto_enable()` (fonction fournie par Supabase).

### Décisions prises

- Identifiants `bigint` (identity) pour les données, `uuid` pour les utilisateurs et les recharges.
- `fixtures.is_published` vaut `true` par défaut (la synchronisation publie, l'admin peut masquer) ; `competitions.is_active` vaut `false` par défaut.
- `run_status` comprend aussi `running` et `partial` (lot terminé avec des erreurs partielles).
- `app_settings.is_public` ajouté pour distinguer les clés lisibles par tous.
- `terms_accepted_at` protégé comme `role` et `is_banned` (preuve d'acceptation des CGU).
- Un admin ne peut pas modifier son propre rôle ni sa propre suspension.
- Seed en `ON CONFLICT DO NOTHING` : il ne réécrase jamais une valeur modifiée depuis l'admin.

### Écarts avec le cahier des charges

- Les fonctions SQL de crédits et de pronostics de la section 10 (`get_unlock_price`, `unlock_prediction`, `get_fixture_predictions`, `apply_topup`, `admin_adjust_balance`, `refund_fixture`, `settle_fixture`) ne sont **pas** dans cette phase : le prompt de phase 2 ne demandait que `is_admin()` et `handle_new_user()`. Elles viendront en phases 7 à 9.
- `terms_accepted_at` est nullable en base : l'obligation (RG-F1-1) sera imposée par le formulaire d'inscription en phase 3 (un compte créé depuis le tableau de bord Supabase n'a pas de date).
- Aucune politique ne bloque encore un compte suspendu (RG-F1-2) côté données : à traiter en phase 3 (pages) et 7 (fonctions de déblocage).

### Dettes techniques / points ouverts

- **Tests de sécurité non exécutés depuis Claude Code** : la clé secrète Supabase ne peut pas être transmise à la session sans risque. Ils s'exécutent dans GitHub Actions dès que les 3 secrets du dépôt sont ajoutés (voir résumé de phase). Les mêmes règles ont été vérifiées en SQL.
- Protection Vercel (SSO) à régler avant la phase 4 (cron).
- `npm audit` : vulnérabilités dans des dépendances de développement (ESLint, CLI Supabase).

### Prochaine phase

**Phase 3 — Authentification** : inscription (avec date CGU obligatoire), connexion, mot de passe oublié, profil, promotion `ADMIN_EMAILS`, `proxy.ts` (session), protection des pages privées et admin, blocage des comptes suspendus.

---

## Phase 3 — Authentification

**Date** : 17 novembre 2026 · **Branche** : `phase-3-auth` (créée depuis `phase-2-database`, dont elle dépend)

### Ce qui a été fait

- **Proxy** (`proxy.ts`, nom Next 16 du middleware) : rafraîchissement de la session Supabase à chaque requête (`@supabase/ssr`, `getClaims()`), en-tête `x-pathname` pour le paramètre `next` (valeur du client toujours écrasée).
- **Trois mises en page** :
  - `app/(public)` : en-tête simple et pied de page avec la mention obligatoire ;
  - `app/(app)` : session exigée (sinon `307 /connexion?next=…`), compte suspendu bloqué avec message, en-tête avec navigation, solde (`wallets`) et menu utilisateur (Profil, Administration si admin, Déconnexion) ;
  - `app/admin` : `is_admin()` vérifié côté serveur, sinon **404** (visiteur, utilisateur, admin suspendu).
- **Pages** : `/inscription` (avec écran « Vérifiez votre boîte mail »), `/connexion` (retour vers `next`), `/mot-de-passe-oublie`, `/reinitialiser-mot-de-passe`, `/auth/callback` (flux PKCE `?code=` et `?token_hash=&type=`), `/profil` (nom, pays, téléphone, fuseau ; mot de passe ; déconnexion), `/tableau-de-bord` minimal, `/cgu` et `/jeu-responsable` (textes provisoires section 11), `/admin` minimal. L'accueil redirige un utilisateur connecté vers `/tableau-de-bord`.
- Pages provisoires « Bientôt disponible » pour `/matchs`, `/competitions`, `/mes-pronostics`, `/portefeuille`, `/recharger` (cibles de la navigation).
- **Formulaires** : schémas Zod partagés (`lib/auth/schemas.ts`) validés dans le navigateur et dans les Server Actions (`lib/auth/actions.ts`) ; erreurs Supabase traduites en français (`lib/auth/errors.ts`) sans révéler si un e-mail a un compte.
- **Promotion `ADMIN_EMAILS`** (`lib/auth/admin-promotion.ts`) : au callback et à chaque connexion, rôle `user` → `admin` avec la clé secrète, journalisé dans `admin_audit_log` ; ne bloque jamais la connexion.
- **Utilitaires** `lib/auth/session.ts` : `getCurrentUser()`, `requireUser()`, `requireAdmin()` (profil typé).
- **Tests** : unitaires (schémas Zod, `safeNextPath`, promotion admin simulée, formatage, env) — 35 au total ; intégration `tests/security/admin-access.test.ts` (application démarrée + vraie session Supabase : 404 sur `/admin` pour un utilisateur, 200 pour un admin, 404 pour un admin suspendu, message pour un compte suspendu, redirections).
- `docs/database.md` : promotion admin automatique et commande SQL manuelle (avec journal d'audit).

### Vérifications effectuées (localement, Supabase volontairement injoignable)

- Codes HTTP : `/tableau-de-bord`, `/profil`, `/matchs` → `307 /connexion?next=…` (encodé) ; `/admin` → `404` ; callback invalide → `307 /connexion?erreur=lien-invalide` ; en-tête `x-pathname` falsifié ignoré ; `?next=https://…` neutralisé.
- Navigateur (Playwright, 390 px) : erreurs Zod en français sous chaque champ, Bénin par défaut, case CGU obligatoire, message d'erreur serveur affiché, e-mail conservé et mot de passe vidé après une erreur.

### Décisions prises

- **Cache Components désactivé** (`next.config.ts`) : avec lui, toute lecture de session doit être en streaming derrière `<Suspense>`, et un `notFound()`/`redirect()` arrivé après le début du flux ne change plus le code HTTP (un non-admin recevrait 200 au lieu de 404). Désactivé, les contrôles bloquent le rendu, donnent de vrais 307/404, et rien d'utilisateur n'est mis en cache côté serveur (règle n° 8).
- `getCurrentUser()` appelle `connection()` : les pages dépendant de la session ne sont jamais pré-rendues au build (constaté sur un build sans variables).
- `getServerEnvKeys([...])` : validation des seules variables nécessaires (la promotion admin ne dépend plus des clés OpenAI/API-Football).
- `NEXT_PUBLIC_APP_URL` devient **facultative** : l'origine des liens d'e-mail est lue sur la requête (fonctionne sur chaque URL de prévisualisation).
- Callback d'authentification à `/auth/callback` (route technique, pas une page).
- Liste de pays : Afrique francophone + diaspora fréquente (codes ISO, libellés via `Intl`), Bénin par défaut ; fuseaux : liste courte, `Africa/Porto-Novo` par défaut.
- Correction d'un bug hérité de shadcn : la police Geist n'était pas appliquée (variable `--font-sans` circulaire).

### Écarts avec le cahier des charges / le prompt

- « Middleware » → `proxy.ts` (renommage imposé par Next 16, même rôle).
- Le changement de mot de passe depuis le profil ne redemande pas l'ancien (Supabase ne l'exige pas par défaut) ; option « Secure password change » activable dans Supabase si souhaité.
- Le tableau de bord minimal renvoie vers des pages provisoires (construites en phases 5 à 9).

### Dettes techniques / points ouverts

- **E-mails Supabase** : le service d'envoi par défaut de Supabase est **fortement limité** (quelques e-mails par heure, destiné aux tests). Un **SMTP personnalisé** (Resend, Brevo, Postmark, SES…) sera nécessaire en production — **phase 12**. Les modèles d'e-mails (confirmation, réinitialisation) devront aussi être traduits en français.
- **Configuration Supabase Auth à faire par le porteur du projet** : *Site URL* et *Redirect URLs* (voir le résumé de phase).
- **Variables Vercel** : celles créées par l'intégration Supabase ne ciblent que *Production* ; à étendre à *Preview* pour tester les branches.
- Tests d'intégration HTTP exécutés en CI seulement (clé secrète requise) ; secrets GitHub encore à ajouter.
- Pas encore de limitation de débit propre à l'application (on s'appuie sur celle de Supabase Auth).

### Prochaine phase

**Phase 4 — Synchronisation** : client API-Football, tâches `sync-*`, Supabase Cron, journal `sync_runs`. Prérequis : clé API-Football, `CRON_SECRET`, et réglage de la protection Vercel pour `/api/cron/*`.

---

## Phase 4 — Synchronisation

**Date** : 17 novembre 2026 · **Branche** : `phase-4-sync` (créée depuis `phase-3-auth`)

### Ce qui a été fait

- **Client API-Football** (`lib/api-football/`, serveur uniquement) : appel générique typé (Zod), `x-apisports-key`, `timezone=UTC`, délai de 15 s, 2 nouvelles tentatives (1 s, 2 s) sur erreur réseau/429/5xx, lecture du quota (en-têtes) et du champ `errors` (réponse 200 en erreur = échec sans nouvelle tentative), **garde-fou budgétaire** avant chaque requête (somme de `sync_runs.api_calls` du jour UTC ≥ `API_FOOTBALL_DAILY_BUDGET` → refus sans appel).
- Schémas Zod `/leagues`, `/teams`, `/fixtures`, `/standings`, `/status` et convertisseurs purs vers nos tables (`convert.ts`).
- **Tâches** (`lib/sync/`) : `syncCompetitions`, `syncFixtures`, `syncStandings`, `syncResults` ; exécuteur commun qui journalise dans `sync_runs` (début, fin, statut `success`/`partial`/`failed`, appels — mis à jour après chaque appel —, éléments, quota, erreurs) et coupe avant la limite de temps.
- **Route** `app/api/cron/[job]/route.ts` : GET/POST, `Authorization: Bearer CRON_SECRET` comparé en temps constant (SHA-256 + `timingSafeEqual`), 401 sinon, 404 tâche inconnue, résumé JSON, `maxDuration = 60`.
- **Migrations** : colonne `competitions.coverage` ; `pg_cron` + `pg_net`, fonction `private.invoke_sync_job()` qui lit `app_url`, `cron_secret` (et `vercel_bypass_secret`) dans **Vault**, 4 tâches planifiées. Appliquées au projet dev (tâches actives mais inertes tant que Vault est vide).
- **Action admin** `runSyncJobAction(job)` (`requireAdmin()`, journal d'audit) pour la phase 10.
- **Scripts** : `npm run discover:leagues` (écrit `docs/leagues.md` / `docs/leagues.json`, rien en base de données métier) et `npm run sync -- <tâches>`.
- **Workflow GitHub** « API-Football (lancement manuel) » : exécute ces scripts avec les secrets du dépôt et enregistre les réponses brutes en artefact.
- **Tests** : 56 tests unitaires (convertisseurs, garde-fou budgétaire, nouvelles tentatives, erreurs dans un 200, authentification cron) sur des réponses enregistrées.
- `docs/sync.md` : fonctionnement, commandes Vault, requêtes de vérification, protection Vercel.

### Vérifications effectuées

- Route en local : 401 sans en-tête / mauvais secret / secret sans « Bearer », 404 tâche inconnue, 405 autre méthode, erreur propre si Supabase indisponible.
- Supabase dev : migrations appliquées, `cron.job` contient les 4 tâches aux bonnes fréquences.

### Décisions prises

- `competitions.coverage` (jsonb) ajoutée : décide de `sync-standings` (type `league` ou couverture classement) et servira à la phase 6 (`predictions`, `injuries`).
- `is_published` n'est jamais envoyé par la synchronisation (choix de l'admin préservé) ; `original_kickoff_at` = premier coup d'envoi connu (détection des reports > 48 h, RG-F5-7).
- `ft_home/ft_away` = `score.fulltime` d'API-Football (score à 90 min + temps additionnel, RG-F4-1).
- Protection Vercel : en-tête `x-vercel-protection-bypass` optionnel envoyé par pg_net (secret Vault).
- Exécutions manuelles via GitHub Actions (déclencheur par fichier `.github/api-football-request` sur les branches `phase-*`, car `workflow_dispatch` n'apparaît que sur `main`).

### Écarts / points bloqués

- **Clé API-Football non fournie à la session** : le script de découverte, l'insertion des compétitions et la synchronisation réelle (étapes 2, 3 et 9 du prompt) **n'ont pas encore été exécutés**. Ils le seront via GitHub Actions dès que les secrets seront ajoutés.
- Réponses de test **construites d'après la documentation** (valeurs fictives) ; à remplacer par les réponses réelles de l'artefact du workflow.

### Dettes techniques

- Les tâches build-contexts, generate-predictions, settle-predictions arrivent en phases 6 et 9.
- Pas encore de purge de `sync_runs` / `net._http_response` (à prévoir).
- `npm audit` : dépendances de développement (inchangé).

### Prochaine phase

**Phase 5 — Catalogue** : compétitions, matchs à venir, fiche match gratuite.

---

## Phase 5 — Catalogue

**Date** : 17 novembre 2026 · **Branche** : `phase-5-catalog` (créée depuis `phase-4-sync`)

### Ce qui a été fait

- `lib/utils/dates.ts` : fuseau de l'utilisateur (`profiles.timezone`, sinon `DEFAULT_TIMEZONE`, sinon Africa/Porto-Novo), formats français (« sam. 22 nov. à 16:00 »), « Aujourd'hui / Demain / Hier » sur le calendrier de l'utilisateur, périodes de `/matchs`, regroupement par jour.
- `lib/utils/match-status.ts` : libellés français des statuts API-Football et catégorie (à venir, en cours, terminé, annulé ou reporté).
- Migration `catalog_functions` : `is_fixture_visible`, `fixtures_with_prediction_flag` (booléen seulement), `get_fixture_public_context` (forme, classement, confrontations ; dossier lu par liste blanche), index (équipe, date) pour la forme et les confrontations.
- `lib/catalog/` : requêtes en lecture seule avec le client utilisateur (RLS), jointures PostgREST (compétition + équipes en une requête), un seul appel pour toutes les pastilles, limites (60 matchs à venir, 10 résultats, 300 matchs par période, 500 pastilles).
- Pages : `/competitions` (Championnats / International, nombre de matchs sur 7 jours), `/competitions/[slug]` (onglets Matchs à venir groupés par date, Classement si disponible, 10 derniers Résultats), `/matchs` (`?periode=aujourdhui|demain|7-jours`, `?competition=<slug>`, groupé par compétition puis par heure, pastille « Pronostic disponible »), `/matchs/[id]` (en-tête, score final et mi-temps après le match, Forme V/N/D, Classement, Confrontations directes, emplacement « Pronostics IA », mention légale). Squelettes de chargement, états vides explicites, métadonnées françaises.
- **404** : match non publié, de compétition inactive, inexistant ou identifiant invalide ; compétition inactive ou inexistante.
- Tests : 83 tests unitaires (dont dates avec changements de jour et heure d'été, statuts) ; intégration `tests/security/catalog.test.ts` (aucune clé de pronostic dans le contexte public, `null` pour un match invisible, pastille booléenne, pages 200/404).

### Vérifications effectuées

- SQL (transaction annulée) : forme calculée correctement (V/N/D, prolongations prises en compte, matchs non terminés ignorés), confrontations complétées par le dossier sans champ superflu, **aucune fuite** (`provider_prediction`, `advice`, sélection, probabilités, explication), `null` pour un match caché ou d'une compétition inactive, pastille limitée aux matchs visibles.
- Expérience Next.js : `notFound()` dans une **mise en page** donne un vrai **404** même avec `loading.tsx`, alors que dans la page (sous le squelette) il donne **200**. D'où les mises en page `competitions/[slug]/layout.tsx` et `matchs/[id]/layout.tsx` qui vérifient l'existence avant le squelette (requête mise en cache pour la requête en cours).
- Sans session : toutes les pages du catalogue redirigent vers `/connexion?next=…` (307).

### Décisions prises

- Les fonctions du catalogue sont `SECURITY DEFINER` et exécutables par `anon` (alerte Supabase acceptée, données déjà publiques + booléen).
- Forme : matchs terminés en base d'abord (toutes compétitions), sinon la forme du classement ou du dossier (`last5`).
- Logos API-Football affichés via `next/image` **non optimisé** (pas de consommation du quota d'images Vercel Hobby).
- Filtre de compétition par formulaire GET (fonctionne sans JavaScript).
- Les anciens index simples `fixtures_home_team_id_idx` / `fixtures_away_team_id_idx` sont conservés (suppression refusée lors de l'application).

### Écarts / limites

- **Aucune donnée réelle en base** tant que la découverte et la synchronisation (phase 4) n'ont pas tourné : les pages affichent leurs états vides. La navigation jusqu'à la fiche d'un match réel (critère de validation) reste à vérifier après la synchronisation.
- Tests d'intégration exécutés en CI seulement (secrets GitHub requis).
- Le score affiché après un match est le score final (prolongations comprises) ; le statut précise « après prolongations » ou « aux tirs au but ». Le score des tirs au but n'est pas stocké.

### Prochaine phase

**Phase 6 — Moteur IA** : dossiers de match (`build-contexts`), prompt v1, appel OpenAI, validation Zod, stockage.

---

## Phase 6 — Moteur IA

**Date** : 17 novembre 2026 · **Branche** : `phase-6-ai` (créée depuis `phase-5-catalog`)

### Ce qui a été fait

- **Dossier de match** (`lib/ai/context/`) : `buildMatchContext()` appelle `/predictions` et `/injuries` via le client API-Football (garde-fou budgétaire ; appel sauté si la compétition ne le couvre pas), lit classement, derniers résultats et confrontations en base, enregistre `match_contexts.raw` et `summary` au format de la section 8 (dont `data_quality`). Résumeur pur testé sur un match de championnat et un amical international.
- **Prompt v1** (`lib/ai/prompts/v1.ts`, `PROMPT_VERSION = 'v1'`) : analyste rigoureux, données du dossier uniquement, rien d'inventé, terrain neutre, amicaux moins fiables, prédiction d'API-Football = simple indice, aucun « sûr / garanti / certain », règles de cohérence entre marchés rappelées.
- **Schéma de sortie** (`lib/ai/schema.ts`) : Zod = source unique ; JSON Schema strict dérivé (`z.toJSONSchema` + toutes propriétés obligatoires, `additionalProperties: false`, mots-clés non garantis retirés et revérifiés par Zod).
- **Appel OpenAI** (`lib/ai/generate.ts`, SDK officiel) : `OPENAI_MODEL`, température 0,3 (omise pour les modèles de raisonnement qui la refusent), `response_format` strict, 60 s max, tokens et coût estimé (`lib/ai/pricing.ts`, tarifs configurables).
- **Validation** (`lib/ai/validate.ts`) : entiers 0-100, 1N2 à 100 ±1 puis normalisé, sélection 1N2 = issue la plus probable, score exact cohérent avec OVER/UNDER, BTTS et 1N2, sélections binaires ≥ 50 %, `high` interdit (amical ou historique mince), mots interdits. Un seul nouvel essai avec les erreurs, sinon statut `failed`.
- **Enregistrement** : migration `ai_generation` — fonction SQL `save_ai_generation()` (une transaction, `service_role` uniquement) : une ligne par marché **actif** (libellé français clair, `published`, `pending`, version, `prompt_version`), `prediction_analyses`, `ai_generation_runs` ; mode `initial` refusé si des pronostics existent ; mode `regenerate` refusé s'il existe un déblocage ou un pronostic figé, archive dans `prediction_revisions`, version + 1.
- **Tâches** `build-contexts` et `generate-predictions` (route cron + Supabase Cron toutes les heures, :11 et :31), lots de 5, limite `AI_DAILY_GENERATION_LIMIT`, pas plus de 2 échecs par match et par jour.
- **Régénération admin** `regeneratePredictions(fixtureId)` (`lib/ai/actions.ts`, `requireAdmin()`, journal d'audit).
- **Script** `npm run ai:sample` et tâches `build-contexts`, `generate-predictions`, `ai-sample` dans le workflow GitHub.
- **Tests** : 120 tests unitaires (dont 37 pour le moteur IA : résumeur, validation valide/invalide, JSON Schema strict, libellés, coût, appel OpenAI simulé avec nouvel essai et abandon).
- `docs/ai.md`.

### Vérifications effectuées

- SQL (transaction annulée) : `save_ai_generation` enregistre 3 marchés et ignore un marché désactivé (noté dans le run), refuse un 2e enregistrement initial, régénère avec archivage (3 révisions) et version 2, refuse la régénération dès qu'un déblocage existe, refuse l'appel par un utilisateur connecté (42501).
- Supabase Cron : 6 tâches planifiées (dont `build-contexts` et `generate-predictions`).

### Décisions prises

- Enregistrement dans une fonction SQL (vraie transaction, impossible avec des appels REST successifs).
- Dossier : `home_record` pour l'équipe qui reçoit, `away_record` pour celle qui se déplace ; `is_neutral_venue` déduit (phase finale d'un tournoi de sélections).
- Validation renforcée au-delà de la section 8 : score exact aussi cohérent avec le 1N2, sélections binaires ≥ 50 %.
- Délai OpenAI réduit dynamiquement pour rester sous `maxDuration` (60 s) de la route cron ; les lots de 5 sont un maximum par exécution.
- Pas de modèle OpenAI imposé dans le code ni le workflow : `OPENAI_MODEL` obligatoire.

### Écarts / points bloqués

- **Génération réelle sur 3 matchs (étape 9) non exécutée** : pas de clé OpenAI ni API-Football dans la session, et aucune donnée de match en base tant que la synchronisation (phase 4) n'a pas tourné. Prête via le workflow (tâche `ai-sample`) dès que les secrets sont ajoutés. Le prompt v1 n'a donc pas encore été confronté à de vraies réponses.
- Réponses `/predictions` et `/injuries` de test construites d'après la documentation (à remplacer par les réponses réelles de l'artefact).
- Tarifs OpenAI indicatifs (à vérifier).

### Dettes techniques

- `regeneratePredictions` peut dépasser la durée par défaut d'une Server Action sur Vercel : à appeler depuis une page avec `maxDuration` suffisant (phase 10).
- Pas encore de purge des anciens `match_contexts.raw` (volumineux).

### Prochaine phase

**Phase 7 — Crédits et déblocage** : portefeuille, prix (`get_unlock_price`), `unlock_prediction`, `get_fixture_predictions`, affichage des pronostics sur la fiche match, les 5 tests obligatoires de la section 11.

---

## Phase 7 — Crédits et déblocage

Branche `phase-7-credits`.

### Ce qui a été fait

- **Migration `credits_unlock`** (`20261117223746`) : `get_unlock_price`, `unlock_prediction`, `get_fixture_predictions`, `admin_adjust_balance` ; helpers dans le schéma `private` ; toutes en `SECURITY DEFINER`, `search_path = ''`, `auth.uid()` ; `EXECUTE` retiré à `public`/`anon`, accordé à `authenticated` (+ `service_role` pour le prix et l'ajustement) ; exception : `get_fixture_predictions` exécutable par `anon` (demandé). Index `unlocks (user_id, fixture_id)`.
- **`lib/credits/`** : schémas Zod, traduction des codes en français, lectures (`getFixturePredictions`, `getUnlockPrice`, `getWalletBalance`, `listTransactions`), Server Actions `unlockPredictionAction` et `adminAdjustBalanceAction` (cette dernière sera branchée à l'admin en phase 10).
- **Fiche match** : bloc « Pronostics IA » (`components/predictions/`) — carte verrouillée (cadenas, nom, prix, « Débloquer ») ou débloquée (sélection, barre de probabilité, trois barres pour le 1N2, badge de confiance Faible/Moyen/Élevé, explication, résultat si réglé) ; « Débloquer le match complet » avec prix effectif (prix barré expliqué si déduction) ; fenêtre de confirmation (prix, solde actuel, solde après) ; « Recharger » vers `/recharger?next=/matchs/[id]` si solde insuffisant ; bouton désactivé pendant le traitement ; message de succès ; `router.refresh()` met à jour cartes, analyse et solde de l'en-tête ; analyse globale (résumé + facteurs clés) quand accessible ; après le coup d'envoi, plus de bouton et « Les déblocages sont fermés pour ce match ». Rendu dynamique, rien en cache.
- **`/portefeuille`** : solde, « Recharger », historique paginé (20 par page), date locale, type en français, libellé, montant coloré +/−, solde après.
- **Tests** : 14 tests unitaires (`lib/credits/credits.test.ts`, total 134) ; 10 tests d'intégration `tests/credits/unlock.test.ts` (`npm run test:credits`, ajoutés au job CI « Tests de sécurité »).

### Vérifications effectuées (base DEV, transaction annulée via SQL)

| # | Scénario | Résultat |
|---|---|---|
| 1 | Déblocage normal (1N2, 10 crédits) | `ok`, solde 8, transaction `unlock` −2 / `balance_after` 8 / référence `fixture`, libellé « Déblocage : Arsenal T – Chelsea T, Résultat du match (1N2) », unlock créé, `is_locked = true` ; 2e appel → `ALREADY_UNLOCKED` |
| 2 | 5 appels simultanés | **non reproductible via SQL** (une seule connexion) : garanti par `FOR UPDATE` + vérification après verrou + contrainte d'unicité ; test d'intégration prêt (CI) |
| 3 | Solde insuffisant (0 crédit, score exact à 3) | `INSUFFICIENT_BALANCE`, solde 0 inchangé, aucune transaction |
| 4 | Match commencé | `MATCH_STARTED` |
| 5 | Match complet après le 1N2 | prix 5 (7 − 2), déduction 2 ; débit 5, solde 3 ; BTTS ensuite → `ALREADY_UNLOCKED` ; tout le contenu et l'analyse visibles |
| 6 | `get_fixture_predictions` sans déblocage | utilisateur et anonyme : 4 marchés, prix, aucun champ de contenu, analyse `null`, aucun texte secret |
| 7 | Lecture directe `predictions` / `prediction_analyses` | 0 ligne (anonyme et utilisateur) |
| 8 | `admin_adjust_balance` par un non-admin | `FORBIDDEN` ; anonyme : `permission denied` sur `unlock_prediction` |

### Décisions prises

- Erreurs métier en JSON (pas d'exception) pour que la Server Action affiche un message précis ; seule la course sur la contrainte d'unicité lève une exception (annulation du débit).
- Un match complet entièrement déduit (prix 0) crée un accès sans transaction (montant 0 interdit par la contrainte).
- Matchs reportés/annulés : `NOT_AVAILABLE` ; en cours : `MATCH_STARTED`.
- Un marché acheté reste visible par l'acheteur même si le marché est ensuite désactivé.
- `admin_adjust_balance` accepte aussi `service_role` (préparation des tests, tâches serveur).

### Écarts / points ouverts

- **Tests d'intégration non exécutés dans cette session** : pas de clé `service_role` disponible ici. Ils tournent dans le job CI dès que les secrets `SUPABASE_DEV_URL`, `SUPABASE_DEV_ANON_KEY`, `SUPABASE_DEV_SERVICE_ROLE_KEY` sont ajoutés au dépôt.
- La fiche match reste réservée aux utilisateurs connectés (phase 5) ; la fonction fonctionne déjà pour les visiteurs.
- `/recharger` est encore un écran « bientôt » (phase 8).

### Dettes techniques

- `rls_auto_enable()` (fournie par Supabase) apparaît exécutable par `anon` dans le conseiller : à examiner en recette.

### Prochaine phase

**Phase 8 — Recharge simulée** : packs, `PaymentProvider` `mock`, `apply_topup`, page de résultat.

---

## Phase 8 — Recharge

Branche `phase-8-topup` (partie de `phase-7-credits`).

### Ce qui a été fait

- **Migration `topups`** (`20261118052343`) : `create_topup(pack_id, provider)` (utilisateur ; `auth.uid()`, maintenance, compte suspendu, pack actif, montants lus en base, 10 recharges en attente max par heure) et `apply_topup(topup_id, status)` (`service_role` uniquement ; verrous recharge puis portefeuille ; idempotente ; `succeeded`, `failed`, `cancelled`).
- **`lib/payments/`** : interface `PaymentProvider` (`createCheckout`, `handleWebhook`, `getStatus` facultatif), registre selon `PAYMENT_PROVIDER` (`mock`, `fedapay`, `kkiapay` ; seuls les vrais fournisseurs ne sont pas implémentés), règle RG-F6-3, fournisseur `mock` (notifications HMAC-SHA256 horodatées, 5 min de tolérance), traitement commun des webhooks, `README.md` (ajout de FedaPay / KkiaPay).
- **Pages** : `/recharger` (packs actifs, bonus mis en avant, prix « 2 500 FCFA », solde, `next` conservé, message de maintenance), `/recharger/paiement-simule/[topupId]` (pack, montant, « Simuler un paiement réussi », « Simuler un échec », « Annuler »), `/recharger/resultat?topup=…&next=…` (succès / échec / annulé / en attente avec rafraîchissement toutes les 3 s pendant 30 s, nouveau solde, retour vers `next`), route `POST /api/payments/webhook/[provider]`. Bandeau « Paiement de test » sur les trois pages quand le mock sert.
- `formatXof` : « 2 500 FCFA » (au lieu de « F CFA »). Nouvelle variable facultative `PAYMENT_MOCK_SECRET`.
- **Tests** : 10 tests unitaires (`lib/payments/payments.test.ts` : signature valide / invalide / absente / expirée, secret, règle RG-F6-3, entrée de la recharge) — total 144 ; 6 tests d'intégration `tests/payments/topup.test.ts` (`npm run test:payments`, ajoutés au job CI).

### Vérifications effectuées

SQL sur la base DEV (transaction annulée) :

| Scénario | Résultat |
|---|---|
| `create_topup` (pack Standard) | `pending`, 25 crédits, 3 bonus, 2 500 XOF lus en base |
| `apply_topup(succeeded)` | solde 0 → 28, transaction `topup` +28 / `balance_after` 28, « Recharge : pack Standard (25 crédits + 3 bonus) », `completed_at` |
| Même appel une 2e fois | `already_processed: true`, aucun nouveau crédit ; `failed` ensuite ignoré |
| `apply_topup(failed)` puis `succeeded` | statut `failed`, aucun crédit, le succès tardif est ignoré |
| `apply_topup` par un utilisateur / `create_topup` par un anonyme | `permission denied` |
| Insertion / modification directe de `topups` par l'utilisateur | `permission denied` |
| Mode maintenance | `create_topup` → `MAINTENANCE` |
| Fournisseur inconnu / pack inexistant | `INVALID_INPUT` / `NOT_AVAILABLE` |

Route locale (`next start`) : notification non signée ou mal signée → 401 ; fournisseur inconnu ou non configuré (`paypal`, `fedapay`) → 404 ; `GET` → 405 ; pages de recharge sans session → 307 vers `/connexion?next=…`.

### Décisions prises

- `create_topup` en SQL (session utilisateur) plutôt qu'une insertion avec la clé secrète : montants lus en base, contrôles au même endroit que les autres règles.
- `provider_ref` renseigné ensuite par le serveur avec la clé secrète (l'utilisateur ne doit pas pouvoir choisir la référence qui sera créditée).
- Les boutons du mock passent par une Server Action qui calcule la signature côté serveur et appelle **le même traitement** que la route webhook (sans requête réseau : la protection des déploiements Vercel bloquerait un appel HTTP vers soi-même). La route reste appelable de l'extérieur avec une signature valide.
- Un seul mouvement `topup` par recharge (crédits + bonus), libellé détaillé.
- « Production » = `VERCEL_ENV=production` ; hors production, le mock reste disponible même si un vrai fournisseur est configuré (tests).

### Écarts / points ouverts

- Libellés des boutons du mock : ceux du prompt (« Simuler un paiement réussi », « Simuler un échec », « Annuler ») plutôt que « Payer / Échec / Annuler » du cahier des charges (même fonction).
- **Tests d'intégration non exécutés dans cette session** (pas de clé `service_role`) : ils tournent en CI avec les secrets `SUPABASE_DEV_*`.
- La prévisualisation Vercel n'a toujours pas les variables `SUPABASE_SERVICE_ROLE_KEY` et `CRON_SECRET` / `PAYMENT_MOCK_SECRET` en environnement Preview : sans elles, la recharge échoue (« Impossible de créer la recharge ») à l'étape `provider_ref`.

### Dettes techniques

- Pas de purge des recharges `pending` abandonnées (à faire avec l'admin, phase 10).
- Contrôle de cohérence solde = somme des transactions (RG-F6-4) : page admin, phase 10.

### Prochaine phase

**Phase 9 — Résolution et suivi** : `settle-predictions`, `refund_fixture`, Mes pronostics, Performances.

---

## Phase 9 — Résolution et suivi

Branche `phase-9-settlement` (partie de `phase-8-topup`).

### Ce qui a été fait

- **Règles pures** `lib/settle/rules.ts` : une fonction par marché (`MATCH_RESULT`, `EXACT_SCORE`, `OVER_UNDER_2_5`, `BTTS`) → `won` / `lost`, sur le score au temps réglementaire (`ft_home`, `ft_away`) ; `regulationScore()` (RG-F7-1), `successRate()` (RG-F8-1). **Couverture 100 %** (lignes, branches, fonctions). Table de cas partagée `tests/fixtures/settlement-cases.json` (37 cas : 0-0, 1-1, 2-1, 3-0, 1-2 et match AET).
- **Migration `settlement`** (`20261118053930`) : `settle_outcome` (miroir SQL), `settle_fixture`, `refund_fixture` (`service_role` uniquement, idempotentes), `get_performance_stats` (public), `get_my_predictions` (utilisateur), `get_fixture_predictions` complété (résultat seul après résolution), index des pronostics en attente, Supabase Cron `settle-predictions` à :05, :20, :35, :50.
- `fixtures.original_kickoff_at` **existait déjà** (phase 2) et est rempli à la première synchronisation (`lib/api-football/convert.ts`) : aucune colonne ajoutée.
- **Tâche `settle-predictions`** (`lib/sync/jobs-settle.ts`) : résolution puis remboursements, journalisée dans `sync_runs`, sans clé API-Football requise ; ajoutée à la route cron, au script `npm run sync` et au workflow GitHub.
- **Pages** : `/mes-pronostics` (match complet développé, filtres « À venir » / « Terminés », statut En attente / Gagné / Perdu / Annulé et remboursé, score final avec prolongation signalée, taux personnel), `/performances` publique (global, 30 jours, par type, par compétition, 20 derniers résolus si `reveal_after_match`, avertissement sous 50 pronostics résolus, message si indisponible), tableau de bord complet (solde, Recharger, 8 matchs à venir sous 48 h avec pronostic, 5 derniers pronostics, lien Performances), badges Gagné / Perdu / Annulé sur la fiche match, lien « Performances » dans le pied de page.
- **Tests** : 50 tests unitaires (`lib/settle/`) — total 194 ; tests d'intégration `tests/settlement/` (`npm run test:settlement`, ajoutés au job CI).

### Vérifications effectuées (base DEV)

- **Test croisé** : `settle_outcome` = résultat attendu sur les **37/37** cas de la table partagée ; sélection invalide ou marché inconnu → `NULL`.
- Scénario complet (transaction annulée) :

| Scénario | Résultat |
|---|---|
| Match FT 2-1, 4 pronostics | 4 `won` ; rejoué : `settled: 0` |
| Match AET 1-1 (2-1 a.p.) | 1N2 « 1 » perdu, « 2-1 » perdu, OVER perdu, BTTS gagné (temps réglementaire) |
| Match non terminé | `settle_fixture` → `NOT_FINISHED` |
| Match annulé (déblocages 2 + 5 crédits) | 7 crédits rendus (2 transactions `refund`), 4 pronostics `void` ; rejoué : 0 |
| Reporté de 5 jours | remboursé (« match reporté ») |
| Reporté de 24 h | `NOT_ELIGIBLE`, pronostics toujours `pending` |
| Match terminé | `refund_fixture` → `NOT_ELIGIBLE` |
| Solde | 30 → 14 après déblocages → 23 après remboursements (9 rendus) |
| `get_my_predictions` | 9 lignes (match complet développé, doublon marché + match complet fusionné), `refunded: true` sur le match annulé |
| `get_performance_stats` (anonyme) | 5 gagnés, 3 perdus, 8 annulés (pronostics non achetés compris), par marché et par compétition corrects |
| Permissions | `settle_fixture` / `refund_fixture` refusées à un utilisateur ; `get_my_predictions` refusée à un anonyme |

- `/performances` accessible sans compte (200) ; `/mes-pronostics` et `/tableau-de-bord` → 307 vers `/connexion` sans session.

### Décisions prises

- Résultat seul (`result`) exposé par `get_fixture_predictions` une fois résolu, même sans déblocage : ni sélection ni explication, conforme à la règle 1 de sécurité.
- « Reporté sans date » : statut `PST` dont le coup d'envoi n'a pas été déplacé (ou date initiale inconnue) → remboursé.
- `refund_on_cancel = false` : pas de remboursement, mais les pronostics passent quand même à `void` (match non joué).
- Une sélection invalide n'est jamais résolue au hasard : le pronostic reste `pending` et l'erreur est journalisée.
- Taux de réussite arrondi au dixième ; les annulés sont affichés mais exclus du calcul.

### Écarts / points ouverts

- **Tests d'intégration non exécutés dans cette session** (pas de clé `service_role`, pas d'accès réseau à Supabase depuis la session) ; ils tournent en CI avec les secrets `SUPABASE_DEV_*`.
- Aucune donnée réelle en base (synchronisation en attente des secrets) : pages vides pour l'instant.
- La page publique `/performances` utilise l'en-tête public (liens « Se connecter / S'inscrire ») même pour un utilisateur connecté.

### Dettes techniques

- Un déblocage remboursé conserve l'accès au contenu (match annulé : sans conséquence).
- `get_performance_stats` calcule à la volée : prévoir une vue matérialisée si le volume grandit.

### Prochaine phase

**Phase 10 — Administration** : les 13 pages admin et le journal d'audit.

---

## Phase 10 — Administration

Branche `phase-10-admin` (partie de `phase-9-settlement`), 4 commits (SQL, pages et actions, tests, documentation).

### Ce qui a été fait

- **Migration `admin`** (`20261118060511`) : 13 fonctions `admin_*` (voir docs/database.md), chacune avec contrôle `is_admin()` et écriture dans `admin_audit_log`. Les autres écritures passent par la RLS admin existante puis `admin_log_action` (pas de clé secrète côté pages).
- **Mise en page** : barre latérale de 13 entrées (les 11 sections du cahier des charges + journal d'audit + retour à l'application) ; `requireAdmin()` dans la mise en page et dans chaque page ; tableaux shadcn avec recherche, filtres, tri et pagination côté serveur (paramètres d'URL).
- **Pages** :
  1. `/admin` : inscrits (total, 7 jours), crédits vendus / dépensés / remboursés / en circulation, chiffre d'affaires simulé, matchs < 48 h avec et sans pronostic, « À surveiller » (matchs du jour sans pronostic, tâches en erreur, générations IA en échec), quota API-Football.
  2. `/admin/competitions` : activer / désactiver, ordre, ajout par identifiant API-Football (vérification `/leagues`, 1 appel compté), « Synchroniser maintenant » (sync-fixtures + sync-standings).
  3. `/admin/matchs` (filtres compétition, période, statut, avec / sans pronostic, publication ; publier / masquer) et `/admin/matchs/[id]` : informations, dossier IA (JSON repliable), pronostics, déblocages et crédits encaissés, Régénérer (désactivé avec explication s'il y a un achat), Masquer / réafficher un marché, Modifier le texte (historisé), Générer maintenant (si aucun pronostic), Résoudre maintenant, Rembourser (confirmation + saisie de REMBOURSER + motif), historique des générations et des révisions.
  4. `/admin/pronostics` : filtres marché, compétition, statut, résultat, confiance ; taux de réussite du filtre courant.
  5. `/admin/utilisateurs` (recherche e-mail / nom / identifiant, tri, statut) et `/admin/utilisateurs/[id]` : profil, solde (avec contrôle de cohérence), transactions, déblocages, recharges ; Ajuster le solde, Suspendre / réactiver, Promouvoir admin (boîte de confirmation + saisie de PROMOUVOIR).
  6. `/admin/tarifs` : `pricing_mode`, prix de chaque marché et du match complet, surcharges par compétition (ajout, modification, suppression) ; avertissement si le match complet coûte plus que la somme des marchés.
  7. `/admin/packs` : créer (inactif), modifier, activer / désactiver, ordonner ; suppression refusée si le pack a été acheté.
  8. `/admin/transactions` : mouvements et recharges, filtres type / statut, période, utilisateur ; export CSV de la vue filtrée (`;`, BOM UTF-8, protection contre l'injection de formules) ; « Contrôle de cohérence » (RG-F6-4).
  9. `/admin/synchronisation` : historique `sync_runs` filtrable, quota restant, appels du jour, lancement manuel de chaque tâche avec résultat, état des tâches Supabase Cron.
  10. `/admin/ia` : historique des générations, tokens et coût par jour et par mois, taux d'échec, réussite par version de prompt.
  11. `/admin/parametres` : chaque clé de `app_settings` avec un champ adapté (interrupteur, nombre, liste, choix, JSON) et sa description ; activation des marchés.
  12. `/admin/journal` : journal d'audit (qui, quoi, quand, avant / après, motif).
- **Tests** : `lib/admin/actions/actions.test.ts` (les 26 Server Actions admin, découvertes automatiquement, refusent un non-admin avant tout accès aux données), `lib/admin/admin.test.ts` (colonnes et échappement CSV, paramètres d'URL, paramètres de l'application, avertissement de prix) — total 205 ; tests d'intégration `tests/admin/` (`npm run test:admin`, ajoutés au CI).

### Vérifications effectuées

- SQL (base DEV, transaction annulée) : les 14 fonctions admin (dont `admin_adjust_balance`) appelées par un utilisateur → `FORBIDDEN` ; un utilisateur ne lit pas le journal ; par un admin : vue d'ensemble, recherche par e-mail, fiche, ajustement +15 (et refus d'un solde négatif), suspension / réactivation, promotion / rétrogradation, refus sur soi-même (`SELF`), modification de texte historisée (1 révision), refus d'un texte trop court, masquage, résolution d'un match non terminé refusée, remboursement sans motif refusé puis effectué, contrôle de cohérence, 7 tâches Cron listées, statistiques IA ; **journal** : `adjust_balance, ban_user, unban_user, set_user_role ×2, edit_prediction_text, hide_prediction, settle_fixture, refund_fixture, update_pack`.
- `next start` sans session : les 15 routes admin (dont l'export CSV) répondent 404.

### Décisions prises

- Fonctions SQL `admin_*` en `SECURITY DEFINER` pour ce que la RLS ne permet pas (e-mails de `auth.users`, Supabase Cron, révisions, remboursement manuel) ; le reste par la RLS admin, sans clé secrète.
- Remboursement manuel possible quel que soit le statut du match (décision de l'admin, motif obligatoire), libellé « décision de l'administration ».
- Un pack créé est inactif par défaut ; une compétition ajoutée est inactive sauf choix contraire.
- « Synchroniser maintenant » lance sync-fixtures puis sync-standings (sync-competitions reste dans la page Synchronisation).

### Écarts / points ouverts

- **Pages non testées dans un navigateur avec un compte admin** : la session n'a ni accès réseau à Supabase ni compte admin. À vérifier sur la prévisualisation (variables Vercel Preview requises).
- Tests d'intégration en attente des secrets GitHub `SUPABASE_DEV_*`.
- Les actions longues (Générer maintenant, Régénérer, Synchroniser) peuvent dépasser la durée maximale d'une Server Action sur Vercel selon le forfait.

### Dettes techniques

- Filtre « avec / sans pronostic » de `/admin/matchs` calculé en mémoire (2 000 matchs au plus par filtre).
- Export CSV limité à 10 000 lignes.

### Prochaine phase

**Phase 11 — Recette** : tests de bout en bout (Playwright), audit de sécurité, corrections.

---

## Phase 11 — Recette

Branche `phase-11-qa` (partie de `phase-10-admin`).

### Ce qui a été fait

- **Audit de sécurité** ([docs/SECURITE.md](SECURITE.md)) :
  - requêtes réelles sur la base DEV avec les rôles `anon` et `authenticated` (lecture de 12 tables, 18 tentatives d'écriture, paramètres hostiles sur les fonctions, inventaire des droits d'exécution) ;
  - routes cron et webhook en HTTP ;
  - analyse du bundle client avec des secrets marqueurs ;
  - en-têtes de cache ;
  - `npm audit`.
  
  Nouveau test `tests/security/audit.test.ts` qui rejoue les attaques en CI.
- **Failles trouvées et corrigées** :
  1. un utilisateur pouvait modifier son `profiles.created_at` (antidater l'inscription) ;
  2. `profiles.timezone` acceptait n'importe quel texte sans limite ;
  3. `rls_auto_enable()` exécutable par `anon` / `authenticated` ;
  4. aucun en-tête de sécurité HTTP (clickjacking possible, `X-Powered-By` exposé) ;
  5. 10 vulnérabilités dans les dépendances de production (`shadcn` passé en dépendance de développement) et `minimatch` modéré (override) : **0 en production**.
- **Recette fonctionnelle** ([docs/RECETTE.md](RECETTE.md)) : 30 règles, exigences de la section 11, 32 pages. Écarts corrigés :
  - RG-F2-4 : fenêtre des matchs paramétrable (`fixtures_window_days`) ;
  - saison courante modifiable dans `/admin/competitions` ;
  - colonne « Dernière synchro » dans `/admin/matchs` ;
  - mention de la suppression de compte dans `/profil`.
- **Playwright** (`tests/e2e/`, `npm run test:e2e`, ajouté au CI) :
  - parcours utilisateur : inscription, confirmation contournée par le client admin, connexion, fiche match, refus faute de solde, recharge simulée, déblocage d'un marché, match complet à prix réduit, portefeuille, résolution simulée, Mes pronostics ;
  - parcours admin : prix, ajustement de solde, masquage d'un marché, journal d'audit ;
  - les deux vérifient l'absence d'erreur dans la console du navigateur.
- **Robustesse** : `lib/sync/runner.test.ts` couvre API-Football injoignable, API en erreur (lot qui continue), quota atteint (arrêt avant tout appel), exception inattendue et deux exécutions successives. S'y ajoutent les tests existants : nouvelles tentatives d'API-Football, échec d'OpenAI, idempotence de la résolution, du remboursement et des recharges.
- **Qualité** :
  - pages 404 et 500 en français (`not-found`, `error`, `global-error`) ;
  - états de chargement (tableau de bord, Mes pronostics, Portefeuille, Performances, pages admin de liste) ;
  - build sans avertissement ;
  - index vérifiés.
- **Nettoyage** : aucun `TODO`, aucun `console.log` hors scripts en ligne de commande ; README complet (installation, variables, commandes, tests, déploiement).
- **Tests** : 211 tests unitaires.

### Décisions prises

- Les vérifications de sécurité se font par requêtes réelles avec changement de rôle. La session n'a ni clé `service_role` ni accès réseau à Supabase hors des outils d'intégration. Les mêmes scénarios sont automatisés pour la CI.
- `loading.tsx` n'est pas placé sur les segments dont la page appelle `notFound()`, pour conserver de vrais codes 404 (constat de la phase 5).
- `picomatch` (ReDoS, outils de développement uniquement, aucune version corrigée publiée) est accepté et documenté.

### Écarts / points ouverts

- **Playwright et tests d'intégration non exécutés ici** : ils tournent en CI dès l'ajout des secrets `SUPABASE_DEV_*`.
- Critère « mises à jour seules pendant 7 jours » non vérifiable tant que la synchronisation réelle n'a pas tourné (secrets API-Football / OpenAI, variables Vercel Preview, secrets Vault).
- Temps de chargement non mesurés avec de vraies données (base vide) ; index vérifiés, requêtes bornées.

### Dettes techniques

- Index en double `admin_audit_log_created_idx` / `admin_audit_log_created_at_idx` (sans effet fonctionnel) : à supprimer lors d'une migration de maintenance.
- `picomatch` à mettre à jour dès qu'un correctif paraît.
- Avant la production : CAPTCHA à l'inscription si les crédits de bienvenue sont activés ; réglages Supabase Auth (confirmation d'e-mail, mots de passe divulgués).

### Prochaine phase

**Phase 12 — Mise en production** : projet Supabase de production, variables Vercel, forfait API-Football Pro, domaine.

---

## Phase 12 — Mise en production

**Dates** : 18 et 23 novembre 2026 · **Branche** : `main` (fusion accordée), puis `claude/laughing-franklin-0mmobb` (documentation) · Check-list détaillée : [PRODUCTION.md](PRODUCTION.md)

### Ce qui a été fait

- **Base de production** : `pronostics` (`pgeytactmugqskdzsxnw`), décision du porteur. 19 migrations et données de départ appliquées, RLS sur les 21 tables. Le second projet `pronostics-prod`, vide et inutilisé, a été supprimé par le porteur le 22/11.
- **Vercel** : les 11 variables applicatives sont posées en Production (clés API-Football et OpenAI, `OPENAI_MODEL`, `CRON_SECRET`, `PAYMENT_MOCK_SECRET`, `ADMIN_EMAILS`…), et le redéploiement est READY.
- **Supabase Cron** : les secrets Vault `app_url`, `cron_secret` et `vercel_bypass_secret` sont posés. Le secret de contournement Vercel est créé (« Supabase Cron »). Les 8 tâches tournent : `generate-predictions` et `settle-predictions` se sont exécutées seules, avec succès.
- **Administrateur** : le compte du porteur est promu, avec une écriture identique à `promoteIfAdminEmail` (journal d'audit n° 15).
- **Compétitions** : Premier League (39), LaLiga (140), Serie A (135), Bundesliga (78) et Ligue 1 (61) sont ajoutées et activées, et journalisées. `sync-competitions` a renseigné saison 2026 et logos.
- **Test de fumée HTTP** :
  - pages publiques en 200 ;
  - pages privées en 307 vers `/connexion?next=…` ;
  - `/admin` en 404 sans session ;
  - `/api/cron/*` en 401 sans secret ou avec un mauvais secret ;
  - en-têtes de sécurité présents (HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`).

### Décisions prises

- **Exception à la règle « aucun secret transmis à Claude Code »**, accordée par le porteur le 23/11 : Claude a généré `CRON_SECRET` et le secret de contournement, puis les a posés dans Vercel et dans Vault. Ces deux secrets peuvent être régénérés à tout moment.
- Promotion admin et ajout des compétitions faits en SQL, avec journalisation identique à celle des Server Actions. Le porteur n'arrivait pas à faire ces étapes dans les tableaux de bord.

### Points ouverts

- **Bloquant : la clé API-Football est sur le forfait gratuit.** API-Football répond « Free plans do not have access to this season, try from 2022 to 2024 » : ni équipes, ni matchs, ni pronostics. Le porteur activera le forfait Pro (environ 19 $/mois, 7 500 requêtes/jour). Il faudra ensuite relancer `sync-competitions`, `sync-fixtures`, `sync-standings`, `build-contexts` et `generate-predictions`, et vérifier le nom du modèle OpenAI (`gpt-6.2-sol`) au premier pronostic.
- **`pronostic-brown.vercel.app` est accessible publiquement.** La protection Vercel standard ne couvre pas le domaine de production. Avec `PAYMENT_PROVIDER=mock`, n'importe qui pourrait se créditer dès que l'envoi d'e-mails fonctionne. À traiter avant d'annoncer le site : désactiver les packs, protéger aussi la production, ou brancher le vrai paiement.
- À faire par le porteur : URL d'authentification Supabase (Site URL et Redirect URLs), modèles d'e-mails en français, SMTP personnalisé, sauvegardes.

### Dettes techniques

- Index en double `admin_audit_log_created_idx` / `admin_audit_log_created_at_idx` (déjà noté en phase 11).

### Prochaine étape

Activation du forfait API-Football Pro, première synchronisation complète et génération des pronostics. Ensuite : test de fumée utilisateur (inscription, recharge, déblocage) et clôture du MVP.

---

## Crédits v2 (lots 0 à 5)

**Dates** : 23 et 24 novembre 2026 · **Branche** : `claude/laughing-franklin-0mmobb` · Plan et décisions : [PLAN-credits-v2.md](PLAN-credits-v2.md)

**Statut : EN PRODUCTION depuis le 24/11/2026** (accord du porteur) : 6 migrations appliquées à `pronostics` (25 au total, RLS sur les 25 tables), contrôle fonctionnel en transaction annulée (journal immuable, notification, résolution), `main` fusionnée, déploiement Vercel `dpl_JCUcSCdrLtuxNpVFfaGTqBF7fqpv` READY, aucune erreur d'exécution. Test de fumée HTTP : pages publiques 200, pages privées 307 vers /connexion, admin 404 sans session, cron 401 sans secret.

### Ce qui a été fait

- **Lot 0** : projet Supabase de test `pronostics-dev` (`mumyxqitlazkpjmcxfjm`), 18 migrations sur 19 (`health_monitoring` en attente d'une confirmation du porteur), données de départ.
- **Lot 1** : journal des crédits immuable ; notifications (cloche, page) ; portefeuille filtré avec totaux ; reçus de paiement.
- **Lot 2** : packs Starter → VIP datés ; codes promo ; moyens de paiement ; annulation d'une transaction par l'admin ; page Revenus.
- **Lot 3** : génération IA à la demande, mutualisée, avec réservation des crédits (jamais de débit sans résultat).
- **Lot 4** : 6 nouveaux types d'analyses (prompt v2), résolution TS + SQL (75 cas croisés).
- **Lot 5** : pronostic acheté figé (déclencheur), historique détaillé, suivi admin des générations.
- **Relecture** : 2 défauts corrigés (double remboursement possible, accès sur match annulé pendant l'analyse).

### Vérifications

Lint, types, 290 tests unitaires, build ; chaque migration rejouée en SQL sur la base de test (scénarios dans des transactions annulées) ; parcours dans un navigateur (portefeuille, reçus, notifications, promotions, revenus, annulation, génération, historique).

### Points ouverts

- Appel réel à l'IA non testé : il faut des matchs réels (forfait API-Football Pro).
- Prix du match complet resté à 7 crédits pour 10 marchés (22 crédits au détail) : à fixer par le porteur dans `/admin/tarifs`.
- Prix des packs Pro et VIP à fixer, puis à activer.
- Lot B (corners, cartons, combinés) : en production depuis le 24/11 (voir ci-dessous).

## Crédits v2, lot B — corners, cartons, combiné IA (24/11/2026)

Statut : **EN PRODUCTION (24/11/2026)** : migration appliquée sur `pronostics` après essai dans une transaction annulée, code fusionné dans `main`, déploiement Vercel `READY`, aucune erreur d'exécution.

### Fait

- 3 nouveaux types : **plus/moins de 9,5 corners**, **plus/moins de 4,5 cartons** (jaunes + rouges), **combiné IA** (2 ou 3 sélections du même match, gagné si toutes gagnées). Prix de départ : 2, 2 et 3 crédits (modifiables dans `/admin/tarifs`).
- Tâche `sync-statistics` (chaque heure à :45) : corners et cartons des matchs terminés depuis moins de 14 jours, 1 appel par match, 15 au plus par passage, 6 essais au plus. Affichés sur la fiche match.
- Dossier IA : moyennes de corners (pour / contre) et de cartons sur les 5 derniers matchs avec statistiques ; prompt **v3** (v2 inchangé).
- Résolution : corners / cartons sur les totaux ; **match prolongé (AET/PEN) → annulé et remboursé** (décision 2) ; statistiques jamais reçues 7 jours après → annulé et remboursé ; sinon en attente.
- Historique mince → **confiance « faible » imposée** sur corners et cartons (décision 3).
- Correction de sécurité au passage : l'annulation par l'admin d'un déblocage déjà remboursé est refusée (évitait un double remboursement).

### Décisions prises

- Remboursement d'un pronostic annulé acheté via le **match complet** : part du prix payé proportionnelle au prix de base du marché, arrondie au crédit supérieur (ex. 7 crédits pour 13 marchés : 1 à 2 crédits). Modifiable si le porteur préfère une autre règle.
- Statistiques API-Football : prolongations comprises, d'où l'annulation en cas de prolongation.

### Vérifications

Lint, types, 328 tests unitaires, build ; migration appliquée sur la base de test ; 99 cas de résolution identiques en TypeScript et en SQL ; scénarios SQL (prolongation, remboursement partiel, match ensuite annulé, statistiques manquantes puis périmées, double remboursement refusé, droits d'un utilisateur).

### Points ouverts

- Les corners / cartons ne s'alimentent qu'avec de vrais matchs (forfait API-Football Pro) ; au début, la confiance sera « faible » le temps d'accumuler 3 matchs par équipe.
- Prix du match complet à revoir (13 marchés désormais).


## Contrôle général du 24/11/2026 (sécurité, bugs, rapidité)

- **Rapidité** : les fonctions Vercel tournaient à Washington (`iad1`) alors que la base est en Irlande (`eu-west-1`) ; `vercel.json` les place à Dublin (`dub1`). Production avant changement : 0,2 à 0,5 s par page une fois le serveur réveillé (1,6 s au premier accès).
- **Sécurité** : ajout d'une politique de sécurité du contenu (CSP) et de `Cross-Origin-Opener-Policy` (voir `docs/SECURITE.md`, section 9 septies).
- **Bugs** : parcours complet dans un navigateur (14 pages utilisateur, 16 pages admin, connexion, navigation par le menu) : aucune erreur, aucun blocage par la CSP.
- **Prévisualisations Vercel** : elles n'avaient aucune variable d'environnement (pages en erreur) ; elles utilisent maintenant la base de **test** `pronostics-dev` (valeurs publiques uniquement).
- **Hors de portée des outils (à faire par le porteur dans Supabase)** : adresses de connexion (Site URL, Redirect URLs), SMTP, réactivation de la confirmation de l'e-mail (désactivée en production), protection des mots de passe piratés.

## PRONEX — packs fixes, suppression des bonus (25/11/2026)

Statut : **fait et vérifié sur la base de test** ; production après accord du porteur.

- Grille officielle : STARTER 1 000 F = 10, BASIC 2 500 F = 25, PREMIUM 5 000 F = 50 (recommandé), PRO 10 000 F = 110, VIP 20 000 F = 250 crédits. Chaque achat crédite exactement ces crédits.
- Supprimés : crédits de bienvenue, bonus des packs, codes promo (page `/admin/promotions` et actions retirées). Il n'existait ni bonus de premier achat ni parrainage.
- Page `/recharger` aux couleurs PRONEX (nuit #080B20, rose #FF1493, violet #A000FF, gris #9CA3AF), PREMIUM mis en avant, solde affiché, aucun bonus affiché.
- Admin : prix, crédits, activation et « Recommandé » dans `/admin/packs` (ventes et montant encaissé par pack) ; `/admin/revenus` : ventes par pack (crédits) et lien d'export CSV des ventes ; indicateurs de bonus retirés.
- Migration non destructive `20261125120000_fixed_packs_no_bonus.sql` : aucune table, colonne, donnée ni solde supprimé ou modifié.
- Écart volontaire avec le cahier des charges (packs avec bonus, crédits de bienvenue configurables) : décision du porteur.


## Refonte PRONEX — phase A : fondations (25/11/2026)

- Audit UX/UI (étape 1) remis au porteur ; plan en phases A → G validé.
- Thème sombre unique aux couleurs PRONEX dans tout le site (jetons `app/globals.css`), titres en Exo 2, halo néon discret.
- Logo intégré (`public/brand/`, `components/layout/brand.tsx`), icônes d'onglet et d'application ; nom « PRONEX » dans les titres, les pages légales, l'administration et les modèles d'e-mails (`supabase/templates/`, à recopier dans Supabase).
- En-tête collant (logo, navigation sur ordinateur, solde cliquable vers l'achat, notifications, menu) ; **barre de navigation fixe en bas sur mobile** (le menu horizontal coupé est supprimé) ; pied de page avec le slogan.
- Vérifié : lint, types, 329 tests, build ; 14 pages utilisateur et 12 pages admin sans erreur ; aucun débordement horizontal à 360 px.
- Restent pour les phases suivantes : accueil (B), fiche match et cartes de pronostics (C), portefeuille en cartes sur mobile (D), administration (E).

## Refonte PRONEX — phase B : pages publiques (25/11/2026)

- Accueil : accroche « Prédisez. Analysez. Dominez. », logo, « Comment ça marche » en 3 étapes, liste des types de pronostics **lue en base** (actifs uniquement), bloc performances (vrai taux de réussite ou message d'attente, jamais de chiffre inventé), prix du plus petit pack lu en base (`lib/catalog/landing.ts`).
- Connexion, inscription, mot de passe oublié et réinitialisation : panneau PRONEX sur ordinateur, carte du formulaire au contour néon (`components/auth/auth-card.tsx`).
- Performances : grands chiffres en dégradé, état vide explicatif ; composants partagés `EmptyState` (icône) et `PageHeader` (trait néon) ; pages CGU et jeu responsable en carte.
- Vérifié : lint, types, 329 tests, build ; 6 pages publiques sur mobile et ordinateur sans erreur ni débordement.

## Refonte PRONEX — phase C : cœur de l'application (26/11/2026)

- Fiche match : en-tête du match (compétition, date, logos, score ou heure en grand, statut, pastilles mi-temps / corners / cartons), section « Données du match » (forme, classement, confrontations), avertissement en double supprimé ; texte des matchs annulés conforme au réglage `refund_on_cancel` (lecture seule).
- Cartes de pronostics (`components/predictions/predictions-block.tsx`) : offre « match complet » mise en avant, cartes en grille, carte verrouillée avec aperçu flou **décoratif** (aucune donnée envoyée avant déblocage), bouton « Débloquer · N crédits », confiance et résultats en couleurs (vert gagné, rouge perdu, gris annulé), barres de probabilité en dégradé, analyse du match.
- Liste des matchs : sélecteur de période en pastilles, groupes par compétition en cartes, badge « Pronostic disponible » ; statut « en direct » animé.
- Tableau de bord : bandeau d'accueil avec solde et « Acheter des crédits ».
- Aucun changement de logique (prix, déblocage, résolution, remboursements).
- Vérifié : lint, types, 329 tests, build ; tableau de bord, matchs, fiche match et compétitions sur mobile et ordinateur, sans erreur ni débordement ; fenêtre de confirmation du déblocage.

## Refonte PRONEX — phase D : compte (26/11/2026)

- Portefeuille : bandeau solde, filtres en pastilles, **historique en cartes** (icône par type, montant coloré, solde après, lien vers le reçu) : plus aucune colonne coupée sur mobile.
- Reçus : liste en cartes, reçu avec logo ; **style d'impression clair** (`@media print` dans `app/globals.css` : fond blanc, sans en-tête, navigation ni pied de page).
- Mes pronostics : taux de réussite en grand, filtres en pastilles, cartes avec la sélection mise en avant.
- Notifications : pastille rose pour les non lues ; profil avec en-tête de page ; résultat de recharge avec icône d'état ; bandeau « Paiement de test » harmonisé.
- En-tête : menu horizontal à partir de 1024 px (barre du bas en dessous), nom et mot « crédits » masqués entre 1024 et 1280 px ; vérifié sans chevauchement de 320 à 1280 px.
- Vérifié : lint, types, 329 tests, build ; 6 pages sur mobile et ordinateur sans erreur ni débordement ; aperçu d'impression du reçu.

## Refonte PRONEX — phase E : administration (26/11/2026)

- Barre latérale groupée (Contenu, Ventes, Système) avec icônes et page active en néon ; sur téléphone, menu repliable qui affiche la page en cours et se referme après chaque navigation.
- En-têtes de page avec trait néon, tuiles chiffrées (`Stat`) avec icône et tons (rose, violet, alerte ambre), filtres et champs aux couleurs PRONEX.
- Vue d'ensemble : chiffres regroupés (« Ventes et crédits », « Activité »), encadrés « À surveiller » verts (OK) ou ambre (à traiter), panneau de surveillance vert ou rouge.
- Tableaux : en-têtes discrets ; sur téléphone, chaque ligne devient une carte « libellé / valeur » (aucune modification des 11 pages à tableaux).
- Aucune modification des fonctions, des contrôles d'accès, des Server Actions ni de la base de données.
- Vérifié : 16 pages admin à 320, 390, 768 et 1366 px, sans débordement ni erreur console ; lint, typecheck, 329 tests, build.

## Refonte PRONEX — phase F : finitions (26/11/2026)

- Pages 404 et erreur (500, erreur globale) aux couleurs PRONEX : logo, grand code en dégradé, actions claires (`components/layout/status-screen.tsx`).
- Chargements : squelettes avec reflet rose / violet (`[data-slot=skeleton]`), apparition douce des pages ; toutes les animations sont coupées si l'appareil demande moins d'animations.
- Accessibilité (audit axe-core, WCAG 2 A/AA, 22 pages, mobile) : 0 problème restant.
  - Texte blanc sur rose plein (3,6:1) : boutons et badges principaux passés au dégradé PRONEX avec le rose à 85 % (≥ 4,5:1), couleurs de marque inchangées.
  - Bouton « danger » : texte éclairci (4,48:1 → conforme).
  - Administration : zone principale `<main>` (repère manquant).
  - Lien « Aller au contenu » au premier appui sur Tab ; contour de focus rose visible au clavier partout.
- Recherche globale : non faite (non demandée).

## Refonte PRONEX — phase G : contrôle final (26/11/2026)

Parcours réel sur la base de test (application compilée en local) :
1. Inscription : formulaire, validation et case CGU vérifiés. Une adresse refusée par Supabase (ex. `@example.com`) affichait « Une erreur est survenue » : message dédié ajouté (`email_address_invalid`, test unitaire).
2. Achat : 5 packs visibles sans bonus, bandeau « Paiement de test », code promo refusé, recharge Starter créée par l'utilisateur, validée par `apply_topup` (rôle du webhook vérifié) : 16 → 26 crédits, deuxième validation sans effet. (L'action serveur d'achat exige la clé secrète, absente en local : comportement voulu.)
3. Déblocage : fenêtre de confirmation (prix, solde avant / après), 26 → 24 crédits, sélection, confiance et probabilités affichées, solde de l'en-tête à jour ; « match complet » proposé au prix restant (1 crédit, déjà payé déduit).
4. Portefeuille, reçu (RC-…, 1 000 FCFA, pack Starter) et Mes pronostics cohérents ; aucune erreur console.

Sécurité : voir docs/SECURITE.md § 9 nonies (84 tentatives d'attaque, toutes refusées).

Accessibilité : axe-core sur 22 pages, 0 problème ; affichage des 16 pages admin de 320 à 1366 px sans débordement.

Rapidité (production, mesures depuis un serveur européen) :
- temps de réponse : accueil 0,58 s en moyenne, autres pages 0,18 à 0,27 s ;
- affichage principal (LCP) : 0,4 à 1,1 s, aucun décalage de mise en page notable (CLS ≤ 0,015) ;
- correction : le logo était servi en PNG d'origine (726 Ko pour les trois images, optimisation Vercel désactivée). Versions WebP sans perte de transparence (127 Ko) ; le grand logo de la page de connexion n'est plus chargé sur téléphone (caché). Poids du logo sur /connexion mobile : 725 Ko → 29 Ko.

Tests automatiques : sélecteurs périmés de `tests/e2e/*.spec.ts` corrigés (cartes `article`, encadrés `rounded-xl`, case CGU cochée directement). Lint, typecheck, 332 tests, build : OK.

Points ouverts (porteur) : domaine, e-mails Resend + modèles français (évite l'erreur « lien ouvert dans un autre navigateur »), confirmation d'e-mail, protection des mots de passe divulgués, offre API-Football Pro, décisions `refund_on_cancel` et prix du match complet. Conseiller performance : index en double sur `admin_audit_log` (à supprimer par une migration, avec accord).

## Décisions du porteur (26/11/2026)

- **Direction artistique validée** (étape 2 : design system PRONEX, couleurs d'état officielles #22C55E / #F59E0B / #EF4444, néon avec modération). Planche visuelle remise ; choix de la couleur des boutons standards (violet plein recommandé, ou rose plein) en attente.
- **Remboursement automatique des matchs annulés activé** en production (`app_settings.refund_on_cancel = true`), journalisé (`update_setting`).
- **Crédits de test retirés** en production : 5 paiements simulés du 26/11 (445 crédits) annulés par `admin_adjust_balance(-445)` au nom du compte admin du porteur, journalisé ; solde 455 → 10 (les 10 restants viennent aussi d'un paiement simulé du 25/11). Les recharges simulées restent dans l'historique (registre immuable).
- Logo vectoriel : non fourni ; une vectorisation automatique de l'image déformerait les dégradés et halos du logo (interdit par la charte) ; à demander au créateur du logo.
- Nom de domaine : achat reporté par le porteur.
- **Logo version 2** fourni (plus net, « P » rose et violet) : découpé sans retouche (fond retiré, ballon conservé opaque), déclinaisons `pronex-logo`, `pronex-symbol` (en-tête, pied de page), `pronex-icon` (carré), `pronex-wordmark` en PNG (sources) et WebP (pages), icônes `app/icon.png`, `app/apple-icon.png`, `app/favicon.ico` régénérées. En-tête vérifié de 320 à 1280 px sans chevauchement (nom masqué sous 380 px).
- Couleurs « rose et violet maintenues » : rose et violet restent les deux accents ; boutons standards en violet plein, dégradé rose → violet pour le bouton principal de chaque écran (à confirmer à l'étape 3).

## Étape 3 — refonte de l'espace utilisateur (26/11/2026)

Fondations du design system validé : couleurs d'état officielles, boutons standards violets (dégradé seulement pour le bouton principal d'un écran), badges teintés, champs 48 px sur mobile, confirmations en feuille du bas sur téléphone, composants `SegmentedNav`, `StatCard`, `SectionHeading`, pied de page professionnel (liens, 18+).

- **Accueil** : hero avec logo et slogan, présentation de PRONEX AI, avantages, types d'analyses (base), aperçu des prochains matchs analysés (seulement s'il en existe), performances réelles, packs de crédits (base), fonctionnement, FAQ (textes conditionnés aux réglages publics `refund_on_cancel`, `reveal_after_match`), appel à l'action.
- **Tableau de bord** : solde et achat en premier, analyses disponibles, réussite de l'IA, accès rapide (6 entrées), prochains matchs analysés, derniers pronostics, historique récent, notifications, performances.
- **Matchs** : recherche (équipe ou compétition, sans accents), filtres compétition, statut (à venir, en cours, terminés, reportés), période et jour précis ; regroupement par jour puis compétition ; états vides distincts (aucune donnée / aucun résultat de filtre). Filtres purs testés (`lib/catalog/fixture-filters.ts`).
- **Fiche match** : séparation « Contenu payant » / « Accès libre », forme avec moyennes de buts, classement (G-N-P), statistiques corners / cartons, absences (si connues), confrontations. Migration `20261126120000_public_context_stats.sql` (lecture seule) appliquée sur la base de test puis en production.
- **Mes pronostics** : taux personnel, gagnés, perdus, crédits dépensés (match complet compté une fois), filtres À venir / Terminés / Tous, carte détaillée (type, date d'achat, crédits, probabilité, confiance, score final, mi-temps), mention « contenu figé ».
- **Portefeuille** : solde, totaux, filtres par type (Achats, Déblocages, Remboursements, Ajustements), détail dépliable de chaque mouvement (n°, date, montant, solde après, libellé, lien vers le reçu). Anciens filtres `recus` / `consommes` toujours acceptés.
- **Performances** : période (depuis le début / 30 jours), taux, gagnés, perdus, annulés, graphique sur 12 semaines (`by_week`), taux par type et par compétition en barres, équivalents textuels accessibles.
- **Profil** : en-tête du compte, sections Informations et préférences (fuseau), Sécurité (mot de passe), Sessions (déconnexion de cet appareil ou de tous), Compte. **Notifications** : filtre Toutes / Non lues. Mode clair : n'existe pas (thème sombre unique), non ajouté.
- **Pages d'accès** : carte plus sobre avec logo sur mobile, message clair si un lien est ouvert dans un autre navigateur, confirmation après déconnexion globale ; déclaration 18+ inchangée.

Vérifications : lint, typecheck, 345 tests, build ; 19 pages à 320, 390, 768 et 1366 px sans débordement ni erreur console ; axe-core (WCAG A/AA) sur 25 pages : 0 problème.

## Étape 4 — refonte de l'administration (26/11/2026)

Aucune migration ni nouvelle intégration : uniquement des lectures (RLS admin) et de la présentation ; actions sensibles inchangées (Server Actions `requireAdmin()` + journal d'audit).

- **Centre de contrôle** (`/admin`, `lib/admin/control-center.ts`) : utilisateurs (total, actifs sur 30 jours = au moins un mouvement de crédits, suspendus), matchs (en base, à venir 7 j, publiés), pronostics générés et matchs couverts, déblocages (total, 30 j), transactions (total, 30 j, recharges en attente) ; état des systèmes : tâches Supabase Cron, dernière exécution de chaque synchronisation (OK / erreur / en retard > 26 h / jamais), moteur IA (générations et échecs 24 h, durée moyenne, demandes en cours ; un échec à la demande, crédits rendus, est une alerte orange) ; revenus (simulés) et crédits ; « À surveiller ».
- **Compétitions** : chiffres clés, matchs en base (à venir / terminés), couverture API-Football par compétition (classement, statistiques, absences, prédictions). **Matchs** : recherche équipe / compétition, chiffres du filtre, colonne « Données » (dossier IA, score, mi-temps, statistiques). **Fiche match** : carte « Données disponibles » (dossier, forme, classement, confrontations, corners / cartons, absences, score, statistiques) ; durée de chaque génération.
- **Pronostics** : explication de l'IA dépliable, nombre de déblocages (marché + match complet, jeu partagé), date de génération, version du prompt et du pronostic.
- **Suivi de l'IA** : état du moteur (clé configurée oui / non, jamais sa valeur ; modèle ; prompt v3), temps de traitement médian et 90 %, échecs récents, erreurs les plus fréquentes (validations refusées), qualité des dossiers sur 30 jours (erreurs de collecte), générations à la demande.
- **Utilisateurs** : achats, déblocages, pronostics obtenus, résultats ; historique des pronostics (match, type, sélection, probabilité, crédits, résultat).
- **Packs** : contrôle automatique de la grille officielle (`lib/admin/pack-grid.ts`, testé) ; aucun tarif modifié.
- **Transactions / revenus** : numéro de reçu des recharges réussies ; barres du chiffre d'affaires par jour.
- **Paramètres** groupés (généraux, IA, compétitions et matchs, synchronisation, paiement) avec liens vers les pages dédiées ; définitions ajoutées pour `on_demand_generation_enabled`, `on_demand_window_hours`, `alert_quota_min`, `payment_methods`. **Journal d'audit** : filtres objet et période, nombre d'actions sur 24 h et 7 jours.

Vérifications : lint, typecheck, 348 tests, build ; 16 pages admin à 320, 390, 768 et 1366 px sans débordement ni erreur ; axe-core : 0 problème sur 20 pages (dont 14 admin).

Point à décider : `alert_quota_min` vaut 200 alors que l'offre gratuite d'API-Football donne 100 appels par jour : la surveillance signalera un quota bas tant que l'offre Pro n'est pas prise.

## Décisions du porteur (26/11/2026, suite)

- Production : 10 derniers crédits de test retirés (`admin_adjust_balance(-10)`, journalisé) : solde 0 ; `alert_quota_min` = 20 (quota gratuit de 100 appels / jour), à remonter avec l'offre Pro d'API-Football.
- Reporté **après l'achat du nom de domaine** (dans cet ordre) : branchement du domaine (Vercel + URL du site et redirections Supabase + `NEXT_PUBLIC_APP_URL`), modèles d'e-mails français (`supabase/templates/`), SMTP Resend (domaine vérifié requis), puis activation de « Confirm email » (à ne PAS activer avant : le SMTP par défaut n'envoie qu'aux membres de l'équipe Supabase, aucune inscription ne serait possible).
- Protection des mots de passe divulgués : réservée à l'offre Supabase Pro ; non bloquant (8 caractères minimum déjà exigés).

## Étape 5 — finalisation de PRONEX AI (26/11/2026)

Audit du moteur (lecture complète de `lib/ai`, `lib/generation`, tâches `build-contexts` / `generate-predictions`, fonctions SQL et contraintes) puis améliorations :

- **Audit, déjà conforme** : 13 marchés (schéma Zod strict → JSON Schema OpenAI), combiné limité à 2 ou 3 sélections du MÊME match, génération automatique à 48 h (`prediction_window_hours`) puis validation et enregistrement atomique (`save_ai_generation`), génération à la demande avec réservation / débit au succès / remboursement à l'échec ou à l'expiration (aucun second système), un seul jeu par match (contraintes uniques), contenu figé (déclencheur), masquage serveur + base (attaques rejouées), tarifs 2 / 3 / 7 inchangés.
- **Dossier analytique** : chaque source classée fiable / incomplète / indisponible, dossier « insuffisant » détecté, absences « inconnues » distinguées de « aucune absence » (`lib/ai/context/summarize.ts`, `build.ts`).
- **Validation renforcée** (`lib/ai/validate.ts`) : confiance abaissée si incohérente avec la probabilité ou si les données sont insuffisantes, contradiction BTTS / plus de 1,5 but, aucune probabilité à 0 ou 100 %, longueur des explications, nouvelles expressions interdites. Règle « score exact ↔ lignes 1,5 / 3,5 » volontairement non imposée (décision v2).
- **Prompt v4** (`lib/ai/prompts/v4.ts`, v3 inchangé) : usage de la qualité des données, justification chiffrée, seuils de confiance ; moteur et administration passés en v4.
- Administration : nombre de dossiers « données insuffisantes » dans Suivi de l'IA.
- Tests : 65 tests du moteur IA (dont 9 nouveaux) ; aucun appel réel à OpenAI.
- Non vérifiable sans offre Pro d'API-Football ni clé OpenAI en production : génération réelle de bout en bout sur de vrais matchs (`npm run ai:sample` à lancer dès que possible).

## Étape 6 — animation de génération PRONEX AI (26/11/2026)

- **Phases réelles** : le serveur enregistre la phase en cours de chaque génération à la demande (migration `20261126140000_generation_stages.sql`, test puis production après essai annulé) : démarrage, vérification du match, dossier, appel à l'IA, validation (probabilités, confiance, cohérence), enregistrement (dont le combiné), ou attente d'une analyse mutualisée. Points d'accroche : `runGeneration` (`stage`), `generateForFixture` (`onStage`), `generatePrediction` (`onResponse`).
- **7 étapes visuelles** (`lib/generation/stages.ts`, 7 tests) : une étape n'est « terminée » que lorsque le serveur est passé à la suivante ; la barre affiche les étapes terminées (jamais d'avance simulée) ; l'étape en cours a une animation sans pourcentage ; « Résultat final » seulement au statut `succeeded` ; échec : arrêt sur l'étape réelle et message (crédits rendus) ; délai dépassé : « toujours en cours », crédits réservés puis débités seulement en cas de succès ou rendus automatiquement ; analyse mutualisée : étapes 3 à 6 signalées comme non observables.
- **Interface** (`components/predictions/ai-generation-progress.tsx`) : noyau IA animé, barre rose → violet, coches vertes, étape active (anneau, halo, balayage), temps écoulé réel, carte finale « Analyse validée » puis cartes de pronostics (débloqués : sélection, probabilité, confiance, explication ; autres : masqués avec leur prix). Animations coupées si l'appareil réduit les animations.
- Vérifié : 371 tests, lint, typecheck, build ; tous les états affichés avec des réponses serveur simulées dans le navigateur de test (page de démonstration temporaire, non publiée).
- Limite : sans offre Pro d'API-Football ni génération réelle en production, l'animation n'a pas encore été vue sur une vraie analyse de bout en bout.

## Étapes 7 et 8 — responsive, états, tests et validation finale (26/11/2026)

- Étape 7 :
  - audit responsive sur 6 à 8 profils d'appareils (0 débordement) ;
  - cibles tactiles de 44 px ;
  - micro-interactions (survol, apparition échelonnée, appui) qui respectent la réduction des animations ;
  - erreurs par zone, squelettes de chargement, message « session expirée ».
- Correctif : un cookie de session corrompu provoquait une erreur 500. Désormais, il redirige vers la reconnexion grâce à l'en-tête interne `x-had-session` posé par `proxy.ts`.
- Étape 8 :
  - parcours fonctionnel 36/36 ;
  - axe sans violation ;
  - attaques 84/84 refusées ;
  - doubles débits impossibles ;
  - production cohérente (soldes, packs, tâches Cron) ;
  - moteur de règlement inchangé.
- Performance : logo de l'accueil allégé (89 → 52 Ko), police à chasse fixe non préchargée.
- Rapport complet : [RAPPORT-FINAL.md](RAPPORT-FINAL.md). Verdict : **pas prêt pour un lancement payant**. Il manque les données de la saison (offre API-Football), le domaine et le SMTP, puis le paiement réel.
- À surveiller : `sync-fixtures` du 26/11 à 05:07 a subi une coupure réseau sans trace dans le journal ; relancée à la main, elle fonctionne.

## Remise à zéro des statistiques après les essais (26/11/2026)

- Demande du porteur : les revenus et crédits affichés (39 500 FCFA, 455 crédits) venaient des essais. Choix validé : **date de lancement**, sans suppression (règle « aucune donnée financière supprimée », grand livre immuable).
- Migration `20261126160000_stats_since.sql` : appliquée à la base de test, essayée en production dans une transaction annulée, puis appliquée.
- Effets de la date :
  - le centre de contrôle et la page Revenus comptent les ventes à partir de la date ;
  - les totaux du portefeuille aussi ;
  - les mouvements antérieurs restent consultables dans l'onglet « Avant le lancement » du portefeuille et dans Transactions (admin).
- Réglage modifiable dans Paramètres → « Date de lancement des statistiques » (heure de Porto-Novo ; vide = tout compter).
- Production : date fixée au 26/11/2026 à 16:19 (Porto-Novo), action journalisée. Résultat : chiffre d'affaires 0, crédits vendus 0, totaux du portefeuille 0. Les 8 mouvements et les 6 recharges sont conservés.

## Landing ultra premium — parties 1 et 2 du brief (26/11/2026)

- Le porteur envoie le brief de la landing partie par partie ; réalisation au fil de l'eau, validation à chaque étape.
- Nouveau logotype fourni (PRONEX blanc / rose / violet) : détouré du fond noir (lueur conservée), `public/brand/pronex-wordmark.png/.webp` (995 × 138, 37 Ko). Il remplace l'ancien logotype dans l'en-tête et figure en tête du hero.
- Hero (`components/landing/hero.tsx`) :
  - décor de terrain en perspective et halos rose / violet ;
  - slogan en Exo 2 italique ;
  - appel « Créer mon compte gratuitement » ;
  - aperçu animé de l'interface d'une analyse, présenté comme un **exemple** (équipes A / B, valeurs d'exemple, aucune statistique réelle inventée).
- Présentation (`components/landing/presentation.tsx`) : les 7 fonctionnalités existantes, et le principe « une analyse par match » ; le Combiné IA porte sur 2 ou 3 sélections d'un même match, sans ticket multi-matchs.
- Animations CSS légères (`pronex-float`, `pronex-fill`, `pronex-glow`, `pronex-sweep`), coupées si l'appareil demande moins d'animations.

## Landing — partie 3 du brief : identité visuelle officielle (26/11/2026)

- Palette vérifiée : les jetons de `app/globals.css` correspondent exactement à la palette officielle (#080B20, #FF1493, #A000FF, #FFFFFF, #9CA3AF, #22C55E, #F59E0B, #EF4444). Les deux couleurs hors palette du hero ont été retirées.
- Logos : ceux fournis par le porteur, jamais redessinés, proportions d'origine (aucun halo ajouté au logotype).
- Sobriété (« éviter dégradés excessifs, effets lumineux, animations inutiles ») :
  - retirés :
    - deux halos pulsants ;
    - le reflet balayant et le flottement de la carte ;
    - le halo dégradé autour de la carte ;
    - le texte en dégradé (« Analysez. » est désormais en rose plein) ;
    - les lueurs des cartes de présentation ;
    - les fonds dégradés des encadrés ;
  - conservés :
    - un seul halo violet fixe, atténué sur mobile ;
    - un terrain discret ;
    - le remplissage des barres de probabilité, seule animation, car elle montre une donnée ;
    - le dégradé du bouton principal unique (règle du design system).

## Landing — partie 4 du brief : le hero (26/11/2026)

- **En-tête public** (`components/layout/public-header.tsx`, toutes les pages publiques) :
  - logo à gauche ;
  - navigation Accueil / Fonctionnement / Analyses IA / Performances / Tarifs / FAQ (ancres `/#…`, défilement fluide sauf si l'appareil demande moins d'animations) ;
  - boutons « Se connecter » et « Commencer gratuitement » ;
  - menu compact sur mobile : panneau en 2 colonnes, fermeture par Échap ou au clic, cibles de 44 px.
- **Hero** :
  - titre « Le football analysé par l'intelligence artificielle. » ;
  - sous-titre du brief ;
  - boutons « Créer mon compte » (principal) et « Découvrir PRONEX » ;
  - mention « L'analyse intelligente du football commence ici. » ;
  - slogan en surtitre.
- **Visuel** : il reprend des éléments RÉELS de l'application :
  - forme récente (composant `FormBadges` de la fiche match, nouvelle taille `sm`) ;
  - probabilités 1N2 et niveau de confiance ;
  - marchés verrouillés, dont le Combiné IA « même match » ;
  - nombre réel de types de pronostics ;
  - pied « Moteur PRONEX AI » avec les 7 étapes réelles (`VISUAL_STEPS`).

  Il est marqué « Exemple » (équipes A / B). Une première version avec une carte « moteur » superposée cachait des données sur ordinateur : remplacée par ce pied intégré.
- **Correctif** : `buttonVariants({ className: "hidden …" })` n'écrase pas `inline-flex` ; il faut utiliser `cn(buttonVariants(…), "hidden …")`.
- **Vérifié** sans débordement sur iPhone SE, iPhone 14, iPad Mini, 1280 et 1440 px. Ancres de section ajoutées : `#fonctionnement`, `#analyses`, `#performances`, `#tarifs`, `#faq`.

## Landing — partie 5 du brief : compteurs animés (26/11/2026)

- Données vérifiées en production : 0 utilisateur (hors compte admin), 0 pronostic gagnant, 0 analyse IA.
- Migration `20261126180000_public_counters.sql` (test → essai annulé en production → production) : fonction `get_public_counters()`.
  - Méthodes de calcul :
    - utilisateurs : profils `user` non suspendus, hors adresses de test `@example.*` ;
    - gagnants : `won` et `published` ;
    - analyses : exécutions IA `success`.
  - Seuils réglables dans Paramètres. Sous son seuil, une valeur vaut null et l'indicateur est masqué ; la section disparaît si aucun n'est disponible (c'est le cas aujourd'hui en production).
- Animation (`components/landing/count-up.tsx`, testée) :
  - départ de 0 dès l'entrée dans l'écran ;
  - courbe d'accélération puis de ralentissement, 2,2 s ;
  - une seule fois ;
  - halo rose pendant le comptage, violet discret à l'arrivée ;
  - valeur finale directe si l'appareil demande moins d'animations ;
  - valeur finale déjà présente dans le HTML (référencement).
- Aperçu de développement : `/?apercu=compteurs` (25 000 / 12 500 / 50 000) avec le bandeau « Démonstration · valeurs d'exemple, pas des statistiques réelles ».
- Décision du porteur (26/11/2026) : l'aperçu animé des compteurs s'affiche directement sur la page d'accueil tant qu'aucun chiffre réel n'atteint son seuil. Il est signalé par le bandeau « Démonstration · valeurs d'exemple, pas des statistiques réelles » et par une mention « Exemple » sur chaque carte. Dès qu'un chiffre réel est disponible, seuls les chiffres réels sont affichés, automatiquement.
- **Style des compteurs** : inspiré de la vidéo de référence du porteur (compteur 0 → 100 000, chiffres très gras, dégradé vertical, halo néon) et adapté à PRONEX :
  - chiffres Exo 2 très gras en italique ;
  - dégradé rose → violet et halo néon, plus intense pendant le comptage ;
  - signe « + » devant les chiffres (demande du porteur) ;
  - comptage de 3,2 s avec départ doux, accélération puis ralentissement ;
  - léger « posé » sur la valeur finale.
- **Révision (26/11/2026)** : le porteur a demandé de retirer les mentions « Démonstration / Exemple » tout en gardant 25 000 / 12 500 / 50 000. Refusé : des chiffres inventés présentés comme réels seraient de la publicité trompeuse, et le brief l'interdit (« Ne fabrique jamais de statistiques »).
  - Option recommandée, appliquée (le porteur n'a pas exprimé de préférence) : même animation néon, sans aucune mention, avec des chiffres VRAIS du produit, sans « + » car ce sont des valeurs exactes :
    - types de pronostics : 13 ;
    - championnats actifs : 5 en production ;
    - étapes d'analyse PRONEX AI : 7.
  - Les compteurs d'activité réels (utilisateurs, gains, analyses, avec « + ») les remplacent automatiquement dès qu'ils atteignent leur seuil.
  - L'aperçu de démonstration est supprimé.
- **Décision finale (26/11/2026)** : le porteur veut garder +25 000 / +12 500 / +50 000, sans mention jaune. Mise en conformité : ces chiffres sont présentés comme ses **objectifs**.
  - Section « Nos objectifs · L'ambition de PRONEX pour sa communauté ».
  - Libellés « Objectif : utilisateurs inscrits », « Objectif : pronostics gagnants validés par PRONEX AI », « Objectif : analyses réalisées par PRONEX AI », avec le « + ».
  - Même animation néon, aucune étiquette jaune.
  - Dès qu'un vrai chiffre atteint son seuil, la section bascule sur « PRONEX en chiffres » avec les chiffres réels, avec le « + ».
  - Valeurs dans `GOALS` (`components/landing/counters.tsx`).
- **Section retirée (26/11/2026)** : à la demande du porteur, la section des compteurs n'est plus affichée sur la page d'accueil, en attente de sa décision. Le code est conservé : `components/landing/counters.tsx`, `count-up.tsx`, `lib/catalog/counters.ts`, la fonction SQL `get_public_counters()` et ses seuils.

## Landing — partie 6 du brief : démonstration PRONEX AI (26/11/2026)

- Section `#analyses` (lien « Analyses IA » du menu ; l'ancienne liste des types de pronostics devient `#types-pronostics`) : « Découvrez la puissance de PRONEX AI », avec la description du brief.
- `components/landing/ai-demo.tsx` (client) :
  - fiche de match marquée « Démonstration » : compétition, date, équipes A / B, forme (composant réel `FormBadges`), 3 statistiques, marchés analysés ;
  - bouton « Voir une démonstration » qui lance les 7 étapes RÉELLES du moteur (`VISUAL_STEPS`) au rythme simulé de 0,85 s par étape (0,12 s si l'appareil demande moins d'animations), avec barre de progression et annonce pour les lecteurs d'écran ;
  - à la fin : sélection, probabilité, confiance et explication fictives, puis « Rejouer » et « Accéder aux vraies analyses » ;
  - sur mobile, défilement automatique jusqu'au résultat.
- Garanties, vérifiées : **aucune requête réseau** pendant la démonstration (ni OpenAI, ni crédits, ni serveur), aucun vrai contenu payant. La mention « aucune analyse réelle n'est lancée, aucun crédit n'est utilisé, rythme simulé » est affichée.

## Landing — partie 7 du brief : « Comment ça marche ? » (26/11/2026)

- `components/landing/how-it-works.tsx` (section `#fonctionnement`) remplace l'ancienne section en 3 étapes. Quatre cartes premium :
  1. Découvrez les matchs ;
  2. PRONEX AI analyse ;
  3. Débloquez les pronostics ;
  4. Suivez les résultats.
- Chaque carte comporte une icône, un numéro, une courte explication et un détail fidèle à l'application. Une ligne de progression relie les cartes sur ordinateur, et un bouton « Commencer maintenant » suit.
- Animation discrète (`components/landing/reveal.tsx`) :
  - apparition en fondu échelonné au défilement, une seule fois ;
  - le contenu reste visible sans JavaScript ;
  - les cartes dépassées par un saut d'ancre s'affichent aussi ;
  - coupée si l'appareil demande moins d'animations.
- Vérifié sur ordinateur, iPhone 14, iPhone SE et en mode « moins d'animations ».
- Partie 6 vérifiée en production : démonstration complète, 0 requête réseau.

## Landing — partie 8 du brief : les 13 types de pronostics (26/11/2026)

- `components/landing/markets.tsx` (section `#types-pronostics`) remplace l'ancienne liste. Les 13 marchés figurent dans l'ordre du brief, avec les noms du brief :
  - 1N2, Double chance, Handicap ±1,5 ;
  - Over/Under 1,5 / 2,5 / 3,5 buts, BTTS, Score exact ;
  - Résultat à la mi-temps, Mi-temps / fin de match ;
  - Over/Under 9,5 corners, Over/Under 4,5 cartons ;
  - Combiné IA.
- Chaque carte comporte une icône, le nom, une explication courte fidèle aux règles de résolution et une catégorie (Résultat / Buts / Statistiques / Combiné). Au survol, la carte se soulève et l'icône passe en rose.
- Seuls les marchés actifs en base s'affichent (vérifié en production : exactement ces 13 codes).
- Le Combiné IA est en pleine largeur, avec le badge « Même match » et la mention « Ce n'est pas un ticket multi-matchs ».
- Test `components/landing/markets.test.ts` : exactement les 13 codes, dans l'ordre, et le libellé du Combiné « même match ».

## Landing — partie 9 du brief : performances de PRONEX AI (26/11/2026)

- `components/landing/performance.tsx` (section `#performances`) : « Les performances de PRONEX AI en toute transparence ».
- **Une seule source** : la réponse complète de `get_performance_stats()` (`getLandingData().performance`), la même que la page `/performances`, avec les mêmes graphiques (`WeeklyChart`, `RateBars`) et la même formule (gagnés ÷ (gagnés + perdus), annulés exclus).
- Contenu :
  - filtres « Depuis le lancement » / « 30 derniers jours » pour le taux, les gagnés, les **perdus** et les annulés ;
  - graphiques au choix : 12 semaines, par type, par compétition ;
  - avertissement si l'échantillon est réduit (< 50, même seuil que la page publique) ;
  - bouton « Voir toutes les performances » vers `/performances`.
- Sans pronostic résolu (situation actuelle) : état explicatif « Les premiers résultats arrivent bientôt », jamais de faux taux. Données indisponibles : message.
- Tests de rendu (`performance.test.tsx`) : état vide sans aucun %, taux identique à la page publique (75 % pour 30/10/2), perdus et annulés affichés. Version avec données vérifiée visuellement à l'aide d'un rendu de contrôle (non publié).
- L'ancienne carte « Performances » est retirée ; la carte « Crédits » (`#tarifs`) reste, en attente de la partie Tarifs.
- **Design premium des graphiques (demande du porteur)** : la page `/performances` et la landing en profitent toutes les deux (mêmes composants, mêmes données).
  - Anneau du taux de réussite (`RateRing`) en dégradé rose → violet, avec halo.
  - Panneau unique (`.pronex-panel` : fond verre léger, liseré dégradé, ombre violette) qui regroupe gagnés, perdus et annulés côte à côte, avec leur part du total.
  - Graphique hebdomadaire :
    - barres segmentées arrondies aux couleurs adoucies ;
    - courbe du taux lumineuse avec aire dégradée ;
    - info-bulle au survol (alignée sur les bords pour ne pas déborder) ;
    - axe et grille discrets ;
    - dates jj/mm lisibles (une sur quatre sur mobile).
  - `RateBars` : classement numéroté, barre segmentée gagnés / perdus / annulés, taux en grand.
  - Les perdus restent toujours affichés.
  - Le tableau accessible est désormais enveloppé dans un bloc `sr-only` (un `<table>` ne se réduit pas seul et créait un débordement sur mobile).

## Landing — partie 10 du brief : « Pourquoi PRONEX ? » (26/11/2026)

- `components/landing/advantages.tsx` (section `#avantages`) remplace l'ancienne section en 4 cartes de texte. Grille « bento » de 6 avantages en 3 rangées équilibrées :
  - analyse assistée par IA ;
  - plusieurs marchés (nombre réel de marchés actifs) ;
  - probabilités et confiance ;
  - transparence des performances ;
  - interface moderne ;
  - historique personnel.
- Chaque avantage a un titre, une phrase et une mini-illustration d'interface :
  - sources du dossier → analyse ;
  - pastilles de marchés ;
  - jauge de probabilité marquée « exemple » ;
  - barres gagnés / perdus abstraites, sans chiffre ;
  - écran et téléphone ;
  - lignes d'historique.
- Aucun chiffre de résultat n'est affiché ; apparition au défilement, survol.
- Correctif : `grid-cols-1` explicite sur mobile (une puce non sécable élargissait la colonne sur l'iPhone SE).

## Landing — partie 11 du brief : tarifs et crédits (26/11/2026)

- `components/landing/pricing.tsx` (section `#tarifs`) : « Choisissez votre pack et accédez aux analyses ». Elle remplace l'ancienne carte « Crédits ».
- Packs lus en base (`credit_packs` actifs) : STARTER 1 000 F = 10, BASIC 2 500 F = 25, PREMIUM 5 000 F = 50, PRO 10 000 F = 110, VIP 20 000 F = 250.
  - Prix inchangés, aucun bonus.
  - PREMIUM mis en avant (`is_featured`) : panneau dégradé, badge « Recommandé ».
  - Prix par crédit calculé à partir des prix réels (≈ 100 / 100 / 100 / 91 / 80 FCFA).
- Prix des pronostics lus dans `pricing_rules`, ajoutés à `getLandingData().pricing` : « 2 ou 3 crédits selon le type » et « Match complet : 7 crédits, moins ce que vous avez déjà payé sur ce match ». Un changement fait dans l'admin se reflète automatiquement.
- Le bouton « Découvrir les packs » mène à `/inscription` (parcours existant : la landing n'est vue que sans être connecté ; on recharge ensuite depuis `/recharger`).
- Aucun prestataire réel ; mentions exactes (crédits ajoutés après confirmation du paiement, sans expiration, reçu) et rappel « sans garantie de résultat, 18+ ».
- Tests `pricing.test.tsx` : prix et crédits exacts des 5 packs, un seul pack mis en avant, aucun bonus ni promesse de gain, prix des pronostics, lien vers l'inscription.

## Landing — partie 12 du brief : FAQ (26/11/2026)

- `components/landing/faq.tsx` (section `#faq`) remplace l'ancienne FAQ : les 10 questions du brief, dans l'ordre.
- Réponses conformes au fonctionnement réel, calculées à partir :
  - des marchés actifs ;
  - des prix (`pricing_rules`) ;
  - des packs ;
  - des réglages `refund_on_cancel` et `reveal_after_match` (la phrase sur le remboursement n'apparaît que si le réglage est actif).
- La mention « estimations, aucun gain garanti » apparaît trois fois : dans l'encadré orange du panneau de gauche, dans la question 8 mise en avant (bordure orange) et dans la réponse 1.
- Accordéons natifs `<details name="faq">` : une seule réponse ouverte à la fois, sans JavaScript ; ouverture fluide via `::details-content` sur les navigateurs compatibles ; « + » qui pivote en « × ».
- Données structurées `FAQPage` (JSON-LD) pour le référencement.
- Tests `faq.test.tsx` : les 10 questions, la réponse « Non… ne garantit aucun gain », les vrais prix et packs, le réglage de remboursement, le JSON-LD.

## Landing — partie 13 du brief : CTA final (26/11/2026)

- `components/landing/final-cta.tsx` remplace l'ancien encadré final.
- Contenu :
  - titre « Prêt à découvrir une nouvelle façon d'analyser le football ? » (« analyser le football » en rose, espace insécable avant « ? ») ;
  - texte du brief ;
  - « Créer mon compte » (bouton principal, vers `/inscription`) et « Découvrir les performances » (vers `/performances`) ;
  - mentions « inscription gratuite · paiement à l'unité · 18+ ».
- Composition :
  - panneau à liseré dégradé (`.pronex-panel`), terrain discret et halos ;
  - **symbole PRONEX en filigrane** (12 % d'opacité), avec une version large `public/brand/pronex-symbol-lg.webp` (640 px, 55 Ko) redimensionnée à partir du fichier fourni, sans retouche ;
  - logotype au-dessus du titre.
- Vérifié sans débordement sur ordinateur, tablette, iPhone 14 et iPhone SE.
- **Révision du CTA final (demande du porteur)** : le symbole « P » en filigrane est remplacé par la photo de stade fournie par le porteur.
  - Fichier `public/landing/stadium.webp` (736 × 981, 184 Ko).
  - Cadrage centré sur les tribunes sur ordinateur.
  - Voile noir nuit → transparent et légère teinte violette pour la lisibilité.
  - Le fichier `pronex-symbol-lg.webp`, devenu inutile, est retiré.
  - La photo montre un stade réel ; les inscriptions des tribunes restent à peine lisibles sous le voile. Les droits d'utilisation de la photo relèvent du porteur.
- CTA final plus clair (demande du porteur) : photo à pleine opacité, voile allégé (sombre seulement à gauche sur ordinateur, léger sur mobile), teinte violette retirée, ombres portées discrètes sur le texte pour la lisibilité.

## Landing — partie 14 du brief : pied de page professionnel (26/11/2026)

- `components/layout/site-footer.tsx` refait. Il contient :
  - logo (symbole + logotype) ;
  - slogan (« Analysez. » en rose) et présentation courte ;
  - encadré 18+ et « sans garantie de gain » ;
  - colonnes de navigation ;
  - bas de page : © année en cours (calculée au rendu), « Pronostics à titre informatif : aucun gain n'est garanti », lien « Haut de page ».
- Deux variantes :
  - `variant="public"` (pages publiques) : Découvrir (sections de la landing), Accès rapide (performances, connexion, inscription, mot de passe oublié), Informations ;
  - par défaut (espace connecté et admin) : Plateforme (matchs, mes pronostics, portefeuille, recharger), Résultats, Informations.

  Les ancres de la landing ne sont pas proposées aux utilisateurs connectés : la landing les renvoie au tableau de bord.
- **Rien n'est inventé** : pas de politique de confidentialité (aucune page), pas de contact (aucune adresse officielle), pas de réseaux sociaux (aucun lien fourni). Tous les liens ont été vérifiés (statut 200).
- À prévoir par le porteur avant le lancement public : une **politique de confidentialité** (obligation légale : données des comptes, paiements) et une **adresse de contact officielle**, après l'achat du domaine. Le pied de page les accueillera dès qu'elles existeront.

## Landing — partie 15 du brief : expérience mobile et responsive (26/11/2026)

- Audit automatisé sur 8 appareils : Galaxy S9+ (360 px), Pixel 7, iPhone SE (320 px), iPhone 14, iPhone 14 Pro Max, iPad Mini, iPad Pro 11 en paysage, ordinateur 1366. Points contrôlés :
  - débordement horizontal ;
  - textes coupés, y compris par un parent `overflow: hidden` ;
  - textes de moins de 11 px ;
  - cibles tactiles de moins de 44 px ;
  - taille des titres ;
  - axe-core (WCAG A/AA).
- **Corrigé :**
  - **haut de page coupé sur 320–360 px**, invisible au contrôle de débordement car masqué par `overflow: hidden`. Cause : grilles sans colonne explicite sur mobile, qui s'élargissaient au mot le plus long. `grid-cols-1` ajouté aux 7 grilles de la landing ; titre à 32 px sous 375 px.
  - pastilles de forme : 5e pastille coupée à 320–360 px, désormais `size-5` avec retour à la ligne en taille `sm` ;
  - textes à 10 px passés à 11 px (pastilles, mini-illustrations, graphiques) ;
  - marchés tronqués (« Les deux équipes marquent… ») : retour à la ligne au lieu de la troncature ;
  - cibles tactiles : boutons de l'en-tête à 44 px sur écran tactile (`pointer-coarse:h-11`), bouton du menu `size-11`, liens de navigation et logo du pied de page à 44 px ;
  - contraste : badge « Recommandé » (texte noir nuit sur rose), pastille « Même match » (rose clair).
- **Résultat :**
  - 0 débordement, 0 texte coupé ou trop petit, 0 cible trop petite sur les 8 appareils ;
  - axe : seuls restent les grands numéros décoratifs (01, 02…), volontairement très pâles, masqués aux lecteurs d'écran et exemptés par le WCAG (texte purement décoratif).
- **Performances** (Pixel 7, 4G lente simulée, processeur ralenti ×4) : LCP 1,7 s, chargement 3,0 s, CLS 0, environ 500 Ko transférés.
- Les compteurs animés (partie 5) ne sont pas sur la page, à la demande du porteur.

## Landing — partie 16 du brief : animations et micro-interactions (26/11/2026)

- **Apparition au défilement** (`Reveal`, désormais avec `as="li"` pour les cartes de liste) :
  - concerne toutes les sections : titres, cartes de la présentation et des 13 marchés l'une après l'autre (au lieu d'une animation au chargement invisible hors écran), panneau FAQ, CTA final ;
  - une seule fois par élément ;
  - les éléments dépassés par un saut d'ancre s'affichent aussi ;
  - l'apparition est portée par l'élément de liste, pour ne pas retarder l'effet de survol de la carte.
- **Transitions** : fondu court (`.pronex-fade`) au changement de période et de graphique (performances) et à l'apparition du résultat de la démonstration.
- **Indicateur IA** : un point rose « en direct » discret (pulsation de 2,4 s) devant « Analyse PRONEX AI » dans le haut de page. C'est le seul effet continu.
- **Boutons** : légère élévation au survol à la souris (bouton principal et bouton standard) et flèche « → » qui glisse ; l'enfoncement au clic existait déjà.
- **Déjà en place** :
  - défilement doux ;
  - accordéons de la FAQ ;
  - survol des cartes ;
  - barres de probabilité ;
  - étapes de la démonstration.

  Les compteurs animés restent retirés (demande du porteur).
- **Vérifié** :
  - 43 éléments à faire apparaître → 0 masqué après défilement ;
  - saut vers `#faq` : rien ne reste masqué ;
  - mode « réduire les animations » : rien n'est masqué, défilement instantané, pulsation arrêtée ;
  - 0 débordement ni élément coupé ;
  - performances inchangées : LCP ≈ 1,8 s sur Pixel 7 en 4G lente, CLS 0, aucune bibliothèque ajoutée (CSS uniquement).

## Landing — partie 17 du brief : conversion et stratégie (26/11/2026)

- **Ordre des sections aligné sur le parcours du brief** :
  1. Hero, Présentation ;
  2. Pourquoi PRONEX ? (valeur de l'IA, remontée avant la démonstration) ;
  3. Démonstration, Comment ça marche ? ;
  4. 13 types de pronostics, puis prochains matchs analysés (réels, seulement s'il y en a ; déplacés juste après les marchés) ;
  5. Performances ;
  6. Tarifs, puis FAQ (réponses aux hésitations) ;
  7. CTA final.
- **Un CTA par étape**, vers de vraies pages ou des ancres existantes (vérifié : aucun lien défaillant) :
  - hero : inscription, découvrir ;
  - avantages : « Voir PRONEX AI en action » (#analyses) ;
  - démonstration : accès aux vraies analyses ;
  - fonctionnement : commencer ;
  - marchés : « Voir les performances réelles » (#performances) et « Combien coûte un pronostic ? » (#tarifs) ;
  - performances : `/performances` ;
  - tarifs : inscription ;
  - CTA final : inscription et `/performances`.
- **Barre d'inscription mobile** (`components/landing/mobile-cta.tsx`) :
  - cachée sur le haut de page ;
  - visible ensuite ;
  - cachée à nouveau au CTA final et au pied de page (pas de doublon) ;
  - mobile uniquement ;
  - contenu factuel (« Inscription gratuite · Paiement à l'unité, sans abonnement »).
- **Vérifié** : aucun faux témoignage, avis, notification d'achat, utilisateur connecté ou message du type « X personnes viennent de gagner ». La persuasion repose sur la démonstration, la transparence (performances réelles, perdus compris), les prix clairs et la FAQ.

## Landing — partie 18 du brief : exigences techniques (26/11/2026)

- **Inspection (réponses aux 8 points)** :
  1. Structure : App Router, groupes `(public)`, `(app)`, `admin`.
  2. Page d'accueil : `app/(public)/page.tsx` (composants `components/landing/*`) ; un utilisateur connecté est redirigé vers `/tableau-de-bord`.
  3. Composants réutilisés :
     - `SectionHeading`, `StatCard` ;
     - `FormBadges` de la fiche match ;
     - `WeeklyChart` / `RateBars` / `RateRing` (partagés avec `/performances`) ;
     - `VISUAL_STEPS` du moteur ;
     - `buttonVariants`.
  4. Routes : `/inscription`, `/connexion`, `/mot-de-passe-oublie`.
  5. Statistiques publiques : `get_performance_stats()` (SQL, agrégats).
  6. Compteurs : `get_public_counters()` (agrégats, seuils), non affichés à la demande du porteur.
  7. Performances : LCP ≈ 1,8 s (Pixel 7, 4G lente, CPU ×4), CLS 0, environ 500 Ko.
  8. Sécurité : voir ci-dessous.
- **Sécurité** :
  - données de la landing lues côté serveur (`getLandingData`) ; les composants navigateur ne reçoivent que des agrégats en props et n'appellent jamais Supabase (vérifié) ;
  - statistiques publiques par des fonctions SQL d'agrégats, sans donnée personnelle ;
  - aucune clé secrète dans `.next/static` (vérifié).
  - **Aucune migration ni changement de permission** dans cette partie.
- **SEO** :
  - `metadataBase` (`lib/seo/site.ts`, testé : `NEXT_PUBLIC_APP_URL`, puis l'adresse de production Vercel, puis l'adresse locale) ;
  - Open Graph et Twitter complets ;
  - URL canonique `/` ;
  - **image d'aperçu** `app/opengraph-image.tsx` / `twitter-image.tsx` (next/og, 1200 × 630, logotype et symbole officiels, générée au build) ;
  - `app/robots.ts` (espace connecté, admin, API et auth exclus) ;
  - `app/sitemap.ts` (pages publiques) ;
  - JSON-LD Organization + WebSite (sans note ni avis inventés) sur la landing, FAQPage déjà présent.
- **Images** : WebP dimensionnés (optimisation Vercel désactivée pour le quota Hobby), `next/image` avec dimensions (CLS 0), photo du CTA chargée en différé.
- **Dépendances** : aucune ajoutée pendant toute la refonte de la landing (next/og fait partie de Next).
- **Accessibilité** : axe sans violation sur le texte réel ; débordements et coupures contrôlés sur 6 appareils.
- **À faire après l'achat du domaine** : définir `NEXT_PUBLIC_APP_URL=https://<domaine>` dans Vercel ; les URL canoniques, Open Graph, robots et sitemap suivront automatiquement.

## Landing — partie 19 : méthode et phase D (26/11/2026)

- Les phases A à C ont été réalisées partie par partie et validées par fusion.
- Phase D exécutée en production : 12 contrôles, tous réussis. Le seul échec initial venait du test lui-même : il cliquait le lien « Tarifs » du pied de page au lieu de celui du menu. Le menu fonctionne.
- Rapport complet : [RAPPORT-LANDING.md](RAPPORT-LANDING.md).

## Thème clair « noir et blanc » (27/11/2026)

- Demande du porteur : un bouton pour passer la plateforme en couleurs claires. Choix validés : « Noir et blanc pur » (fond blanc, texte et boutons noirs, logo et couleurs d'état conservés), sur toute la plateforme (landing, pages publiques, application, administration).
- Bouton soleil / lune dans les trois en-têtes (dans le menu sur les écrans de moins de 360 px) ; choix mémorisé sur l'appareil, appliqué avant l'affichage (aucun flash) ; thème sombre PRONEX par défaut, inchangé.
- Mise en œuvre : couleurs PRONEX rendues variables (`--pronex-*`), bloc `html.light` dans `app/globals.css`, jeton `text-on-accent`, logotype clair `public/brand/pronex-wordmark-light.*`.
- Contrôles : 10 pages × 2 formats en clair sans débordement ; axe (WCAG A/AA) sans violation sur 14 pages hors numéros décoratifs masqués aux lecteurs d'écran (01-04, numérotation de la FAQ, déjà pâles en sombre) ; 396 tests Vitest, lint, typecheck, build OK.
- Aucune migration, aucune donnée, aucun changement de permission.

## Adresse officielle pronex.vercel.app (27/11/2026)

- Demande du porteur : l'adresse de la plateforme devient **https://pronex.vercel.app** (domaine ajouté au projet Vercel `pronostic`, `NEXT_PUBLIC_APP_URL` mis à jour en production puis redéploiement : adresse canonique, Open Graph, sitemap, robots, liens des e-mails).
- L'ancienne adresse `pronostic-brown.vercel.app` reste active (même déploiement) ; Supabase Cron l'utilise encore (secret Vault `app_url`), aucun changement en base.
- 👤 À faire par le porteur : Supabase → projet `pronostics` → *Authentication* → *URL Configuration* : Site URL `https://pronex.vercel.app`, ajouter `https://pronex.vercel.app/auth/callback` aux Redirect URLs.
- Redirection (demande du porteur) : `pronostic-brown.vercel.app`, `pronostic-merkisedeck.vercel.app` et `pronostic-git-main-merkisedeck.vercel.app` renvoient (308) vers `https://pronex.vercel.app` en gardant le chemin (`lib/seo/canonical-host.ts`, appelé par `proxy.ts`, testé). Exceptions : `/api/*` (Supabase Cron, webhooks) et `/auth/*` (liens d'e-mail déjà envoyés).

## Nouvelle landing (27/11/2026)

- Étape 1 : duplicata privé d'un modèle Framer (étude, jamais versionné ni publié). Étape 2 : adaptation à PRONEX validée par le porteur, puis intégration (« fusionne et pousse »).
- `app/(public)/page.tsx` déplacé vers `app/(landing)/page.tsx` (groupe sans en-tête ni pied de page publics) ; mêmes métadonnées, Open Graph, JSON-LD et redirection des utilisateurs connectés.
- `components/landing-v2/` : composant client (apparitions au défilement, compteurs, carrousels infinis à pas mesuré, étapes, diaporama, engagements, packs, FAQ) et CSS limité à `.pxl` ; mise en page mobile dédiée (iPhone SE, iPhone 14, Galaxy S9+ : aucun débordement).
- Contenus réels uniquement : 13 types de pronostics (`MARKET_CARDS`), 4 étapes, packs et prix lus en base, FAQ ; les témoignages du modèle deviennent 3 engagements, les réseaux sociaux des liens existants, « exemple d'analyse » explicitement marqué.
- Dette : photos libres de droits à fournir (accès Unsplash bloqué depuis l'environnement) ; le bouton de thème clair n'apparaît pas sur la landing (charte propre) ; anciens composants de landing à supprimer après validation.
- Contrôles : lint, typecheck, 399 tests, build ; axe WCAG A/AA sur la landing ; interactions vérifiées (carrousels, FAQ, packs).
- Photos (27/11/2026) : 5 images générées avec Higgsfield (modèle Nano Banana Pro, offre gratuite ; GPT Image réservé aux abonnés), style de l'original (bleu profond, accents citron, sans logo ni joueur réel) : `public/landing/v2/{hero,cta,sprint,aerial,net}.webp` (85 à 215 Ko, WebP), réutilisées sur 20 emplacements. Une génération bloquée par le filtre (faux positif) a été reformulée ; crédits Higgsfield restants : 0.
- Logos des championnats (27/11/2026) : lus en base (`competitions.logo_url`, API-Football, ajoutés à `getLandingData`), repli sur la même adresse API-Football par identifiant de ligue ; pastilles dans l'en-tête et grandes tuiles blanches dans les cartes « Compétitions ». Cartes des 13 types de pronostics illustrées par les photos générées (en alternance, voile bleu pour la lisibilité) ; des images propres à chaque type demandent de nouveaux crédits Higgsfield (13 × 2 crédits).

## Design unique : connexion et espace utilisateur (27/11/2026)

- Décision du porteur : le design de la landing s'applique à la connexion et à tout l'espace utilisateur, l'ancien design est abandonné (plus de bouton de thème) ; nouveau logo « P + ballon » partout ; l'administration reste telle quelle.
- Mise en œuvre par jetons limités à `.pxa` (pas de réécriture page par page) : toutes les pages publiques et connectées changent ensemble ; finitions ciblées (carte de solde, portefeuille, fiche match, profil en bleu nuit ; pack recommandé et action principale en citron ; filet des titres en citron).
- Connexion / inscription / mot de passe : carte photo bleu nuit (photo de l'en-tête de la landing, slogan, 3 engagements) + formulaire blanc, bouton citron.
- Icônes du site et image de partage refaites avec le nouveau logo.
- Contrôles : 13 pages (connexion, inscription, mot de passe oublié, performances, CGU, tableau de bord, matchs, compétitions, mes pronostics, portefeuille, recharge, notifications, profil) sur ordinateur et iPhone 14, aucun débordement ; axe WCAG A/AA sans violation ; 399 tests, lint, typecheck, build.
- Pied de page retiré de la connexion, des pages publiques, de l'espace utilisateur et de l'administration (demande du porteur : il reste uniquement sur la landing) ; `components/layout/site-footer.tsx` supprimé.

## Correctif : tâche planifiée sync-fixtures (27/11/2026)

- Symptôme : `sync-fixtures` (05:07 et 17:07 UTC) n'aboutissait jamais depuis le 23/11 (aucune ligne `sync_runs`), alors que Supabase Cron la marquait « succeeded ».
- Diagnostic (lancement de 17:07 observé) : `net._http_response` = « Error in the HTTP2 framing layer » en 22 ms, sans réponse ; seul échec sur 67 appels. La tâche part exactement 2 minutes après `settle-predictions` (:05) : pg_net réutilise la connexion HTTP/2 au moment où le serveur la ferme pour inactivité.
- Correction (migration `20261127190000_cron_avoid_idle_race.sql`, base de test puis essai annulé puis production) : `sync-fixtures` à :06, `sync-standings` à :36, `sync-competitions` à :16 (1 minute après un autre appel, connexion encore active). Même fréquence, même budget d'appels.
- À vérifier : lancement de 05:06 UTC du 28/11 (ligne `sync_runs` attendue, statut « partial » tant que l'offre API-Football est gratuite).

## Administration au design PRONEX (27/11/2026)

- Demande du porteur : l'administration et ses menus suivent le design de la landing, de la connexion et de l'espace utilisateur.
- `app/admin/layout.tsx` en zone `.pxa` (+ `DesignScope`) : en-tête en pilule bleu nuit (logo, pastille citron « Administration », nom de l'admin, « Retour à l'application »), barre latérale en carte blanche (élément actif bleu nuit, icône citron, groupes Contenu / Ventes / Système), menu replié sur téléphone en carte blanche ; tuiles chiffrées mises en avant en bleu nuit ; champs et badges aux couleurs du design ; cartes mobiles des tableaux aux bordures claires.
- Thème clair et bouton de thème supprimés (`lib/theme.ts`, `components/layout/theme-toggle.tsx`, script de démarrage) : un seul design sur tout le site.
- Contrôles : 14 pages admin sur ordinateur et iPhone 14 sans débordement ni erreur ; axe WCAG A/AA sans violation (admin et pages utilisateur) ; 399 tests, lint, typecheck, build.

## Thème sombre « Carbone » (27/11/2026)

- 3 propositions montrées sur les vraies pages (Nuit bleue, Carbone, Bleu nuit profond) ; le porteur choisit **B — Carbone**.
- Bouton soleil/lune dans les en-têtes public, application et admin ; choix mémorisé sur l'appareil, sinon réglage de l'appareil ; appliqué avant l'affichage. Le design clair reste le thème clair ; la landing n'est pas concernée.
- Contrôles : 14 pages en sombre (connexion, inscription, performances, espace utilisateur, administration) sans violation axe WCAG A/AA ; bascule et mémorisation vérifiées ; thème de l'appareil respecté ; 399 tests, lint, typecheck, build.

## Audit et durcissement de la sécurité (30/11/2026)

- Voir `docs/SECURITE.md` § 9 quindecies. Double authentification obligatoire des admins (page `/securite-admin`, `components/auth/admin-mfa.tsx`, `getAdminMfaState` / `requireAdmin` dans `lib/auth/session.ts`), `is_admin()` exige `aal2`, droits par colonne sur `profiles`, promotion admin seulement via lien e-mail, mot de passe actuel exigé pour le changer, CSP de production resserrée.
- Migration `20261130090000_security_hardening.sql` : appliquée et vérifiée sur la base de test ; essai annulé concluant en production ; **à appliquer en production juste après la fusion** (sinon l'ancien code ne gère pas la double authentification).
- Tests : parcours MFA complet (activation, mauvais code refusé, bon code, nouvelle session, utilisateur normal en 404) ; changement de mot de passe (mauvais actuel refusé) ; 399 tests, lint, typecheck, build.
- Dette : les tests e2e d'administration (`tests/e2e/admin.spec.ts`) devront saisir un code TOTP.


## Correction des vulnérabilités de l'audit (30/11/2026)

- Voir `docs/SECURITE.md` § 9 sexdecies. C1 (paiement simulé réservé aux admins en production), E2 (limitation des tentatives par IP et e-mail, mots de passe avec lettres et chiffres), M3 (CSP à nonce), F2, F3, plafond quotidien des analyses IA par compte.
- Nouveaux fichiers : `lib/security/rate-limit.ts`, `lib/security/rate-limit-rules.ts` (+ test), `lib/security/csp.ts` (+ test), migration `20261130120000_rate_limits.sql`.
- Nouvelle variable facultative : `PAYMENT_MOCK_PUBLIC` (défaut `false`).
- Migrations `20261130090000_security_hardening.sql` et `20261130120000_rate_limits.sql` : appliquées et vérifiées sur la base de test, essais annulés concluants en production ; **à appliquer en production juste après la fusion**.
- Tests : 412 tests unitaires, lint, typecheck, build ; vérifications réelles dans le navigateur (build local en mode production).
- Effet visible : en production, les utilisateurs voient « Paiement bientôt disponible » sur `/recharger` tant que le paiement réel n'est pas branché.
- **01/12/2026 : fusion (PR n° 38) et migrations appliquées en production.** Vérifié en ligne : `is_admin()` exige `aal2`, rôle non modifiable par l'API, `check_rate_limit` réservée au serveur, `create_topup` fermée ; CSP à nonce servie, aucune violation sur les pages publiques ; 9ᵉ tentative de connexion refusée (compteur de test effacé ensuite). L'administrateur de production n'a pas encore de code TOTP : il l'activera à sa première visite de `/admin`.
- **M4 (secrets inutiles dans Vercel)** : aucun outil de suppression disponible ; à supprimer par le porteur (liste dans `docs/SECURITE.md` § 9 sexdecies).

## Audit de sécurité financière (01/12/2026)

- Rapport complet : `docs/AUDIT-FINANCIER.md`. Attaques réelles sur la base de test uniquement (prix, crédits, solde négatif, doubles débits, requêtes simultanées, rejeux, codes promo, faux paiements, restrictions d'achat) : aucune fraude possible ; 1 contournement de plafond (FIN-1) et 1 faiblesse du futur circuit de paiement (FIN-2) corrigés.
- Migration `20261201090000_financial_hardening.sql` : appliquée et vérifiée sur la base de test ; essai annulé concluant en production ; **à appliquer en production juste après la fusion**.
- Code : `apply_payment` dans `lib/payments/webhook.ts`, contrat fournisseur avec montant / devise / identifiant de notification (`types.ts`, `mock.ts`), `webhook-response.ts` (+ test), liste « Paiements à vérifier » dans `/admin/paiements`, architecture dans `lib/payments/README.md`.

## Test d'intrusion (01/12/2026)

- Rapport : `docs/PENTEST.md`. 12 scénarios joués en environnement de test (base pronostics-dev + build local en mode production, faux secrets traceurs) : **aucune attaque réussie**.
- Corrigé : faux code 200 sur les fiches de match / compétition introuvables (squelettes de chargement déplacés dans `matchs/(liste)/` et `competitions/(liste)/`) ; test de non-régression `tests/loading-placement.test.ts`.
- Risques résiduels documentés : cookie de session lisible par JavaScript (bibliothèque Supabase, compensé par la CSP à nonce), métadonnées du compte modifiables mais jamais utilisées pour les droits.

## Contrôle final de sécurité (01/12/2026)

- Rapport : `docs/RAPPORT-SECURITE-FINAL.md` (vulnérabilités initiales, corrections, tests d'intrusion, protections insuffisantes, risques résiduels, recommandations avant lancement).
- Résultat : ESLint, TypeScript, 418 tests, build et `npm audit` (0 vulnérabilité) au vert ; rejeu des attaques sur la base de test : toutes refusées ; production (lecture seule) saine.
- Restent à faire avant le lancement public : réglages Supabase Auth (confirmation e-mail, politique de mot de passe, mots de passe divulgués), suites d'intégration en CI (clé de la base de test), paiement réel en sandbox, sauvegardes.

## Abonnements PRONEX AI (01/12/2026)

- Rapport : `docs/RAPPORT-ABONNEMENTS.md`. 4 formules de 30 jours remplacent les packs (retirés de la vente, historique et crédits acquis conservés).
- Choix appliqués faute de réponse (recommandations, modifiables dans `/admin/abonnements`) : quotas 10 / 17 / 25 / illimité, limites quotidiennes 20 / 30 / 40 / 60, une analyse IA par match affichée selon le niveau, catégories Classiques / Premium / VIP.
- Migration `20261202090000_subscriptions.sql` : appliquée et vérifiée sur la base de test ; essai annulé concluant en production (partie schéma) et signatures identiques ; **à appliquer en production juste après la fusion** (le code lit les nouvelles tables).
- Tests : lint, typecheck, 424 tests, build ; scénarios par niveau, concurrence, contournements et paiement en SQL sur la base de test ; pages vérifiées dans le navigateur (build local en mode production).
- Dettes : paiement réel, rappel avant échéance, suivi du partage de compte ILLIMITÉ, libellés « pack » restants dans la fiche utilisateur admin.

## Packs à niveau + abonnement Illimité (01/12/2026, décision finale)

- Le porteur a précisé (captures d'écran) que Starter, Standard et Premium sont des **packs de crédits** et que seul Illimité (7 000 F) est un abonnement mensuel. Réponses : 6 crédits par pronostic, 3 / 5 / 7 pronostics (18 / 30 / 42 crédits), niveau propre à chaque pack, crédits valables 30 jours, pas de match complet avec les packs.
- Migration `20261202100000_credit_pack_lots.sql` (après `20261202090000_subscriptions.sql`) : appliquée et vérifiée sur la base de test (corps des 11 fonctions identiques au fichier), scénarios par pack, concurrence (1 seul déblocage sur 30), paiement, annulation, expiration et contournements testés ; essai annulé en production avant fusion.
- Interface : page « Packs et abonnement » (`/recharger`), en-tête (crédits de packs ou ∞), tableau de bord, carte pronostic (« Débloquer · 6 crédits de pack »), admin `/admin/abonnements` (crédits, coût par pronostic, crédits expirés), landing, CGU § 4.
- **Fusion (PR n° 44) puis migrations appliquées en production le 01/12/2026** : fonctions identiques à la base de test (empreintes vérifiées), 4 offres en base (18 / 30 / 42 crédits à 6 par pronostic, Illimité), anciens packs désactivés, RLS active, droits vérifiés (aucune écriture possible sur `subscriptions`, fonctions internes non appelables). Site en ligne : landing avec les nouvelles offres et l'exemple à 90 %.

## Paiement réel : SasPay envisagé (01/12/2026, à faire plus tard)

- (Remplacé par la section « Intégration SasPay » ci-dessous.) Le porteur propose **SasPay** (https://saspay.me, docs https://docs.saspay.me) comme fournisseur de paiement : Bénin (MTN MoMo, Moov Money, Celtiis Cash, carte), XOF, frais dès 2,2 % (carte 5 %).
- **Décision du porteur : les frais sont payés par le client** (`fee_charge_mode = ADD_ON` : le client débourse le prix + les frais, PRONEX reçoit le prix plein).
- Intégration **reportée** (« après on fera »). Plan prévu : fournisseur `saspay` dans `lib/payments/` (checkout hébergé `POST /checkout-sessions/`, webhook signé HMAC SHA-256 `X-Webhook-Signature` + `X-Webhook-Timestamp` ≤ 5 min, revérification par `GET /checkout-sessions/{id}/status/` et `GET /payments/{id}/verify/`), ajout de `saspay` à la liste des fournisseurs en SQL, essais en sandbox (`sandbox-api.saspay.me`, numéros magiques) avant le live. À faire valider : écart avec le cahier des charges (FedaPay / KKiaPay prévus).
- Attention à `apply_payment` : avec ADD_ON, comparer `net_amount` (= prix de l'offre) au montant enregistré, pas `charged`.

## Intégration SasPay (01/12/2026, demande du porteur)

- Skill installé : `.claude/skills/saspay-integration/SKILL.md` (fourni par le porteur).
- Fournisseur `saspay` : `lib/payments/saspay.ts` (checkout hébergé, frais ADD_ON payés par le client, webhook signé + âge ≤ 5 min, transaction relue chez SasPay, session revérifiée avant `apply_payment`), fonctions pures `saspay-api.ts`, tests `saspay.test.ts` (API simulée, 13 cas). Détails : `lib/payments/README.md` § SasPay.
- Migration `20261202120000_saspay_provider.sql` (ajout de `saspay` aux listes de fournisseurs) : appliquée et testée sur la base de test (paiement 2 000 F → pack Starter 18 crédits, rejeu ignoré, montant faux refusé) ; essai annulé concluant en production ; **à appliquer en production après la fusion**.
- **Non testé en réel** : aucun appel au vrai sandbox SasPay (clé de test non fournie). Activation : variables Vercel `PAYMENT_PROVIDER=saspay`, `SASPAY_API_KEY`, `SASPAY_WEBHOOK_SECRET` (`SASPAY_API_URL` = sandbox par défaut), webhook SasPay `https://pronex.vercel.app/api/payments/webhook/saspay` (événement `transaction.success`), option « Autoriser le choix du mode de frais par l'API » activée chez SasPay.

## SasPay seul moyen de paiement, mobile money uniquement (07/12/2026)

- Décision du porteur : « uniquement SasPay, uniquement le mobile money » (ni carte, ni PayPal, ni autre prestataire).
- Code : paiement direct softpay (MTN MoMo, Moov Money, Celtiis Cash) au lieu de la page hébergée multi-moyens ; choix du réseau et du numéro sur `/recharger` ; `Idempotency-Key` ; messages d'erreur français ; FedaPay / KkiaPay retirés (types, variables, administration). Tests : `lib/payments/saspay.test.ts`.
- Migration `20261207090000_saspay_only.sql` (fournisseurs acceptés en base : `mock`, `saspay`) : appliquée et testée sur la base de test (FedaPay / KkiaPay refusés, échec puis succès non crédité). **Production : à appliquer après `20261202120000_saspay_provider.sql`, avec l'accord du porteur** (mise à jour refusée le 07/12/2026, à redemander).
- Non vérifié en réel : aucune clé SasPay fournie.

## Pays et fuseaux horaires (07/12/2026)

- Inscription et profil : tous les pays (codes ISO), ceux couverts par SasPay en tête (Bénin, Burkina Faso, Côte d'Ivoire, Mali, Niger, Sénégal, Togo, Guinée, Cameroun, Congo, Gabon, RD Congo, puis pays anglophones). Tous les fuseaux IANA sont acceptés, ceux de ces pays en tête, avec leur décalage UTC (`lib/utils/locales.ts`, liste calculée côté serveur).
- Aucune migration : les contraintes de `profiles` acceptaient déjà ces valeurs.
- **Le paiement n'a pas changé** : SasPay reste limité aux réseaux béninois (`mtn_bj`, `moov_bj`, `celtiis_bj`). Ouvrir le paiement à d'autres pays demande une décision du porteur (réseaux, prix par devise).
- Tests : `lib/utils/locales.test.ts` (Dakar, Cotonou, Lusaka, Nairobi, match à 23:30 UTC affiché au bon jour).

## Paiement dans 6 nouveaux pays XOF (07/12/2026, autorisé par le porteur)

- SasPay encaisse désormais au Bénin, au Burkina Faso, en Côte d'Ivoire, au Mali, au Niger, au Sénégal et au Togo : mêmes prix et crédits (tous en XOF, aucun change, `apply_payment` inchangé, aucune migration).
- Réseaux (codes du catalogue SasPay) : `lib/payments/types.ts` ; numéros par pays : `lib/payments/mobile-money.ts` ; formulaire `/recharger` : pays → réseau → numéro (+ code Orange Money en CI / BF).
- Un réseau non ouvert sur le compte SasPay renvoie `no_route_available` : message clair, rien débité. MTN et Moov Bénin : demande d'activation envoyée à SasPay par le porteur.
- Non testé en sandbox depuis cette session (pas de clé de test) : tests unitaires avec API simulée. Premier paiement réel par pays à faire par le porteur.
- Reste : Guinée (GNF), Cameroun, Congo, Gabon (XAF), RD Congo (CDF) — prix par devise et ouverture chez SasPay à décider.
- 07/12/2026 : les offres (page Packs et landing) n'affichent plus que les crédits (« 18 crédits »), plus le nombre de pronostics correspondant (décision du porteur).

## Module Live (08/12/2026, décision du porteur, hors cahier des charges initial)

- Pour **tous les utilisateurs connectés** : entrée « Live » dans le menu (ordinateur et barre du bas). Page `/live` : matchs en cours (score, minute, buteurs, cartons rouges), actualisation toutes les 15 s, animation « BUT ! » et notification (toast, et notification du navigateur tant que la page est ouverte si l'utilisateur l'active).
- **Générateur de coupons live** : sélection de 1 à 10 matchs → une ligne par match (match, score, minute, pari conseillé, probabilité, explication courte, cote indicative si disponible). Retirer, régénérer, ligne « Périmée » après un but, un but annulé ou un carton rouge, « Copier le coupon » (texte prêt à coller avec 18+ / aucun gain garanti), historique privé `/live/coupons` avec le résultat de chaque ligne.
- **Prix (décision du porteur)** : 1 ligne = coût d'un pronostic du pack utilisé (6 crédits, réglable via `unit_cost` dans `/admin/abonnements`) ; Illimité : inclus dans la limite quotidienne (déblocages + lignes live). Aucun débit si la génération échoue ; tout ou rien sur plusieurs lignes ; régénérer = nouvelle ligne payée ; retirer ne rembourse pas ; match annulé ou abandonné = crédits rendus au lot.
- **Données réelles uniquement** : API-Football (tâche `sync-live` chaque minute seulement quand un match est en cours ; statistiques et cotes à la génération). La probabilité vient d'un modèle statistique (`lib/live/model.ts`, loi de Poisson sur le temps restant, tirs cadrés / xG, cartons rouges) ; l'IA ne rédige que l'explication, rejetée si elle cite un nombre ou un score absent des faits ou promet un gain (texte de repli rédigé par le code).
- Résolution au score du temps réglementaire (`ft_home` / `ft_away`), règles identiques en TS (`lib/live/settle.ts`) et SQL (`live_line_outcome`), table partagée `tests/fixtures/live-settlement-cases.json` (24 cas, vérifiée en SQL sur la base de test).
- Migration `20261208120000_live_coupons.sql` : `live_fixtures`, `live_events`, `live_coupons`, `live_coupon_lines` (RLS, contenu figé, aucune suppression), `get_live_quote`, `save_live_lines` (service_role), `remove_live_line`, `settle_live_lines`, Cron `sync-live` + purge. **Appliquée et testée sur la base de test** (débit 2 × 6 crédits, refus tout ou rien, ligne périmée refusée, contenu figé, crédits rendus si match annulé, droits RLS). **Production : à appliquer avec l'accord du porteur.**
- Aucune fonctionnalité existante modifiée : seuls ajouts dans `settle-predictions` (résolution des lignes live), le registre des tâches, le menu (6 entrées) et une limite `live_generate_user` (40 générations / heure).
- Pas de bookmaker ni de bouton « Parier » (décision du porteur).
- Tests : `lib/live/live.test.ts`, `lib/live/generate.test.ts` (55 tests, réponses réelles d'API-Football enregistrées), `tests/security/live.test.ts`.
- Limites : les notifications « écran verrouillé » (push) ne sont pas faites ; le tableau de pilotage admin ne compte pas encore les crédits dépensés en lignes live ; marchés limités à 4 (résultat, double chance, nombre de buts, les deux équipes marquent).

## Synchronisation à 105 compétitions (09/12/2026, demande du porteur)

**Branche** : `claude/laughing-franklin-0mmobb` (contient la PR n° 55). **Fusionnée le 09/12/2026 avec l'accord du porteur** (PR n° 56, qui ferme aussi la n° 55).

### Ce qui a été fait

1. **PR n° 55** (page Matchs limitée à 300) : lint, typecheck, 519 tests et build passent sans correction. Volume réel : 220 matchs au plus par jour (06/12), la nouvelle limite de 1 000 suffit.
2. **Rotation des synchronisations** : `sync-competitions`, `sync-fixtures`, `sync-standings` traitent d'abord les compétitions synchronisées le moins récemment (nouvelle table `competition_sync_state`, migration `20261209090000_competition_sync_state.sql`, appliquée sur la base de test puis en production ; RLS : lecture admin, aucune écriture utilisateur). Boucle commune `forEachCompetition` ; test `lib/sync/rotation.test.ts` (5 compétitions, 2 par exécution : 1-2, 3-4, 5-1, 2-3).
3. **Priorité des dossiers et analyses IA** : grands championnats (ordre d'affichage < 130) puis heure de coup d'envoi (`prioritizeCandidates`, test `lib/sync/priority.test.ts`) ; 600 matchs candidats lus au lieu de 200, lectures `fixture_id in (…)` découpées par 200.
4. **Classement de la Ligue 1 tunisienne** : erreur réelle `Invalid input: expected number, received null` (sync_runs n° 4048). Le schéma `/standings` accepte désormais rang, équipe, statistiques et saison nuls : rang null → position dans le groupe, équipe sans identifiant → ligne ignorée et signalée (`standingRowsFromApi`). Les erreurs de format indiquent le champ fautif (`describeIssue`).
5. **Bénin et coupes nationales** : tâche manuelle `verify-competitions` (`lib/sync/jobs-planned-competitions.ts`, tests `planned-competitions.test.ts`) : FA Cup (45), Coupe de la Ligue anglaise (48), Coupe de France (66), Coupe du Roi (143), Coupe d'Italie (137), Coupe d'Allemagne (81), Coupe du Roi saoudienne (504), et recherche `/leagues?country=Benin`. Rien n'est écrit sans confirmation de l'identifiant, du pays, du nom et d'une saison en cours. **Pas encore exécutée** : la clé API-Football n'existe qu'en production Vercel (ni en prévisualisation, ni dans les secrets GitHub), donc la vérification se fera juste après la fusion, par `select private.invoke_sync_job('verify-competitions');`. La couverture du Bénin sera connue à ce moment-là.
6. **Consommation API-Football sur 24 h** : 737 appels (budget 7 000, quota 7 500). Détail dans `docs/sync.md`. Régime estimé 2 500 à 3 000 appels par jour : le budget suffit.
   - **Anomalie corrigée** : `sync-live` échouait à chaque passage (33/33) : `/fixtures?live=<liste de compétitions>` refusé par l'API. Passage à `live=all` filtré sur notre calendrier (même coût : 1 appel).
   - **Anomalie à traiter par le porteur** : `generate-predictions` reçoit `429 You have no credits remaining` d'OpenAI : aucun pronostic automatique tant que le compte OpenAI n'est pas rechargé.

### Dettes et points d'attention

- `build-contexts` : 10 dossiers par heure au plus (240 par jour) et `AI_DAILY_GENERATION_LIMIT = 60` : avec 105 compétitions, seuls les matchs prioritaires (grands championnats d'abord) seront analysés. Relever ces limites est une décision de coût.
- Les coupes ajoutées ont un ordre d'affichage 131 à 137 et le Bénin 138 : juste après les compétitions de tête, hors du groupe prioritaire de l'IA.

### Après la fusion (09/12/2026, 05:05 UTC)

- `verify-competitions` exécutée en production : 8 appels, 8 compétitions confirmées par `/leagues` et activées — FA Cup (45), League Cup (48), Coupe de France (66), Copa del Rey (143), Coppa Italia (137), DFB Pokal (81), King's Cup saoudienne (504, saison 2027) et **Championnat National du Bénin (415, saison 2026) : API-Football couvre le Bénin**. Nom affiché corrigé en « Championnat National (Bénin) ».
- `sync-fixtures` relancée : 113 compétitions traitées en une exécution (113 appels, 1 523 matchs). Matchs à venir : Bénin 18, Coupe de France 32, Copa del Rey 16, League Cup 4, Coppa Italia 2 ; FA Cup, DFB Pokal et King's Cup sans match dans les 14 prochains jours.
- 113 compétitions actives, 113 lignes dans `competition_sync_state`.

## Combiné multi-matchs (09/12/2026, décision du porteur, hors cahier des charges initial)

Plan validé : `/root/.claude/plans/foamy-riding-ocean.md` (écart documenté dans le cahier, § 6 « Combiné multi-matchs »). Sept étapes, un commit par étape, sur `claude/laughing-franklin-0mmobb`.

### Ce qui a été fait
1. **Migration `20261210090000_combos.sql`** : `combo_settings`, `combos`, `combo_legs`, `combo_versions`, `combo_version_legs` (contenu figé), `combo_leg_cache` (serveur seulement). Devis `get_combo_quote`, débit `start_combo_version` (prix recalculé, clé d'idempotence, tout ou rien, un lot par match), `complete/fail/finish_combo_version`, cache et déduplication, gestion (`create_combo`, `add_combo_leg`…). Limites Illimité `combo_daily_legs` / `combo_daily_regens`.
2. **Fonctions pures** : `lib/combos/pricing.ts` (test croisé avec le SQL, `tests/fixtures/combo-pricing-cases.json`), `fingerprint.ts`, `summary.ts`.
3. **Moteur** : prompt `combo-v1`, avant-match (OpenAI, sortie stricte, une nouvelle tentative de validation), direct (modèle statistique du Live, aucun appel IA), orchestration `run.ts` (parallèle, délai par match, une nouvelle tentative sur erreur passagère, cache + déduplication, remboursement par match).
4. **API** : `POST /api/combos/[id]/generate` (flux SSE, `after()` pour terminer le travail payé), `GET /api/combos/versions/[id]` (relecture), Server Actions (identifiants seulement), limites `combo_generate_user` 30/h, `combo_regen_user` 60/h, `combo_manage_user` 300/h.
5. **Interface** : bouton « Ajouter au combiné » (liste des matchs, fiche, /live), panier flottant, `/combines` et `/combines/[id]` (confirmation du coût, cartes remplies match par match, régénération d'un match, versions, actualisation du direct), entrée « Combinés » dans le menu (7 entrées).
6. **Résolution et admin** : migration `20261210100000_combo_settlement.sql` (`settle_combo_legs` dans `settle-predictions`, `admin_combo_stats`) ; `/admin/ia` : performances face aux objectifs et réglages journalisés.

### Base de test (`mumyxqitlazkpjmcxfjm`) : résultats
- Devis : 4 matchs = 24, −10 %, total 21 ; refusé avec 18 crédits (`QUOTA_EXHAUSTED`, offre « acheter un pack »). Marché premium imposé sur STARTER : `PLAN_REQUIRED`, offre « voir les offres ».
- Débit de 3 matchs = 18 crédits ; un prix faux donne `PRICE_CHANGED`, sans débit ; rejouer la même clé ne débite pas deux fois ; régénération trop rapide : `COOLDOWN`.
- Illimité : 0 crédit ; refusé après 59 matchs + 2 (`DAILY_LIMIT`, offre « payer en crédits »).
- Échec d'un match : 6 crédits rendus une seule fois. Match commencé pendant la génération : exclu et remboursé. Contenu et débit impossibles à modifier ; RLS respectée (B ne voit rien de A) ; fonctions du moteur refusées aux utilisateurs.
- Résolution : gagné, perdu, direct gagné ; match annulé et match prolongé (corners) annulés et remboursés (12 crédits) ; cartons sans statistiques en attente ; match à venir ignoré ; second passage sans effet.

### Performances
- **Mesurées en simulation** (moteur réel, IA simulée à 2-6 s, base à 40 ms, 12 combinés de 5 matchs) :
  - combiné complet : p50 5,9 s, p95 6,2 s, soit le match le plus lent + 0,24 s de surcoût du moteur ;
  - premier match affiché : p50 2,6 s ;
  - combiné relancé depuis le cache : 0,2 s.
- S'y ajoutent, en conditions réelles :
  - la préparation des dossiers manquants (API-Football, ≤ 15 s) ;
  - le texte global rédigé par l'IA (≤ 6 s, sinon gabarit du code).
- **Objectifs** :

  | Mesure | Avant-match | En direct |
  |---|---|---|
  | Premier match affiché | ≤ 8 s | ≤ 3 s |
  | Combiné de 5 matchs (p95) | ≤ 30 s | ≤ 10 s |
  | Échecs | ≤ 2 % | ≤ 1 % |
  | Coût par match | ≤ 0,01 $ | ≤ 0,002 $ |

- Mesures réelles : visibles dans `/admin/ia` (section Combiné) dès les premières générations. Aucune n'est encore possible en production, car le compte OpenAI n'a pas de crédit.

### Dettes et points d'attention
- **Production (09/12/2026, accord du porteur)** : `20261210090000_combos.sql` puis `20261210100000_combo_settlement.sql` appliquées sur `pronostics` (`pgeytactmugqskdzsxnw`) après vérification des prérequis. Contrôles : RLS active sur les 6 tables, réglages par défaut (6 / +2 / 3, 2 à 8 matchs, −10 % dès 4), Illimité 60 matchs et 20 régénérations par jour (lots existants compris), fonctions du moteur et de la résolution refusées à `anon` / `authenticated`, aucune écriture directe, `settle_combo_legs` sans effet (aucun combiné). Advisors : uniquement les entrées attendues (fonctions utilisateur protégées par `auth.uid()`, cache serveur sans politique).
- `types/database.ts` comparé aux types générés depuis la production : mêmes déclarations pour le Combiné (seule la mise en forme diffère), aucune modification nécessaire.
- Annulation : `supabase/rollbacks/20261210090000_combos_down.sql` et `20261210100000_combo_settlement_down.sql`.
- Ajouter un match à un combiné existant passe par le panier, puis « Ajouter à ce combiné » sur la page du combiné.
- L'analyse globale affichée après une régénération partielle est recalculée par le code ; le texte de l'IA n'est montré que s'il décrit exactement la dernière version complète.


## Navigation rapide (09/12/2026, demande du porteur)

Demande : « la navigation utilisateur et administrateur doit être rapide, ça doit vite charger ». Branche `claude/laughing-franklin-0mmobb`, un commit par étape.

### Ce qui a été fait
1. **Session vérifiée localement** (`lib/auth/session.ts`) : `getClaims()` vérifie la signature du jeton (clé publique ES256 en cache) au lieu d'un appel au serveur d'authentification à chaque page. Contrôle admin : profil et `is_admin()` en parallèle, une seule fois par requête (`cache()`). Tests : `lib/auth/session.test.ts` (11 cas : jeton invalide, anonyme, profil supprimé, simple utilisateur 404, suspendu 404, admin sans double authentification → `/securite-admin`).
2. **Écrans de chargement préchargés** : `loading.tsx` ajoutés sur les listes qui n'en avaient pas (combinés, direct, coupons live, recharge, reçus, tableau admin, matchs et utilisateurs admin), pages déplacées dans des groupes de routes (`(liste)`, `(direct)`, `(offres)`, `(tableau)`). Next.js précharge ces squelettes avec les liens : l'écran change dès le clic. Aucun squelette sur une page `[id]` qui appelle `notFound()` (vrais 404 conservés, vérifié : 8 pages `[id]` → 404). Test `tests/loading-placement.test.ts` renforcé (2ᵉ règle : pas de `loading.tsx` à côté d'une page qui appelle `notFound()`, sauf si le layout fait le contrôle avant).
3. **Barre de progression** citron en haut de l'écran dès le clic (`components/layout/navigation-progress.tsx`, `app/layout.tsx`), sans script en ligne (CSP inchangée).
4. **Cache du navigateur 30 s** (`experimental.staleTimes.dynamic` dans `next.config.ts`) : revenir sur une page vue il y a moins de 30 s est instantané. Cache propre au navigateur de l'utilisateur, jamais côté serveur (règle n° 8 respectée). Vidé après chaque action qui change le solde ou un contenu : `refreshAllPagesAction()` (`lib/navigation/`) après un déblocage, une génération, une recharge, la double authentification admin ; les actions qui appellent déjà `revalidatePath` le vident aussi.
5. **Lectures en une seule vague** : fiche match (drapeaux, offre de génération en parallèle), admin matchs, admin pronostics.

### Mesures (serveur de production local, base de test, ~220 ms aller-retour vers la base ; meilleur de 3 passages)

| Page | Avant | Après | Vagues avant → après |
|---|---|---|---|
| /tableau-de-bord | 698 ms | 515 ms | 3 → 2 |
| /competitions | 481 ms | 364 ms | 3 → 2 |
| /live | 501 ms | 363 ms | 3 → 2 |
| /mes-pronostics | 488 ms | 350 ms | 3 → 2 |
| /portefeuille | 565 ms | 454 ms | 3 → 2 |
| /recharger | 494 ms | 367 ms | 3 → 2 |
| /matchs (300 matchs) | 639 ms | 720 ms | 3 → 3 (liste volumineuse, voir dettes) |
| /admin | 909 ms | 536 ms | 3 → 2 (27 → 25 appels) |
| /admin/pronostics | 953 ms | 515 ms | 6 → 3 |
| /admin/ia | 792 ms | 492 ms | 5 → 3 |
| /admin/matchs | 726 ms | 542 ms | 5 → 3 |
| /admin/utilisateurs | 583 ms | 325 ms | 4 → 2 |
| /admin/transactions | 599 ms | 315 ms | 4 → 2 |

- Appels au serveur d'authentification par page : 1 → 0.
- Navigation dans le navigateur (téléphone simulé) : squelette affiché 80 à 110 ms après le clic ; retour sur une page vue récemment : 80 à 95 ms ; aucune erreur de console.
- En production (Vercel dub1 et Supabase eu-west-1 voisins, ~2 ms aller-retour), chaque vague coûte beaucoup moins : le gain principal y est le squelette immédiat et le cache de 30 s.

### Écarts, dettes et points d'attention
- **Session révoquée ailleurs** : avec `getClaims()`, une déconnexion faite sur un autre appareil reste valable au niveau des pages jusqu'à l'expiration du jeton (1 h par défaut). La base (RLS) acceptait déjà ces jetons avant ; la suspension d'un compte reste contrôlée à chaque page via le profil.
- **/matchs** : la période par défaut (7 jours, réglage `fixtures_window_days`, RG-F2-4) peut afficher jusqu'à 300 matchs (page d'environ 1,2 Mo). La raccourcir est une décision du porteur.
- Advisors de performance (production) : seulement des notes mineures (8 clés étrangères sans index sur de petites tables, 2 index en double). Aucun impact mesurable sur les pages : aucune migration.

## Landing : compétitions à jour et section Live (09/12/2026, demande du porteur)

Consigne : « mettre à jour les compétitions, ajouter une section live, ne rien changer d'origine ». Le reste de la landing est inchangé (en-tête, textes, photos, autres sections).
- **Compétitions** : carrousel étendu de 5 à 12 compétitions (5 grands championnats + Ligue des champions, Ligue Europa, Ligue des champions CAF, Saudi Pro League, Championnat National du Bénin, Botola Pro, Süper Lig), affichées seulement si elles sont actives en base (repli : les 5 d'origine). Phrase sous le titre avec le nombre réel de compétitions actives (113 en production). Chiffre « 5 Grands championnats » remplacé par le nombre réel de « Compétitions couvertes » (repli : 5 si la base est illisible). Bandeau de l'en-tête inchangé (5 championnats).
- **Section Live** (`LiveSection`, avant les tarifs) : présentation du module Live (scores et événements en direct, coupons live sur les 4 marchés du direct, combiné multi-matchs), tableau d'**exemple** signalé comme tel (équipes génériques « Équipe A / B »), animation « BUT ! » (désactivée si l'appareil réduit les animations), mentions 18+ et « aucun gain garanti ». Aucun score réel : le direct reste réservé aux membres connectés (RLS de `live_fixtures` inchangée).

## Nouveau logo PRONEX AI (10/12/2026, fourni par le porteur)

- Logo fourni (« P » blanc, trait central et arcs verts, fond noir) tracé en vecteur fidèle au fichier, en deux calques : `lib/brand/mark-paths.ts` (source unique).
- Remplace le symbole « P + ballon » partout : en-têtes public, application et admin, pages de connexion, landing (en-tête et grand pied de page citron, version noire et bleu nuit), image de partage, icônes du site (`app/icon.png`, `apple-icon.png`, `favicon.ico`) et `public/brand/pronex-icon.webp` (reçus, écrans d'état), sur fond noir comme le fichier fourni.
- Le logotype texte « PRONEX » à côté du symbole est inchangé.

## Recharge libre et page Tarifs unique (10/12/2026, demande du porteur)

Demande : « Ajoute la possibilité pour l'admin de fixer le montant minimum de recharge ainsi que de pouvoir modifier les prix depuis son interface ». Choix du porteur : recharge libre + minimum ; niveau selon le montant ; une page Tarifs unique.

- **Migration `20261210120000_free_topup.sql`** (appliquée et vérifiée sur `pronostics-dev` ; **production : en attente de l'accord du porteur**) :
  - réglages publics `app_settings` : `topup_free_enabled` (oui), `topup_min_xof` (1 000), `topup_max_xof` (500 000), `topup_xof_per_credit` (120 : aucun pack ne devient moins avantageux — Premium ≈ 119 F/crédit) ;
  - `public.start_free_topup(p_amount_xof, p_provider)` (session utilisateur, `auth.uid()`) : contrôle minimum / maximum, crédits = montant ÷ taux arrondi à l'entier inférieur, niveau : Starter (Essentiel) sous le prix du pack Standard, Standard (Intermédiaire) dès ce prix, Premium (Avancé) dès le prix du pack Premium ; commande `topups` de type `subscription` avec `credits` > 0 (contrainte `topups_kind_check` assouplie) ;
  - `apply_topup` : une commande de lot avec crédits crée le lot avec CES crédits (`private.create_subscription` à 7 paramètres, l'ancienne signature reste l'entrée des packs et des attributions) ; validité, coût par pronostic et catégories = ceux du pack de référence ;
  - `public.get_free_topup_terms()` (lecture publique des conditions) ; `apply_payment` inchangé (montant payé comparé à `topups.amount_xof`).
- **Code** : `lib/subscriptions/free-topup.ts` (aperçu, test croisé `tests/fixtures/free-topup-cases.json`), `startFreeTopupAction` (montant seul, limite `subscription_start_user`, même parcours SasPay / simulé que les packs), carte « Recharge libre » sur `/recharger`, libellés des pages de résultat et de paiement simulé.
- **Admin `/admin/tarifs`** : recharge libre (`saveFreeTopupSettingsAction`, Zod : minimum ≤ maximum, au moins 1 crédit au minimum ; journal `update_free_topup_settings`), prix / crédits / coût par pronostic des packs et de l'Illimité (`PlanPriceForms`, partagé avec `/admin/abonnements`), Combiné (`ComboSettingsForm`, partagé avec `/admin/ia`), note sur les coupons live (coût par pronostic du pack), puis l'ancien barème par marché. Les quatre réglages apparaissent aussi dans Paramètres › Paiement.
- Tests base de test (transaction annulée) : 999 F refusé ; 1 000 F → 8 crédits Essentiel ; 3 500 F → 29 Intermédiaire ; 5 000 F → 41 Avancé ; 500 001 F refusé ; fournisseur inconnu refusé ; `apply_topup` et `create_subscription` interdits à l'utilisateur ; écriture directe refusée ; crédits figés ; rejeu sans effet ; pack Starter toujours à 18 crédits.

## Suppression de la double authentification des admins (10/12/2026, décision du porteur)

- Demande : « Faut supprimer l'authentification à double facteur pour administrateur ». Risque expliqué au porteur (un mot de passe admin volé donne accès à tout) ; choix confirmé : suppression complète (plutôt que code tous les 30 jours ou 2FA facultative).
- Migration `20261210130000_admin_no_mfa.sql` : `is_admin()` ne demande plus `aal2` (rôle admin + compte non suspendu). Appliquée et vérifiée sur `pronostics-dev` (admin sans code accepté, utilisateur refusé même en aal2, sans session refusé, auto-promotion toujours refusée) ; **production : en attente de l'accord du porteur, À APPLIQUER AVANT la fusion** (sinon le nouveau code renverrait 404 aux admins sans code).
- Code : `requireAdmin()` sans redirection ; page `/securite-admin` et `components/auth/admin-mfa.tsx` supprimées ; test `lib/auth/session.test.ts` mis à jour.
- Un facteur TOTP déjà enregistré par un admin reste dans Supabase Auth mais n'est plus demandé par l'application.
- Écart avec l'audit du 30/11/2026 (`docs/SECURITE.md`, `docs/RAPPORT-SECURITE-FINAL.md`) : mesure retirée par décision du porteur. Recommandation : mot de passe long et unique pour chaque admin.
