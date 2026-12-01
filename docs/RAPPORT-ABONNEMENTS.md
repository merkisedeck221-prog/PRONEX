# Rapport — Packs de crédits à niveau et abonnement Illimité PRONEX AI

**Date** : 01/12/2026 · **Branche** : `claude/laughing-franklin-0mmobb` · **Migrations** : `supabase/migrations/20261202090000_subscriptions.sql` puis `20261202100000_credit_pack_lots.sql`

## 0. Décision finale du porteur (01/12/2026, après captures d'écran)

Seule l'offre à **7 000 F (ILLIMITÉ) est un abonnement mensuel**. Les trois autres sont des **packs de crédits** : une fois les crédits utilisés, il faut racheter un pack.

| Offre | Prix | Crédits | Pronostics (6 crédits chacun) | Niveau | Catégories | Validité |
|---|---|---|---|---|---|---|
| Pack STARTER | 2 000 F | 18 | 3 | Essentiel | Classiques | 30 jours après l'achat |
| Pack STANDARD | 3 500 F | 30 | 5 | Intermédiaire | Classiques, Premium | 30 jours |
| Pack PREMIUM | 5 000 F | 42 | 7 | Avancé | Classiques, Premium, VIP | 30 jours |
| Abonnement ILLIMITÉ | 7 000 F | — | sans limite (60 / jour anti-abus) | Expert | toutes + match complet | 30 jours |

Réponses du porteur : 1 pronostic = 6 crédits ; 3 / 5 / 7 pronostics par pack ; chaque pack garde son niveau ; crédits valables 30 jours ; **pas de « match complet » avec les packs** (réservé à ILLIMITÉ).

Règles appliquées :
- Chaque achat de pack crée un « lot » de crédits (`subscriptions`, `kind = 'pack'`) avec son niveau, ses catégories, ses crédits et sa date d'expiration, figés à l'achat. Plusieurs packs peuvent être actifs : pour un pronostic, la base utilise d'abord l'abonnement ILLIMITÉ, sinon le pack valable qui couvre la catégorie, a au moins 6 crédits et **expire le plus tôt** (à égalité, le niveau le plus bas). Le niveau d'analyse affiché est celui du pack utilisé.
- Crédits non utilisés à l'expiration : perdus (comptés dans « Crédits expirés » de l'administration).
- Match ou marché annulé : les 6 crédits sont rendus au pack d'origine s'il est encore valable.
- Un nouvel abonnement ILLIMITÉ commence à la fin du précédent ; un pack est actif tout de suite.
- Les anciens crédits du portefeuille (0 en production) restent utilisables aux anciens prix.

Tests de cette décision (base de test, transactions annulées sauf la concurrence) : Starter débloque un Classique (18 → 12, explication courte), refuse un Premium et le match complet ; Standard + Starter achetés ensemble : le Premium passe par Standard, le Classique par Starter ; Premium débloque le combiné mais pas le match complet ; Illimité débloque le match complet sans crédit, 2ᵉ achat programmé à la suite ; sans pack : refus ; paiement d'un pack (montant contrôlé, rejeu sans effet, 42 crédits, actif 30 jours, 0 crédit au portefeuille) ; match annulé : crédits rendus, second remboursement sans effet ; pack expiré : refus ; **30 déblocages simultanés avec 6 crédits restants : 1 seul réussit, pack 30/30** ; modifier ses crédits (403), le coût d'une offre (0 ligne), appeler les fonctions internes (404) : refusés.

Les sections suivantes décrivent la première version (quota mensuel), dont l'architecture est conservée ; les quotas y sont désormais exprimés en crédits.

## 1. Choix appliqués (modifiables dans l'administration, sans code)

Les questions ouvertes de `docs/ANALYSE-TARIFS-ABONNEMENTS.md` n'ont pas reçu de réponse : les **recommandations** ont été appliquées. Tout est réglable dans **Administration → Abonnements**.

| Formule | Prix (30 j) | Niveau IA | Catégories | Quota / mois | Limite / jour (anti-abus) |
|---|---|---|---|---|---|
| STARTER | 2 000 F | Essentiel | Classiques | 10 pronostics | 20 |
| STANDARD | 3 500 F | Intermédiaire | Classiques, Premium | 17 | 30 |
| PREMIUM | 5 000 F | Avancé | Classiques, Premium, VIP | 25 | 40 |
| ILLIMITÉ | 7 000 F | Expert | Classiques, Premium, VIP | **aucun** | 60 |

