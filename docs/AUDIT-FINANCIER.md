# Audit de sécurité financière — PRONEX (01/12/2026)

Objectif : empêcher toute fraude sur les crédits, les achats de pronostics, les prix et les futurs paiements.
Méthode : lecture du code SQL et TypeScript, puis **attaques réelles** menées uniquement sur la base de test
`pronostics-dev` (`mumyxqitlazkpjmcxfjm`) avec un vrai compte utilisateur (jeton obtenu par mot de passe, appels
directs à l'API Supabase sans passer par le site), avec des rafales de 15 à 30 requêtes simultanées, puis contre
le webhook de paiement d'un serveur local relié à cette même base de test. La production n'a reçu
aucune requête d'attaque : seulement des lectures de contrôle et un essai de migration **annulé**.

Données de test créées (base de test uniquement) : matchs fictifs `-990001` à `-990004` (masqués à la fin),
pronostics « TEST AUDIT », écritures d'ajustement et recharges simulées du compte `recette-lot1-b`.

## 1. Synthèse

| Réf. | Gravité | Constat | État |
|---|---|---|---|
| FIN-1 | Moyenne | Plafond « 10 recharges en attente par heure » contournable par requêtes simultanées (16 acceptées sur 25) | **Corrigé et vérifié** (10 sur 25) |
| FIN-2 | Élevée (dès qu'un vrai fournisseur est branché) | Le montant et la devise **payés** n'étaient jamais comparés au prix du pack ; aucune trace des notifications ; un « payé » reçu après un « échec » était ignoré sans alerte | **Corrigé et vérifié** |
| FIN-3 | Faible | Course possible entre la fin d'une analyse IA et un déblocage simultané du même pronostic (échec de la finalisation, rattrapé plus tard) | **Corrigé** |
| FIN-4 | Défense en profondeur | Unicité des écritures du grand livre assurée par le code seulement | **Ajouté et vérifié** (index uniques) |
| FIN-5 | Défense en profondeur | Montants d'une recharge et statut final modifiables par une requête serveur fautive | **Ajouté et vérifié** (déclencheur) |

Aucune faille permettant d'obtenir des crédits ou un pronostic gratuitement n'a été trouvée.

## 2. Résultats des attaques (base de test)

### 2.1 Modification du prix depuis le navigateur
| Attaque | Résultat |
|---|---|
| `unlock_prediction` avec `p_price=0` ou `p_credits=0` | Refusé (404 : aucune fonction n'accepte de prix) |
| `start_topup` avec `p_amount=1` | Refusé (404) |
| `UPDATE pricing_rules set credits=0`, `UPDATE credit_packs set credits=99999` | 0 ligne modifiée (RLS admin) |
| Appel de `compute_price` (fonction privée) | Introuvable (schéma privé) |

Le prix est toujours calculé en base (`private.compute_price`) au moment du déblocage ; la Server Action ne transmet que le match et le marché.

### 2.2 Attribution frauduleuse de crédits
| Attaque | Résultat |
|---|---|
| `UPDATE wallets set balance=99999`, `INSERT wallets` | 403 (aucun droit d'écriture) |
| `INSERT` / `UPDATE` / `DELETE credit_transactions` | 403 |
| `INSERT unlocks` (accès gratuit), `INSERT generation_requests` | 403 |
| `INSERT topups` « succeeded », `UPDATE topups set status='succeeded'` | 403 |
| `apply_topup`, `apply_payment`, `refund_fixture`, `complete_generation`, `save_ai_generation`, `create_topup` | 403 (réservées au serveur) |
| `admin_adjust_balance` +5000 par un utilisateur | `FORBIDDEN` |
| `admin_adjust_balance` par un **administrateur sans code** (aal1) | `FORBIDDEN` |
| Jeton modifié (`role: service_role`, `aal2`) avec la signature d'origine | 401 (signature invalide) |
| Jeton `alg: none` | 401 |
| `UPDATE profiles set role='admin'` | 403 |
| Lecture directe de `predictions` sans déblocage | 0 ligne |

### 2.3 Solde négatif
| Attaque | Résultat |
|---|---|
| 30 déblocages simultanés (3 marchés à 2 crédits) avec 3 crédits | 1 accepté, 20 `INSUFFICIENT_BALANCE`, 9 `ALREADY_UNLOCKED` ; solde 3 → 1 |
| Match complet (5 crédits) avec 1 crédit | `INSUFFICIENT_BALANCE` |
| Ajustement admin de −100 000 | `INSUFFICIENT_BALANCE` (jamais négatif) |

Garanties en base : `wallets.balance >= 0`, `credit_transactions.balance_after >= 0`, portefeuille verrouillé (`SELECT … FOR UPDATE`) avant toute vérification de solde.

### 2.4 Double déduction et requêtes simultanées
| Attaque | Résultat |
|---|---|
| 25 déblocages simultanés du même pronostic (2 crédits) | 1 accepté, 24 `ALREADY_UNLOCKED`, **débit 2** |
| 25 déblocages simultanés du match complet (7 − 2 déjà payés) | 1 accepté, **débit 5** |
| Rachat d'un marché couvert par le match complet | `ALREADY_UNLOCKED`, débit 0 |
| Analyse IA : même clé d'idempotence × 15 simultanés | 1 réservation, 14 rejeux, **débit 3** |
| Analyse IA : 15 clés différentes, même match / marché | 0 nouvelle réservation (demande en cours réutilisée) |
| Analyse IA : 7 marchés différents avec 7 crédits | 3 réservations (2 + 3 + 2), 4 `INSUFFICIENT_BALANCE`, solde 0 |
| 25 `start_topup` simultanés | **16 acceptés** → FIN-1 ; après correction **10 acceptés**, 15 `TOO_MANY_PENDING` |

### 2.5 Réutilisation de transactions (rejeu)
| Opération rejouée | Résultat |
|---|---|
| `apply_topup` « succeeded » deux fois | 2ᵉ : `already_processed`, un seul crédit |
| `apply_topup` « failed » après un succès | Ignoré, statut reste `succeeded` |
| `complete_generation` deux fois (libération) | Une seule libération |
| `refund_fixture` deux fois (match annulé) | 2ᵉ : 0 crédit remboursé |
| `admin_reverse_transaction` deux fois | 2ᵉ : `ALREADY_REVERSED` |
| Même notification de paiement (même `event_id`) | 2ᵉ : `DUPLICATE_EVENT`, rien de plus (après correction) |
| Nouvelle notification « payé » pour une recharge déjà créditée | `already_final`, aucun crédit (après correction) |

### 2.6 Codes promotionnels
| Attaque | Résultat |
|---|---|
| `start_topup` avec un code (« BIENVENUE ») | `PROMO_DISABLED` |
| Lecture de `promo_codes` | 0 ligne |
| Création d'un code (`INSERT promo_codes`) | Refusé (RLS admin) |

Les codes promo, bonus de pack et crédits de bienvenue sont désactivés en base (`credit_packs_no_bonus`, `topups_no_bonus`, décision du 25/11/2026).

### 2.7 Simulation de faux paiements
| Attaque (webhook `/api/payments/webhook/…`) | Résultat |
|---|---|
| Sans signature, signature inventée, signée avec un mauvais secret | 401 |
| Notification ancienne (horodatage d'il y a 1 h) | 401 |
| Corps non JSON | 401 |
| Fournisseur `fedapay` (non implémenté), `paypal` | 404 |
| Méthode GET | 405 |
| Paiement simulé par un utilisateur en production | Refusé côté serveur (audit du 30/11) |
| `apply_payment` : montant payé 1 F au lieu de 1 000 F | `AMOUNT_MISMATCH`, **aucun crédit**, recharge en attente (après correction) |
| `apply_payment` : payé en USD | `CURRENCY_MISMATCH`, aucun crédit |
| `apply_payment` : « payé » après « échec » | `LATE_SUCCESS_REVIEW`, aucun crédit automatique |
| `apply_payment` : référence inconnue | `UNKNOWN_TOPUP` |

### 2.8 Contournement des restrictions d'achat
| Attaque | Résultat |
|---|---|
| Déblocage d'un match commencé | `MATCH_STARTED` |
| Match non publié, pronostic masqué, marché inventé, match inexistant | `NOT_AVAILABLE` |
| Match annulé | `NOT_AVAILABLE` (« reporté ou annulé ») |
| Injection SQL dans le code du marché | `NOT_AVAILABLE` (paramètre traité comme texte) |
| Analyse IA d'un match commencé | `MATCH_STARTED` |
| Compte suspendu : déblocage, analyse IA, recharge | `BANNED` × 3 |
| Mode maintenance : déblocage, analyse IA, recharge | `MAINTENANCE` × 3 |
| Lecture des pronostics d'un match partiellement débloqué | Seul le marché acheté est révélé |

### 2.9 Contrôle d'intégrité final (base de test)
0 écart entre soldes et grand livre, 0 solde négatif, 0 crédit de recharge en double, 0 réservation / libération / annulation en double.

## 3. Corrections (migration `20261201090000_financial_hardening.sql`)

1. **FIN-1** `start_topup` : verrou transactionnel par utilisateur (`pg_advisory_xact_lock`) avant le comptage des recharges en attente.
2. **FIN-2** Nouvelle table `payment_events` (RLS : lecture admin seulement ; aucune écriture par les clés publiques) et nouvelle fonction `apply_payment()` (service_role uniquement), point d'entrée unique des webhooks :
   anti-rejeu `(provider, event_id)` UNIQUE → recharge verrouillée → montant **et** devise payés comparés au pack → « payé après échec » mis de côté → `apply_topup()`.
   Le webhook (`lib/payments/webhook.ts`) reconfirme aussi un « réussi » auprès du fournisseur (`getStatus`) quand celui-ci le permet. Réponses HTTP : `lib/payments/webhook-response.ts` (testé).
3. **FIN-3** `complete_generation` verrouille le portefeuille avant de vérifier l'accès (même ordre de verrous que `unlock_prediction`).
4. **FIN-4** Index uniques : une seule écriture au grand livre par recharge (`topup`), réservation (`generation_hold`), libération (`generation_release`) et annulation (`reversal`).
5. **FIN-5** Déclencheur `private.protect_topup` : montant, crédits, fournisseur, titulaire et date figés ; référence fournisseur posée une seule fois ; statut final définitif.
6. **Administration → Moyens de paiement** : nouvelle liste « Paiements à vérifier » (notifications non créditées).

Vérifications après correction (base de test) : 25 recharges simultanées → 10 ; montant faux, devise fausse, rejeu, paiement tardif, référence inconnue → aucun crédit ;
paiement exact → un seul crédit ; modification du montant / du statut final / de la référence d'une recharge → refusée ; 2ᵉ crédit pour la même recharge → refusé par l'index ;
parcours complet du paiement simulé dans le navigateur (double clic compris) → +10 crédits une seule fois, notification enregistrée « appliquée » (1 000 XOF).

Production : essai de la migration dans une transaction **annulée** concluant (index créés sans conflit, déclencheur actif, refus d'une modification de montant), rien n'est resté.
**La migration est à appliquer en production juste après la fusion** (le nouveau webhook appelle `apply_payment`).

## 4. Architecture pour un vrai fournisseur de paiement

Décrite dans [`lib/payments/README.md`](../lib/payments/README.md) (« Architecture sécurisée des paiements »). Points clés :
- le navigateur n'envoie que l'identifiant du pack ; montant et crédits sont lus en base ;
- seul un webhook **signé** (HMAC sur le corps brut, comparaison en temps constant, horodatage récent) peut créditer, jamais l'URL de retour ;
- tout « réussi » est reconfirmé par l'API du fournisseur (`getStatus`, obligatoire pour FedaPay / KkiaPay) ;
- `apply_payment()` : anti-rejeu, montant et devise exacts, une transaction PostgreSQL, une seule écriture au grand livre ;
- les cas douteux ne créditent rien et apparaissent dans « Paiements à vérifier » ;
- remboursements et contestations : écritures inverses journalisées (`admin_reverse_transaction`, `admin_adjust_balance`).

## 5. Risques acceptés et recommandations

- **Administrateur unique** : un administrateur (avec code de sécurité) peut ajuster n'importe quel solde, y compris le sien ; chaque ajustement est journalisé (`admin_audit_log`) et visible dans l'administration. Recommandation : ajouter un second administrateur et relire le journal régulièrement.
- **Annulation d'un déblocage par l'administration** : l'utilisateur est remboursé mais garde l'accès au pronostic (choix commercial ; ne permet aucune fraude côté utilisateur).
- **Recharges en attente** : elles n'expirent pas automatiquement (sans effet sur les soldes) ; prévoir une expiration quand un vrai fournisseur sera branché.
- **Tests d'intégration** (`tests/payments/`) mis à jour pour le nouveau contrat ; ils s'exécutent dès que la clé secrète de la base de test est fournie en CI.
