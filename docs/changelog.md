# Changelog

## 23 décembre 2026

- Nouveau mode « Scalingo Terraform » : le provider Terraform Scalingo passe par FGP sans être modifié, avec la clé FGP dans `api_token` et l'URL avec blob dans `api_url` et `auth_api_url`. Les scopes s'écrivent avec le nom de l'app. L'API database n'est pas couverte
- Nouvelle erreur `502 app_resolution_failed`, propre à ce mode : l'API Scalingo n'a pas permis de retrouver le nom de l'app
- **Opérateurs** : définissez `FGP_PUBLIC_URL` si l'instance sert ce mode. Sans elle, Terraform n'attend pas la fin des opérations longues
- Le pied de page affiche la version de FGP à côté du commit, avec un lien vers ses notes de version
- **Sécurité** : un chemin qui contient un échappement invalide, comme `%FF` ou un `%` seul, est refusé en `403 scope_denied`. Avant, cet échappement désactivait le contrôle du chemin décodé : avec le scope `GET:/v1/apps/ok/*`, une requête sur `/v1/apps/ok/%FF/..%2F..%2Fautre` partait vers l'API cible. Les versions 1.1.0 à 1.2.0 sont concernées
- **Breaking** : un chemin encodé dans un autre jeu que l'UTF-8 (`caf%E9`) ou encodé plus de trois fois est refusé, même avec le scope `*:*`. Un `%` littéral encodé `%25`, comme dans `100%25`, passe toujours, sauf si le chemin décodé contient alors un échappement invalide (`50%25de`, `%25FF`, `%25u002f`)
- Filtre IP : deux boutons ajoutent les adresses de sortie de Scalingo, `osc-fr1` et `osc-secnum-fr1`, pour un token utilisé par une app qui y est hébergée. Ces adresses sont communes à toutes les apps de la région

## 13 décembre 2026

- **Opérateurs** : les réglages numériques ont désormais un plafond : `FGP_LOGS_BUFFER_NETWORK` 1000, `FGP_LOGS_BUFFER_DETAILED` 200, `FGP_LOGS_INACTIVITY_MIN` 1440, `FGP_LOGS_DETAILED_MAX_KB` 512, `FGP_TRUSTED_PROXY_HOPS` 16, `PORT` 65535. Une valeur au-dessus retombe sur le défaut, sans faire échouer le démarrage : une instance configurée trop haut tourne avec le défaut. Seul `PORT` écrit un avertissement en console

## 12 décembre 2026

- Importer une configuration décoche « Lire ces journaux depuis n'importe quelle adresse », et le message d'import le dit : le blob importé ne révèle pas ce réglage, donc l'import revient au défaut qui ferme. Avant, le blob régénéré après un import laissait lire ses journaux depuis n'importe quelle adresse
- Un lien de partage recopié dans la seconde qui suit l'ouverture d'un autre lien porte désormais le préfixe IP qu'on vient d'ajouter. Il en sortait sans
- Un lien dont la liste d'origines contient autre chose que du texte affiche une erreur, au lieu de laisser le formulaire à moitié rempli sans rien dire
- La saisie du premier préfixe IP est annoncée aux lecteurs d'écran
- La page `/logs` annonce le nombre de requêtes refusées pour origine

## 8 décembre 2026

