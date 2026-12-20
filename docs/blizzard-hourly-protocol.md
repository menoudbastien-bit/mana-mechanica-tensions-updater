# Surveillance horaire Blizzard — Mana Mechanica

## Collecte de Mana Ultimate public depuis le 20 décembre 2026

Quand `collectionScope` vaut `ultimate-eu-us-v1`, le résultat attendu correspond à **24 marchés**. L’Europe et l’Amérique comptent chacune douze maisons. Les autres régions et traitements annexes sont suspendus. Les exemples de 36 maisons plus bas décrivent le service antérieur.

- Les deux groupes européens partent aux minutes 24 et 28 de l’heure UTC. Les deux groupes américains partent aux minutes 34 et 36, après la publication de la première source américaine.
- Contrôler les 24 reçus de sauvegarde `archive_verified`, les 24 confirmations de lecture SQL, les heures des deux flux et le bilan `hourly_close`. Suivre la version et la taille de panier annoncées dans la configuration de chaque marché. Une réponse sans modification conserve l’heure de source d’origine.
- Les nouveaux objets R2 sont compressés en gzip. Le SHA-256 et la taille du contenu portent sur le JSON original. Contrôler l’empreinte du fichier compressé et décompresser avant de comparer le contenu aux reçus. Les objets JSON plus anciens restent lisibles.
- Consulter `storage_maintenance`. À partir de 5,5 milliards d’octets occupés, `archiveDue` indique qu’il faut organiser un nouvel archivage privé sur Drive. La collecte ne supprime aucun historique de sa propre initiative. Pour chaque groupe, conserver au minimum les dernières 72 heures, les dernières cotations valides et les lignes épinglées. Avant tout retrait, relire l’archive privée, contrôler son contenu et la restaurer dans une base isolée. Un panier en attente doit également être confirmé dans D1.

## Départs manquants et contrôle indépendant du 15 décembre 2026

Le workflow est actif. Entre les exécutions 399 et 400, GitHub a enregistré plus de 21 heures sans créer de nouveau départ. Chaque exécution a relu les 36 maisons. Un résultat vert isolé ne suffit donc pas pour établir la couverture horaire.

Les départs de la minute 17 et de la minute 41 suivent la même file sans annulation de la collecte en cours. Les phases habituelles, les reprises ciblées, les délais Blizzard et le contrôle des reçus restent en vigueur. Un envoi de code sur main exécute les tests seuls. Un retard après minuit reste rattaché au créneau précédent jusqu’à la minute 17 UTC. Aucune heure passée ne reçoit un prix actuel.

### Contrôle ChatGPT

À la minute 27, vérifier les exécutions de tensions.yml sur GitHub, y compris les départs encore en file, et les reçus publics si disponibles. Prendre le créneau UTC ouvert à la minute 17. Si un cycle actif couvre le créneau ou si tous les reçus attendus sont complets (24 sur le périmètre Ultimate Europe et Amérique), ne rien publier. Sinon un seul signal de secours est autorisé par créneau. Sur la branche mm-hourly-clock uniquement, remplacer clock/slot.utc avec le SHA du fichier lu, par l’heure UTC du début de créneau, au format AAAA-MM-JJTHH:00:00Z suivi d’un saut de ligne. Ne jamais écraser un signal égal ou plus récent. Ne pas relancer après une réponse incertaine sans vérifier la branche et le workflow. Aucun prix ni identifiant d’accès dans le commit. La valeur probe suivie d’un saut de ligne sert uniquement au diagnostic en lecture seule.

Le workflow lit le fichier de signal séparément et exécute le code de main. Il rejette les signaux hors créneau. La branche ne doit jamais être fusionnée dans main. Lors d’un futur changement du workflow, vérifier sa compatibilité avec le déclencheur de cette branche. La suspension de la tâche ChatGPT arrête les signaux externes. Les deux programmations GitHub restent autonomes.

### Preuve de couverture