- **Catégories** : Classiques = 1N2, double chance, les deux équipes marquent, plus/moins de 1,5 / 2,5 / 3,5 buts. Premium = score exact, mi-temps, mi-temps / fin de match, handicap, corners, cartons. VIP = combiné et match complet (analyse globale).
- **Une seule analyse IA par match** (coût maîtrisé, même pronostic pour tous) ; la formule règle la **profondeur affichée** :
  - Essentiel : sélection, probabilité, confiance, justification **courte** (première phrase de la même analyse, rien d'inventé) ;
  - Intermédiaire : justification **détaillée** complète ;
  - Avancé et Expert : en plus, **analyse globale** du match (forces, faiblesses, facteurs clés).
- **Un pronostic débloqué = 1 unité du quota** ; le match complet = 1 unité (catégorie VIP).
- Un nouvel abonnement commence **à la fin** de l'abonnement en cours (pas de chevauchement, rien de perdu). Pas de renouvellement automatique (Mobile Money).
- Match annulé ou marché annulé : **l'unité de quota est rendue** (équivalent du remboursement de crédits).
- Les **crédits déjà acquis restent utilisables** (après le quota, ou sans abonnement) ; les packs sont retirés de la vente, conservés pour l'historique.
- Les conditions d'un abonnement (niveau, catégories, quota, limite, prix) sont **figées à l'achat** : modifier une formule ne change que les achats suivants.

## 2. Architecture

| Brique | Rôle |
|---|---|
| `subscription_plans` | Configuration centrale (prix, niveau, catégories, quota, limite). Lecture publique des formules actives ; modification par un admin (`aal2`) uniquement. |
| `subscriptions` | Abonnements des utilisateurs, conditions figées (déclencheur `protect_subscription`). Lecture : son propre abonnement ou admin. **Aucune écriture** par l'API. |
| `markets.category` | Catégorie de chaque type de pronostic. |
| `start_subscription(formule, fournisseur)` | Crée un paiement en attente (`topups.kind = 'subscription'`), montant lu en base. |
| `apply_payment` → `apply_topup` | Même circuit que les recharges (anti-rejeu, montant et devise vérifiés) ; branche abonnement : 0 crédit, 1 abonnement. |
| `unlock_prediction` | Abonnement d'abord (catégorie, limite du jour, quota), crédits ensuite. Codes : `NO_SUBSCRIPTION`, `PLAN_REQUIRED`, `QUOTA_EXHAUSTED`, `DAILY_LIMIT`. |
| `get_fixture_predictions` | Filtre la **profondeur côté serveur** : un abonné Essentiel ne reçoit jamais la justification longue ni l'analyse globale. |
| `request_generation` / `complete_generation` / `release_generation` | Analyse à la demande : unité de quota réservée, rendue en cas d'échec. |
| `admin_grant_subscription`, `admin_subscription_stats` | Geste admin journalisé ; abonnés, revenus réels (hors simulé), usage et coût IA estimé par formule sur 30 jours. |
| `lib/subscriptions/` | Libellés, capacités affichées, schémas Zod, lectures, Server Action `startSubscriptionAction` (reçoit **uniquement** le code de la formule). |

Interface : page **Abonnements** (`/recharger`), pastille de formule et quota restant dans l'en-tête, carte pronostic (« Inclus », catégorie, niveau d'analyse, « Inclus dès … »), tableau de bord, page admin `/admin/abonnements`, landing (section Tarifs, FAQ), CGU § 4.

## 3. Qualité des données (rappel des règles conservées)

Le prompt et le moteur IA **ne changent pas** : une analyse complète par match, données vérifiables uniquement, données manquantes signalées, probabilité ≠ certitude, aucune garantie de résultat. La formule supérieure **approfondit l'affichage**, elle ne fabrique pas un pronostic « plus sûr » (mention sur la page Abonnements et la landing).
Limite connue : l'analyse des joueurs, compositions et tactique annoncée pour PREMIUM / ILLIMITÉ dépend de l'**offre payante d'API-Football** ; sans ces données l'IA les signale comme manquantes.

## 4. Tests effectués