- Nouveau filtrage par adresse IP : un blob peut lister jusqu'à 16 plages CIDR (IPv4 et IPv6) et refuse toute requête venue d'ailleurs, en `403 ip_forbidden`. Le message ne révèle jamais la liste. Il donne l'adresse vue par le proxy quand l'origine est établie. Quand elle ne l'est pas, il ajoute l'adresse de la connexion seulement si elle est publique, sinon aucune. Sans liste, rien ne change pour vos blobs existants
- Le filtre vaut aussi pour la consultation des journaux (`/logs/stream`) : un porteur du blob et de la clé hors de la liste ne peut plus les lire. Une case de l'onglet Logs, « Lire ces journaux depuis n'importe quelle adresse », lève cette restriction pour les journaux seulement, jamais pour les requêtes
- Un blob filtré par IP est un blob v6, qu'un proxy plus ancien refuse plutôt que de le servir sans le filtre
- **Breaking** : `POST /api/generate` et `POST /api/share/encode` refusent un corps qui porte un champ inconnu, en `400` avec `{"error":"invalid_body","message":"Missing or invalid fields"}`. Avant, le champ était jeté en silence et la réponse valait `200`. Une faute de frappe comme `ipFilterz` au lieu de `ipFilters` produisait un blob sans aucune restriction d'origine, confirmé par un `200`
- La réponse du décodage d'une configuration partagée déclare enfin le champ `name` dans l'OpenAPI : le contrat annonçait un aller-retour qui perdait le nom, alors que la route le renvoyait déjà
- La page de configuration affiche l'adresse que le serveur voit pour vous, ou explique pourquoi elle ne peut pas la déterminer
- Le lien de partage suit désormais les préfixes IP ajoutés ou retirés avec les boutons du formulaire : avant, on pouvait voir ses filtres à l'écran et copier un lien qui ne les portait pas
- Une configuration partagée qui dépasse 16 préfixes IP est refusée, avec un message qui donne le nombre reçu et le maximum, au lieu d'être restaurée. Elle n'est pas tronquée : une liste raccourcie s'afficherait plus étroite que celle partagée, et on régénérerait un token en croyant la lire correctement
- **Breaking** : dans le flux `/logs/stream`, le champ `ipPrefix` d'une entrée est désormais omis quand l'origine n'est pas établie, au lieu d'être une chaîne vide. Un client qui lit ce champ doit tolérer son absence
- La page `/logs` explique un refus d'origine (adresse hors liste, ou adresse impossible à établir) et la manière d'y remédier, au lieu d'afficher le code d'erreur brut
- Une entrée du flux `/logs/stream` porte désormais le code d'erreur de FGP quand la réponse vient du proxy : un `403` produit par FGP ne se confond plus avec un `403` de votre API cible, pour tous les refus journalisés et pas seulement le filtre IP
- Les entrées de journal sans adresse portent un champ qui dit pourquoi (en-tête de provenance sans saut déclaré, ou `X-Forwarded-For` insuffisant), et la page `/logs` affiche la correction qui correspond à la cause. Quand l'adresse du pair est indisponible, l'entrée n'a ni adresse ni cause
- Le refus d'origine sur la route proxy est journalisé quand les logs sont actifs sur le blob, pour que l'opérateur voie un blob utilisé hors de son périmètre. Le refus sur `/logs/stream` ne l'est pas
- **Breaking** : l'IP des journaux n'a plus de repli. Quand `X-Forwarded-For` est absent ou trop court avec `FGP_TRUSTED_PROXY_HOPS` supérieur à 0, ou quand un en-tête de provenance arrive avec la variable à `0`, l'entrée de journal n'a plus d'adresse au lieu d'afficher `X-Real-IP` ou l'adresse du routeur. Le journal et le filtre IP désignent désormais la même adresse pour une même requête
- **Opérateurs** : `FGP_TRUSTED_PROXY_HOPS` devient un réglage de sécurité, plus seulement de confort pour les logs. Sur un blob filtré, une instance à `0` refuse toute requête qui porte `X-Forwarded-For` ou `X-Real-IP`, car elle ne sait pas qui appelle. Derrière un routeur, déclarez le nombre de sauts (`1` sur Scalingo), sinon les blobs filtrés sont inutilisables

## 1er décembre 2026

- **Opérateurs** : nouvelle variable optionnelle `FGP_PUBLIC_URL`, l'URL publique de votre instance. Elle alimente les balises `canonical` et `og:url` des pages, qui pointaient jusqu'ici en dur sur l'ancienne instance Deno Deploy. Sans elle, ces deux balises ne sont plus émises
- **Opérateurs** : une image Docker multi-architecture (amd64 et arm64) est publiée sur `ghcr.io/lsagetlethias/fine-grained-proxy` à chaque version : un tag par version, immuable, et `latest` sur la dernière version stable

## 26 novembre 2026

- Correction : avec les logs détaillés activés et sans body filter, toute requête JSON de plus de 32 Ko était refusée en `413 payload_too_large`. Elle est désormais transmise entière, et seule l'entrée de log est marquée tronquée, comme le prévoyait la documentation