Le relevé du site identifie le marché physique, le panier attendu par version et nombre, le dernier contrôle réussi et la date source. Le contrôle initial écarte les maisons déjà vérifiées depuis leur phase. Le contrôle final distingue les absences, les versions incorrectes et les données source de plus de 90 minutes. Une réponse 304 confirme un contrôle et garde la date Blizzard. Un cycle sans aucune maison confirmée est signalé comme échec. Une lecture publique impossible suspend ce départ et laisse le secours reprendre. Aucun droit, secret, mécanisme d’archive ou historique de prix supplémentaire n’est nécessaire.

## Décisions du 1er décembre 2026 pour le pilote horaire

**Statut : protocole adopté, mise en service à vérifier séparément.** La cible garde les 36 marchés, leurs factions et rulesets, le panier versionné (674 objets à cette date) et l’historique existant. R2 conserve les captures en attente. D1 reçoit les observations par lots puis les rend disponibles après vérification. Un seul classeur de suivi MANA CORE rend la progression visible. Les descriptions datées plus bas documentent le fonctionnement antérieur.

### Une échéance par marché, une capture vérifiée avant import

1. **Collecter.** Attribuer avant le lancement une clé de créneau stable (fournisseur, région, maison physique, heure UTC prévue). Conserver les phases EU :24/:28, Amériques :32/:36, Corée :43 et Taïwan :48. Consigner séparément l’échéance, le démarrage réel, la récupération et les dates source des deux flux. Un contrôle indépendant du lancement GitHub détecte les créneaux sans démarrage ou sans capture après l’échéance de la phase. Il demande une reprise ciblée tant que le flux est accessible. Le départ principal et le secours réservent la même clé pour éviter une double collecte. Une capture ultérieure conserve ses vraies dates source.
2. **Sauvegarder dans R2.** Conserver les indicateurs par objet dans une capture immuable liée au créneau et à sa version de contenu. Contrôler l’identité des deux flux (y compris la preuve d’un flux inchangé), la version du panier, les identifiants distincts et l’empreinte de la capture. Écrire en dernier le manifeste qui référence l’objet vérifié et les lots attendus. Sa création rend le relevé admissible à l’import. En cas d’échec R2, garder le statut « sauvegarde à reprendre ». Chaque heure dispose de sa propre référence, y compris pendant plusieurs heures de retard.
3. **Importer et vérifier dans D1.** À réception du manifeste validé, vérifier si la capture est déjà traitée. Pour chaque lot, inscrire les observations et le reçu dans la même transaction bornée. Après un 503 ou une notification répétée, relire le reçu puis reprendre uniquement les lots manquants. Contrôler les 674 identifiants attendus pour cette version, les catégories, doublons, dates et empreintes. Une entrée explicite signale un objet sans annonce. Une entrée attendue absente bloque la consolidation.
4. **Consolider et nettoyer.** Un reçu durable rend le relevé visible après vérification. Lors d’un rattrapage, conserver les dates d’origine et protéger le cours plus récent. Autoriser la suppression R2 seulement après relecture du reçu et confirmation que les données nécessaires pour rejouer les calculs sont conservées dans D1. Si la capture reste nécessaire, la garder jusqu’à validation des calculs. À l’approche de 48 h, signaler l’ancienneté des captures non résolues et les traiter avant la limite de conservation applicable. Le seul âge de 48 h ne déclenche aucune purge silencieuse. Consigner toute expiration imposée.
5. **Calculer.** Déclencher les analyses sur les relevés consolidés, hors transaction d’import. Le traitement se termine sur confirmation du résultat, même après le changement d’heure. Une panne de calcul conserve le relevé disponible et reprend à la dernière partition validée. Le pilote limite l’import à un écrivain actif et donne la priorité au prochain relevé frais entre deux lots. Un échec répété suspend le relevé concerné et libère le traitement des autres marchés. Les relances ciblées à 15 minutes et le seuil existant d’alerte générale après trois tentatives restent applicables.

### Un classeur de surveillance pour MANA CORE

