# lib/payments — couche de paiement

Le reste de l'application ne connaît que l'interface `PaymentProvider` (`types.ts`, RG-F6-2).
Le fournisseur des **nouvelles** recharges est choisi par `PAYMENT_PROVIDER` (`index.ts`).

| Fichier | Rôle |
|---|---|
| `types.ts` | Interface `PaymentProvider` (`createCheckout`, `handleWebhook`, `getStatus` facultatif), erreurs |
| `registry.ts` | Règles pures : fournisseur autorisé ? (mock refusé en production si un vrai fournisseur est configuré, RG-F6-3) |
| `index.ts` | Registre : `getPaymentProvider()`, `getProviderForWebhook(name)`, `isMockPaymentAllowed()` |
| `mock.ts`, `mock-signature.ts` | Fournisseur simulé : page interne `/recharger/paiement-simule/[topupId]`, notifications signées HMAC-SHA256 |
| `webhook.ts` | Traitement commun des notifications : signature vérifiée par le fournisseur → reconfirmation serveur à serveur (`getStatus`, si disponible) → `apply_payment()` (clé secrète, une transaction PostgreSQL) |
| `webhook-response.ts` | Traduction pure (testée) du résultat de `apply_payment()` en réponse HTTP |
| `actions.ts` | Server Actions : `startTopupAction` (choix d'un pack), `simulateMockPaymentAction` (boutons du mock) |
| `queries.ts`, `schemas.ts` | Lectures (session utilisateur) et schémas Zod |

## Parcours

1. `/recharger` → `startTopupAction` : `create_topup(pack_id, provider)` (session ; montants lus **en base**), puis `provider.createCheckout()`, puis `topups.provider_ref` (écriture serveur), puis redirection vers `redirectUrl`.
2. Le fournisseur notifie `POST /api/payments/webhook/<provider>` → `processPaymentWebhook()` → `apply_payment(provider, event_id, provider_ref, statut, montant, devise)` → `apply_topup()` : crédit unique, 200 même pour un doublon (voir « Architecture sécurisée » ci-dessous).
3. L'utilisateur revient sur `/recharger/resultat?topup=<id>&next=<page d'origine>` (rafraîchie toutes les 3 s pendant 30 s si en attente).

## Ajouter FedaPay ou KkiaPay (non implémentés)

1. **Variables d'environnement** (serveur uniquement, jamais `NEXT_PUBLIC_`), à ajouter dans `lib/env.ts` (schéma serveur), `.env.example` et Vercel :
   - FedaPay : `FEDAPAY_SECRET_KEY`, `FEDAPAY_WEBHOOK_SECRET`, `FEDAPAY_ENVIRONMENT` (`sandbox` | `live`) ;
   - KkiaPay : `KKIAPAY_PUBLIC_KEY`, `KKIAPAY_PRIVATE_KEY`, `KKIAPAY_SECRET`, `KKIAPAY_SANDBOX` (`true` | `false`).
2. **Créer** `lib/payments/fedapay.ts` (ou `kkiapay.ts`) avec `import "server-only"` et un objet `PaymentProvider` :
   - `name: "fedapay"`, `isTest` : vrai en sandbox (affiche le bandeau « Paiement de test ») ;
   - `createCheckout()` : créer la transaction chez le fournisseur (montant `amountXof`, devise XOF, description, client : e-mail / nom / téléphone, URL de retour **absolue** construite avec `NEXT_PUBLIC_APP_URL` + `returnUrl`), renvoyer `{ redirectUrl, providerRef }` (identifiant de transaction du fournisseur) ;
   - `handleWebhook(request)` : lire le corps **brut** (`request.text()`), vérifier la signature avec le secret de webhook du fournisseur (comparaison en temps constant), lever `WebhookVerificationError` sinon ; convertir le statut du fournisseur en `succeeded` / `failed` / `cancelled` ; idéalement, revérifier le statut par l'API (`getStatus`) avant de renvoyer `succeeded` ;
   - `getStatus(providerRef)` : appel à l'API de statut du fournisseur.
   - Valider toutes les réponses du fournisseur avec Zod.
3. **Enregistrer** le fournisseur dans `PROVIDERS` (`index.ts`). `PAYMENT_PROVIDER_NAMES` et la fonction SQL `create_topup` acceptent déjà `fedapay` et `kkiapay`.
4. **Configurer** chez le fournisseur l'URL de notification `https://<domaine>/api/payments/webhook/fedapay` (ou `/kkiapay`).
5. **Tests** : réponses enregistrées dans `tests/fixtures/payments/<fournisseur>/` (jamais l'API réelle en test unitaire) ; signature valide / invalide / absente ; correspondance des statuts.
6. Passer `PAYMENT_PROVIDER=fedapay` sur Vercel : le mock est alors refusé automatiquement en production (création de paiement et webhook `mock` → 404).

Points d'attention : les montants XOF sont des entiers ; la `provider_ref` est unique en base (idempotence) ; ne jamais créditer depuis l'URL de retour (seul le webhook vérifié crédite).

## Architecture sécurisée des paiements (audit financier du 01/12/2026)

```
Navigateur ──(packId seulement)──► startTopupAction ──► start_topup()   montant et crédits LUS EN BASE
                                                        │                 verrou par utilisateur (≤ 10 en attente / h)
                                                        ▼
                                   provider.createCheckout(montant base) ──► page du fournisseur
Fournisseur ──(webhook signé)──► /api/payments/webhook/<fournisseur>
     1. handleWebhook : signature HMAC vérifiée sur le corps BRUT (temps constant), horodatage récent
     2. getStatus (si disponible) : le « réussi » est reconfirmé par l'API du fournisseur
     3. apply_payment() — service_role, UNE transaction PostgreSQL :
          a. payment_events (provider, event_id) UNIQUE  → une notification rejouée n'est jamais retraitée
          b. recharge verrouillée (SELECT … FOR UPDATE) par (provider, provider_ref)
          c. réussi : montant payé = topups.amount_xof ET devise = XOF, sinon AUCUN crédit (« à vérifier »)
          d. réussi après échec / annulation : AUCUN crédit automatique (« à vérifier »)
          e. apply_topup() : portefeuille verrouillé, une écriture au grand livre
Retour navigateur ──► /recharger/resultat   (affiche seulement ; ne crédite JAMAIS)
```

Garanties en base (indépendantes du code) :
- `wallets.balance >= 0`, `credit_transactions.balance_after >= 0` ; aucune écriture directe possible par les clés publiques.
- Grand livre immuable (`protect_ledger`) et **une seule écriture par opération** : index uniques sur `reference_id` pour `topup`, `generation_hold`, `generation_release`, `reversal`.
- Recharges : montant, crédits, fournisseur et titulaire **figés** ; référence du fournisseur posée une seule fois ; statut final définitif (`private.protect_topup`).
- Notifications non créditées visibles dans **Administration → Moyens de paiement → Paiements à vérifier**.

Contrat d'un fournisseur réel (`handleWebhook`) : renvoyer `{ providerRef, status, eventId, amountXof, currency }` où
`eventId` est l'identifiant unique de la notification chez le fournisseur (sinon l'identifiant de transaction suivi du statut),
`amountXof` le montant **réellement payé** (entier, francs CFA) et `currency` la devise renvoyée par le fournisseur. Ne jamais
reprendre ces valeurs depuis notre propre base : c'est leur comparaison avec la base qui protège contre un paiement partiel.

Avant d'ouvrir un vrai fournisseur au public :
1. Implémenter `getStatus()` (reconfirmation serveur à serveur) : obligatoire pour FedaPay / KkiaPay.
2. Secret de webhook distinct par environnement ; URL de notification en HTTPS uniquement.
3. Tester en sandbox : paiement réussi, échoué, annulé, notification rejouée, montant modifié, notification falsifiée.
4. Passer `PAYMENT_PROVIDER=<fournisseur>` : le paiement simulé est alors refusé en production.
5. Remboursements / contestations côté fournisseur : les traiter par `admin_reverse_transaction` ou `admin_adjust_balance` (journalisés), jamais par une modification directe.

## SasPay (`saspay.ts`) — SEUL moyen de paiement, mobile money uniquement

Décisions du porteur : SasPay retenu (01/12/2026), frais payés par le client (ADD_ON) ; **07/12/2026 : uniquement
SasPay, uniquement le mobile money** (ni carte, ni autre prestataire ; FedaPay / KkiaPay retirés du code et de la base).
Règles : `AGENTS.md` § SasPay et skill `.claude/skills/saspay-integration/`. Documentation : https://docs.saspay.me (OpenAPI faisant foi).

- **Paiement** : `POST /payments/softpay/` (demande poussée sur le téléphone), réseaux mobile money de 7 pays XOF
  (`MOBILE_MONEY_NETWORKS` / `MOBILE_MONEY_NETWORK_INFO` : Bénin, Burkina Faso, Côte d'Ivoire, Mali, Niger, Sénégal, Togo ;
  codes exacts du catalogue SasPay) : aucune page multi-moyens, donc aucune carte. Le client choisit son pays, son réseau
  et son numéro sur `/recharger` ; le serveur déduit le pays du RÉSEAU et valide le numéro selon ce pays
  (`normalizeMobileMoneyPhone`, `+<indicatif><numéro local>`). Orange Money CI / BF : code de paiement généré par le
  client AVANT la demande, envoyé dans `otp` (sinon `422 prepayment_otp_missing`). Exclus : réseaux inactifs
  (`e_money_sn`) et à confirmation OTP après le push (`wizall_sn`). `422 no_route_available` / `invalid_method` =
  réseau non ouvert sur le compte SasPay : message « choisissez un autre réseau ».
  Montant LU EN BASE (`"2000.00"`), `currency: XOF` (mêmes prix dans les 7 pays, aucun change), `country` du réseau, `fee_charge_mode: ADD_ON`, **`Idempotency-Key` =
  identifiant de la recharge** (un nouvel essai réseau ne pousse jamais une seconde demande). `topups.provider_ref` =
  identifiant du paiement SasPay. `checkout_url` non vide → redirection vers cette page, sinon page de résultat (attente
  de validation sur le téléphone, rafraîchie 3 min).
- **Webhook** `POST /api/payments/webhook/saspay` : âge ≤ 300 s puis HMAC SHA-256 de `${X-Webhook-Timestamp}.${corps brut}`
  (temps constant). `transaction.success` / `transaction.failed` : le paiement est relu par `GET /payments/{id}/verify/`
  (statut, `requested_amount`, devise) — le contenu du webhook n'est jamais cru ; `getStatus` revérifie `SUCCESS` avant
  `apply_payment`. Autres événements ignorés (200). Un « payé après échec » n'est jamais crédité automatiquement.
- **Relecture active** (`reconcile.ts`) : tant qu'une recharge SasPay est en attente, la page `/recharger/resultat`
  relit le paiement chez SasPay (`checkPayment` → `GET /payments/{id}/verify/`, référence ENREGISTRÉE en base, jamais
  une donnée du navigateur) et applique un statut final par `apply_payment` (même `eventId` que le webhook : jamais
  deux fois). Indispensable en sandbox (le statut n'avance que sur `/verify/`), filet de sécurité en réel.
- **Compte marchand partagé** (07/12/2026 : PRONEX encaisse sur le compte SasPay Live « Digiflex » du porteur, qui
  vend aussi d'autres produits) : tous les webhooks du compte reçoivent toutes ses transactions. `processPaymentWebhook`
  ignore (200, sans écriture) toute transaction dont la référence ne correspond à aucune recharge PRONEX
  (`isKnownTopup`). Le webhook de l'autre application recevra aussi les paiements PRONEX : il doit les ignorer.
- **Erreurs** : 401 / 403 / 404 / 409 / 422 / 429 traduites en messages français (`saspayErrorMessage`), jamais de clé
  ni de corps complet dans les journaux ; 429 : le client est invité à patienter (aucune boucle de relance).
- ⚠ Tableau de bord SasPay : activer « Autoriser le choix du mode de frais par l'API », sinon ADD_ON est ignoré.
- **Variables** : `PAYMENT_PROVIDER=saspay`, `SASPAY_API_KEY`, `SASPAY_WEBHOOK_SECRET`, `SASPAY_API_URL` (sandbox par
  défaut ; argent réel uniquement avec `https://api.saspay.me/api/v1` — le préfixe `sk_test_` ne protège pas).
- **Tests** : `saspay.test.ts` (API simulée). Sandbox : dernier chiffre du numéro 0 = succès, 1 = échec, 2 = solde
  insuffisant, 9 = en attente. Non vérifié en réel tant qu'aucune clé n'est fournie.