## 19 novembre 2026

- Le proxy tourne désormais sur Node. Rien ne change pour vos URLs FGP : vos blobs v2 à v5 restent valides, aucune régénération n'est nécessaire
- Aucun comportement observable ne bouge : même chiffrement, même format de blob, mêmes scopes et filtres, mêmes codes d'erreur, mêmes plafonds, même transparence du proxy
- **Opérateurs** : le runtime passe de Deno à Node 26, les dépendances s'installent avec pnpm, et la production se lance depuis un bundle unique `dist/main.js`
- **Opérateurs** : les commandes changent, une task `deno task x` devient un script `pnpm x`. La liste de référence est le champ `scripts` de `package.json`, reprise dans le README
- **Opérateurs** : Deno Deploy est abandonné, la plateforme ferme vers avril 2027. Les cibles sont Scalingo par buildpack Node et Docker, et le guide Scalingo devient le guide principal
- **Opérateurs** : Node n'a aucun équivalent de l'autorisation de lecture par variable d'environnement. L'allow-list des onze variables disparaît donc du `Procfile` et du `Dockerfile`, et une purge applicative prend sa place : au démarrage, le serveur retire de son environnement tout nom qu'il ne déclare pas lire. Une variable que vous posez sans qu'elle soit au registre du code n'est donc pas ignorée, elle est effacée

## 14 septembre 2026

- Correction : sur les instances Scalingo, toute requête proxy répondait `500 internal_error`. Deux variables d'environnement manquaient à l'autorisation de lecture du `Procfile`, et une lecture non autorisée ne rend pas une absence, elle échoue
- Une variable d'environnement optionnelle absente retombe sur son défaut sûr, y compris quand l'hébergeur en refuse la lecture : la classification des destinations reste active et `X-Forwarded-For` reste ignoré
- Correction : le testeur de scopes de l'interface annonçait « API cible injoignable » pour une panne interne de FGP. Il n'accuse plus votre API tant que la requête n'a pas réellement échoué à sortir
- Correction : les helpers Scalingo « lister les applications » et « lister les bases » ne répondent plus `upstream_unreachable` sur un incident qui n'a rien à voir avec Scalingo
- `GET /api/salt` renvoie désormais `500` quand le salt serveur est indisponible, au lieu d'un salt vide qui laissait croire que tout allait bien pendant que le proxy, lui, était déjà en panne
- Les huit routes `/api/*` déclarent désormais leur `500 internal_error` dans l'OpenAPI : le contrat publié était incomplet, pas le comportement
- La task `deno task deploy` passe de `deployctl` à `deno deploy`. `deployctl` ne pilote que Deno Deploy Classic, éteint depuis le 20 juillet 2026

## 6 septembre 2026

- **Breaking** : un appel `/api/*` sans `Content-Type: application/json` renvoie désormais `415 unsupported_media_type` au lieu de `400`. Posez l'en-tête pour corriger

## 4 septembre 2026