| Onglet | Contenu |
|---|---|
| File d’attente | Une ligne par marché et heure attendus, y compris faute de démarrage. Clé du créneau, région, ruleset, faction, identifiant de capture, dates source, dernier état atteint, dernier lot confirmé, tentatives, délai, erreur. Distinguer notamment « aucune capture reçue », « sauvegardé dans R2, D1 en attente », « consolidé » et « calcul en échec ». |
| Bilan quotidien | Heure de Genève, attendus, sauvegardés, consolidés, repris avec succès, en attente et manquants, par marché et région. Afficher l’âge de la plus ancienne capture en attente et les durées par étape avec effectifs. Pour une journée de 24 h, 36 marchés donnent 864 créneaux attendus. |

Alimenter ce classeur en arrière-plan, par mise à jour de la clé de créneau. R2 et les reçus durables permettent de le resynchroniser après une interruption de Sheets. Le classeur de surveillance reste distinct des exports éditoriaux par région ou métier.

### Recette avant extension

Sur Normal Horde Amériques et Normal Alliance Europe, suivre 48 créneaux par marché, soit 96 bilans attendus. Compter séparément les captures obtenues, les heures manquées et les déclenchements de secours réussis. Mesurer de la sauvegarde à la consolidation, puis la durée d’analyse. **Simuler trois heures consécutives de retard d’import sur les deux marchés.** Exiger six captures identifiables pendant l’attente, puis six consolidations aux dates source d’origine, sans doublon ni régression du cours courant. Vérifier que les captures restent récupérables pendant le retard et que le suivi Sheets peut être reconstruit. Vérifier l’accès effectif au déclenchement indépendant et à la notification du manifeste R2 avant d’annoncer le pilote actif.

## Périmètre et rupture de source

La collecte courante utilise les annonces de l’API Blizzard Forever, sans reprendre les prix AHledger sous une nouvelle attribution. Le panier est découvert dans le catalogue publié : AHL446-v6, 446 ID lors de la migration du 22 novembre 2026. Les noms éditoriaux, cohortes, panels clos et dates d’entrée restent conservés.

Le registre lib/blizzard/markets.mjs contient 54 périmètres explicites : 36 maisons candidates interrogeables (EU12, US12, KR6, TW6), dont 12 Blackwater, et 18 périmètres indisponibles. Ces derniers comprennent la Chine (client régional distinct requis) et les anciens périmètres RP/RP-PvP coréens non exposés. Les anciennes données AHledger « kr » regroupaient aussi Taïwan ; les nouvelles séries KR et TW sont indépendantes. Aucun prix d’une autre région ne remplace un marché indisponible.

L’identité physique est fournisseur + région + ID de maison. La règle 2 de l’URL est une règle technique de requête ; elle ne prouve pas l’identité Normal du flux. Les correspondances publiées par le producteur https://auctionhouse.tk.gg/data/ restent attribuées extérieurement et, pour plusieurs groupes, inférées. Le site affiche cette incertitude. Les maisons sont collectées une fois, même si plusieurs index de règles répètent les mêmes liens. Blackwater reste séparé d’Alliance et Horde ; ses commissions ne sont pas assimilées automatiquement à celles des maisons de faction.

## Exécution et cadence

Le runner Node scripts/blizzard/update-watchlist.mjs lit les accès par stdin masqué. GitHub Actions utilise son secret applicatif existant MM_TENSIONS_APPLICATION_TOKEN ; les secrets BLIZZARD_CLIENT_ID et BLIZZARD_CLIENT_SECRET restent exclusivement dans Sites. Le broker /api/blizzard/access ne délivre le jeton éphémère qu’au writer authentifié, avec no-store. Le jeton est conservé en mémoire et n’apparaît ni dans les arguments, fichiers, rapports, logs ou code client.

Compatibilité d’hébergement : le broker Cloudflare utilise redirect=manual et rejette explicitement tous les statuts 3xx, sans suivre Location ni transmettre le Basic vers une autre destination. Workers ne prend pas en charge redirect=error ; le premier contrôle réel a exposé cette incompatibilité, corrigée avant activation du nouveau workflow. Les requêtes du runner Node peuvent conserver redirect=error. Référence : https://developers.cloudflare.com/workers/runtime-apis/request/.

