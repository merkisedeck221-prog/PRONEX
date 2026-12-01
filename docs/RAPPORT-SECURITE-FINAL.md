# PRONEX — Rapport final de sécurité

**Date** : 01/12/2026 · **Version contrôlée** : `main` @ `7dc03ac` (en production sur https://pronex.vercel.app)
**Périmètre** : application Next.js, base Supabase (production `pronostics` et test `pronostics-dev`), configuration Vercel, dépendances.
**Rapports détaillés** : [`SECURITE.md`](SECURITE.md) (audit général, § 9 quindecies à octodecies), [`AUDIT-FINANCIER.md`](AUDIT-FINANCIER.md), [`PENTEST.md`](PENTEST.md).

> **Conclusion** : aucune vulnérabilité exploitable n'a été trouvée lors du contrôle final, et toutes les failles connues sont corrigées et vérifiées.
> **PRONEX n'est pas pour autant « sécurisé à 100 % »** : plusieurs vérifications restent à faire (section 4), dont des réglages d'authentification
> que je ne peux pas contrôler moi-même et des suites de tests d'intégration qui n'ont pas pu être lancées dans cet environnement.

## 0. Contrôle final : ce qui a été exécuté

| Contrôle | Résultat |
|---|---|
| ESLint | ✅ 0 erreur |
| TypeScript (`next typegen` + `tsc --noEmit`, mode strict) | ✅ 0 erreur |
| Tests unitaires Vitest | ✅ 46 fichiers, **418 tests réussis** (couverture de `lib/` : 45 % des lignes) |
| Compilation de production (`next build`) | ✅ |
| Dépendances (`npm audit`, production et développement) | ✅ **0 vulnérabilité** |
| Suites d'intégration `test:security`, `test:credits`, `test:payments`, `test:settlement`, `test:admin`, `test:e2e` | ⚠️ **Non exécutées** : elles créent leurs propres comptes avec la clé secrète de la base de test, absente de cet environnement (voir 4.2). Remplacées par le rejeu manuel ci-dessous. |
| Rejeu des attaques sur la base de test (écritures directes, fonctions réservées, prix forgé, faux jetons, rôle, autres comptes, solde, promo, téléversement, IA, API directe) | ✅ ~60 tentatives, **toutes refusées**, solde de l'attaquant inchangé (37 → 37) |
| Base de production (lecture seule) | ✅ RLS active sur les 27 tables, chacune avec des politiques ; aucun droit d'écriture pour les visiteurs ; seule écriture utilisateur : 4 colonnes de son profil ; 1 administrateur, code TOTP actif ; `is_admin()` exige `aal2` ; 18/18 fonctions `admin_*` vérifient `is_admin()` ; 0 écart solde / grand livre ; 0 solde négatif ; 0 paiement à vérifier ; 0 espace de stockage |
| Alertes Supabase (advisor de sécurité, production) | ⚠️ 1 alerte réelle : protection contre les mots de passe divulgués **désactivée**. Les autres (fonctions `SECURITY DEFINER` appelables, table privée sans politique) sont des choix voulus et vérifiés ci-dessus. |
| Production, contrôle passif (en-têtes, scripts publics) | ✅ CSP à nonce, HSTS 2 ans, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP ; 21 scripts publics : 0 secret ; cartes de source non servies (403) |

Aucune attaque n'a été menée contre la production : les tests offensifs ont visé uniquement la base de test et un serveur local configuré comme la production.

## 1. Vulnérabilités initialement détectées

| Réf. | Gravité | Vulnérabilité | Source |
|---|---|---|---|
| C1 | **Critique** | Paiement simulé actif en production : n'importe quel compte pouvait s'attribuer des crédits gratuits | Audit 30/11 |
| E1 | Élevée | Administration protégée par un simple mot de passe (pas de double authentification) | Audit 30/11 |
| E2 | Élevée | Aucune limite de tentatives côté application (Supabase voyait l'IP de Vercel) ; mots de passe faibles acceptés | Audit 30/11 |
| M1 | Moyenne | Promotion automatique en administrateur à la connexion, sans preuve de possession de l'adresse e-mail | Audit 30/11 |
| M2 | Moyenne | Droits de modification trop larges sur la table `profiles` (protégée par un seul déclencheur) | Audit 30/11 |
| M3 | Moyenne | CSP autorisant les scripts en ligne (`'unsafe-inline'`) | Audit 30/11 |
| M4 | Moyenne | Secrets inutilisés stockés dans Vercel (mot de passe PostgreSQL, secret JWT, clé secrète Supabase) | Audit 30/11 |
| F1 | Faible | Inscription possible par l'API sans acceptation des CGU | Audit 30/11 |
| F2 | Faible | Ancienne fonction `create_topup` exposée ; fournisseurs non implémentés acceptés | Audit 30/11 |
| F3 | Faible | Données externes (API-Football) insérées sans nettoyage dans le dossier envoyé à l'IA (injection de consignes) | Audit 30/11 |
| FIN-1 | Moyenne | Plafond de 10 recharges en attente contournable par requêtes simultanées | Audit financier 01/12 |
| FIN-2 | Élevée* | Montant et devise payés jamais comparés au pack ; notifications non journalisées ; « payé après échec » ignoré sans alerte | Audit financier 01/12 |
| FIN-3 | Faible | Course entre fin d'analyse IA et déblocage simultané | Audit financier 01/12 |
| FIN-4/5 | Défense en profondeur | Unicité des écritures du grand livre et intégrité des recharges assurées par le code seulement | Audit financier 01/12 |
| P-1 | Faible | Fiches de match / compétition introuvables renvoyées avec un statut 200 au lieu de 404 | Pentest 01/12 |

\* Élevée dès qu'un vrai fournisseur de paiement est branché ; sans impact avec le seul paiement simulé.

## 2. Vulnérabilités corrigées

| Réf. | Correction | Vérification |
|---|---|---|
| C1 | Paiement simulé réservé aux administrateurs en production (contrôle serveur dans 2 Server Actions et 1 page), sauf décision explicite `PAYMENT_MOCK_PUBLIC=true` | Utilisateur refusé même en forçant le formulaire ; page de paiement 404 |
| E1 | Double authentification TOTP obligatoire : `is_admin()` exige `aal2`, `requireAdmin()` redirige vers `/securite-admin` | Admin sans code : 0 droit ; admin de production : code actif |
| E2 | Limitation par IP et par e-mail (connexion, inscription, mot de passe oublié, réinitialisation, changement de mot de passe) + plafond quotidien d'analyses IA par compte ; nouveaux mots de passe : lettres et chiffres | 9ᵉ tentative refusée (test et production) |
| M1 | Promotion administrateur uniquement au retour d'un lien e-mail | Revue de code |
| M2 | Droit de modification limité à 4 colonnes du profil | Rôle / suspension non modifiables (403) |
| M3 | CSP à nonce par requête, `'strict-dynamic'`, `script-src-attr 'none'` | 0 violation sur toutes les pages ; en-tête vérifié en production |
| M4 | Valeurs des 6 secrets inutilisés écrasées dans Vercel | Code : aucune lecture de ces variables |
| F2 | `create_topup` retirée aux utilisateurs | 403 |
| F3 | `externalText()` : nettoyage et longueur bornée des textes externes avant l'IA | Tests unitaires |
| FIN-1 | Verrou par utilisateur dans `start_topup` | 25 demandes simultanées → 10 acceptées |
| FIN-2 | `apply_payment()` + journal `payment_events` : anti-rejeu, montant et devise exacts, paiement tardif mis de côté ; reconfirmation `getStatus` ; liste « Paiements à vérifier » en administration | Montant faux, devise fausse, rejeu, paiement tardif → 0 crédit ; paiement exact → 1 crédit |
| FIN-3 | Ordre des verrous unifié dans `complete_generation` | Revue + tests de concurrence |
| FIN-4/5 | Index uniques sur le grand livre ; déclencheur `private.protect_topup` | 2ᵉ crédit refusé par la base ; montant / statut final non modifiables |
| P-1 | Squelettes de chargement déplacés dans des groupes de routes | Vrais 404 ; test de non-régression |

## 3. Tests d'intrusion

**Réussis (attaque aboutie)** : **aucun** lors du contrôle final.
Historique : C1 (crédits gratuits par paiement simulé) et FIN-1 (contournement du plafond de recharges) avaient abouti avant correction ; ils échouent désormais.

**Échoués (protection efficace)** :

| Domaine | Attaques |
|---|---|
| Authentification | Force brute (bloquée à la 9ᵉ tentative), jeton falsifié (`service_role`, `alg: none`), redirection ouverte après connexion, administrateur sans code |
| Permissions / administration | Accès aux pages et à l'export admin (404), fonctions `admin_*` (`FORBIDDEN`), modification du rôle (table, formulaire, métadonnées du compte) |
| RLS / autres comptes | Lecture des portefeuilles, transactions, recharges, déblocages, notifications, profils, journaux d'un autre compte (0 ligne) ; schémas internes non exposés |
| IDOR | Reçu, paiement, suivi d'analyse, fiche admin d'un autre compte ; match masqué (404) |
| Crédits / transactions | Écriture directe sur soldes / grand livre / déblocages (403), prix forgé (fonction introuvable), solde négatif, double débit (25 et 30 requêtes simultanées), rejeu de recharge, remboursement, annulation, réservation IA |
| Paiements | Paiement simulé en production, webhook sans signature / falsifié / ancien / fournisseur inconnu, montant ou devise modifiés, paiement après échec |
| Codes promo | Utilisation, lecture, création (refusées ; fonctionnalité désactivée en base) |
| Injections | XSS stockée (nom d'affichage, vue utilisateur **et** administrateur), XSS réfléchie (URL), injection SQL (paramètres), CSRF sur Server Action |
| Uploads | Aucune surface ; création d'espace de stockage refusée ; envoi d'un fichier `image.png.php` refusé |
| Clés secrètes | Scripts publics (test : 223 réponses avec faux secrets traceurs ; production : 21 scripts), `.env`, `.git`, cartes de source, routes Cron sans jeton |
| IA | Injection de consignes par le code de marché, écriture des pronostics ou du dossier IA (refusées) ; aucune donnée utilisateur transmise à l'IA ; sortie validée par schéma strict |
| API directe | Appels RPC / REST sans interface, sans jeton, avec paramètres ajoutés |

## 4. Protections encore insuffisantes (à traiter)

1. **Réglages Supabase Auth non confirmés** (je n'y ai pas accès) :
   - protection contre les mots de passe divulgués : **désactivée** (alerte Supabase ; nécessite l'offre Pro) ;
   - confirmation obligatoire de l'adresse e-mail : à activer et vérifier ;
   - politique de mot de passe côté Supabase (8 caractères, lettres et chiffres) : à aligner sur le site, sinon l'API Supabase accepte des mots de passe plus faibles que le formulaire ;
   - **aucun CAPTCHA** (inscription automatisée possible, freinée seulement par la limite de 5 inscriptions / heure / IP).
2. **Tests d'intégration et de bout en bout jamais exécutés en continu** : les suites `tests/security`, `credits`, `payments`, `settlement`, `admin` et `e2e` ont besoin de la clé secrète de la base de test dans GitHub Actions ; le parcours e2e administrateur doit en plus gérer le code TOTP.
3. **Paiement réel non implémenté** : FedaPay / KkiaPay restent marqués « activés » dans les réglages alors qu'ils n'existent pas dans le code (sans effet sur les soldes, mais trompeur) ; `getStatus()` devra être implémenté et testé en sandbox avant toute ouverture.
4. **Secrets inutilisés écrasés mais pas supprimés** dans Vercel : l'intégration Supabase pourrait les réécrire.
5. **Couverture de tests de `lib/` : 45 %** ; les modules sensibles (prix, résolution, paiements, validation IA, limites) sont testés, le reste moins.
6. **Sauvegardes** : sauvegardes quotidiennes / restauration à un instant donné non vérifiées (offre Supabase).

## 5. Risques résiduels (acceptés en connaissance de cause)

| Risque | Pourquoi il reste | Atténuation |
|---|---|---|
| Cookie de session lisible par JavaScript (`httpOnly=false`) | Exigé par la bibliothèque Supabase côté navigateur | CSP à nonce (aucune XSS trouvée), `SameSite=Lax`, code TOTP pour l'administration, déconnexion de tous les appareils |
| Administrateur unique, capable d'ajuster tous les soldes (y compris le sien) | Organisation actuelle | Double authentification, journal d'audit de chaque ajustement |
| Limitation des tentatives « ouverte » si la base ne répond pas | Éviter de bloquer tous les comptes | Supabase Auth applique ses propres limites ; erreurs journalisées |
| Métadonnées de compte modifiables par l'utilisateur | Comportement standard de Supabase | Jamais utilisées pour une décision d'accès (vérifié) |
| Acceptation des CGU déclarative par l'API (F1) | Une valeur imposée en base ne prouverait rien de plus | Limitation des inscriptions ; acceptation enregistrée par le formulaire |
| Annulation d'un déblocage par l'admin : remboursé mais accès conservé | Choix commercial | Action réservée et journalisée |
| Fonctions `SECURITY DEFINER` appelables (alertes Supabase) | Elles forment l'API métier | Chacune vérifie `auth.uid()` / `is_admin()` ; aucune n'accepte d'identifiant d'utilisateur ni de prix |

## 6. Recommandations avant le lancement public

**Bloquant (à faire avant d'ouvrir au public)**
1. Supabase → Authentication : activer **Confirm email**, aligner la **politique de mot de passe** (8 caractères, lettres et chiffres), activer la **protection contre les mots de passe divulgués** (offre Pro) et vérifier que **TOTP** est actif.
2. Brancher et tester le **vrai fournisseur de paiement** en sandbox (signature, `getStatus`, montant, rejeu, échec, annulation) en suivant `lib/payments/README.md` ; d'ici là, laisser le message « Paiement bientôt disponible ».
3. Ajouter la clé secrète de la base **de test** (`SUPABASE_DEV_*`) aux secrets GitHub et activer les suites d'intégration et e2e en CI (adapter l'e2e admin au code TOTP).
4. Activer les **sauvegardes** quotidiennes (et si possible la restauration à un instant donné) sur la base de production, et faire un essai de restauration sur la base de test.

**Fortement recommandé**
5. Ajouter un **CAPTCHA** (Cloudflare Turnstile ou hCaptcha via Supabase Auth) sur l'inscription et la connexion.
6. Désactiver fedapay / kkiapay dans **Administration → Moyens de paiement** tant qu'ils ne sont pas implémentés.
7. Supprimer définitivement les variables Vercel inutilisées (liste dans `SECURITE.md`, § 9 sexdecies).
8. Nommer un **second administrateur** (avec son propre code TOTP) et relire le journal d'audit chaque semaine.
9. Mettre en place une **alerte** (e-mail) sur : nouvelle ligne dans « Paiements à vérifier », rapport de santé en échec, pic de tentatives de connexion.
10. Activer la double authentification sur les comptes **GitHub, Vercel, Supabase, OpenAI, API-Football** du porteur.

**À prévoir**
11. Politique de confidentialité et conformité à la protection des données personnelles (APDP au Bénin), durée de conservation des journaux.
12. Test d'intrusion externe indépendant après l'intégration du paiement réel.
13. Augmenter la couverture des tests au-delà des modules sensibles ; relancer `npm audit` à chaque mise à jour des dépendances.