- **Breaking** : `POST /api/test-scope` est supprimé. L'interface testait déjà les scopes dans le navigateur, la route serveur n'avait aucun appelant
- **Breaking** : les en-têtes `Authorization` et `Cookie` de l'appelant ne sont plus transmis à la cible. Pour en envoyer un fixe, déclarez-le dans les headers multiples du blob
- **Breaking** : les regex des body filters sont désormais ancrées. Un filtre `main` n'autorise plus `not-main-at-all`, c'était un contournement de scope
- **Breaking** : les regex du blob suivent un dialecte restreint, sans groupe quantifié ni lookaround. Un blob concerné renvoie `unsupported_regex` et doit être régénéré
- **Breaking** : une regex ne teste plus que les valeurs jusqu'à 128 caractères, contre 1000 avant. Au-delà, utilisez un pattern glob
- **Breaking** : un filtre `any` sur un objet ou un tableau est refusé. La comparaison dépendait de l'ordre des clés du client, donc du hasard
- **Breaking** : un `?` dans un pattern de scope est refusé à la génération (`invalid_scope`). Il produisait un scope mort qui ne contraignait rien
- **Breaking** : les cibles non publiques sont refusées (`target_forbidden`) : boucle locale, réseaux privés, link-local, métadonnées cloud
- **Breaking** : les redirections de l'API cible ne sont plus suivies. Un 3xx vous est transmis tel quel, avec son `Location`
- **Breaking** : les corps de requête trop volumineux renvoient `payload_too_large` (413). Le streaming à travers le proxy reste sans plafond
- **Breaking** : un corps upstream décompressé par FGP gardait `Content-Encoding`/`Content-Length` d'origine, cassant les clients qui les respectent. Retirés, comme `Transfer-Encoding`
- **Breaking** : un `queryFilter` de type `any` n'accepte plus qu'une valeur texte, à toute profondeur, y compris dans un `Exclure` qui serait sinon devenu totalement permissif
- **Breaking** : un blob v5 n'est lisible que par un proxy à jour. Un proxy antérieur le refuse proprement plutôt que d'ignorer silencieusement la contrainte de query
- Nouveau : les scopes peuvent contraindre les paramètres de query (`queryFilters`), y compris ceux que votre client ajoute à votre insu, pas seulement ceux que vous écrivez
- Blob v5 : un scope qui porte des `queryFilters` porte le blob en v5. Vos blobs v2 à v4 restent valides, aucune régénération n'est nécessaire
- Un paramètre de query répété est vérifié occurrence par occurrence, plafonné à 64 par requête, ou 4 si le filtre utilise une regex : passez en glob pour lever la limite
- Le testeur de scopes de l'interface ne ment plus : il refusait des requêtes que le proxy acceptait. Une seule fonction d'autorisation, partagée avec le proxy
- Le testeur de scopes nomme le scope qui vous autorise, indique s'il contraint réellement la query, et précise quel paramètre bloque une requête refusée
- Les logs d'un blob affichent les noms des paramètres de query et le nombre d'occurrences des paramètres répétés, jamais leurs valeurs, pour diagnostiquer un refus
- Nouvelle variable `FGP_TRUSTED_PROXY_HOPS` pour lire `X-Forwarded-For` derrière un proxy de confiance. Sans elle, les logs utilisent l'adresse du pair
- Nouvelle variable `FGP_EGRESS_ALLOW_PRIVATE`, réservée au développement : l'activer en production rouvre l'accès au réseau privé de votre hébergeur
- La limitation de débit est documentée côté opérateur, dans les guides Deno Deploy et Scalingo. FGP n'en implémente pas, un limiteur en mémoire serait inopérant sur Deploy
- Les assets de l'interface portent une empreinte de contenu : plus de CSS ni de JavaScript périmé après une mise à jour
- Les sept routes `/api/*` plafonnées déclarent désormais leur `413 payload_too_large` dans l'OpenAPI : le contrat publié était incomplet, pas le comportement

## 3 septembre 2026