Le workflow demande un démarrage à :17 UTC chaque heure. Les minutes ci-dessous sont des cibles fondées sur les heures source constatées. GitHub peut retarder un lancement. Un démarrage tardif traite immédiatement les lots dont l’heure est passée, après vérification de l’échéance de chaque maison.

| Minute | Région | Maisons, dans l’ordre du registre |
| --- | --- | --- |
| :24 | Europe | Normal puis PvP, Alliance, Horde et neutre |
| :28 | Europe | RP puis RP-PvP, Alliance, Horde et neutre |
| :32 | Amériques | Normal puis PvP, Alliance, Horde et neutre |
| :36 | Amériques | RP puis RP-PvP, Alliance, Horde et neutre |
| :43 | Corée | Normal puis PvP, Alliance, Horde et neutre |
| :48 | Taïwan | Normal puis PvP, Alliance, Horde et neutre |

Une maison conserve ses deux flux et le panier complet. Un seul lot accède au collecteur à la fois. Les lots attendant leur minute ou une relance libèrent la place. La date source + 61 minutes et le dernier contrôle déterminent l’éligibilité. Une maison encore en attente d’un scan de cette heure peut être revue plus tard dans l’heure. Un document inchangé et antérieur à l’heure visée donne droit à un contrôle supplémentaire si l’échéance le permet. Un démarrage tardif archive uniquement les documents disponibles. Les historiques gardent leurs dates source et de récupération.

En cas d’échec, seules les maisons en échec ou interrompues du lot sont reprises après 15 minutes, au plus deux fois. Un Retry-After plus long est respecté. Un délai encore actif après un HTTP 429 concerne aussi les autres lots utilisant le même accès. Les journaux précisent la région, la minute prévue, l’heure du cycle et les résultats par maison.

Un seul bilan GitHub agrège les incidents des six lots. Il déclenche l’alerte si au moins deux couples région et mode de jeu sont chacun en échec aux trois tentatives, même dans des lots différents, ou si une panne globale bloque les trois tentatives de tous les lots. Deux factions d’un même serveur comptent pour un seul serveur. Une erreur isolée ou résolue reste dans les journaux. Pour recevoir les alertes par e-mail uniquement, le compte destinataire utilise « Email » et « Only notify for failed workflows » dans les préférences Actions et désactive « On GitHub ». Ces préférences appartiennent au compte.

Le bilan quotidien reste fondé sur les scans distincts des archives publiques, en heure source. Il rapproche les journaux, les récupérations tardives et les échecs de relecture. Le panier du 28 novembre 2026 comporte 674 objets par maison : 446 références initiales et 228 références de cuisine. Le registre et le panier actifs déterminent les dénominateurs de chaque fenêtre.

Les vérifications conditionnelles utilisent ETag/If-None-Match si disponible, sinon Last-Modified/If-Modified-Since. Cache-Control et Retry-After restent enregistrés et respectés. max-age=86400 est une durée de cache, pas une interdiction de vérifier avant 24 heures ni la fréquence de génération. Une revalidation peut recevoir une réponse inchangée d’un intermédiaire. Aucun paramètre aléatoire n’est ajouté pour contourner un cache.

Un 304 réutilise les valeurs réellement enregistrées du même flux ; sans cache reconstructible, il est rejeté. Un conflit entre les deux flux ne peut pas être reconstruit depuis le panier fusionné : le runner demande alors deux documents 200 complets. Un 200 inchangé n’est pas un scan indépendant. Les corrections à date source égale sont versionnées sans ajouter de confirmation temporelle.

## Unités, contrôles et stockage

Le runner traite une maison et un flux à la fois pour ne pas charger les gros tableaux dans les 128 Mo du Worker. Il lit annonces et commodities, vérifie hôte régional, namespace, schéma, identité du document, maison, dates lisibles et absence de régression ou futur supérieur à cinq minutes. Les tableaux auctions facultatifs d’une maison vide ne sont acceptés qu’après validation de son identité.

