# Analyse des nouveaux tarifs — abonnements PRONEX IA

**Date** : 01/12/2026 · **Décision du porteur** : les packs de crédits sont **abandonnés** et remplacés par 4 abonnements de 30 jours.
Document d'analyse : il compare les nouveaux tarifs au modèle actuel et au cahier des charges, et liste les décisions qui restent à prendre avant le développement.

## 1. Les nouveaux tarifs

| Formule | Prix (30 jours) | Niveau IA | Contenu annoncé |
|---|---|---|---|
| **STARTER** | **2 000 F CFA** | Essentiel | Pronostics classiques ; forme récente ; confrontations directes simples ; statistiques essentielles ; buts (analyse basique) ; justification courte ; niveau de confiance |
| **STANDARD** | **3 500 F CFA** | Intermédiaire | STARTER + pronostics Premium ; analyse offensive / défensive ; confrontations approfondies ; comparaison des performances ; buts, corners, cartons ; statistiques enrichies ; justification détaillée |
| **PREMIUM** | **5 000 F CFA** | Avancé | STANDARD + pronostics VIP ; joueurs (si données disponibles) ; blessures et suspensions confirmées ; analyse tactique ; multi-marchés ; forces et faiblesses ; détection d'incohérences ; sélections exclusives |
| **ILLIMITÉ** | **7 000 F CFA** | Expert | Tout + **aucune consommation de crédits** ; accès illimité aux catégories Classiques, Premium et VIP (limites anti-abus) ; historiques et performances |

## 2. Ce qu'ils remplacent

| Ancien pack (supprimé) | Prix | Crédits | Valeur d'un crédit |
|---|---|---|---|
| Starter | 1 000 F | 10 | 100 F |
| Basic | 2 500 F | 25 | 100 F |
| Premium | 5 000 F | 50 | 100 F |
| Pro | 10 000 F | 110 | 91 F |
| VIP | 20 000 F | 250 | 80 F |

Prix de déblocage actuels (en base) : 2 crédits par pronostic (3 pour le score exact, mi-temps / fin de match et combiné), **7 crédits le match complet**.
En francs CFA : un pronostic ≈ 200 à 300 F, un match complet ≈ 700 F.

**Équivalences** (au prix actuel de 100 F le crédit) :

| Formule | Équivaut à | soit environ |
|---|---|---|
| STARTER 2 000 F | 20 crédits | 10 pronostics simples, ou 2 à 3 matchs complets |
| STANDARD 3 500 F | 35 crédits | 17 pronostics simples, ou 5 matchs complets |
| PREMIUM 5 000 F | 50 crédits | 25 pronostics simples, ou 7 matchs complets |
| ILLIMITÉ 7 000 F | 70 crédits | 10 matchs complets ; au-delà, l'utilisateur est gagnant |

## 3. Impact sur la production aujourd'hui

Vérifié en base de production (lecture seule, 01/12/2026) : **3 comptes**, **0 crédit détenu** par les utilisateurs, **0 déblocage**, **6 recharges, toutes simulées** (aucun argent réel encaissé).
→ Le passage aux abonnements ne lèse personne et ne demande **aucune migration de solde ni remboursement**.

## 4. Analyse

### Points forts
1. **Revenu récurrent et prévisible** (par mois) au lieu d'achats ponctuels.
2. **Offre plus simple à comprendre** pour le public (4 formules au lieu de 5 packs + 14 prix de déblocage).
3. **Coût IA indépendant du nombre d'abonnés**, à une condition : garder la règle « **chaque match est analysé une seule fois** ». Le coût dépend alors du nombre de matchs analysés (plafond actuel : 60 par jour), pas du nombre d'utilisateurs. ILLIMITÉ ne coûte presque rien de plus par abonné.

### Incohérences à corriger avant de développer
1. **STARTER, STANDARD et PREMIUM sans crédits achetables.** Votre texte réserve « sans consommation de crédits » à ILLIMITÉ, donc les 3 autres formules consommeraient des crédits. Or les packs sont supprimés : **un abonné STARTER n'aurait aucun moyen d'obtenir des crédits**. Il faut choisir :
   - **A — Quota mensuel inclus** (recommandé) : chaque formule inclut un nombre de pronostics par mois dans ses catégories ; ILLIMITÉ n'a pas de quota (seulement l'anti-abus).
   - **B — Accès libre à ses catégories** : chaque formule donne un accès sans limite (hors anti-abus) à ses catégories ; la différence entre formules ne porte que sur la profondeur et les catégories. ILLIMITÉ se distingue alors seulement par… peu de chose (voir point 2).