- Nouveau mode d'auth « Headers multiples » : envoyez plusieurs headers d'authentification vers l'API cible (par exemple `X-API-Key` et `X-Client-Id`) depuis une seule URL FGP
- Nouveau mode d'auth « Scalingo Database API » : accès à une base Scalingo sans exposer votre token de compte, FGP obtient et renouvelle le token de base
- Le mode Scalingo existant s'appelle « Scalingo API » dans l'interface. Simple changement de libellé, vos blobs existants fonctionnent sans modification
- Une base de données par blob, choisie dans la liste de votre application en un clic. Pour en ouvrir une seconde, générez un second blob
- Blob v4 : le champ `auth` accepte une configuration structurée. Vos blobs v2 et v3 restent valides, aucune régénération n'est nécessaire
- Les valeurs de headers d'authentification sont traitées comme le token : redactées par `/api/decode`, retirées des URLs de partage `?c=`, jamais réaffichées après génération
- **Breaking** : un échec d'authentification Scalingo renvoie `auth_exchange_failed` au lieu de `upstream_unreachable`. Le status reste 502
- Nouveau code d'erreur `auth_addon_failed` (502) quand FGP n'arrive pas à obtenir le token de la base de données
- Vous pouvez fournir votre propre clé client à la génération (champ `key` de `/api/generate`, 24 à 256 caractères) pour ne gérer qu'un secret en CI
- L'interface avertit que réutiliser une clé lie les blobs entre eux, et affiche une jauge de diversité des caractères pour repérer les clés dégénérées
- Nouvelle page [`/llms.txt`](/llms.txt) : description de FGP lisible par un agent LLM (scopes, modes d'auth, body filters, codes d'erreur, exemples curl)
- En-têtes de sécurité HTTP (CSP, `nosniff`, `no-referrer`, HSTS) sur les réponses FGP uniquement : celles de votre API cible restent transmises sans ajout
- L'interface FGP ne peut plus être affichée dans une iframe
- Déploiement sur Scalingo par buildpack, avec `Procfile` et guide dédié, en plus de Deno Deploy et Docker. Contribution de [revolunet](https://github.com/revolunet)
- Correction : un blob dont le nom de header d'authentification est vide ou réservé (`header:`, `header:Host`) est refusé proprement, au lieu de provoquer une erreur 500
- Correction : une configuration de scopes malformée envoyée à `/api/generate` renvoie une erreur explicite nommant le champ fautif, au lieu d'une erreur 500
- Correction : la variable `PORT` est réellement prise en compte, elle était sans effet et le serveur écoutait toujours 8000. Vérifiez le port de votre reverse proxy
- Correction : l'image Docker embarque les assets compilés. L'interface y sortait sans CSS ni JavaScript
- Dépendances mises à jour et permissions du runtime resserrées

## 22 avril 2026

- Nouvelle page [`/logs`](/logs) pour consulter en direct les requêtes d'un blob (flux live + court historique in-memory)
- Logs opt-in par blob depuis l'onglet « Logs » de la configuration, deux niveaux : requêtes (méthode, chemin, status, durée, IP tronquée) ou bodies détaillés
- Bodies détaillés chiffrés avec votre clé client avant stockage : le serveur FGP ne peut pas les lire
- Zero storage strict : aucun log n'est persisté, purge automatique après 10 minutes d'inactivité
- Feature désactivable globalement par l'admin de l'instance (variable `FGP_LOGS_ENABLED`)
- Proxy transparent : les réponses de l'API cible sont forwardées telles quelles (status, body, headers)
- Nouveau header `X-FGP-Source: proxy|upstream` pour distinguer une erreur FGP d'une erreur de l'API cible
- **Breaking** : les codes `upstream_error`, `upstream_auth_failed` et `rate_limited` disparaissent. Migrez sur `X-FGP-Source` et les réponses natives de l'API cible
- Nouveau code `upstream_unreachable` (502, fetch réseau échoué uniquement)
- Handler global `internal_error` (500) pour les exceptions non catchées
- Documentation OpenAPI durcie : les codes d'erreur sont typés par route (union `z.enum`), visible dans [Swagger UI](/api/docs), utile pour les clients qui génèrent des SDKs

## 16 avril 2026

- Blob en header `X-FGP-Blob` (dual mode URL/header)
- Section « Tester un scope » avec highlight temps réel
- Test end-to-end via `POST /api/test-proxy`
- Partage de config via `?c=` (sans token)
- Import d'URL FGP existante avec token redacté
- API encode/decode pour URLs publiques
- Champ « Nom de la configuration »
- Body filters dans l'URL de partage `?c=`
- Presets réorganisés en accordéons
- Fix pipe methods dans le scope matching
- Onglets Doc / Exemples / Changelog

## 9 avril 2026

- Body filters v3 : exact, wildcard, glob, regex, not, and
- Scopes structurés (ScopeEntry) avec filtrage JSON body
- Tailwind CSS build-time (plus de CDN)
- Type regex dans les body filters
- Preset Scalingo enrichi (permissions par app, branches)
- Logo, SEO, palette fgp-*, dark mode media
- Extraction JS → modules TypeScript (esbuild)
- Migration Zod 4

## 8 avril 2026

- Première version : proxy stateless + double clé
- Chiffrement AES-256-GCM + PBKDF2 (Web Crypto)
- 4 modes d'auth : bearer, basic, scalingo-exchange, header custom
- Scopes METHOD:PATH avec wildcard
- UI de configuration (Hono JSX)
- OpenAPI 3.0 + Swagger UI