Commodities : unit_price est déjà un prix unitaire. Enchères ordinaires : buyout avec quantity=1 est chiffrable ; un buyout multi-unité reste non chiffré tant que sa définition Forever n’est pas confirmée. Les offres sans buyout ne sont pas des prix nuls. Les quantités fournies, inconnues et nulles sont distinctes. Un objet absent n’est pas transformé en stock 0. Les variantes d’un même ID sont comptées ; les doublons d’annonces identiques sont dédupliqués et une contradiction invalide les statistiques globales du flux. Pour la watchlist, le collecteur vérifie l’identité de chaque ligne. Il peut conserver le relevé si toutes les versions de chaque annonce contradictoire concernent exclusivement des objets hors panier. Dès qu’une version concerne un objet suivi, le relevé est rejeté. Le journal indique les flux dont un conflit hors panier a été écarté dans `untrackedConflictFeeds`.

Minimum, médiane pondérée par les unités et moyenne pondérée sont calculés sur les seules unités chiffrables. La médiane peut valoir un demi-cuivre et la moyenne une fraction de cuivre. Quantité totale proposée et quantité effectivement chiffrée restent distinctes. Une présence ambiguë dans les deux flux est indiquée indisponible, jamais additionnée à l’aveugle. Chaque objet conserve la date source de son flux ; deux flux de dates différentes ne deviennent pas artificiellement un snapshot commun.

Le writer /api/blizzard/ingest reçoit exactement un enregistrement par ID du panier, avec valeurs manquantes explicites. Il valide tout le lot avant écriture, conserve empreintes, métadonnées de flux, état de collecte et versions. Les nouvelles tables blizzard_* sont isolées des anciennes tension_* AHledger. Les lignes de prix, snapshots et journaux Blizzard expirent selon une fenêtre de 30 jours ; les anciennes archives AHledger ne sont ni supprimées ni transformées. Les erreurs techniques sont enregistrées sans écraser la dernière observation réussie.

Les lecteurs publics utilisent /api/observatory et les archives locales. source=combined réunit automatiquement les archives AHledger et les snapshots Blizzard dans les articles, sans sélecteur public. Les routes explicites source=ahledger et source=blizzard restent disponibles pour les contrôles techniques. Les calculs de variation et graphiques ne traversent pas une rupture de fournisseur. Aucun relevé antérieur manqué n’est inventé. Les snapshots sont des annonces et quantités proposées, pas des ventes prouvées. Les estimations de ventes AHledger ne sont pas réutilisées comme ventes Blizzard.

Le calcul spécialisé Sombrelune de profondeur de carnet TK reste une couche tierce distincte et créditée ; un minimum ou une médiane Blizzard ne remplace pas le coût réel d’achat de plusieurs unités. Les articles distinguent ce cas, les anciens historiques et les nouvelles observations.

## Vérification et publication

Après déploiement, lancer le writer par son accès prévu, puis relire chaque marché : fournisseur, région/maison, tous les ID distincts attendus pour la version du panier de cette maison, dates source/récupération, valeurs manquantes, répétitions et conservation des données précédentes. Les nouvelles lignes ne sont annoncées qu’après lecture persistée. Les totaux de disponibilité doivent être mesurés, jamais déduits de la taille du panier.

Les pages Observatoire, Rythmes, bloc courant du bulletin, Faveurs marchandes, ateliers couture et outils Sombrelune utilisent les lecteurs adaptés. Les copies courantes FR/EN/ES précisent la méthode et la rupture de source. Les éditions closes gardent leurs sources et conclusions datées. La mise à jour CMS conserve une sauvegarde de la ligne précédente, le statut public/privé et tout brouillon distinct, avec contrôle de révision concurrente.

Tests : tests/blizzard-collector.mjs, blizzard-listing-metrics.mjs, blizzard-store.mjs, blizzard-access.mjs, blizzard-editorial.mjs et tests des lecteurs et interfaces concernés. Un passage ordinaire écrit les données sans reconstruire ou republier le site.

