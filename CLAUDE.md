# CLAUDE.md — Mémoire et règles du projet

@AGENTS.md

## Le projet en 10 lignes

1. Application web de **pronostics football générés par IA**, vendus à l'unité contre des **crédits prépayés**.
2. Couverture (09/12/2026, forfait API-Football Pro) : **113 compétitions actives** en production — les 5 grands championnats, coupes d'Europe et de la CAF, Saudi Pro League, Ligue des nations, deuxièmes divisions et championnats de 75 pays (Europe, Afrique, Amériques, Asie, Golfe, Océanie). + Championnat National du Bénin (API 415) et 7 coupes nationales (FA Cup, Coupe de la Ligue anglaise, Coupe de France, Coupe du Roi, Coupe d'Italie, Coupe d'Allemagne, Coupe du Roi saoudienne), ajoutés le 09/12/2026 par la tâche manuelle `verify-competitions` après vérification `/leagues`.
3. Les données (calendrier, scores, classements, dossiers) viennent d'**API-Football**, copiées dans Supabase par des tâches planifiées.
4. Chaque match à venir (fenêtre de 48 h) est analysé **une seule fois** par **OpenAI** (sortie JSON structurée, validée par Zod).
5. 4 marchés : `MATCH_RESULT` (1N2), `EXACT_SCORE`, `OVER_UNDER_2_5`, `BTTS`.
6. L'utilisateur débloque un marché ou le « match complet » ; le prix est configurable (`pricing_rules`, `app_settings`).
7. Paiement en XOF via une couche `PaymentProvider` : **SasPay, mobile money uniquement** (Bénin + Burkina, Côte d'Ivoire, Mali, Niger, Sénégal, Togo, tous en XOF ; décisions du 07/12/2026) ; `mock` (simulé) pour les tests.
8. Les pronostics sont résolus automatiquement après le match (`won` / `lost` / `void`) ; taux de réussite public.
9. Back-office complet (13 pages admin), journal d'audit de toutes les actions sensibles.
10. Web uniquement (mobile d'abord), interface en français ; Android/iOS plus tard sur le même backend.

**Référence unique : [docs/cahier-des-charges.md](docs/cahier-des-charges.md).** Le lire avant toute phase. Avancement : [docs/PROGRESS.md](docs/PROGRESS.md).

## Stack et conventions (section 9)

- **Next.js 16** (App Router, Turbopack, Cache Components activé) + **TypeScript strict** — aucun `any` non justifié. Next 16 a des changements cassants : consulter `node_modules/next/dist/docs/` (`cookies()`, `params` asynchrones, `middleware` → `proxy.ts`).
- **Tailwind CSS 4 + shadcn/ui** (style `base-nova`, primitives Base UI : pas d'`asChild`, utiliser `render` ou `buttonVariants()` sur un `<Link>`).
- **Supabase** : PostgreSQL, Auth, RLS sur **chaque** table, pg_cron + pg_net. Migrations SQL versionnées dans `supabase/migrations/`, données de départ dans `supabase/seed.sql`.
- **Zod partout** : variables d'environnement (`lib/env.ts`), entrées des Server Actions et routes, réponses d'OpenAI et d'API-Football.
- Lecture des données dans les **composants serveur** ; écritures via **Server Actions** ou **fonctions SQL**.
- Trois clients Supabase (`lib/supabase/`) : `client.ts` (navigateur), `server.ts` (session utilisateur), `admin.ts` (clé secrète, `server-only`, uniquement tâches planifiées et webhooks).
- **Interface en français ; code, tables, colonnes, noms de fichiers techniques en anglais.** URL des pages en français.
- **Heures stockées en UTC**, affichées dans le fuseau de l'utilisateur, par défaut **`Africa/Porto-Novo`** (`DEFAULT_TIMEZONE`).
- 1 crédit = 1 entier. Pas de décimales.
- Types TypeScript générés depuis Supabase dans `types/database.ts`, régénérés après **chaque** migration. Les clients Supabase sont typés avec `Database`.
- Toute nouvelle table : RLS activée + politiques explicites + déclencheur `set_updated_at` ; ajouter un test dans `tests/security/` pour toute règle d'accès sensible.
- Tests : **Vitest** pour la logique métier (prix, résolution, validation IA, paiement), **Playwright** pour le parcours « inscription → recharge → déblocage ».

## Règles de sécurité NON NÉGOCIABLES (section 11)

1. **Un pronostic n'est jamais lisible sans déblocage**, même en interrogeant directement la base avec la clé publique. Aucune politique RLS de lecture sur `predictions`, `prediction_analyses`, `match_contexts` pour les utilisateurs : seul `get_fixture_predictions()` renvoie le contenu débloqué (ou d'un match terminé si `reveal_after_match`). La partie gratuite ne révèle jamais une sélection ni une explication.
2. **Aucune écriture directe sur `wallets`, `credit_transactions` ou `unlocks`** — ni par RLS, ni depuis le code applicatif. Tout passe par les fonctions SQL `SECURITY DEFINER` (`unlock_prediction`, `apply_topup`, `admin_adjust_balance`, `refund_fixture`…), avec `SELECT … FOR UPDATE` sur le portefeuille et `CHECK (balance >= 0)`.
3. **Clés secrètes uniquement côté serveur** (`SUPABASE_SERVICE_ROLE_KEY`, `API_FOOTBALL_KEY`, `OPENAI_API_KEY`, `CRON_SECRET`) : `import "server-only"` dans tout module qui les utilise ; jamais de préfixe `NEXT_PUBLIC_`.
4. **Le prix est toujours calculé côté serveur** (fonction SQL) au moment du déblocage, jamais reçu du navigateur.
5. Les fonctions SQL appelables par un utilisateur s'appuient sur `auth.uid()` et **n'acceptent jamais d'identifiant d'utilisateur** en paramètre.
6. `/api/cron/*` refuse toute requête sans `Authorization: Bearer <CRON_SECRET>` ; le webhook de paiement vérifie la signature.
7. Pages et actions admin : vérification du rôle `admin` **côté serveur**. Aucun utilisateur ne peut se donner le rôle `admin`. **Double authentification des admins supprimée le 10/12/2026** (décision du porteur, qui remplace celle du 30/11/2026 ; migration `20261210130000_admin_no_mfa.sql`) : `is_admin()` = rôle `admin` + compte non suspendu ; `requireAdmin()` renvoie 404 sinon. Ne pas la réintroduire sans décision du porteur.
8. Jamais de mise en cache serveur d'un contenu débloqué qui pourrait être servi à un autre utilisateur.
9. Aucun secret commité : `.env*` est ignoré par Git (sauf `.env.example`, sans valeurs).
10. **Audit du 30/11/2026** : paiement simulé réservé aux admins en production (`isMockPaymentAllowedFor`, sauf `PAYMENT_MOCK_PUBLIC=true`) ; toute action d'authentification ou coûteuse appelle `enforceRateLimit()` (`lib/security/rate-limit.ts`, seuils dans `rate-limit-rules.ts`) avant Supabase ; CSP à nonce posée par `proxy.ts` (`lib/security/csp.ts`) : tout `<script>` en ligne doit porter le `nonce` lu dans l'en-tête `x-nonce` ; texte externe envoyé à l'IA via `externalText()`.
11. **Audit financier du 01/12/2026** (`docs/AUDIT-FINANCIER.md`) : les webhooks passent UNIQUEMENT par `apply_payment()` (anti-rejeu `payment_events`, montant et devise payés comparés à `topups.amount_xof`, « payé après échec » jamais crédité automatiquement) ; un fournisseur renvoie `{ providerRef, status, eventId, amountXof, currency }` lus chez LUI, jamais dans notre base ; une seule écriture au grand livre par opération (index uniques) ; recharges figées (`private.protect_topup`).

## Authentification (phase 3)

- `proxy.ts` (ancien middleware) rafraîchit la session Supabase à chaque requête et pose les en-têtes internes `x-pathname` et `x-had-session` (message « session expirée ») ; il ne protège rien lui-même. Une session illisible est traitée comme absente (jamais de 500).
- Protection CÔTÉ SERVEUR dans `lib/auth/session.ts` : `getCurrentUser()`, `requireUser()` (redirection `/connexion?next=…`, `BannedAccountError` si suspendu), `requireAdmin()` (`is_admin()` en SQL, sinon `notFound()`). Toute page privée, Server Action ou route handler doit appeler l'un d'eux, même si la mise en page le fait déjà.
- Formulaires : schéma Zod partagé (`lib/auth/schemas.ts`) validé dans le navigateur (`useZodForm`) **et** dans la Server Action (`validateForm`). Messages en français.
- `next` après connexion : toujours passer par `safeNextPath()` (pas de redirection ouverte).
- Cache Components est **désactivé** : les contrôles d'accès doivent bloquer le rendu (vrais 307/404) et aucun contenu utilisateur n'est mis en cache côté serveur.

## Synchronisation API-Football (phase 4)

- **Quota** : forfait gratuit = 100 requêtes/jour. Tout appel passe par `ApiFootballClient` (garde-fou `API_FOOTBALL_DAILY_BUDGET` basé sur `sync_runs.api_calls`). Les tests unitaires utilisent **uniquement** les réponses enregistrées de `tests/fixtures/api-football/`, jamais l'API réelle.
- Les pages ne contactent jamais API-Football : elles lisent la base.
- Tâches dans `lib/sync/` (une fonction par tâche, idempotente, journalisée dans `sync_runs`), exposées par `/api/cron/[job]` (Bearer `CRON_SECRET`, comparaison en temps constant) et planifiées par Supabase Cron (secrets dans Vault). Détails : [docs/sync.md](docs/sync.md).
- **Ordre de passage (09/12/2026)** : tâches par compétition = la moins récemment synchronisée d'abord (`competition_sync_state`) ; dossiers et analyses IA = grands championnats (ordre d'affichage < 130) puis heure du match. `/standings` tolère les valeurs nulles (`standingRowsFromApi`). Détails : `docs/sync.md` § Ordre de passage.
- Scripts manuels : `npm run discover:leagues`, `npm run sync -- <tâches>` (tsx, condition `react-server` pour `server-only`).

## Moteur IA (phase 6)

- Pipeline `lib/ai/` : dossier (`match_contexts.summary`, format section 8) → OpenAI (sortie structurée stricte) → `validate.ts` → `save_ai_generation()` (SQL, une transaction, serveur uniquement). Détails : [docs/ai.md](docs/ai.md).
- Le schéma Zod `lib/ai/schema.ts` est la **source unique** du format de sortie (JSON Schema strict dérivé).
- Tout changement de comportement du prompt = **nouvelle version** (`lib/ai/prompts/v2.ts`, `PROMPT_VERSION`), jamais une modification silencieuse de v1.
- Jamais de régénération automatique d'un match qui a des pronostics ; régénération admin refusée dès qu'il existe un déblocage (RG-F5-6).
- Les tests n'appellent jamais OpenAI : client simulé.

## Crédits et déblocage (phase 7)

- Fonctions SQL : `get_unlock_price`, `unlock_prediction`, `get_fixture_predictions`, `admin_adjust_balance` (détails : [docs/database.md](docs/database.md)). Erreurs métier renvoyées en JSON `{ ok:false, code, message }`, jamais en exception.
- `lib/credits/` : schémas Zod des réponses, `parse.ts` (traduction pure), `errors.ts` (messages français), `queries.ts` (lectures, session utilisateur), `actions.ts` (Server Actions `unlockPredictionAction`, `adminAdjustBalanceAction`). La Server Action ne reçoit **que** `fixtureId` et `marketCode` (null = match complet) : jamais de prix.
- Fiche match : `components/predictions/` ; après un déblocage, `router.refresh()` recharge la carte et le solde de l'en-tête depuis le serveur.
- Tests d'intégration `tests/credits/` : `npm run test:credits` (mêmes variables que `test:security`, projet DEV uniquement ; lancés en CI).

## Recharge (phase 8)

- **07/12/2026 : SasPay est le SEUL moyen de paiement, en mobile money uniquement** (pas de carte, pas d'autre prestataire ; FedaPay / KkiaPay retirés). Softpay sur les réseaux de `MOBILE_MONEY_NETWORKS` (`lib/payments/types.ts` : 7 pays XOF, pays déduit du réseau côté serveur, numéro validé par pays dans `lib/payments/mobile-money.ts`, code `otp` préalable pour Orange CI / BF ; Wizall et réseaux inactifs exclus ; aucun change : mêmes prix en XOF), `Idempotency-Key` = recharge, frais ADD_ON payés par le client, activation seulement après `GET /payments/{id}/verify/` = `SUCCESS` : par le webhook signé OU par la relecture active serveur à serveur (`lib/payments/reconcile.ts`, appelée par `/recharger/resultat` ; en sandbox le statut n'avance que sur `/verify/`), toujours via `apply_payment` avec le même identifiant d'événement. Règles : `AGENTS.md` § SasPay ; détails : `lib/payments/README.md` § SasPay. Migrations `20261202120000_saspay_provider.sql` puis `20261207090000_saspay_only.sql`.

- `lib/payments/` : interface `PaymentProvider` (`types.ts`), registre (`index.ts`, `PAYMENT_PROVIDER`), fournisseur `mock` (HMAC, secret `PAYMENT_MOCK_SECRET` ou dérivé de `CRON_SECRET`), traitement commun des webhooks (`webhook.ts`). Ajouter un fournisseur : [lib/payments/README.md](lib/payments/README.md).
- SQL : `create_topup` (utilisateur, montants lus en base) et `apply_topup` (`service_role` uniquement, idempotent). Seul un webhook **vérifié** crédite, jamais l'URL de retour.
- Le mock est refusé en production si un autre fournisseur est configuré (RG-F6-3) ; bandeau « Paiement de test » partout où il sert.
- Tests d'intégration `tests/payments/` : `npm run test:payments` (projet DEV, lancés en CI).

## Résolution et suivi (phase 9)

- Règles de résolution : `lib/settle/rules.ts` (pures, couverture 100 %) et `public.settle_outcome` (SQL) ; **toute modification se fait dans les deux** et dans `tests/fixtures/settlement-cases.json` (test croisé). Score = `ft_home` / `ft_away` (temps réglementaire), jamais `goals_*`.
- `settle_fixture`, `refund_fixture` : `service_role` uniquement, idempotentes ; appelées par la tâche `settle-predictions` (`lib/sync/jobs-settle.ts`, sans appel API-Football).
- Pages : `/mes-pronostics` (`get_my_predictions`), `/performances` publique (`get_performance_stats`), tableau de bord complet.
- Tests d'intégration `tests/settlement/` : `npm run test:settlement` (projet DEV, lancés en CI).

## Administration (phase 10)

- Pages `app/admin/*` : `requireAdmin()` dans la mise en page **et** dans chaque page ; barre latérale `components/admin/nav.ts` (groupes Contenu / Ventes / Système, icônes ; 13 entrées du MVP + Moyens de paiement, Revenus ; Promotions retirée le 25/11/2026), menu repliable sur téléphone.
- Tableaux admin : sur téléphone (< 768 px) chaque ligne devient une carte (CSS `[data-admin-content]` dans `app/globals.css`, libellés posés par `components/admin/table-labels.tsx`). Utiliser `Table` + `TableHead` normalement : rien à ajouter.
- Server Actions `lib/admin/actions/*.ts` : signature `(prev, formData) => AdminActionState`, `requireAdmin()` en première ligne, Zod, puis fonction SQL `admin_*` (journalisée) ou écriture par la RLS admin suivie de `logAdminAction()`. Formulaires : `components/admin/action-form.tsx`.
- Le test `lib/admin/actions/actions.test.ts` découvre **automatiquement** toutes les actions exportées et vérifie qu'elles refusent un non-admin avant tout accès aux données : toute nouvelle action doit commencer par `requireAdmin()`.
- Export CSV : `app/admin/transactions/export/route.ts` (mêmes filtres que la page, `lib/admin/transactions.ts`).
- Tests d'intégration `tests/admin/` : `npm run test:admin`.

## Recette et sécurité (phase 11)

- Rapports : [docs/RECETTE.md](docs/RECETTE.md) (conformité) et [docs/SECURITE.md](docs/SECURITE.md) (audit), [docs/RAPPORT-FINAL.md](docs/RAPPORT-FINAL.md) (bilan de la refonte, étapes 1 à 8), [docs/RAPPORT-LANDING.md](docs/RAPPORT-LANDING.md) (landing, parties 1 à 19) : les tenir à jour à chaque nouvelle règle ou correction.
- Attaques rejouées en CI : `tests/security/audit.test.ts` (clé publique seule). Parcours Playwright : `tests/e2e/` (`npm run test:e2e`, application compilée + Supabase DEV).
- En-têtes HTTP de sécurité dans `next.config.ts`. Pages `app/not-found.tsx`, `app/error.tsx`, `app/global-error.tsx` en français.
- `loading.tsx` uniquement sur des segments dont la page n'appelle pas `notFound()` (sinon le 404 devient un 200) ; jamais dans un dossier qui contient un segment dynamique enfant (`[id]`, `[slug]`) : mettre le squelette de la liste dans un groupe de routes (`matchs/(liste)/loading.tsx`). Vérifié par `tests/loading-placement.test.ts` (pentest du 01/12/2026, `docs/PENTEST.md`).

## Navigation rapide (09/12/2026)

- Session : `getCurrentUser()` utilise `supabase.auth.getClaims()` (vérification locale du jeton, aucun appel réseau) ; `requireAdmin()` lit profil et `is_admin()` en parallèle (`adminCheck`, `cache()`).
- Squelettes : toute page de liste a son `loading.tsx` dans un groupe de routes (`(liste)`, `(direct)`, `(offres)`, `(tableau)`) ; jamais à côté d'une page qui appelle `notFound()` (test `tests/loading-placement.test.ts`).
- Cache navigateur `experimental.staleTimes.dynamic = 30` (`next.config.ts`) : après une action qui change le solde ou un contenu sans `revalidatePath`, appeler `useRefreshAll()` / `refreshAllPagesAction()` (`lib/navigation/`) plutôt que `router.refresh()`.
- Barre de progression `components/layout/navigation-progress.tsx` ; lectures d'une page regroupées dans un seul `Promise.all`. Détails et mesures : `docs/PROGRESS.md` § Navigation rapide.

## Production (phase 12)

- Check-list et procédures : [docs/PRODUCTION.md](docs/PRODUCTION.md). **Le projet `pronostics` (`pgeytactmugqskdzsxnw`) est la base de PRODUCTION** (décision du porteur, phase 12) : aucune expérimentation, aucune donnée de test, toute migration testée d'abord dans une transaction annulée. Il n'existe pas de base de développement séparée : les tests d'intégration et e2e refusent de viser la production (`tests/guard.ts`) et sont désactivés en CI (`RUN_INTEGRATION_TESTS`). **Confirmer le nom du projet visé avant toute action Supabase.**
- Surveillance : `run_health_check()` (Cron `health-check`, 06:07 UTC), rapports dans `health_reports`, affichés en tête de `/admin`.
- Modèles d'e-mails Auth en français : `supabase/templates/` (liens `token_hash` vers `/auth/callback`).

## Crédits v2 (plan : docs/PLAN-credits-v2.md)

- Base de **test** séparée : `pronostics-dev` (réf. `mumyxqitlazkpjmcxfjm`). Toute nouvelle migration y est appliquée et vérifiée **avant** la production.
- `credit_transactions` est **immuable** (déclencheur `protect_ledger`) : jamais d'UPDATE/DELETE, une correction = une écriture inverse (`admin_reverse_transaction`, `admin_adjust_balance`).
- Notifications : écrites uniquement par déclencheurs SQL (`private.notify`), lien interne seulement.
- Statistiques : réglage public `stats_since` (date de lancement, 26/11/2026) ; `admin_overview`, `admin_revenue` et `get_my_wallet_summary` comptent à partir de cette date, les mouvements antérieurs restent en base et consultables (onglet « Avant le lancement » du portefeuille). Ne jamais supprimer les essais.
- Recharge : `start_topup(pack, fournisseur)` ; **packs fixes PRONEX, aucun bonus** (25/11/2026) : STARTER 1 000 F = 10, BASIC 2 500 F = 25, PREMIUM 5 000 F = 50 (recommandé, `is_featured`), PRO 10 000 F = 110, VIP 20 000 F = 250. `apply_topup` crédite exactement `topups.credits`. Contraintes `credit_packs_no_bonus` et `topups_no_bonus` ; crédits de bienvenue, bonus de pack et codes promo désactivés (tables et colonnes conservées pour l'historique). Ne jamais réintroduire de crédit gratuit sans décision du porteur.
- **Packs à niveau + abonnement Illimité (01/12/2026, décision finale du porteur, remplacent les anciens packs)** : migrations `20261202090000_subscriptions.sql` + `20261202100000_credit_pack_lots.sql`, rapport `docs/RAPPORT-ABONNEMENTS.md`. Packs de crédits STARTER 2 000 F = 18 crédits (Essentiel, Classiques), STANDARD 3 500 F = 30 (Intermédiaire, + Premium), PREMIUM 5 000 F = 42 (Avancé, + VIP) ; **1 pronostic = 6 crédits** ; crédits **valables 30 jours** ; chaque pack garde son niveau ; pas de match complet avec un pack. Seul **ILLIMITÉ 7 000 F** est un abonnement mensuel (aucun crédit, limite 60/jour, match complet). Configuration `subscription_plans` (`kind`, `monthly_quota` = crédits du pack, `unit_cost`), modifiable dans `/admin/abonnements`. Chaque achat = un lot `subscriptions` (`quota_total`/`quota_used` en crédits, conditions figées), **jamais écrit par l'API** (seulement `apply_topup` et `admin_grant_subscription`). `private.pick_lot` choisit le lot (Illimité d'abord, sinon le pack qui expire le plus tôt) sous verrou du portefeuille ; profondeur filtrée en SQL par `get_fixture_predictions` (niveau du lot utilisé) ; match / marché annulé = crédits rendus au lot (`private.restore_quota`). Catégories `markets.category` (classic / premium / vip). La Server Action `startSubscriptionAction` ne reçoit que le code de l'offre. Libellés : `lib/subscriptions/levels.ts` (test croisé avec les migrations).
- **Recharge libre (10/12/2026)** : montant au choix ≥ `topup_min_xof` (réglages `topup_*` dans `app_settings`, page `/admin/tarifs`) ; `start_free_topup` (montant seul) calcule crédits (÷ `topup_xof_per_credit`) et niveau (pack de référence selon le montant) EN BASE ; lot créé par `apply_topup` avec les crédits de la commande. `lib/subscriptions/free-topup.ts` ↔ `start_free_topup` ↔ `tests/fixtures/free-topup-cases.json` (modifier les trois ensemble). **Tous les prix se règlent dans `/admin/tarifs`** (recharge libre, packs / Illimité, Combiné).
- 10 marchés depuis le prompt v2 (`lib/ai/prompts/v2.ts`) ; HT_RESULT et HT_FT se résolvent avec `ht_home` / `ht_away` (`settle_outcome_ht`).
- 13 marchés depuis le prompt v3 (lot B) : corners, cartons (`fixtures.corners_*`, `cards_*`, tâche `sync-statistics`) et combiné (`MARCHÉ:SÉL+…`). Résolution SQL : `settle_outcome_full`. Corners / cartons d'un match prolongé = `void` + remboursement (`private.refund_voided_market`, partiel pour un match complet : `unlock_partial_refunds`).
- Génération à la demande (`lib/generation/`) : `request_generation` (réserve) → `runGeneration` (orchestration testée, dépendances injectées) → `complete_generation` ou `fail_generation`. Une seule génération par match (mutualisée) ; jamais de débit sans résultat.
- Animation PRONEX AI (étape 6) : phases RÉELLES écrites par le serveur (`set_generation_stage`, colonne `generation_requests.stage`), lues toutes les 1,5 s par `components/predictions/ai-generation-progress.tsx` via `GET /api/generation/[id]` (une Server Action serait mise en file derrière la génération). Correspondance phases → 7 étapes : `lib/generation/stages.ts` (testée). Jamais de progression simulée ; résultat final seulement au statut `succeeded`.

## Module Live (08/12/2026, décision du porteur)

- Pour tous les utilisateurs connectés : `/live` (direct, animation « BUT ! »), coupons live `/live/coupons/[id]`, historique `/live/coupons`. Code : `lib/live/` (conversion, modèle, explications, générateur, actions, requêtes), `components/live/`, tâche `sync-live` (`lib/sync/jobs-live.ts`, Cron chaque minute seulement si `private.live_window_open()`), route de lecture `GET /api/live`.
- Le direct est copié dans `live_fixtures` / `live_events` (jamais dans `fixtures`). Ne jamais inventer un score, un but ou une statistique : la probabilité vient de `lib/live/model.ts`, l'IA ne rédige que l'explication, vérifiée par `checkExplanation` (repli `templateExplanation`).
- Lignes écrites UNIQUEMENT par `save_live_lines` (service_role, débit par `private.pick_lot`, tout ou rien, refus si `event_version` a changé) ; contenu figé (`private.protect_live_line`). Les Server Actions ne reçoivent que des identifiants.
- Résolution : `lib/live/settle.ts` ↔ `public.live_line_outcome` ↔ `tests/fixtures/live-settlement-cases.json` (modifier les trois ensemble).
- Pas de bookmaker ni de bouton « Parier ». Mentions 18+ et « aucun gain garanti » sur la page et dans le texte copié.

## Combiné multi-matchs (09/12/2026, décision du porteur)

- Produit distinct des pronostics partagés (`predictions` inchangés) et des coupons live. 2 à 8 matchs avant-match / direct, analyses PERSONNELLES par version (`combo_versions`, `combo_version_legs`), analyse globale calculée par le code (`lib/combos/summary.ts`), texte de l'IA accepté seulement s'il cite ces chiffres.
- Prix et limites dans `combo_settings` (réglables dans `/admin/ia`) : 6 crédits / match avant-match, +2 en direct, régénération 3, −10 % dès 4 matchs ; Illimité 60 matchs et 20 régénérations / jour. `lib/combos/pricing.ts` ↔ `public.combo_allocate_prices` ↔ `tests/fixtures/combo-pricing-cases.json` (modifier les trois ensemble).
- Débit UNIQUEMENT par `start_combo_version` (session utilisateur, montant confirmé revérifié, clé d'idempotence, tout ou rien, un lot par match) ; contenu écrit UNIQUEMENT par `complete_combo_leg` (service_role, adapté au niveau du lot), échec / exclusion = crédits rendus (`fail_combo_leg`), version bloquée = `expire_stale_combo_versions`. Contenu et débit figés (`private.protect_combo_version_leg`).
- Moteur `lib/combos/` : `run.ts` (orchestration testée, dépendances injectées), `deps.ts` (serveur), `legs/prematch.ts` (prompt `lib/ai/prompts/combo-v1.ts`), `legs/live.ts` (modèle Live, aucun appel IA). Flux SSE `POST /api/combos/[id]/generate` (`after()` garde le travail payé), relecture `GET /api/combos/versions/[id]`. Server Actions `lib/combos/actions.ts` : identifiants seulement.
- Résolution : `settle_combo_legs` (tâche `settle-predictions`) avec `settle_outcome_full` (avant-match) et `live_line_outcome` (direct).
- Pages `/combines`, `/combines/[id]`, panier `lib/combos/cart.ts` (localStorage, identifiants seulement). Mentions 18+, aucun gain garanti, pas de bouton « Parier ».

 (phase design ouverte le 25/11/2026)

- **Design unique PRONEX (27/11/2026, décision du porteur : « oublie l'ancien design »)** pour la landing, la connexion, les pages publiques et l'espace utilisateur : jetons de la landing limités à `.pxa` / `.pxa-body` dans `app/globals.css` (fond #F4F6F8, cartes blanches 20 px, bleu nuit #042644 pour boutons et accents, citron #C9F13E pour l'action principale `variant="hero"` → classe `btn-hero`, police Inter Tight chargée dans `app/layout.tsx`, boutons en pilule). Les layouts `app/(app)` et `app/(public)` ont la classe `pxa` et `<DesignScope />` (classe sur `<body>` pour les fenêtres et menus en portail). Zones bleu nuit : classe `.pxa-dark` (texte clair). En-têtes en pilule bleu nuit (`public-header.tsx`, `app-header.tsx`), **aucun pied de page hors landing** (décision du porteur : le grand pied de page citron n'existe que sur la landing ; CGU et jeu responsable restent accessibles depuis la landing et l'inscription), pages de connexion `components/auth/auth-card.tsx` (photo + formulaire). **Logo PRONEX AI (10/12/2026, fourni par le porteur, remplace « P + ballon »)** : « P » blanc, trait et arcs verts en dégradé ; tracé vectoriel unique dans `lib/brand/mark-paths.ts` (calques blanc / vert), affiché par `components/layout/pronex-mark.tsx` (`body` = lettre, `ball` = vert, dégradé par défaut), `brand.tsx`, icônes `app/icon.png`, `apple-icon.png`, `favicon.ico`, `public/brand/pronex-icon.webp` (fond noir), image de partage `app/opengraph-image.tsx`. **L'administration suit le même design depuis le 27/11/2026** (layout `app/admin/layout.tsx` en `.pxa`, en-tête en pilule bleu nuit avec pastille citron « Administration », barre latérale en carte blanche avec élément actif bleu nuit, tuiles mises en avant `Stat` tone pink/violet en bleu nuit). **Thème clair / sombre « Carbone »** (27/11/2026, proposition B choisie par le porteur) : bouton soleil/lune `components/layout/theme-toggle.tsx` dans les en-têtes public, application et admin ; classe `pxdark` sur `<html>` posée avant l'affichage par `THEME_SCRIPT` (`lib/theme.ts`) ; choix mémorisé (`localStorage` « pronex-theme »), sinon suit le réglage de l'appareil. Jetons sombres : bloc `html.pxdark :is(.pxa, .pxa-body)` de `app/globals.css` (fond #0B0C0E, cartes #16181C, citron pour les actions, en-têtes anthracite). La landing (`.pxl`) reste toujours claire. Dans `.pxa`, `white` est inversé : utiliser des couleurs hexadécimales (`text-[#fff]`) sur les fonds bleu nuit.
- Ancienne identité (avant le 27/11/2026, encore utilisée par l'administration) : **PRONEX**, slogan « Prédisez. Analysez. Dominez. ». Thème **sombre** par défaut : noir nuit #080B20, rose néon #FF1493, violet #A000FF, blanc, gris #9CA3AF (jetons dans `app/globals.css`, classe `dark` sur `<html>`). Titres en Exo 2 (`--font-display`), texte en Geist.
- **Thème clair « noir et blanc »** (27/11/2026) : bouton `ThemeToggle` (`components/layout/theme-toggle.tsx`) dans les en-têtes public, application et admin ; choix mémorisé sur l'appareil (`localStorage` « pronex-theme »), appliqué avant l'affichage par `THEME_SCRIPT` (`lib/theme.ts`, `<head>` de `app/layout.tsx`). Bloc `html.light` de `app/globals.css` : fond blanc, texte et boutons noirs, rose/violet remplacés par du noir, couleurs d'état assombries ; logo et logotype restent en couleur (`components/layout/wordmark.tsx` choisit la version claire). Règles : texte posé sur un aplat d'accent = `text-on-accent` (jamais `text-white`), couleurs PRONEX via `bg-pronex-*` / `text-pronex-*` (jamais de code hexadécimal en dur) ; `bg-white` devient noir en clair (utiliser `bg-card`), forcer un style clair avec `[html.light_&]:…`.
- **Landing refondue le 27/11/2026** (étapes 1-2 validées par le porteur) : mise en page, couleurs (citron #C9F13E, bleu nuit #042644, gris #F4F6F8), composants et animations d'un modèle étudié, contenus PRONEX réels. Route `app/(landing)/page.tsx` (sans l'en-tête ni le pied de page publics), composant `components/landing-v2/pronex-landing.tsx`, styles `components/landing-v2/landing.css` **limités à `.pxl`**, police Inter Tight (`next/font`), nouveau symbole « P + ballon » dessiné en SVG dans le composant (le reste du site garde le logo rose/violet). Packs et prix lus en base ; aucun témoignage, réseau social ni statistique fictifs. Photos générées avec Higgsfield (27/11/2026) dans `public/landing/v2/` (composant `Photo`, classe `has-img`) ; le fond « terrain » (`.ph`) sert de repli. Les anciens composants `components/landing/*` ne sont plus affichés (conservés : `MARKET_CARDS` sert toujours).
- Logotype « PRONEX » (blanc / rose / violet) fourni le 26/11/2026 : `public/brand/pronex-wordmark.*` (détouré du fond noir, lueur conservée), en-tête et hero de la landing. Landing en cours de refonte partie par partie : `components/landing/*`.
- Logo (version 2 fournie le 26/11/2026, plus nette) : `public/brand/` (logo complet, symbole recadré `pronex-symbol` pour l'en-tête et le pied de page, icône carrée, logotype ; fond transparent, découpés du fichier fourni sans retouche ; les `.png` sont les sources, les pages utilisent les `.webp` allégés car l'optimisation d'images Vercel est désactivée) et `components/layout/brand.tsx` ; icônes `app/icon.png`, `app/apple-icon.png`, `app/favicon.ico`. Remplacer par la version vectorielle dès qu'elle est fournie.
- Navigation : en-tête collant (`components/layout/app-header.tsx`), barre fixe en bas sur mobile (`BottomNav` dans `components/layout/app-nav.tsx`).
- Design system (validé le 26/11/2026) : états vert `success` #22C55E, orange `warning` #F59E0B, rouge `destructive` #EF4444 (jamais de texte blanc sur fond plein d'état) ; bouton standard **violet plein** (`Button` par défaut), dégradé rose → violet réservé au bouton principal unique d'un écran (`variant="hero"`) ; badges teintés ; champs 48 px sur mobile ; fenêtres de confirmation en feuille du bas sur téléphone ; onglets `SegmentedNav`, chiffres `StatCard`, titres de section `SectionHeading` (`components/layout/`).
- Plan de la refonte : phases A (fondations) → G (contrôle final), validées une par une par le porteur ; aucune donnée ni statistique inventée, états vides soignés.

## Commandes utiles

```bash
npm run dev            # serveur de développement (http://localhost:3000)
npm run build          # build de production
npm run lint           # ESLint
npm run typecheck      # next typegen + tsc --noEmit
npm test               # Vitest (une passe)
npm run test:coverage  # Vitest avec couverture
npm run test:security  # tests de sécurité RLS contre Supabase DEV (clé secrète requise, voir docs/database.md)
npm run test:credits   # tests d'intégration crédits/déblocage contre Supabase DEV (clé secrète requise)
npm run test:payments  # tests d'intégration recharges contre Supabase DEV (clé secrète requise)
npm run test:settlement  # tests d'intégration résolution/remboursements/performances contre Supabase DEV
npm run test:admin     # tests d'intégration administration contre Supabase DEV
npm run test:e2e       # Playwright : parcours utilisateur et admin (après npm run build, Supabase DEV)
npm run discover:leagues   # découverte des compétitions API-Football (~13 appels, écrit docs/leagues.md)
npm run sync -- sync-fixtures   # lancer une ou plusieurs tâches de synchronisation à la main
npm run ai:sample          # génération réelle sur 3 matchs (contrôle qualité du prompt)

# Types Supabase (après CHAQUE migration) — projet dev par défaut, sinon SUPABASE_PROJECT_REF
npm run db:types
# Application des migrations sur le projet lié
npx supabase link --project-ref <PROJECT_REF>
npx supabase db push --include-seed
```

Projet Supabase : `pronostics` (réf. `pgeytactmugqskdzsxnw`) = **PRODUCTION** depuis la phase 12 (plus de projet de développement séparé). Détails du schéma et des politiques : [docs/database.md](docs/database.md).

Dans une session Claude Code avec l'intégration Supabase, on peut aussi utiliser `apply_migration` et `generate_typescript_types` — en gardant **toujours** le fichier SQL correspondant dans `supabase/migrations/`.

## PROCÉDURE DE FIN DE PHASE

À appliquer à la fin de **chaque** phase :

a. Lancer `npm run lint`, `npm run typecheck`, `npm test` et `npm run build` ; corriger jusqu'à ce que tout passe.
b. Relire le diff complet pour vérifier qu'aucun secret n'est commité (`.env.local`, clés, jetons, URL avec identifiants).
c. Commiter sur une branche `phase-N-nom` (ex. `phase-2-database`) avec des messages clairs.
d. Pousser et attendre le déploiement de prévisualisation Vercel (vérifier qu'il est `READY`).
e. Mettre à jour `docs/PROGRESS.md` : ce qui a été fait, décisions prises, écarts avec le cahier des charges, dettes techniques, prochaine phase.
f. Donner au porteur du projet un résumé en français avec l'URL de prévisualisation et une liste numérotée de vérifications manuelles à faire.
g. **Ne pas fusionner dans `main` sans son accord explicite.**

## Règle de conflit

Si une consigne d'un prompt contredit le cahier des charges, **s'arrêter et demander** au porteur du projet avant d'agir.