2. **Écart PREMIUM / ILLIMITÉ trop faible** : 2 000 F de plus pour passer de « consomme des crédits » à « illimité ». Avec l'option A, la valeur d'ILLIMITÉ devient claire (plus de quota) ; avec l'option B, PREMIUM et ILLIMITÉ se ressemblent trop.
3. **Les 3 catégories Classiques / Premium / VIP n'existent pas encore** dans PRONEX : il faut les relier aux 13 types de pronostics existants (proposition au § 6).
4. **« Niveau IA » et règle « une analyse par match »** : produire 4 analyses différentes par match multiplierait le coût OpenAI jusqu'à 4 et pourrait donner des pronostics différents selon la formule pour le même match (problème de crédibilité). Recommandation : **une analyse complète par match**, dont chaque formule voit plus ou moins de profondeur.
5. **Remboursement des matchs annulés** (règle RG-F5-7) : il rembourse des crédits. Pour un abonné, il faut une règle équivalente (par exemple : le pronostic d'un match annulé n'est pas décompté du quota).

### Risques
1. **Paiement Mobile Money sans prélèvement automatique** : FedaPay et KkiaPay ne renouvellent pas un abonnement tout seuls. Il s'agira de « pass » de 30 jours **renouvelés manuellement**, avec un rappel avant l'échéance.
2. **Frais du fournisseur de paiement** : ils réduisent le montant réellement encaissé (taux à vérifier dans les conditions de FedaPay / KkiaPay).
3. **Données disponibles** : l'analyse des joueurs, des compositions et la tactique dépendent de l'offre payante d'API-Football (l'offre gratuite refuse déjà la saison en cours). Sans ces données, PREMIUM et ILLIMITÉ ne peuvent pas tenir leurs promesses : l'IA doit alors **signaler** les données manquantes, jamais les inventer.
4. **Message commercial** : la landing affiche aujourd'hui « paiement à l'unité, sans abonnement » ; les CGU parlent de crédits. Les deux devront être réécrits (abonnement de 30 jours, pas de renouvellement automatique, aucune garantie de résultat).
5. **Abus d'ILLIMITÉ** : partage de compte. Limites prévues : plafond d'analyses à la demande par jour (30 aujourd'hui), sessions, journal d'usage.

## 5. Décisions qui restent à prendre (porteur du projet)

| # | Question | Recommandation |
|---|---|---|
| 1 | Formules 1-3 : quota mensuel inclus (A) ou accès libre à leurs catégories (B) ? | **A**, avec des quotas à fixer |
| 2 | Si A : combien de pronostics par mois pour STARTER, STANDARD, PREMIUM ? | Exemple au prix actuel : STARTER ≈ 10, STANDARD ≈ 17, PREMIUM ≈ 25 (à ajuster librement) |
| 3 | Une analyse complète par match, affichée selon la formule (oui / non) ? | **Oui** |
| 4 | Répartition des types de pronostics par catégorie (§ 6) | Proposition ci-dessous |
| 5 | Que voit un visiteur sans abonnement ? | La partie gratuite actuelle (infos, forme, classement, confrontations), sans pronostic |
| 6 | Deux abonnements peuvent-ils se cumuler / changer de formule en cours de mois ? | Non au lancement : la nouvelle formule commence à la fin de l'ancienne |

## 6. Proposition de catégories (à valider)

| Catégorie | Types de pronostics | Formules |
|---|---|---|
| **Classiques** | Résultat (1N2), double chance, les deux équipes marquent, plus/moins de 1,5 / 2,5 / 3,5 buts | STARTER, STANDARD, PREMIUM, ILLIMITÉ |
| **Premium** | Score exact, résultat à la mi-temps, mi-temps / fin de match, handicap, corners, cartons | STANDARD, PREMIUM, ILLIMITÉ |
| **VIP** | Combiné, analyse complète multi-marchés du match, sélections exclusives | PREMIUM, ILLIMITÉ |

## 7. Ce qui a été mis à jour

- `docs/cahier-des-charges.md` : nouveaux tarifs, abandon des packs, abonnements entrés dans le périmètre, décisions ouvertes.
- **Développé le 01/12/2026** avec les recommandations ci-dessus (quota A, 10 / 17 / 25, une analyse par match, catégories du § 6, pas de cumul : la nouvelle formule commence à la fin de l'ancienne) : voir `docs/RAPPORT-ABONNEMENTS.md`.