Sources : https://auctionhouse.tk.gg/data/ ; https://blizzard.pinta.land/forever/auctions/ ; https://blizzard.pinta.land/forever/basics/ ; https://www.rfc-editor.org/rfc/rfc9111.html ; conditions API Blizzard. La cadence de chaque maison doit rester mesurée dans notre propre journal ; les observations de tiers ne sont pas une garantie de service.


## Bascule vérifiée le 22 novembre 2026

La première collecte directe a été écrite puis relue sur 36 maisons physiques candidates, dans quatre régions : EU 12, US 12, KR 6 et TW 6. Le panier reste AHL446-v6, 446 ID uniques par maison. À 17:44 UTC, 13 252 prix étaient disponibles sur 16 056 paires marché/objet ; 2 804 absences restent explicites. Les 12 maisons neutres Blackwater ont 3 244 prix sur 5 352 paires ; Normal EU neutre : 423/446, Normal EU Alliance : 442/446. Dix-huit portées restent indisponibles, dont la Chine ; aucun marché de remplacement n’est employé. Les étiquettes de règles de jeu gardent leur niveau de preuve externe ou déduit.

Le workflow GitHub du commit 934fd354379cf4b4bb39c6a40b3c75fcf3301dc1 a réussi (run 45050953052, 21 tests, 36 maisons déjà fraîches relues comme non échues). Un contrôle conditionnel réel de Normal EU Alliance a ensuite obtenu deux HTTP 304 : 442 prix préservés, zéro nouveau snapshot et zéro scan nouveau. La collecte manuelle initiale avait confirmé l’écriture puis la lecture des 36 maisons. GitHub Actions peut retarder le lancement ; la proximité de la mise à jour fournisseur est une cible mesurée, pas un délai garanti.

L’ancienne tâche horaire Google Sheets AHledger est suspendue ; le classeur et les anciennes tables restent des archives séparées. Le bulletin hebdomadaire privé conserve sa cadence et ses conditions de publication, avec consignes adaptées à Blizzard. Les articles concernés ont été adaptés en FR/EN/ES, sans publier de brouillons privés : 21 variantes publiées relues, plus neuf variantes restant privées/absentes du CMS. La révision de suivi de Merchant Favors a été relue dans les trois langues, sans ancien paragraphe contradictoire ni note dupliquée.

Le relevé de validation détaillé est dans [blizzard-migration-validation-20261122.json](blizzard-migration-validation-20261122.json). Il contient uniquement des métadonnées de contrôle, pas les prix ou annonces brutes, ni des identifiants secrets.


## Visibilité des archives · 22 novembre 2026

Le changement de collecteur ne retire pas l'accès aux données AHledger déjà archivées. Les Rythmes, l'historique par objet de l'Observatoire et Sombrelune présentent à nouveau les séries conservées, avec source/date/type, courbes séparées et export complet. Les anciens épisodes de tension restent consultables sous la vue Blizzard. Les calculs et confirmations ne franchissent jamais une frontière de fournisseur. Aucun writer, secret, délai ni droit n'est modifié par ce correctif. Vérification exhaustive : 444 fichiers historiques inchangés, dont 70890 points EU pour402 objets. Voir [le protocole de conservation et de vérification](history-preservation-20261122.md).


## Lecture commune des articles · 22 novembre 2026

Les lecteurs publics utilisent désormais source=combined et ne proposent plus de sélecteur AHledger/Blizzard. Les anciennes URL n’isolent plus une source dans l’interface. Les historiques et exports conservent les deux provenances ; variations, tensions et paires achat–revente restent calculées avec un fournisseur unique. Les stocks ne sont pas additionnés et les prix simultanés ne sont pas moyennés. Voir docs/combined-market-reading-20261122.md. La collecte horaire, les secrets, la vérification opérationnelle par fournisseur et les archives ne changent pas.


## Article public sur les paliers · 22 novembre 2026

