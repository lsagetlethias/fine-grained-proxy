# Changelog

## [1.1.0](https://github.com/lsagetlethias/fine-grained-proxy/compare/v1.0.0...v1.1.0) (2026-12-12)


### Features

* filtrage IP du blob ([d60b431](https://github.com/lsagetlethias/fine-grained-proxy/commit/d60b431ca630464db979ddd0e296859bd32208d2))


### Bug Fixes

* **proxy:** applique les body filters aux requetes DELETE ([2f35ee3](https://github.com/lsagetlethias/fine-grained-proxy/commit/2f35ee386aa1b16113cdc479ac88643fc99ab7b7))
* reinitialiser laissait les journaux ouverts a toute origine ([d0bb26c](https://github.com/lsagetlethias/fine-grained-proxy/commit/d0bb26c856fa3cf2e68f7c648e2ac112c0cf4445))
* un champ inconnu fabriquait un blob sans le filtre demande ([b77ff82](https://github.com/lsagetlethias/fine-grained-proxy/commit/b77ff822d352b2c4cec0bb804b9fba77da1239f7))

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
