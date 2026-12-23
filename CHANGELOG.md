# Changelog

## [1.3.0](https://github.com/lsagetlethias/fine-grained-proxy/compare/v1.2.1...v1.3.0) (2026-12-23)


### Features

* **auth:** mode terraform-scalingo pour le provider Terraform Scalingo ([#74](https://github.com/lsagetlethias/fine-grained-proxy/issues/74)) ([5d42da8](https://github.com/lsagetlethias/fine-grained-proxy/commit/5d42da8524db83fe603827405f2226092a120ead))
* **ui:** deux boutons ajoutent les IP de sortie Scalingo au filtre IP ([#71](https://github.com/lsagetlethias/fine-grained-proxy/issues/71)) ([da0e84b](https://github.com/lsagetlethias/fine-grained-proxy/commit/da0e84b9a90453f2a69b3cd4eb70f4a6315246cc))

## [1.2.1](https://github.com/lsagetlethias/fine-grained-proxy/compare/v1.2.0...v1.2.1) (2026-12-23)


### Bug Fixes

* **scopes:** un échappement invalide ne contourne plus le scope ([#72](https://github.com/lsagetlethias/fine-grained-proxy/issues/72)) ([c42c6d7](https://github.com/lsagetlethias/fine-grained-proxy/commit/c42c6d7097fe6bbdd2befd48f82b8df42112848e))

## [1.2.0](https://github.com/lsagetlethias/fine-grained-proxy/compare/v1.1.1...v1.2.0) (2026-12-23)


### Features

* **ui:** la version s'affiche dans le pied de page à côté du commit ([b120a99](https://github.com/lsagetlethias/fine-grained-proxy/commit/b120a99d98ad85fdfcf930241c9c215f8125b59b))

## [1.1.1](https://github.com/lsagetlethias/fine-grained-proxy/compare/v1.1.0...v1.1.1) (2026-12-23)


### Bug Fixes

* **deps:** hono 5.0.5 et node-server 2.1.13 en production ([ad5b09c](https://github.com/lsagetlethias/fine-grained-proxy/commit/ad5b09c33c28667eabc2ef07658ad02942900cde))

## [1.1.0](https://github.com/lsagetlethias/fine-grained-proxy/compare/v1.0.0...v1.1.0) (2026-12-13)


### Features

* filtrage IP du blob ([d60b431](https://github.com/lsagetlethias/fine-grained-proxy/commit/d60b431ca630464db979ddd0e296859bd32208d2))


### Bug Fixes

* **api:** borne le message qui nomme les cles inconnues ([70231f8](https://github.com/lsagetlethias/fine-grained-proxy/commit/70231f8bf97a90793b1922ec87f01f15d3b894f8))
* **api:** une faute de frappe sur un champ restrictif ne passe plus en 200 ([acf41d1](https://github.com/lsagetlethias/fine-grained-proxy/commit/acf41d13bc76f13ab2090bf8f663894016d493b4))
* deplier le panneau d'origines comptait comme une modification ([563acd8](https://github.com/lsagetlethias/fine-grained-proxy/commit/563acd85c23bac17181ee51ffc36987aa0a5f7d9))
* **docker:** l'image n'embarquait pas la politique d'execution des scripts ([d391690](https://github.com/lsagetlethias/fine-grained-proxy/commit/d391690c34da56a5590d2b4966a86613839de8b5))
* **env:** readEnvInt ne retient que des chiffres decimaux ([4e9575d](https://github.com/lsagetlethias/fine-grained-proxy/commit/4e9575dda07b6ebc18ea60f71984c192ff6da439))
* l'annonce du prefixe ecrasait l'avertissement de degradation ([8216f1f](https://github.com/lsagetlethias/fine-grained-proxy/commit/8216f1f92945ebb326ef0b809bb71199688b862e))
* l'import laissait les journaux ouverts a toute origine ([bf3c981](https://github.com/lsagetlethias/fine-grained-proxy/commit/bf3c981d772a6426aaf7d5530350e35fe9c5be7f))
* le lien de partage se reecrivait apres une restauration incomplete ([189a9d1](https://github.com/lsagetlethias/fine-grained-proxy/commit/189a9d1cc6d7b2e1bdcfd1475451febe3e3c68ce))
* les dernieres lectures silencieuses ([#56](https://github.com/lsagetlethias/fine-grained-proxy/issues/56)) ([96f1a3e](https://github.com/lsagetlethias/fine-grained-proxy/commit/96f1a3eb7d80067cdbb2f10f474c5e9167b897b6))
* les filtres de corps revenaient degrades sans le dire ([2dfa111](https://github.com/lsagetlethias/fine-grained-proxy/commit/2dfa111b91a1509c0a22757557355eac1a9771b0))
* **proxy:** applique les body filters aux requetes DELETE ([2f35ee3](https://github.com/lsagetlethias/fine-grained-proxy/commit/2f35ee386aa1b16113cdc479ac88643fc99ab7b7))
* reinitialiser laissait les journaux ouverts a toute origine ([d0bb26c](https://github.com/lsagetlethias/fine-grained-proxy/commit/d0bb26c856fa3cf2e68f7c648e2ac112c0cf4445))
* un champ inconnu fabriquait un blob sans le filtre demande ([b77ff82](https://github.com/lsagetlethias/fine-grained-proxy/commit/b77ff822d352b2c4cec0bb804b9fba77da1239f7))
* un filtre de corps incomplet partait en silence a la generation ([6c77975](https://github.com/lsagetlethias/fine-grained-proxy/commit/6c7797552ec2cf1ad7ba8f22f58b0e216e950ccc))
* un scalaire au texte vide vidait le filtre de corps a la restauration ([03bffe4](https://github.com/lsagetlethias/fine-grained-proxy/commit/03bffe483e071ec61d164ba996e90be5eeb90b9e))

## [1.0.0](https://github.com/lsagetlethias/fine-grained-proxy/releases/tag/v1.0.0) (2026-12-01)

Première version publiée. FGP place des tokens fine-grained devant n'importe quelle API HTTP, sans aucune base de données. La configuration complète voyage chiffrée dans un blob, déchiffrable uniquement avec une clé client et le salt du serveur. Les blobs v2 à v5 générés avant cette version restent valides.

### Fonctionnalités

* Proxy stateless et zero storage : token, cible, auth, scopes et TTL sont chiffrés (gzip, AES-256-GCM, PBKDF2) dans un blob passé dans l'URL ou dans l'en-tête `X-FGP-Blob`
* Scopes par méthode et chemin, filtres sur le corps JSON (exact, wildcard, glob, regex, not, and) et sur les paramètres de query (`queryFilters`)
* Six modes d'auth : bearer, basic, header custom, headers multiples, Scalingo API et Scalingo Database API
* Clé client générée par le serveur ou fournie, pour ne gérer qu'un secret en CI
* Proxy transparent : les réponses de l'API cible sont relayées sans transformation, et `X-FGP-Source` distingue une erreur FGP d'une erreur de l'API cible
* Page `/logs` : flux live par blob, opt-in, en mémoire seulement, corps détaillés chiffrés avec la clé client
* Interface de configuration avec testeur de scopes, partage de config sans token et import d'une URL existante
* OpenAPI sur `/api/openapi.json`, Swagger UI sur `/api/docs`, et `/llms.txt` pour les agents LLM

### Sécurité

* Destinations non publiques refusées (boucle locale, réseaux privés, métadonnées cloud), redirections jamais suivies
* Coûts bornés : taille du blob, décompression, corps mis en tampon, dialecte regex restreint contre le ReDoS
* En-têtes de sécurité sur les réponses FGP uniquement, jamais sur celles de l'API cible

### Opérateurs

* Runtime Node 26 et pnpm, bundle unique `dist/main.js` lancé sous le modèle de permissions de Node. Deno Deploy est abandonné
* Image Docker multi-architecture (amd64, arm64) sur `ghcr.io/lsagetlethias/fine-grained-proxy` : un tag immuable par version, `latest` sur la dernière version stable
* Déploiement Scalingo par buildpack Node
* Variable optionnelle `FGP_PUBLIC_URL` pour les balises `canonical` et `og:url`