`forever-market-progression` utilise les 406 références déjà présentes dans le panier de 446 ID. Son lecteur public relit les collectes horaires Blizzard et préserve le classeur et les 32 archives de marchés. Les comparaisons ne traversent pas la rupture de fournisseur ; les recensements de niveaux restent distincts des prix de l’AH. Aucun nouveau writer, secret ou calendrier. Voir [le protocole de cet article](progression-market-publication-20261122.md).

## Continuité des historiques de l’Observatoire · 24 novembre 2026

Le contrôleur traite immédiatement les maisons échues. Si une autre maison doit publier dans les douze minutes suivantes, le même job attend une fois puis relit les échéances avant de collecter. Un retard plus long de GitHub peut encore laisser une heure sans relevé. Les limites du fournisseur et les horodatages source restent déterminants.

L’Observatoire joint les scans AHledger du classeur aux observations archivées du site par marché, objet, fournisseur, type et date source. Une lecture partielle conserve les sources disponibles. En Europe JcE Alliance, un relevé horaire historique vérifié auprès d’AuctionHouse TK.GG peut compléter une heure absente. Ces relevés portent un crédit distinct, restent hors du cours courant et des variations Blizzard, et expirent après trente jours. Une observation Blizzard directe masque le complément de la même heure. Les cours absents restent inconnus.

## Collecte cuisine du 25 novembre 2026

Chaque maison disponible dans le registre Blizzard utilise le même panier de collecte. Il réunit les 446 identifiants du panier public et les candidats échangeables de l’inventaire cuisine, soit 674 identifiants distincts à cette date. Le registre comprend 12 maisons en Europe, 12 dans les Amériques, 6 en Corée et 6 à Taïwan. Alliance, Horde et Blackwater conservent leurs prix, leurs stocks et leurs historiques propres. Les maisons indisponibles restent hors collecte.

Le collecteur vérifie la version, les identifiants et leur nombre avant de lire les deux flux de la maison. Un changement de panier invalide le cache des flux. Après écriture, il relit les identifiants et la version enregistrés ainsi que l’heure du contrôle. Le bilan par maison distingue les objets avec prix, les annonces sans prix, les objets absents des deux flux et les conflits entre flux. Les reprises ciblées à quinze minutes et le seuil d’alerte après trois tentatives restent applicables. La configuration publique indique le nombre d’objets attendu et celui enregistré par marché. Le catalogue destiné aux articles conserve son périmètre.

## Reprise persistante des relevés Blizzard en production au 29 novembre 2026

Le collecteur enregistre avant la validation D1 une copie temporaire des indicateurs du panier dans le compartiment R2 privé du site. Chaque copie identifie le marché, les objets, la version du panier et les horodatages des deux flux Blizzard. Une validation réussie retire la copie de la file d’attente. Après une collecte réussie, le collecteur réinsère au plus deux copies encore en attente pour ce marché. Cette reprise ajoute les observations avec leurs dates source et leur date de récupération d’origine, en préservant le cours actuel et les clés de déduplication. La fenêtre de reprise est de 48 heures. Les copies périmées sont purgées lors du traitement du marché.

Sur HTTP 503 à la validation, le collecteur attend environ 5 secondes, puis 20 secondes si nécessaire, avec un léger décalage aléatoire. Il relit le reçu associé à l’identifiant exact avant de répéter la validation. Chaque phase dispose de quatre reprises courtes au total. Les relances ciblées à 15 minutes et le seuil d’alerte existant continuent de s’appliquer. Si la lecture de l’état D1 est indisponible, le collecteur peut récupérer la configuration du panier seule et sauvegarder la réponse de Blizzard. Si R2 est indisponible, le collecteur journalise l’incident et poursuit la tentative d’écriture dans D1.

Les erreurs de stockage font apparaître le marché, l’opération, l’étape D1 quand elle est connue, sa durée et le motif technique normalisé. Les échecs de sauvegarde et de reprise sont journalisés séparément. La cadence et les créneaux régionaux suivent le protocole horaire.