### Automatiques
- `npm run lint`, `npm run typecheck`, `npm test` (424 tests, dont `lib/subscriptions/levels.test.ts` qui compare la configuration affichée aux valeurs de la migration, et les nouveaux cas de `lib/credits/credits.test.ts`), `npm run build` : au vert.

### Base de test `pronostics-dev` (SQL, utilisateurs simulés)
| Scénario | Résultat |
|---|---|
| STARTER débloque un Classique | OK, justification courte, pas d'analyse globale |
| STARTER tente un Premium / le match complet | `PLAN_REQUIRED`, rien révélé |
| STANDARD | Classiques + Premium, justification complète, pas d'analyse globale |
| PREMIUM / ILLIMITÉ | tout, avec l'analyse globale |
| Sans abonnement ni crédit | `NO_SUBSCRIPTION`, rien révélé |
| 30 déblocages simultanés avec 1 unité restante | exactement 1 réussit, quota 10/10 (jamais dépassé) |
| Limite quotidienne | `DAILY_LIMIT` au-delà |
| Quota épuisé avec crédits acquis | bascule sur les crédits ; sans crédits `QUOTA_EXHAUSTED` |
| Paiement d'abonnement : montant faux | refusé |
| Paiement exact | activé une fois, 0 crédit ajouté ; rejeu détecté (doublon) |
| Achat pendant un abonnement en cours | le nouveau commence à la fin de l'ancien |
| Analyse IA à la demande | unité réservée, rendue en cas d'échec |
| Match annulé | unité rendue ; second remboursement sans effet |

### Tentatives de contournement (clé publique + session utilisateur)
- Écrire dans `subscriptions` (créer, prolonger, changer de niveau, remettre le quota à 0) : **403**.
- Modifier `subscription_plans` ou `markets.category` : **0 ligne** modifiée.
- `admin_grant_subscription`, `admin_subscription_stats` sans être admin : **FORBIDDEN**.
- Envoyer un prix ou un niveau à la Server Action : ignoré (schéma Zod, code de formule seulement).
- Lire la justification complète en Essentiel : impossible (filtrée en SQL).

### Navigateur (build local en mode production, base de test)
- `/recharger` (abonné STARTER, abonnement PREMIUM en file), `/tableau-de-bord`, en-tête, `/admin/abonnements` (avec code TOTP), landing (téléphone et ordinateur) : affichage correct, **aucune violation CSP**, aucune erreur de page.
- Corrigé pendant le contrôle : textes des cartes de tarifs de la landing qui se chevauchaient sur téléphone (`landing.css`).
- Non joué de bout en bout en local : le clic de paiement simulé (il exige la clé secrète de la base de test, absente de cet environnement) ; le circuit de paiement a été validé en SQL ci-dessus.

### Production (`PRONEX IA`)
- Essai **annulé** (BEGIN … ROLLBACK) de la partie schéma : les 6 recharges existantes respectent les nouvelles contraintes, toutes les dépendances existent ; aucun changement conservé (vérifié).
- Signatures des 10 fonctions remplacées identiques en test et en production.
- **La migration doit être appliquée juste après la fusion** : le nouveau code lit `subscription_plans` et `subscriptions`.

## 5. Coûts

- Coût OpenAI **indépendant du nombre d'abonnés** : une analyse par match (plafonds existants : 60 générations / jour, 30 analyses à la demande / compte / 24 h).
- Mesure : `admin_subscription_stats` donne par formule le nombre d'abonnés, les revenus réels, les déblocages et analyses à la demande sur 30 jours, et le coût IA estimé (`ai_generation_runs.cost_estimate_usd`) des analyses demandées par les abonnés.
- ILLIMITÉ : borné par la limite quotidienne (60) et les plafonds IA ; le partage de compte reste le risque principal (voir § 6).

## 6. Limites et suites

1. **Paiement réel** non branché : en production, seuls les admins voient le paiement simulé ; les utilisateurs voient « Paiement bientôt disponible ».
2. Pas de rappel automatique avant l'échéance (à ajouter avec les notifications).
3. Partage de compte ILLIMITÉ : limite quotidienne seulement ; un suivi des sessions simultanées reste à faire.
4. La fiche utilisateur admin et le message `AMOUNT_MISMATCH` parlent encore de « pack » pour une recharge d'abonnement (cosmétique).
5. Données joueurs / tactique : offre payante d'API-Football requise.
