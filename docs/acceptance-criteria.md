# Criteres d'acceptation : Fine-Grained Proxy (FGP)

**Version** : 5.0
**Date** : 2026-09-04
**Ref specs** : `docs/specs.md` v5.0
**Ref review** : `docs/review/challenge-v4-byok-llms.md` (challenge v4), `docs/review/challenge-query-filters-v5.md` (challenge v5), `docs/review/ac-coverage-v5.md` (matrice)

**Lot v6 (filtrage IP)** : les series **AC-60 a AC-68** ont ete redigees le 2026-12-09 contre `docs/adr/0012-filtrage-ip-du-blob.md` (normatif), `docs/specs.md` §20, `docs/limits.md` §13 et `docs/design/ip-filtering-ui.md`, **plus deux decisions du lead qui l'emportent sur ces documents** : pas de route `GET /api/client-ip`, et extension du controle a `/logs/stream` avec dispense par `logs.allowAnyOrigin`. Le lot est implemente : `ipFilters` existe dans `src/` et les tests portent les noms AC-60.x a AC-68.x. Les arbitrages sont rendus, leur statut est en fin de document et le detail d'origine dans `docs/review/challenge-ip-filtering-v6.md`.

**Etat du registre** : les series AC-1 a AC-59 sont toutes redigees ici. Les series **AC-43 a AC-50** ont ete backfillees le 2026-09-04, le lot de securite (ADR-0009 et ADR-0010) ayant ete livre sans criteres ecrits. Elles sont reconstituees **depuis les ADR et `docs/specs.md` §18**, jamais depuis les tests : rediger d'apres l'implementation produit des criteres qui decrivent le code au lieu de le contraindre. Les ecarts entre ces criteres et les tests existants, dans les deux sens, sont dans `docs/review/ac-coverage-v5.md`. Les series **AC-58 et AC-59** ont ete redigees le 2026-09-14 depuis les tests `tests/testi/env-denied.test.ts`, `tests/testu/env-registry.test.ts`, `tests/testu/env-read.test.ts`, `tests/testi/egress-failure-classes.test.ts` et `tests/testi/openapi-internal-error.test.ts`, qui portaient deja les noms AC-58.x et AC-59.x sans qu'aucun critere ecrit n'existe encore ici. Contrairement a AC-43 a AC-50, elles decrivent un comportement deja verifie par un test, pas seulement l'implementation.

---

## AC-1 : Dechiffrement et authentification

### AC-1.1 Header X-FGP-Key manquant

**Given** une requete vers `/{blob}/v1/apps`
**When** le header `X-FGP-Key` est absent
**Then** le proxy renvoie `401` avec `{"error": "missing_key", "message": "X-FGP-Key header is required"}`

### AC-1.2 Cle client invalide

**Given** une requete avec un blob valide et un header `X-FGP-Key` contenant une cle incorrecte
**When** le proxy tente de dechiffrer le blob
**Then** le proxy renvoie `401` avec `{"error": "invalid_credentials", "message": "Unable to decrypt token"}`

### AC-1.3 Blob corrompu

**Given** une requete avec un blob qui n'est pas du base64url valide ou dont le contenu est tronque
**When** le proxy tente de dechiffrer
**Then** le proxy renvoie `401` avec `{"error": "invalid_credentials", "message": "Unable to decrypt token"}`

### AC-1.4 Blob trop grand

**Given** une requete dont le premier segment de path (blob) depasse 4096 caracteres
**When** le proxy analyse la requete
**Then** le proxy renvoie `414` avec `{"error": "blob_too_large", "message": "Encrypted blob exceeds maximum size"}` avant toute tentative de dechiffrement

### AC-1.5 Dechiffrement reussi

**Given** une requete avec un blob valide et la bonne cle client dans `X-FGP-Key`
**When** le proxy dechiffre le blob
**Then** le proxy obtient le BlobConfig contenant `v`, `token`, `target`, `auth`, `scopes`, `createdAt`, `ttl` et poursuit la chaine de verification

### AC-1.6 Blob v2 et v3 supportes

**Given** un blob v2 (scopes string uniquement) ou un blob v3 (scopes mixtes string + ScopeEntry)
**When** le proxy dechiffre et valide le blob
**Then** les deux formats sont acceptes et traites correctement

### AC-1.7 Blob avec limites depassees

**Given** un blob v3 avec plus de 10 ScopeEntry, ou un body filter avec plus de 8 filtres, ou un dot-path a plus de 6 segments
**When** le proxy tente de valider le blob apres dechiffrement
**Then** le proxy renvoie `401` avec `{"error": "invalid_credentials", "message": "Unable to decrypt token"}` (malformed BlobConfig)

---

## AC-2 : Verification du TTL

### AC-2.1 Token non expire

**Given** un blob dechiffre avec `createdAt: 1712534400`, `ttl: 86400` et l'heure actuelle est `1712534400 + 43200` (12h apres creation)
**When** le proxy verifie le TTL
**Then** la requete est autorisee a continuer

### AC-2.2 Token expire

**Given** un blob dechiffre avec `createdAt: 1712534400`, `ttl: 86400` et l'heure actuelle est `1712534400 + 86401` (1 seconde apres expiration)
**When** le proxy verifie le TTL
**Then** le proxy renvoie `410` avec `{"error": "token_expired", "message": "This token has expired"}`

### AC-2.3 TTL zero (pas d'expiration)

**Given** un blob dechiffre avec `ttl: 0`
**When** le proxy verifie le TTL, quelle que soit l'heure actuelle
**Then** la requete est autorisee a continuer (pas d'expiration)

### AC-2.4 Limite exacte du TTL

**Given** un blob dechiffre avec `createdAt: T`, `ttl: 86400` et l'heure actuelle est exactement `T + 86400`
**When** le proxy verifie le TTL
**Then** la requete est autorisee (l'expiration est strictement superieure : `now > createdAt + ttl`)

---

## AC-3 : Scopes string (METHOD:PATH)

### AC-3.1 Scope exact match

**Given** un blob avec `scopes: ["GET:/v1/apps/my-app"]`
**When** la requete est `GET /v1/apps/my-app`
**Then** la requete est autorisee

### AC-3.2 Scope exact mismatch

**Given** un blob avec `scopes: ["GET:/v1/apps/my-app"]`
**When** la requete est `GET /v1/apps/other-app`
**Then** le proxy renvoie `403` avec `{"error": "scope_denied", "message": "Insufficient permissions for this action"}`

### AC-3.3 Wildcard path

**Given** un blob avec `scopes: ["GET:/v1/apps/*"]`
**When** la requete est `GET /v1/apps/my-app/containers`
**Then** la requete est autorisee (le `*` matche tout sous le prefixe)

### AC-3.4 Wildcard methode

**Given** un blob avec `scopes: ["*:/v1/apps/*"]`
**When** la requete est `POST /v1/apps/my-app/scale`
**Then** la requete est autorisee (le `*` en methode matche toutes les methodes)

### AC-3.5 Multi-methodes

**Given** un blob avec `scopes: ["GET|POST:/v1/apps/*"]`
**When** la requete est `POST /v1/apps/my-app/scale`
**Then** la requete est autorisee

### AC-3.6 Multi-methodes : methode non listee

**Given** un blob avec `scopes: ["GET|POST:/v1/apps/*"]`
**When** la requete est `DELETE /v1/apps/my-app`
**Then** le proxy renvoie `403` (`scope_denied`)

### AC-3.7 Full wildcard

**Given** un blob avec `scopes: ["*:*"]`
**When** n'importe quelle requete arrive
**Then** la requete est autorisee (acces total)

### AC-3.8 Methode case-insensitive

**Given** un blob avec `scopes: ["get:/v1/apps/*"]`
**When** la requete est `GET /v1/apps/my-app`
**Then** la requete est autorisee (matching case-insensitive sur la methode)

### AC-3.9 Scope sans separateur

**Given** un blob avec `scopes: ["/v1/apps/*"]`
**When** la requete est `POST /v1/apps/my-app`
**Then** la requete est autorisee (interprete comme `*:/v1/apps/*`)

### AC-3.10 Scopes additifs

**Given** un blob avec `scopes: ["GET:/v1/apps/*", "POST:/v1/apps/my-app/scale"]`
**When** la requete est `GET /v1/apps/my-app` ou `POST /v1/apps/my-app/scale`
**Then** les deux requetes sont autorisees (union des scopes)

### AC-3.11 Deny-all par defaut

**Given** un blob avec `scopes: ["GET:/v1/apps/*"]`
**When** la requete est `POST /v1/apps/my-app/scale`
**Then** le proxy renvoie `403` (`scope_denied`)

---

## AC-4 : Scopes structures (ScopeEntry) sans body filters

### AC-4.1 ScopeEntry sans body filters : match

**Given** un blob v3 avec `scopes: [{ methods: ["GET"], pattern: "/v1/apps/*" }]`
**When** la requete est `GET /v1/apps/my-app`
**Then** la requete est autorisee (ScopeEntry sans bodyFilters = equivalent a un scope string)

### AC-4.2 ScopeEntry methode mismatch

**Given** un blob v3 avec `scopes: [{ methods: ["POST"], pattern: "/v1/apps/*" }]`
**When** la requete est `GET /v1/apps/my-app`
**Then** le proxy renvoie `403` (`scope_denied`)

### AC-4.3 ScopeEntry multi-methodes

**Given** un blob v3 avec `scopes: [{ methods: ["GET", "POST"], pattern: "/v1/apps/*" }]`
**When** la requete est `POST /v1/apps/my-app/scale`
**Then** la requete est autorisee

### AC-4.4 Mix string et ScopeEntry

**Given** un blob v3 avec `scopes: ["GET:/healthz", { methods: ["POST"], pattern: "/v1/apps/*" }]`
**When** la requete est `GET /healthz`
**Then** la requete est autorisee (le scope string matche)

---

## AC-5 : Body filters

### AC-5.1 Body filter exact match

**Given** un blob v3 avec un ScopeEntry `{ methods: ["POST"], pattern: "/deploy", bodyFilters: [{ objectPath: "branch", objectValue: [{ type: "any", value: "main" }] }] }`
**When** la requete est `POST /deploy` avec body `{ "branch": "main" }`
**Then** la requete est autorisee

### AC-5.2 Body filter exact mismatch

**Given** le meme blob que AC-5.1
**When** la requete est `POST /deploy` avec body `{ "branch": "develop" }`
**Then** le proxy renvoie `403` (`scope_denied`)

### AC-5.3 Body filter champ absent

**Given** le meme blob que AC-5.1
**When** la requete est `POST /deploy` avec body `{ "ref": "main" }`
**Then** le proxy renvoie `403` (`scope_denied`) (le champ `branch` n'existe pas dans le body)

### AC-5.4 Body filter wildcard

**Given** un ScopeEntry avec `bodyFilters: [{ objectPath: "branch", objectValue: [{ type: "wildcard" }] }]`
**When** la requete a un body avec `{ "branch": "anything" }`
**Then** la requete est autorisee (le champ existe, valeur quelconque)

### AC-5.5 Body filter stringwildcard

**Given** un ScopeEntry avec `bodyFilters: [{ objectPath: "branch", objectValue: [{ type: "stringwildcard", value: "release/*" }] }]`
**When** la requete a un body avec `{ "branch": "release/1.2.3" }`
**Then** la requete est autorisee

### AC-5.6 Body filter stringwildcard mismatch

**Given** le meme blob que AC-5.5
**When** la requete a un body avec `{ "branch": "hotfix/1.2.3" }`
**Then** le proxy renvoie `403` (`scope_denied`)

### AC-5.7 Body filter OR (valeurs multiples)

**Given** un ScopeEntry avec `objectValue: [{ type: "any", value: "main" }, { type: "any", value: "master" }]`
**When** la requete a un body avec `{ "branch": "master" }`
**Then** la requete est autorisee (OR : au moins un matche)

### AC-5.8 Body filters AND (filtres multiples)

**Given** un ScopeEntry avec deux body filters : `branch = main` ET `source = github`
**When** la requete a un body avec `{ "branch": "main", "source": "github" }`
**Then** la requete est autorisee (AND : tous matchent)

### AC-5.9 Body filters AND partial failure

**Given** le meme blob que AC-5.8
**When** la requete a un body avec `{ "branch": "main", "source": "gitlab" }`
**Then** le proxy renvoie `403` (`scope_denied`) (le filtre `source` echoue)

### AC-5.10 Body filter dot-path (nested)

**Given** un ScopeEntry avec `bodyFilters: [{ objectPath: "deployment.git_ref", objectValue: [{ type: "any", value: "main" }] }]`
**When** la requete a un body avec `{ "deployment": { "git_ref": "main" } }`
**Then** la requete est autorisee

### AC-5.11 Body filter : not (exclusion)

**Given** un ScopeEntry avec `objectValue: [{ type: "not", value: { type: "any", value: "develop" } }]`
**When** la requete a un body avec `{ "branch": "main" }`
**Then** la requete est autorisee (`main` n'est pas `develop`)

### AC-5.12 Body filter : not match

**Given** le meme blob que AC-5.11
**When** la requete a un body avec `{ "branch": "develop" }`
**Then** le proxy renvoie `403` (`scope_denied`) (`develop` est exclu)

### AC-5.13 Body filter : and (composition)

**Given** un ScopeEntry avec `objectValue: [{ type: "and", value: [{ type: "not", value: { type: "any", value: "develop" } }, { type: "stringwildcard", value: "release/*" }] }]`
**When** la requete a un body avec `{ "branch": "release/1.0" }`
**Then** la requete est autorisee (pas "develop" ET matche "release/*")

### AC-5.14 Body filter : and failure

**Given** le meme blob que AC-5.13
**When** la requete a un body avec `{ "branch": "develop" }`
**Then** le proxy renvoie `403` (`scope_denied`) (la condition `not` echoue)

### AC-5.15 Body non JSON avec body filters

**Given** un blob avec des body filters et la requete a un content-type non JSON
**When** le proxy analyse la requete
**Then** le proxy renvoie `403` avec `{"error": "scope_denied", "message": "Body filters require application/json content type"}`

### AC-5.16 Body JSON invalide avec body filters

**Given** un blob avec des body filters et la requete a un content-type JSON mais un body non parsable
**When** le proxy analyse le body
**Then** le proxy renvoie `400` avec `{"error": "invalid_body", "message": "Request body is not valid JSON"}`

### AC-5.17 Body filter regex match

**Given** un ScopeEntry avec `bodyFilters: [{ objectPath: "branch", objectValue: [{ type: "regex", value: "^release/\\d+\\.\\d+" }] }]`
**When** la requete est `POST /deploy` avec body `{ "branch": "release/1.2.3" }`
**Then** la requete est autorisee

### AC-5.18 Body filter regex mismatch

**Given** le meme blob que AC-5.17
**When** la requete est `POST /deploy` avec body `{ "branch": "hotfix/1.2.3" }`
**Then** le proxy renvoie `403` (`scope_denied`)

### AC-5.19 Body filter regex invalide dans le blob

**Given** un blob v3 avec `{ type: "regex", value: "[invalid" }` (regex non compilable)
**When** le proxy valide le blob apres dechiffrement
**Then** le blob est rejete (regex invalide = malformed BlobConfig)

### AC-5.20 Requete GET avec ScopeEntry + body filters

**Given** un blob v3 avec un ScopeEntry `POST:/deploy` avec body filters
**When** la requete est `GET /deploy`
**Then** le ScopeEntry ne matche pas (methode mismatch). Si un autre scope autorise GET, la requete passe.

### AC-5.21 ScopeEntry avec body filters : body absent

**Given** un ScopeEntry avec body filters et une requete POST sans body
**When** le proxy evalue les body filters
**Then** le proxy renvoie `403` (`scope_denied`) (body undefined)

---

## AC-6 : Limites body filters

### AC-6.1 Profondeur and/not depassee

**Given** un blob v3 avec un ObjectValue imbrique a 5 niveaux de `and`/`not`
**When** le proxy valide le blob
**Then** le blob est rejete (profondeur max 4)

### AC-6.2 Trop de body filters par scope

**Given** un blob v3 avec un ScopeEntry contenant 9 body filters
**When** le proxy valide le blob
**Then** le blob est rejete (max 8 body filters par scope)

### AC-6.3 Trop de valeurs OR

**Given** un blob v3 avec un body filter contenant 17 valeurs dans objectValue
**When** le proxy valide le blob
**Then** le blob est rejete (max 16 valeurs OR par filtre)

### AC-6.4 Trop de ScopeEntry

**Given** un blob v3 avec 11 ScopeEntry structures
**When** le proxy valide le blob
**Then** le blob est rejete (max 10 ScopeEntry)

### AC-6.5 Dot-path trop profond

**Given** un blob v3 avec un body filter dont le dot-path est `a.b.c.d.e.f.g` (7 segments)
**When** le proxy valide le blob
**Then** le blob est rejete (max 6 segments)

### AC-6.6 not(wildcard) interdit

**Given** un blob v3 avec `{ type: "not", value: { type: "wildcard" } }`
**When** le proxy valide le blob
**Then** le blob est rejete

### AC-6.7 not(not(...)) interdit

**Given** un blob v3 avec `{ type: "not", value: { type: "not", value: ... } }`
**When** le proxy valide le blob
**Then** le blob est rejete

### AC-6.8 and vide interdit

**Given** un blob v3 avec `{ type: "and", value: [] }`
**When** le proxy valide le blob
**Then** le blob est rejete

### AC-6.9 and a un seul element interdit

**Given** un blob v3 avec `{ type: "and", value: [{ type: "any", value: "x" }] }`
**When** le proxy valide le blob
**Then** le blob est rejete

---

## AC-7 : Modes d'authentification

### AC-7.1 Mode bearer

**Given** un blob avec `auth: "bearer"` et `token: "my-secret-token"`
**When** le proxy forward vers l'API cible
**Then** le header `Authorization: Bearer my-secret-token` est envoye

### AC-7.2 Mode basic

**Given** un blob avec `auth: "basic"` et `token: "my-secret-token"`
**When** le proxy forward vers l'API cible
**Then** le header `Authorization: Basic {base64(":my-secret-token")}` est envoye

### AC-7.3 Mode scalingo-exchange

**Given** un blob avec `auth: "scalingo-exchange"` et `token: "tk-us-xxxx"`, et pas de bearer en cache
**When** le proxy forward vers l'API cible
**Then** le proxy fait l'exchange (tk-us-... → bearer via SCALINGO_AUTH_URL), met le bearer en cache, et forward avec `Authorization: Bearer {bearer}`

### AC-7.4 Mode header custom

**Given** un blob avec `auth: "header:X-API-Key"` et `token: "my-api-key"`
**When** le proxy forward vers l'API cible
**Then** le header `X-API-Key: my-api-key` est envoye

### AC-7.5 Mode d'auth invalide

**Given** un blob avec `auth: "oauth2"` (non supporte)
**When** le proxy analyse la config
**Then** le proxy renvoie `400` avec `{"error": "invalid_auth_mode", "message": "Unsupported auth mode: oauth2"}`

---

## AC-8 : Bearer cache (scalingo-exchange)

### AC-8.1 Bearer cache hit

**Given** une requete valide avec auth=scalingo-exchange, et un bearer en cache pour le meme token (cache non expire)
**When** le proxy forward
**Then** le proxy utilise le bearer en cache sans refaire l'exchange

### AC-8.2 Bearer cache TTL

**Given** un bearer mis en cache il y a 56 minutes (TTL cache = 55 min)
**When** une requete arrive avec le meme token Scalingo
**Then** le proxy considere le cache expire, fait un nouvel exchange, et met a jour le cache

### AC-8.3 Singleflight : un seul exchange par token

**Given** 3 requetes simultanees avec le meme token Scalingo et le bearer en cache expire
**When** les 3 requetes tentent un exchange
**Then** un seul exchange HTTP est execute. Les 2 autres requetes attendent le resultat de la Promise partagee.

### AC-8.4 Singleflight : echec propage

**Given** 3 requetes simultanees, exchange en cours via singleflight
**When** l'exchange echoue (API auth down)
**Then** les 3 requetes recoivent l'erreur `502` (`upstream_error`)

---

## AC-9 : Forward et headers

### AC-9.1 Header X-FGP-Key non forwarde

**Given** une requete valide avec `X-FGP-Key: secret`
**When** le proxy forward vers l'API cible
**Then** le header `X-FGP-Key` n'est pas present dans la requete envoyee a la cible

### AC-9.2 Header Host supprime

**Given** une requete vers `fgp.example.com`
**When** le proxy forward vers l'API cible
**Then** le header `Host` est supprime (le runtime resout le bon host a partir de target)

### AC-9.3 Query string preservee

**Given** une requete `GET /{blob}/v1/apps?page=2&per_page=10`
**When** le proxy forward vers l'API cible
**Then** l'URL cible inclut `?page=2&per_page=10`

### AC-9.4 Propagation des headers de reponse

**Given** l'API cible repond avec des headers `Content-Type`, `X-Request-Id`
**When** le proxy construit la reponse
**Then** tous ces headers sont propages au client

### AC-9.5 Filtrage de Set-Cookie

**Given** l'API cible repond avec un header `Set-Cookie`
**When** le proxy construit la reponse
**Then** le header `Set-Cookie` est supprime de la reponse

### AC-9.6 Reponse non-JSON

**Given** l'API cible repond avec `Content-Type: text/html` et un body HTML
**When** le proxy construit la reponse
**Then** le proxy propage le body HTML et le `Content-Type: text/html` tels quels

---

## AC-10 : Gestion des erreurs upstream (OBSOLETE, remplace par AC-17)

> Cette section decrit l'ancien modele gateway (transformation des erreurs upstream). Elle est **remplacee par AC-17** (proxy transparent). Conservee ici pour historique uniquement. Les tests correspondants doivent etre reecrits selon AC-17.

### AC-10.1 ~~Token rejete par la cible~~ (obsolete, voir AC-17.2)

### AC-10.2 ~~API cible indisponible~~ (obsolete, voir AC-17.7/17.9 (forward) et AC-17.29 (fetch throw))

### AC-10.3 ~~Rate limit upstream (429)~~ (obsolete, voir AC-17.5)

### AC-10.4 ~~Rate limit sans Retry-After~~ (obsolete, voir AC-17.6)

---

## AC-11 : Ordre de verification

### AC-11.1 Verification sequentielle

**Given** une requete avec un blob > 4KB, un header manquant, un TTL expire et un scope invalide
**When** le proxy traite la requete
**Then** le proxy renvoie `414` (premiere erreur dans l'ordre) et ne tente pas les verifications suivantes

### AC-11.2 TTL verifie avant les scopes

**Given** une requete valide (blob ok, cle ok) mais avec un TTL expire et un scope invalide
**When** le proxy traite la requete
**Then** le proxy renvoie `410` (TTL) et pas `403` (scope)

### AC-11.3 Auth mode verifie apres TTL

**Given** une requete avec un blob dechifffre contenant un auth mode invalide et un TTL expire
**When** le proxy traite la requete
**Then** le proxy renvoie `410` (TTL en premier dans l'ordre)

---

## AC-12 : Endpoints internes

### AC-12.1 Health check

**Given** une requete `GET /healthz`
**When** le serveur est en fonctionnement
**Then** le serveur repond `200` avec `{"status": "ok"}`

### AC-12.2 Salt public

**Given** une requete `GET /api/salt`
**When** la variable d'environnement `FGP_SALT` est configuree
**Then** le serveur repond `200` avec `{"salt": "<valeur_du_salt>"}`

### AC-12.3 UI de configuration

**Given** une requete `GET /`
**When** le serveur est en fonctionnement
**Then** le serveur repond `200` avec une page HTML contenant le formulaire de generation

### AC-12.4 OpenAPI spec

**Given** une requete `GET /api/openapi.json`
**When** le serveur est en fonctionnement
**Then** le serveur repond `200` avec la spec OpenAPI 3.0 au format JSON

### AC-12.5 Swagger UI

**Given** une requete `GET /api/docs`
**When** le serveur est en fonctionnement
**Then** le serveur repond `200` avec l'interface Swagger UI

### AC-12.6 API 404

**Given** une requete vers `/api/unknown`
**When** le serveur traite la requete
**Then** le serveur repond `404` avec `{"error": "not_found", "message": "Endpoint not found"}`

---

## AC-13 : Generation d'URL (POST /api/generate)

### AC-13.1 Generation reussie

**Given** un POST `/api/generate` avec `{ token, target, auth, scopes, ttl }` valides
**When** le serveur genere l'URL
**Then** le serveur repond `200` avec `{ url, key }` ou `url` contient le blob chiffre et `key` est une cle client UUID

### AC-13.2 Body invalide

**Given** un POST `/api/generate` avec des champs manquants ou invalides
**When** le serveur valide le body
**Then** le serveur repond `400` avec `{"error": "invalid_body", "message": "Missing or invalid fields"}`

### AC-13.3 Blob trop grand a la generation

**Given** un POST `/api/generate` dont le blob genere depasse 4096 caracteres
**When** le serveur verifie la taille
**Then** le serveur repond `400` avec `{"error": "blob_too_large", "message": "Generated blob exceeds 4KB limit. Reduce scopes."}`

### AC-13.4 Limites body filters a la generation

**Given** un POST `/api/generate` avec plus de 10 ScopeEntry, ou un body filter avec 17 valeurs OR
**When** le serveur valide les limites
**Then** le serveur repond `400` avec `{"error": "scope_limit_exceeded", "message": "..."}` (message descriptif)

### AC-13.5 Version automatique

**Given** un POST `/api/generate` avec uniquement des scopes string
**When** le serveur genere le blob
**Then** le blob contient `v: 2`

**Given** un POST `/api/generate` avec au moins un ScopeEntry
**When** le serveur genere le blob
**Then** le blob contient `v: 3`

### AC-13.6 Combinaisons interdites a la generation

**Given** un POST `/api/generate` avec un body filter contenant `not(wildcard)` ou `not(not(...))` ou `and([])` ou `and` a 1 element
**When** le serveur valide les limites
**Then** le serveur repond `400` avec un message descriptif

---

## AC-14 : Chiffrement / dechiffrement du blob

### AC-14.1 Round-trip chiffrement

**Given** un JSON blob valide, une cle client et un salt serveur
**When** le blob est chiffre (gzip + PBKDF2 + AES-256-GCM) puis dechiffre avec les memes parametres
**Then** le JSON obtenu est identique a l'original

### AC-14.2 Cle differente = echec

**Given** un blob chiffre avec la cle client A
**When** on tente de dechiffrer avec la cle client B
**Then** le dechiffrement echoue

### AC-14.3 Salt different = echec

**Given** un blob chiffre avec le salt S1
**When** on tente de dechiffrer avec le salt S2
**Then** le dechiffrement echoue

### AC-14.4 IV unique

**Given** deux chiffrements du meme blob avec les memes cle et salt
**When** on compare les deux blobs chiffres
**Then** les blobs sont differents (IV aleatoire a chaque chiffrement)

---

## AC-15 : Securite transversale

### AC-15.1 Token jamais expose

**Given** une requete proxy valide
**When** le proxy construit la reponse (succes ou erreur)
**Then** le token de l'API cible n'apparait jamais dans le body, les headers, ni les logs stdout

### AC-15.2 Cle client jamais forwardee

**Given** une requete avec `X-FGP-Key`
**When** le proxy forward vers l'API cible
**Then** le header `X-FGP-Key` n'est pas transmis

### AC-15.3 Messages d'erreur generiques

**Given** une erreur FGP (400, 401, 403, 410)
**When** le proxy construit la reponse d'erreur
**Then** le message ne contient aucun detail sur la configuration interne (pas de scopes configures, pas de TTL restant, pas de target)

---

## AC-16 : UI de configuration

### AC-16.1 Layout split

**Given** l'utilisateur accede a `/` sur un ecran large
**When** la page est rendue
**Then** le formulaire occupe 3/5 de la largeur a gauche, le guide d'utilisation 2/5 a droite

### AC-16.2 Presets

**Given** l'utilisateur clique sur le preset "Scalingo"
**When** le formulaire est pre-rempli
**Then** la cible est `https://api.osc-fr1.scalingo.com`, l'auth est `scalingo-exchange`

### AC-16.3 Chargement des apps Scalingo

**Given** l'utilisateur a saisi un token Scalingo valide et l'auth est `scalingo-exchange`
**When** l'utilisateur clique "Charger les apps"
**Then** le serveur FGP fait l'exchange + listing via `/api/list-apps` et affiche la liste

### AC-16.4 Body filters UI

**Given** l'utilisateur a defini un scope POST ou PUT
**When** le panel body filters est visible
**Then** l'utilisateur peut ajouter des body filters avec dot-path, type (exact, wildcard, glob, not, and) et valeurs

### AC-16.5 Dark mode

**Given** l'OS de l'utilisateur est en dark mode
**When** la page est rendue
**Then** l'UI utilise le theme sombre (dark mode via media query)

### AC-16.6 Warning TTL zero

**Given** l'utilisateur selectionne "Pas d'expiration"
**When** l'option est selectionnee
**Then** un warning explicite est affiche

### AC-16.7 Refus si blob trop grand

**Given** le blob genere depasse 4096 caracteres
**When** le serveur repond a la generation
**Then** l'UI affiche un message d'erreur

---

## AC-17 : Proxy transparent et provenance des erreurs

> **Contexte** : FGP est un proxy, pas une gateway. Toute reponse qui provient reellement de l'upstream est forwardee telle quelle (status, headers, body). Seules les erreurs que FGP genere lui-meme (avant ou apres le forward) portent une shape `{error, message}`. La provenance est explicite via le header `X-FGP-Source`.
>
> **Convention `X-FGP-Source`** :
> - `proxy` : la reponse est generee par FGP (erreur FGP ou 502 fetch throw ou 500 onError).
> - `upstream` : la reponse provient de l'API cible (status et body forwardes sans transformation). Trois en-tetes au plus sont retires : `Set-Cookie` et `Transfer-Encoding` toujours, `Content-Encoding` et son `Content-Length` uniquement quand le runtime a deja decode le corps avant que FGP ne le recoive.
>
> **Liste exhaustive des erreurs FGP (shape `{error, message}` + `X-FGP-Source: proxy`)** : `missing_key` (401), `blob_too_large` (414), `invalid_credentials` (401), `token_expired` (410), `invalid_auth_mode` (400), `invalid_body` (400), `scope_denied` (403), `upstream_unreachable` (502), `invalid_request` (400), `internal_error` (500 via `app.onError`).

### AC-17.1 Forward transparent : status 2xx

**Given** une requete valide (blob ok, scopes ok) et l'API cible repond `200` avec un body JSON
**When** le proxy construit la reponse
**Then** le proxy renvoie `200` avec le body JSON de l'upstream tel quel, le header `X-FGP-Source: upstream`, et sans transformation

### AC-17.2 Forward transparent : upstream 401

**Given** une requete valide (blob ok, scopes ok)
**When** l'API cible renvoie `401` avec un body `{"error": "invalid_token"}` et un `Content-Type: application/json`
**Then** le proxy renvoie `401` (status original), le body `{"error": "invalid_token"}` exact, le `Content-Type: application/json` et le header `X-FGP-Source: upstream`

### AC-17.3 Forward transparent : upstream 403

**Given** une requete valide
**When** l'API cible renvoie `403` avec un body et des headers custom
**Then** le proxy renvoie `403`, body et headers forwardes tels quels, header `X-FGP-Source: upstream`

### AC-17.4 Forward transparent : upstream 404

**Given** une requete valide
**When** l'API cible renvoie `404`
**Then** le proxy renvoie `404`, body et headers forwardes tels quels, header `X-FGP-Source: upstream`

### AC-17.5 Forward transparent : upstream 429 avec Retry-After

**Given** une requete valide
**When** l'API cible renvoie `429` avec header `Retry-After: 30` et un body arbitraire
**Then** le proxy renvoie `429`, body upstream preserve, header `Retry-After: 30` preserve, header `X-FGP-Source: upstream`

### AC-17.6 Forward transparent : upstream 429 sans Retry-After

**Given** une requete valide
**When** l'API cible renvoie `429` sans header `Retry-After`
**Then** le proxy renvoie `429`, body upstream preserve, pas de header `Retry-After` ajoute, header `X-FGP-Source: upstream`

### AC-17.7 Forward transparent : upstream 500

**Given** une requete valide (blob ok, scopes ok, fetch a reussi)
**When** l'API cible renvoie `500` avec un body
**Then** le proxy renvoie `500`, body upstream preserve, header `X-FGP-Source: upstream` (pas de reecriture en `502 upstream_error`)

### AC-17.8 Forward transparent : upstream 502

**Given** une requete valide
**When** l'API cible renvoie `502`
**Then** le proxy renvoie `502` (status original de l'upstream), body upstream preserve, header `X-FGP-Source: upstream`

### AC-17.9 Forward transparent : upstream 503

**Given** une requete valide
**When** l'API cible renvoie `503`
**Then** le proxy renvoie `503`, body upstream preserve, header `X-FGP-Source: upstream`

### AC-17.10 Forward transparent : upstream 504

**Given** une requete valide
**When** l'API cible renvoie `504`
**Then** le proxy renvoie `504`, body upstream preserve, header `X-FGP-Source: upstream`

### AC-17.11 Forward transparent : status atypique

**Given** une requete valide
**When** l'API cible renvoie un status atypique (`418`, `507`, `451`, `226`)
**Then** le proxy renvoie le status original, body upstream preserve, header `X-FGP-Source: upstream`

### AC-17.12 Body upstream preserve exactement

**Given** une requete valide
**When** l'API cible renvoie un body arbitraire (JSON, bytes, multi-ligne, vide)
**Then** le body recu par le client est byte-identique a celui emis par l'upstream

### AC-17.13 Body upstream vide preserve

**Given** une requete valide
**When** l'API cible renvoie un status `500` (ou autre) avec un body vide
**Then** le proxy renvoie le status original avec un body vide (pas de JSON `{error, message}` injecte), header `X-FGP-Source: upstream`

### AC-17.14 Content-Type upstream preserve : text/html

**Given** une requete valide
**When** l'API cible renvoie `Content-Type: text/html` avec un body HTML
**Then** le proxy propage `Content-Type: text/html` tel quel et le body HTML sans forcer du JSON

### AC-17.15 Content-Type upstream preserve : application/xml

**Given** une requete valide
**When** l'API cible renvoie `Content-Type: application/xml` avec un body XML
**Then** le proxy propage le `Content-Type: application/xml` tel quel et le body XML

### AC-17.16 Content-Type upstream preserve : application/octet-stream

**Given** une requete valide
**When** l'API cible renvoie `Content-Type: application/octet-stream` avec un body binaire
**Then** le proxy propage `Content-Type: application/octet-stream` et les bytes sans corruption

### AC-17.17 Redirects upstream : non suivi

**Given** une requete valide
**When** l'API cible renvoie `302` avec `Location: /new-path`
**Then** le proxy renvoie `302`, header `Location` preserve, header `X-FGP-Source: upstream` (le proxy ne suit pas la redirection cote serveur, c'est au client de la suivre)

### AC-17.18 Set-Cookie upstream strippe : header unique

**Given** une requete valide
**When** l'API cible renvoie un header `Set-Cookie: session=abc`
**Then** le `Set-Cookie` est absent de la reponse FGP, les autres headers sont preserves, `X-FGP-Source: upstream` est present

### AC-17.19 Set-Cookie upstream strippe : headers multiples

**Given** une requete valide
**When** l'API cible renvoie plusieurs headers `Set-Cookie` (session, csrf, preferences)
**Then** aucun `Set-Cookie` n'est present dans la reponse FGP (tous strippes)

### AC-17.20 X-FGP-Source overwrite si present dans l'upstream

**Given** une requete valide
**When** l'API cible renvoie un header `X-FGP-Source: attacker-value` dans sa reponse
**Then** la reponse FGP contient `X-FGP-Source: upstream` (la valeur de l'upstream est ecrasee sans etat d'ame)

### AC-17.21 Header X-FGP-Source: proxy, missing_key

**Given** une requete sans `X-FGP-Key`
**When** le proxy repond `401 missing_key`
**Then** la reponse contient `X-FGP-Source: proxy` et la shape `{"error": "missing_key", "message": "..."}`

### AC-17.22 Header X-FGP-Source: proxy, blob_too_large

**Given** une requete avec un blob > 4096 chars
**When** le proxy repond `414 blob_too_large`
**Then** la reponse contient `X-FGP-Source: proxy` et la shape `{"error": "blob_too_large", ...}`

### AC-17.23 Header X-FGP-Source: proxy, invalid_credentials

**Given** une requete avec une cle client invalide ou blob corrompu
**When** le proxy repond `401 invalid_credentials`
**Then** la reponse contient `X-FGP-Source: proxy`

### AC-17.24 Header X-FGP-Source: proxy, token_expired

**Given** une requete avec un blob dont le TTL est expire
**When** le proxy repond `410 token_expired`
**Then** la reponse contient `X-FGP-Source: proxy`

### AC-17.25 Header X-FGP-Source: proxy, invalid_auth_mode

**Given** une requete avec un blob contenant un mode d'auth non supporte
**When** le proxy repond `400 invalid_auth_mode`
**Then** la reponse contient `X-FGP-Source: proxy`

### AC-17.26 Header X-FGP-Source: proxy, invalid_body

**Given** une requete POST avec body filters actifs et body JSON malforme
**When** le proxy repond `400 invalid_body`
**Then** la reponse contient `X-FGP-Source: proxy`

### AC-17.27 Header X-FGP-Source: proxy, scope_denied

**Given** une requete dont la methode ou le path ne matche aucun scope autorise
**When** le proxy repond `403 scope_denied`
**Then** la reponse contient `X-FGP-Source: proxy`

### AC-17.28 Header X-FGP-Source: proxy, invalid_request

**Given** une requete `/{blob}` sans path de proxy (segments.length < 2)
**When** le proxy repond `400 invalid_request`
**Then** la reponse contient `X-FGP-Source: proxy`

### AC-17.29 Fetch throw → 502 upstream_unreachable

**Given** une requete valide
**When** `fetch` throw (connexion refusee, DNS fail, timeout, network error)
**Then** le proxy renvoie `502` avec `{"error": "upstream_unreachable", "message": "Unable to reach target API"}` et header `X-FGP-Source: proxy`

### AC-17.30 Fetch throw : tous les modes reseau

**Given** une requete valide
**When** `fetch` rejette avec (a) connexion refusee, (b) DNS fail, (c) timeout, (d) TLS error
**Then** dans les 4 cas, le proxy repond `502 upstream_unreachable` + `X-FGP-Source: proxy`

### AC-17.31 Exception non catchee → 500 internal_error (app.onError)

**Given** une requete vers une route FGP et un code middleware qui throw (ex: `FGP_SALT` absent → `getServerSalt` throw)
**When** l'exception remonte sans etre catchee
**Then** `app.onError` renvoie `500` avec `{"error": "internal_error", "message": "Internal server error"}` et header `X-FGP-Source: proxy`

### AC-17.32 Exception non catchee : pas de leak

**Given** une exception non catchee avec un message sensible (ex: `"FGP_SALT missing"`, stack trace)
**When** `app.onError` construit la reponse
**Then** le message renvoye au client est generique (`"Internal server error"`), le message d'origine et la stack ne fuitent pas dans le body ni dans les headers

### AC-17.33 Harmonisation endpoint `/api/list-apps` : upstream non-ok

**Given** un POST `/api/list-apps` avec token valide, exchange ok
**When** l'API Scalingo `/v1/apps` renvoie un status non-2xx (ex: `500`, `403`)
**Then** la reponse FGP est `502` avec `{"error": "upstream_list_apps_failed", "message": "Scalingo returned {status}"}` et `X-FGP-Source: proxy` (l'endpoint n'est pas un proxy transparent : c'est un helper FGP avec shape dediee, le status upstream est seulement reporte dans le message pour le debug)

### AC-17.34 Harmonisation endpoint `/api/list-apps` : fetch throw

**Given** un POST `/api/list-apps` avec token valide, exchange ok
**When** le fetch vers `/v1/apps` throw (connexion refusee, timeout, etc.)
**Then** la reponse FGP est `502` avec `{"error": "upstream_unreachable", "message": "..."}` et `X-FGP-Source: proxy`

### AC-17.35 Harmonisation endpoint `/api/list-apps` : exchange failed

**Given** un POST `/api/list-apps` avec token Scalingo invalide
**When** l'exchange `exchangeToken` throw
**Then** la reponse FGP est `401` avec `{"error": "token_exchange_failed", "message": "..."}` et `X-FGP-Source: proxy` (erreur FGP, pas un forward upstream puisque c'est une etape interne)

---

## AC-18 : Feature `/logs` (stream logs par blob, opt-in)

> **Ref specs** : `docs/specs.md` §14. **Ref ADR** : `docs/adr/0007-logs-stream-in-memory-opt-in.md`.
>
> **Convention** : toutes les reponses d'erreur des routes `/logs*` suivent la shape FGP `{error, message}` avec `X-FGP-Source: proxy` (cf. AC-17).

### AC-18.1 Kill switch off : route `/logs` renvoie 404

**Given** la variable d'environnement `FGP_LOGS_ENABLED` est absente ou egale a `0`
**When** un client fait `GET /logs`
**Then** le serveur repond `404` avec `{"error": "not_found", "message": "Endpoint not found"}` et header `X-FGP-Source: proxy`

### AC-18.2 Kill switch off : route `/logs/stream` renvoie 404

**Given** `FGP_LOGS_ENABLED` absente ou `0`
**When** un client fait `GET /logs/stream` avec des headers `X-FGP-Blob` et `X-FGP-Key` valides
**Then** le serveur repond `404` sans tenter le dechiffrement du blob, header `X-FGP-Source: proxy`

### AC-18.3 Kill switch off : aucune capture ni allocation buffer

**Given** `FGP_LOGS_ENABLED` absente ou `0` et un blob avec `logs.enabled: true`
**When** une requete proxy passe par FGP
**Then** aucune entry network ni detailed n'est capturee, aucun ring buffer n'est cree pour ce blob (verifiable via inspection de la Map interne)

### AC-18.4 Kill switch on + blob sans champ `logs` : pas de capture

**Given** `FGP_LOGS_ENABLED=1` et un blob v2 ou v3 sans champ `logs`
**When** une requete proxy passe par FGP
**Then** aucune entry n'est capturee, aucun buffer n'est alloue pour ce blob

### AC-18.5 Kill switch on + `logs.enabled: true`, capture network

**Given** `FGP_LOGS_ENABLED=1` et un blob avec `logs: { enabled: true, detailed: false }`
**When** une requete proxy `GET /v1/apps/my-app` passe par FGP
**Then** une entry network est ajoutee au ring buffer du `blobId` correspondant

### AC-18.6 `detailed: true` sans `enabled: true`, traite comme logs off

**Given** `FGP_LOGS_ENABLED=1` et un blob avec `logs: { enabled: false, detailed: true }`
**When** une requete proxy POST JSON passe par FGP
**Then** aucune entry (ni network ni detailed) n'est capturee (defensive : `detailed` requiert `enabled: true`)

### AC-18.7 Blob v3 existant sans `logs` : pas de regression proxy

**Given** un blob v3 existant genere avant la feature, sans champ `logs`
**When** une requete proxy passe par FGP (scopes ok)
**Then** la requete est forwardee normalement, la reponse upstream est renvoyee telle quelle, et aucune capture n'a lieu

### AC-18.8 Blob v2 sans `logs` : pas de regression proxy

**Given** un blob v2 genere avant la feature
**When** une requete proxy passe par FGP
**Then** meme comportement qu'AC-18.7 : forward transparent, aucune capture

---

## AC-19 : Capture network

### AC-19.1 Schema strict network entry (amende au lot v6)

**Given** `FGP_LOGS_ENABLED=1` et `logs.enabled: true`
**When** une requete proxy est capturee
**Then** l'entry network publiee porte les six champs **obligatoires** `{type: "network", ts, method, path, status, durationMs}`, et aucun champ en dehors de cette liste et de la liste fermee des champs **optionnels** : `ipPrefix`, `originReason`, `proxyError`, `queryParamNames`, `queryParamRepeats`, `queryParamNamesTruncated`.

**Pourquoi l'amendement.** L'enonce d'origine disait « exactement les champs {...} dont `ipPrefix`, et aucun autre ». Il etait vrai a sa redaction et ne l'est plus : `queryParamNames` l'a contredit en v5, et le lot v6 y ajoute trois changements, `ipPrefix` devenu optionnel plus `originReason` et `proxyError`. Un enonce qui ferme la liste des champs presents sur un cas particulier ne decrit pas un schema, il decrit une fixture. La forme amendee ferme ce qui doit l'etre, la liste des champs **possibles**, et laisse varier ce qui depend de la requete.

**Ce que le test d'origine ne couvre pas**, et c'en est la demonstration : il enumere les cles d'une entree dont tous les champs optionnels sont absents, donc il est reste vert pendant que trois champs entraient dans le schema. Le verrou de la liste fermee est AC-61.11

### AC-19.2 Target upstream absent des entries network

**Given** un blob avec `target: "https://api.upstream.internal"` et `logs.enabled: true`
**When** une requete est capturee
**Then** ni le `target`, ni aucun fragment de l'URL upstream, n'apparaissent dans l'entry network (ni en clair, ni en header, ni dans un champ supplementaire)

### AC-19.3 Headers de la requete absents de l'entry network

**Given** une requete proxy avec headers `Authorization`, `Cookie`, `X-API-Key-Client`
**When** l'entry network est construite
**Then** aucun de ces headers ni leurs valeurs n'apparaissent dans l'entry

### AC-19.4 IP client IPv4 tronquee /24

**Given** une requete cliente depuis `203.0.113.42`
**When** l'entry network est emise
**Then** `ipPrefix` vaut `"203.0.113.0/24"` (dernier octet zerote, suffixe `/24`)

### AC-19.5 IP client IPv6 tronquee /48

**Given** une requete cliente depuis `2001:db8:abcd:1234::1`
**When** l'entry network est emise
**Then** `ipPrefix` vaut `"2001:db8:abcd::/48"` (seuls les 3 premiers groupes preserves, suffixe `/48`)

### AC-19.6 Path normalise : mode URL

**Given** une requete `GET /{blob}/v1/apps/my-app?page=2` (mode blob URL)
**When** l'entry network est capturee
**Then** `path` vaut `/v1/apps/my-app` (segment blob retire, query string retiree de `path`)

### AC-19.7 Path normalise : mode header

**Given** une requete `GET /v1/apps/my-app` avec header `X-FGP-Blob`
**When** l'entry network est capturee
**Then** `path` vaut `/v1/apps/my-app`

### AC-19.8 Status reflete la reponse effective au client

**Given** un forward upstream qui renvoie `401` (AC-17.2)
**When** l'entry network est emise
**Then** `status: 401`, identique au status renvoye au client par FGP

### AC-19.9 Status FGP capture

**Given** une requete rejetee par FGP avec `403 scope_denied`
**When** l'entry network est emise
**Then** `status: 403` (status FGP, pas upstream)

### AC-19.10 `durationMs` >= 0

**Given** une requete proxy quelconque
**When** l'entry network est emise
**Then** `durationMs` est un entier >= 0 representant la duree totale de traitement (entree request → envoi response)

### AC-19.11 Token upstream jamais dans l'entry

**Given** un blob avec `auth: "bearer"`, `token: "secret-upstream-xyz"` et capture activee
**When** la requete est forwardee et l'entry network publiee
**Then** la chaine `"secret-upstream-xyz"` n'apparait nulle part dans l'entry (aucun champ, ni metadata interne)

### AC-19.12 Cle client jamais dans l'entry

**Given** une requete avec `X-FGP-Key: client-key-abc`
**When** l'entry network est emise
**Then** la chaine `"client-key-abc"` n'apparait nulle part dans l'entry

---

## AC-20 : Capture detailed

### AC-20.1 POST JSON avec `detailed: true`, entry emise

**Given** `FGP_LOGS_ENABLED=1`, `logs: { enabled: true, detailed: true }`
**When** une requete `POST /deploy` avec `Content-Type: application/json` et body `{"branch":"main"}`
**Then** une entry detailed est ajoutee au ring buffer detailed en plus de l'entry network

### AC-20.2 PUT JSON : entry emise

**Given** meme config qu'AC-20.1
**When** une requete `PUT /v1/apps/my-app/env` avec body JSON
**Then** une entry detailed est emise

### AC-20.3 PATCH JSON : entry emise

**Given** meme config qu'AC-20.1
**When** une requete `PATCH /v1/apps/my-app` avec body JSON
**Then** une entry detailed est emise

### AC-20.4 GET : jamais de detailed

**Given** meme config qu'AC-20.1
**When** une requete `GET /v1/apps/my-app` arrive
**Then** l'entry network est emise mais aucune entry detailed n'est produite

### AC-20.5 DELETE : jamais de detailed

**Given** meme config qu'AC-20.1
**When** une requete `DELETE /v1/apps/my-app`
**Then** aucune entry detailed n'est produite

### AC-20.6 HEAD : jamais de detailed

**Given** meme config qu'AC-20.1
**When** une requete `HEAD /v1/apps/my-app`
**Then** aucune entry detailed n'est produite

### AC-20.7 Content-Type multipart : detailed skippe

**Given** meme config qu'AC-20.1
**When** une requete `POST /upload` avec `Content-Type: multipart/form-data; boundary=xxx`
**Then** l'entry network est emise mais aucune entry detailed (multipart exclu)

### AC-20.8 Schema strict detailed entry

**Given** une capture detailed reussie
**When** l'entry est publiee
**Then** elle contient exactement `{type: "detailed", ts, method, path, bodyEncrypted, truncated}` et aucun autre champ

### AC-20.9 Body chiffre AES-256-GCM avec cle derivee

**Given** un blob dont la cle derivee est `K = PBKDF2(client_key, server_salt)`
**When** un body est capture en detailed
**Then** `bodyEncrypted` est le resultat base64url de `IV (12 bytes) || AES-GCM_K(gzip(body))` (incluant le tag d'authentification GCM)

### AC-20.10 Round-trip chiffrement/dechiffrement body

**Given** un body request `{"branch":"main","env":"prod"}` capture en detailed
**When** le client UI `/logs` dechiffre `bodyEncrypted` avec `PBKDF2(client_key, server_salt)` + gunzip
**Then** le JSON obtenu est byte-identique au body envoye par le client initial

### AC-20.11 Body > `FGP_LOGS_DETAILED_MAX_KB` compresse : truncated

**Given** `FGP_LOGS_DETAILED_MAX_KB=32` et un body dont la version gzippee fait 40 KB
**When** l'entry detailed est construite
**Then** l'entry est emise avec `truncated: true` et le champ `bodyEncrypted` **absent** du JSON (pas de chaine vide, pas de troncature partielle)

### AC-20.12 Body juste sous la limite : non truncated

**Given** `FGP_LOGS_DETAILED_MAX_KB=32` et un body gzippe de 31 KB
**When** l'entry detailed est construite
**Then** l'entry contient `truncated: false` et `bodyEncrypted` non vide

### AC-20.13 Body juste au-dessus de la limite : truncated

**Given** `FGP_LOGS_DETAILED_MAX_KB=32` et un body gzippe de 33 KB
**When** l'entry detailed est construite
**Then** `truncated: true`, body omis integralement

### AC-20.14 `ts` partage entre network et detailed

**Given** une requete POST JSON qui declenche les deux captures
**When** les entries network et detailed sont emises
**Then** les deux entries portent le meme `ts` (timestamp unique pour la requete)

### AC-20.15 `method` et `path` coherents entre network et detailed

**Given** meme requete qu'AC-20.14
**When** les deux entries sont emises
**Then** `method` et `path` sont identiques entre les deux entries

### AC-20.16 IV unique par entry detailed

**Given** deux requetes identiques avec meme body capturees en detailed
**When** on compare les `bodyEncrypted` des deux entries
**Then** les ciphertexts sont differents (IV aleatoire 12 bytes a chaque chiffrement)

### AC-20.17 Body plain text libere apres chiffrement

**Given** une requete POST JSON capturee en detailed
**When** la capture est terminee
**Then** aucune reference au body en clair n'est conservee dans la struct de l'entry ou du ring buffer (verifiable par inspection memoire : seul `bodyEncrypted` subsiste)

---

## AC-21 : Ring buffer

### AC-21.1 Cap network par defaut

**Given** `FGP_LOGS_BUFFER_NETWORK=50` (defaut) et un blob en capture active
**When** 60 requetes consecutives sont capturees
**Then** le ring buffer network ne contient que les 50 entries les plus recentes (FIFO, eviction des 10 plus anciennes)

### AC-21.2 Cap detailed par defaut

**Given** `FGP_LOGS_BUFFER_DETAILED=10` (defaut) et un blob avec `detailed: true`
**When** 15 requetes POST JSON sont capturees
**Then** le ring buffer detailed ne contient que les 10 entries les plus recentes

### AC-21.3 Cap network configurable

**Given** `FGP_LOGS_BUFFER_NETWORK=5`
**When** 10 requetes sont capturees
**Then** le ring buffer ne contient que 5 entries

### AC-21.4 Cap detailed configurable

**Given** `FGP_LOGS_BUFFER_DETAILED=3`
**When** 5 entries detailed sont produites
**Then** le ring buffer detailed ne contient que 3 entries

### AC-21.5 Isolation stricte entre deux blobs

**Given** deux blobs A et B avec `logs.enabled: true`
**When** des requetes sont capturees en parallele sur les deux blobs
**Then** les entries du blob A ne se retrouvent jamais dans le ring buffer du blob B, et inversement (verification par `blobId` distinct)

### AC-21.6 Isolation : stream A ne voit que les logs A

**Given** deux blobs A et B actifs, stream SSE ouvert pour A
**When** une requete sur B est capturee
**Then** aucun event n'est publie sur le stream A

### AC-21.7 FIFO ordre preserve

**Given** un ring buffer network de taille 3, avec 3 entries (t1 < t2 < t3)
**When** une 4e entry t4 arrive
**Then** le buffer contient `[t2, t3, t4]` dans cet ordre (t1 evincee, plus ancienne en tete)

---

## AC-22 : Purge sur inactivite

### AC-22.1 Buffer libere apres inactivite

**Given** `FGP_LOGS_INACTIVITY_MIN=10` et un blob dont le dernier event date de 11 minutes
**When** le timer de purge (ou un acces paresseux) s'execute
**Then** le ring buffer et le topic pub/sub du blob sont liberes (Map interne ne contient plus le `blobId`)

### AC-22.2 Stream actif empeche la purge

**Given** un blob avec buffer actif et une connexion SSE ouverte, aucun event nouveau depuis 15 minutes
**When** la purge d'inactivite s'execute
**Then** le buffer et le topic restent alloues tant que le stream SSE est connecte

### AC-22.3 Nouvel event reset le timer

**Given** un blob avec buffer actif, dernier event il y a 9 minutes (`FGP_LOGS_INACTIVITY_MIN=10`)
**When** une nouvelle requete est capturee et ajoutee au buffer
**Then** le compteur d'inactivite redemarre depuis le nouvel event, le buffer n'est pas purge

### AC-22.4 Reconnect apres purge : buffer vide

**Given** un blob dont le buffer vient d'etre purge pour inactivite
**When** un nouveau stream SSE est ouvert sans `since`
**Then** le stream ouvre avec un buffer vide (pas d'historique), puis bascule en live des qu'une nouvelle requete est capturee

---

## AC-23 : Stream SSE

### AC-23.1 Headers manquants : 401

**Given** `FGP_LOGS_ENABLED=1`
**When** `GET /logs/stream` sans header `X-FGP-Blob` ni `X-FGP-Key`
**Then** le serveur repond `401` avec `{"error": "missing_key", ...}` et `X-FGP-Source: proxy`

### AC-23.2 Dechiffrement blob echoue : 401

**Given** `GET /logs/stream` avec `X-FGP-Blob` et `X-FGP-Key` mais la cle est incorrecte
**When** le serveur tente de dechiffrer
**Then** reponse `401` avec `{"error": "invalid_credentials", ...}` et `X-FGP-Source: proxy`

### AC-23.3 Blob valide sans `logs.enabled` : 403

**Given** `GET /logs/stream` avec blob valide dont `logs.enabled !== true` (absent, false, ou objet absent)
**When** le serveur inspecte la config
**Then** reponse `403` avec `{"error": "logs_not_enabled", ...}` et `X-FGP-Source: proxy`

### AC-23.4 Blob valide avec `logs.enabled` + kill switch off : 404

**Given** blob avec `logs.enabled: true` mais `FGP_LOGS_ENABLED=0`
**When** `GET /logs/stream`
**Then** reponse `404` (cf. AC-18.2), le kill switch court-circuite avant toute verification blob

### AC-23.5 Blob expire : 410

**Given** `GET /logs/stream` avec blob valide dont le TTL est expire
**When** le serveur verifie le TTL
**Then** reponse `410` avec `{"error": "token_expired", ...}` et `X-FGP-Source: proxy`

### AC-23.6 Deux connexions simultanees : 409 sur la seconde

**Given** un stream SSE deja ouvert pour le `blobId` X
**When** un second `GET /logs/stream` arrive avec le meme blob+cle
**Then** le second est refuse avec `409` et `{"error": "logs_stream_conflict", ...}`, `X-FGP-Source: proxy`, le premier reste actif

### AC-23.7 Cloture premiere connexion libere le slot

**Given** un stream SSE ouvert puis ferme cote client (abort/disconnect)
**When** un nouveau `GET /logs/stream` arrive pour le meme blob
**Then** la nouvelle connexion est acceptee (slot libere)

### AC-23.8 Flush initial du ring buffer

**Given** un ring buffer network contenant 3 entries (t1, t2, t3) et aucun `since` en query
**When** un client ouvre le stream
**Then** les 3 entries sont envoyees en events `log` dans l'ordre chronologique (t1, t2, t3) avant tout event live

### AC-23.9 Stream live apres flush

**Given** stream ouvert et flush initial termine
**When** une nouvelle requete est capturee
**Then** l'entry correspondante est publiee immediatement sur le stream en `event: log`

### AC-23.10 Heartbeat ping toutes les 15s

**Given** stream ouvert sans nouvel event
**When** 15 secondes s'ecoulent
**Then** le serveur emet `event: ping\ndata: {}\n\n` (heartbeat periodique, payload vide `{}`)

### AC-23.11 Format SSE strict : event log

**Given** une entry a publier
**When** le serveur l'ecrit sur le stream
**Then** le flux contient exactement `event: log\ndata: <json>\n\n` (double newline de terminaison, pas de champ `id` ni `retry`)

### AC-23.12 Format SSE strict : event ping

**Given** un heartbeat
**When** le serveur l'emet
**Then** le flux contient exactement `event: ping\ndata: {}\n\n`

### AC-23.13 Content-Type SSE

**Given** un stream SSE ouvert avec succes
**When** le client lit les headers de reponse
**Then** `Content-Type: text/event-stream` et `X-FGP-Source: proxy` sont presents

### AC-23.14 Blob trop volumineux : 414

**Given** `GET /logs/stream` avec `X-FGP-Blob` > 4 KB
**When** le serveur inspecte la taille
**Then** reponse `414` avec `{"error": "blob_too_large", ...}` et `X-FGP-Source: proxy`, cohérent avec §8 du proxy principal

---

## AC-24 : Cursor reconnect

### AC-24.1 Flush filtre par `since`

**Given** un ring buffer avec entries a ts=100, 200, 300, 400
**When** le client ouvre le stream avec `?since=250`
**Then** le flush initial n'envoie que les entries a ts=300 et ts=400 (strict `ts > since`)

### AC-24.2 Sans `since` : flush complet

**Given** un ring buffer non vide
**When** le client ouvre le stream sans query `since`
**Then** toutes les entries actuelles du buffer sont envoyees dans l'ordre chronologique

### AC-24.3 `since` > dernier ts : flush vide

**Given** un ring buffer avec dernier event ts=500
**When** client ouvre avec `?since=600`
**Then** aucune entry n'est envoyee au flush, le stream attend les events live

### AC-24.4 `since` non entier : ignore ou 400

**Given** `?since=foo` (non parsable en nombre)
**When** le serveur ouvre le stream
**Then** le serveur repond `400` avec `{"error": "invalid_request", ...}` et `X-FGP-Source: proxy` (cursor invalide)

### AC-24.5 Reconnect sans doublons

**Given** un client a recu les entries ts=100, 200, 300, puis deconnecte
**When** il reconnecte avec `?since=300`
**Then** le serveur n'envoie pas l'entry ts=300 (strict `>`), et envoie les entries posterieures eventuellement presentes

### AC-24.6 Reconnect sans perte tant que dans le buffer

**Given** un client a recu jusqu'a ts=300, ring buffer contient maintenant ts=300, 400, 500
**When** il reconnecte avec `?since=300`
**Then** les entries ts=400 et ts=500 sont envoyees au flush, aucune perte

### AC-24.7 Reconnect apres eviction : perte partielle acceptee

**Given** ring buffer de taille 50, le client avait recu jusqu'a ts=100 mais les 100 entries suivantes ont evince les entries <= 100
**When** client reconnecte avec `?since=100`
**Then** le flush envoie les 50 entries actuelles (toutes avec ts > 100), pas de garantie de completude au-dela de la capacite du ring buffer

---

## AC-25 : Schema JSON des events

### AC-25.1 Discriminator `type: "network"`

**Given** un event network parse en JSON par le client
**When** il lit le champ `type`
**Then** la valeur est strictement `"network"`, et les champs `{ts, method, path, status, durationMs, ipPrefix}` sont tous presents et typés (number/string)

### AC-25.2 Discriminator `type: "detailed"`

**Given** un event detailed parse en JSON par le client
**When** il lit `type`
**Then** la valeur est strictement `"detailed"`, et les champs `{ts, method, path, truncated}` sont presents. `bodyEncrypted` est present si et seulement si `truncated === false` (discriminated union secondaire)

### AC-25.3 Schema network : aucun champ supplementaire

**Given** un event network serialise
**When** on liste les cles du JSON
**Then** l'ensemble est exactement `{type, ts, method, path, status, durationMs, ipPrefix}` (pas de `target`, pas de `headers`, pas de `body`, pas d'`ip` complete)

### AC-25.4 Schema detailed : aucun champ supplementaire

**Given** un event detailed serialise
**When** on liste les cles du JSON
**Then** l'ensemble est `{type, ts, method, path, truncated}` + eventuellement `bodyEncrypted` (present uniquement si `truncated === false`). Aucune autre cle (pas de `headers`, pas de `target`, pas de `body`)

### AC-25.5 Types stricts

**Given** un event quelconque
**When** on type-check les valeurs
**Then** `ts: number`, `method: string`, `path: string`, `status: number`, `durationMs: number`, `ipPrefix: string`, `truncated: boolean`. `bodyEncrypted` quand present : `string` (base64url non vide)

---

## AC-26 : UI `/logs` et formulaire

### AC-26.1 Page `/logs` sans blob en sessionStorage : formulaire

**Given** `FGP_LOGS_ENABLED=1` et `sessionStorage` vide
**When** l'utilisateur charge `GET /logs`
**Then** la page affiche le formulaire d'auth (champ blob + champ cle + bouton « Connecter ») comme decrit en §14.13

### AC-26.2 Soumission blob+cle valides : stream ouvert

**Given** formulaire affiche avec `FGP_LOGS_ENABLED=1` et un blob+cle correspondant a un blob `logs.enabled: true`
**When** l'utilisateur clique « Connecter »
**Then** le JS client fait `fetch` streaming vers `/logs/stream` avec les headers, le stream s'ouvre et l'UI bascule sur la vue stream (statut « Connecte »)

### AC-26.3 Soumission blob invalide : message d'erreur

**Given** formulaire affiche, utilisateur saisit un blob corrompu ou une cle incorrecte
**When** il clique « Connecter »
**Then** l'UI affiche le message « Blob ou cle invalide : impossible de dechiffrer. » (cf. §14.13), reste sur le formulaire

### AC-26.4 Soumission blob sans `logs.enabled` : message 403

**Given** blob+cle valides mais blob dont `logs.enabled !== true`
**When** utilisateur se connecte
**Then** UI affiche « Les logs ne sont pas actives pour ce blob. Activez-les dans la configuration avant de reessayer. »

### AC-26.5 sessionStorage : pas localStorage

**Given** soumission reussie du formulaire
**When** le client persiste blob+cle
**Then** les valeurs sont dans `sessionStorage`, pas dans `localStorage` (verifiable via DevTools ou inspection explicite du code client)

### AC-26.6 F5 : re-ouvre le stream depuis sessionStorage

**Given** session stream ouverte, blob+cle en sessionStorage
**When** l'utilisateur rafraichit la page (F5)
**Then** la page lit le sessionStorage et re-ouvre automatiquement le stream sans re-saisie

### AC-26.7 Fermeture onglet : perte du contexte

**Given** session active, blob+cle en sessionStorage
**When** l'utilisateur ferme l'onglet puis rouvre `/logs`
**Then** sessionStorage est vide, le formulaire est affiche a nouveau

### AC-26.8 Bouton « Se deconnecter » : clear + close

**Given** stream ouvert
**When** utilisateur clique « Se deconnecter »
**Then** le stream SSE est ferme cote client, sessionStorage est vide, le formulaire est affiche

### AC-26.9 Kill switch off : page `/logs` renvoie 404

**Given** `FGP_LOGS_ENABLED=0`
**When** utilisateur charge `GET /logs`
**Then** reponse `404` (cf. AC-18.1), aucune page rendue

### AC-26.10 Detailed affiche le body dechiffre

**Given** stream ouvert avec blob `logs.detailed: true`, entry detailed recue
**When** le JS client dechiffre `bodyEncrypted` avec succes
**Then** la section « Bodies detailles » affiche le JSON dechiffre et decompresse

### AC-26.11 Detailed : echec dechiffrement affiche indicateur

**Given** stream ouvert, entry detailed recue dont le dechiffrement echoue cote client (par ex. cle incorrecte)
**When** l'UI traite l'event
**Then** l'entry est affichee avec l'indicateur « Dechiffrement impossible : verifiez votre cle » (§14.13), le stream continue sans bloquer

### AC-26.12 Detailed truncated : affichage dedie

**Given** un event detailed avec `truncated: true`
**When** l'UI rend l'entry
**Then** elle affiche « Body trop volumineux, non stocke » a la place du body

---

## AC-27 : Onglet « Logs » dans la page de configuration

### AC-27.1 Onglet visible quand kill switch on

**Given** `FGP_LOGS_ENABLED=1` et utilisateur sur la page `/` de generation
**When** la page rend les onglets
**Then** un onglet « Logs » est present a cote des onglets existants (Doc / Exemples / Changelog)

### AC-27.2 Onglet affiche message feature off quand kill switch off

**Given** `FGP_LOGS_ENABLED=0`
**When** utilisateur ouvre l'onglet « Logs » (si affiche)
**Then** le contenu affiche « Les logs sont desactives sur cette instance FGP. Contactez l'administrateur pour activer `FGP_LOGS_ENABLED`. »

### AC-27.3 Toggle principal pilote `logs.enabled`

**Given** onglet Logs ouvert, toggle « Activer les logs pour ce blob » decoche
**When** utilisateur coche puis genere le blob
**Then** le blob genere contient `logs: { enabled: true, detailed: false }`

### AC-27.4 Toggle detailed grise tant que enabled off

**Given** onglet Logs ouvert, toggle principal decoche
**When** utilisateur inspecte le toggle « Capturer aussi les bodies detailles »
**Then** ce toggle est disabled (grise) et ne peut pas etre coche

### AC-27.5 Toggle detailed actif quand enabled on

**Given** toggle principal coche
**When** utilisateur inspecte le toggle detailed
**Then** il devient interactif (pas grise)

### AC-27.6 Les deux toggles : blob contient `detailed: true`

**Given** les deux toggles coches
**When** utilisateur genere le blob
**Then** le blob contient `logs: { enabled: true, detailed: true }`

### AC-27.7 Aucun toggle coche : pas de champ `logs` dans le blob

**Given** onglet Logs ouvert avec aucun toggle coche
**When** utilisateur genere le blob
**Then** le blob genere est identique au comportement d'avant la feature : pas de champ `logs` (omis), pas de bump de version

### AC-27.8 Decocher detailed puis regenerer : detailed disparait

**Given** blob precedent avec detailed: true, utilisateur decoche `detailed`
**When** il regenere
**Then** le nouveau blob a `logs: { enabled: true, detailed: false }`

### AC-27.9 Warning visible sur detailed coche

**Given** toggle detailed coche
**When** utilisateur inspecte l'onglet
**Then** le warning « Activez uniquement si vous avez besoin d'inspecter les payloads... » (§14.13) est visible

### AC-27.10 Lien vers `/logs` present

**Given** onglet Logs ouvert, kill switch on
**When** utilisateur cherche comment consulter les logs
**Then** un lien « Ouvrir la console `/logs` » est affiche et pointe vers `/logs`

---

## AC-28 : Compatibilite blob et non-regression

### AC-28.1 Blob v3 sans `logs` : comportement identique a avant

**Given** un blob v3 existant (genere avant la feature, sans champ `logs`)
**When** il passe par le proxy FGP nouvelle version
**Then** la requete est forwardee, scopes verifies, auth appliquee, reponse renvoyee, comportement byte-identique a la version precedente

### AC-28.2 Blob v2 : comportement identique

**Given** un blob v2 existant
**When** il passe par le proxy
**Then** comportement identique, aucune capture, pas d'erreur de parsing

### AC-28.3 Blob avec `logs` present mais fausse valeur : gracieux

**Given** un blob avec `logs: { enabled: "true" }` (string au lieu de bool, malformation legere)
**When** le proxy lit la config
**Then** le proxy traite comme `logs.enabled !== true` (strict boolean check), pas de capture, pas d'erreur 500

### AC-28.4 Pas de bump de version : `v` reste 2 ou 3

**Given** un blob genere avec toggles logs coches
**When** on inspecte la version dans le blob dechiffre
**Then** `v` vaut 2 ou 3 selon la structure des scopes (cf. AC-13.5), jamais 4

### AC-28.5 Ancien proxy + blob recent avec `logs` : ignore gracieusement

**Given** un blob avec champ `logs` present, deploye sur une version du proxy qui ne connait pas la feature
**When** le proxy dechiffre et valide
**Then** la validation reussit (champ extra ignore par le parsing), le proxy fonctionne normalement sans capturer de logs

---

## AC-29 : Securite zero-trust

### AC-29.1 Dump memoire : aucun body en clair

**Given** un blob avec detailed actif et plusieurs entries capturees
**When** on inspecte le contenu du ring buffer (simulation de dump memoire via acces direct a la Map)
**Then** aucun body en clair n'est trouve ; seul du ciphertext `bodyEncrypted` est present

### AC-29.2 Dump memoire : pas de cle client

**Given** meme scenario qu'AC-29.1
**When** on inspecte les structures liees au blob
**Then** la cle client n'est trouvee nulle part dans le ring buffer, le topic, ou les entries (elle n'a jamais ete stockee)

### AC-29.3 Dump memoire : pas de token upstream

**Given** meme scenario
**When** on inspecte
**Then** le token upstream (bearer, basic, etc.) n'apparait pas dans les entries ou les structures de logs (il n'est utilise qu'au forward, jamais stocke dans la surface logs)

### AC-29.4 Endpoint `/api/salt` public suffit au dechiffrement client

**Given** le salt serveur public, la cle client, et un `bodyEncrypted` recu par SSE
**When** le JS client fait `PBKDF2(client_key, salt)` puis AES-GCM decrypt + gunzip
**Then** le body en clair est obtenu (le salt public n'est pas un secret, la cle client l'est)

---

## AC-30 : Endpoint `/logs/health`

### AC-30.1 Health expose `{enabled: true}` quand kill switch on

**Given** `FGP_LOGS_ENABLED=1`
**When** `GET /logs/health`
**Then** status 200, body `{"enabled": true}`, `X-FGP-Source: proxy`

### AC-30.2 Health expose `{enabled: false}` quand kill switch off

**Given** `FGP_LOGS_ENABLED=0` ou absent
**When** `GET /logs/health`
**Then** status 200, body `{"enabled": false}`. La route reste disponible pour permettre a l'UI config d'informer l'utilisateur. Aucune autre route `/logs*` ne repond (toutes en 404).

### AC-30.3 Health ne demande aucun header

**Given** `FGP_LOGS_ENABLED=1`
**When** `GET /logs/health` sans `X-FGP-Blob` ni `X-FGP-Key`
**Then** status 200, body `{"enabled": true}`. Endpoint public, pas d'auth.

## AC-31 : Auto-reconnect UI avec sessionStorage

### AC-31.1 Page `/logs` charge avec sessionStorage vide → formulaire

**Given** sessionStorage ne contient ni blob ni cle
**When** l'utilisateur charge `/logs`
**Then** le formulaire d'auth est affiche, aucun fetch vers `/logs/stream` n'est tente

### AC-31.2 Page `/logs` charge avec sessionStorage valide → auto-connect

**Given** sessionStorage contient un blob et une cle valides
**When** l'utilisateur charge `/logs`
**Then** l'UI affiche un etat « Connexion en cours... », tente `fetch /logs/stream`, bascule sur la vue stream en cas de succes

### AC-31.3 Auto-connect echoue → retour formulaire pre-rempli

**Given** sessionStorage contient un blob expire (ou tout autre cas d'erreur)
**When** l'UI tente auto-connect
**Then** l'UI rebascule sur le formulaire avec les champs pre-remplis et le message d'erreur approprie affiche

### AC-31.4 sessionStorage uniquement (pas localStorage)

**Given** l'utilisateur se connecte, ferme l'onglet, reouvre `/logs` dans un nouvel onglet
**When** la page charge
**Then** le formulaire est affiche vierge (sessionStorage est par onglet, pas persiste entre onglets)

## AC-32 : Identification visuelle du blob dans la vue stream

### AC-32.1 Affichage `<Nom> · <blobId 8>` apres dechiffrement

**Given** un blob avec champ `name: "Production Scalingo"`, connexion reussie
**When** l'UI dechiffre le blob et bascule sur la vue stream
**Then** l'en-tete affiche « Production Scalingo · abcd1234 » (blobId tronque a 8 chars hex)

### AC-32.2 `title` attribute porte le blobId 16 chars

**Given** meme scenario
**When** l'utilisateur survole l'identifiant affiche
**Then** le `title` attribute contient les 16 chars hex complets du `blobId`

### AC-32.3 Blob sans `name` → fallback sur blobId seul

**Given** un blob sans champ `name` (ancien blob)
**When** l'UI bascule sur la vue stream
**Then** l'en-tete affiche uniquement « abcd1234 » (pas de prefixe ni de separateur)

## AC-33 : Bouton revelation cle sur formulaire

### AC-33.1 Bouton œil masque → revelation

**Given** le formulaire `/logs` avec une cle saisie (input type="password" par defaut)
**When** l'utilisateur clique sur l'icone œil
**Then** l'input passe en type="text", la cle est visible, l'icone change d'etat

### AC-33.2 Bouton œil revelation → masque

**Given** l'input en type="text" (cle revelee)
**When** l'utilisateur reclique sur l'icone
**Then** l'input repasse en type="password", la cle est masquee

---

## AC-34 : Blob v4, AuthSpec `headers`

> **Ref specs** : §6.3, §11.1.1, §5 (limites auth), §12.7.
> **Rappel de serialisation** : un AuthSpec `headers` a une seule entree est serialise en forme legacy `auth: "header:{name}"` avec la valeur dans `token`, et le blob reste v2 ou v3. Le mode structure demarre a deux entrees.

### AC-34.1 Deux headers produisent un blob v4

**Given** une generation avec deux entrees `{name, value}` en mode headers
**When** le blob est genere puis dechiffre
**Then** `v` vaut `4`, `auth` est l'objet `{type: "headers", headers: [...]}` avec les deux entrees dans l'ordre saisi

### AC-34.2 Un seul header serialise en forme legacy

**Given** une generation avec une seule entree `{name: "X-API-Key", value: "sk-live-abc"}`
**When** le blob est genere puis dechiffre
**Then** `auth` vaut la string `"header:X-API-Key"`, `token` vaut `"sk-live-abc"`, et `v` vaut `2` (ou `3` si un ScopeEntry est present), jamais `4`

### AC-34.3 Forward : tous les headers sont poses

**Given** un blob v4 avec `headers: [{X-API-Key, sk-1}, {X-Client-Id, acme}]` et une requete dans le scope
**When** le proxy forwarde vers la cible
**Then** la requete sortante porte `X-API-Key: sk-1` et `X-Client-Id: acme`, et aucun header `Authorization` n'est ajoute

### AC-34.4 Un header d'auth ecrase le header homonyme du client

**Given** un blob v4 avec `headers: [{X-API-Key, sk-blob}]` en forme structuree (deux entrees dont celle-ci)
**When** l'appelant envoie lui-meme `X-API-Key: sk-attaquant`
**Then** la requete sortante porte `X-API-Key: sk-blob` et une seule occurrence du header

### AC-34.5 `token` omis a la generation en mode headers

**Given** une generation en mode headers a deux entrees
**When** on dechiffre le blob genere
**Then** le champ `token` est absent du JSON dechiffre (pas une string vide)

### AC-34.6 `token` orphelin dans un blob recu : ignore, jamais forwarde

**Given** un blob v4 en mode headers qui contient malgre tout un `token: "secret-orphelin"`
**When** une requete dans le scope est forwardee
**Then** le blob n'est pas rejete, la requete sortante ne contient `secret-orphelin` dans aucun header ni dans le body

### AC-34.7 Blob v4 en mode headers sans `token` : accepte

**Given** un blob v4 `{type: "headers"}` sans champ `token`
**When** le proxy dechiffre et valide
**Then** la validation reussit (le `token` non vide n'est pas requis dans ce mode)

### AC-34.8 Blob avec auth string et sans `token` : rejete

**Given** un blob dont `auth` vaut `"bearer"` et dont `token` est absent ou vide
**When** le proxy dechiffre
**Then** `401 invalid_credentials`, `X-FGP-Source: proxy`

### AC-34.9 `auth` objet avec `v` inferieur a 4 : rejete

**Given** un blob dont `auth` est un objet `{type: "headers", ...}` mais dont `v` vaut `3`
**When** le proxy dechiffre et valide
**Then** `401 invalid_credentials` (la version doit valoir `4` des que `auth` est un objet)

### AC-34.10 `auth.type` inconnu : 401 et non 400

**Given** un blob v4 dont `auth` vaut `{type: "oauth2", ...}`
**When** le proxy dechiffre et valide
**Then** `401 invalid_credentials`, jamais `400 invalid_auth_mode` (§11.1.3 : le proxy ne distingue pas un blob malforme d'un blob illisible)

### AC-34.11 `auth` string de forme correcte mais non supportee : 400

**Given** un blob v3 dont `auth` vaut `"oauth2"` (string non vide, mode inconnu)
**When** le proxy traite la requete
**Then** `400 invalid_auth_mode`, `X-FGP-Source: proxy` (la frontiere avec AC-34.10 est le type de `auth`, string vs objet)

### AC-34.12 `headers` tableau vide : rejete

**Given** un blob v4 avec `auth: {type: "headers", headers: []}`
**When** le proxy dechiffre et valide
**Then** `401 invalid_credentials`

### AC-34.13 Nom ou valeur de header vide : rejete

**Given** un blob v4 avec une entree `{name: "", value: "x"}`, puis un autre avec `{name: "X-A", value: ""}`
**When** le proxy dechiffre et valide
**Then** les deux blobs sont rejetes en `401 invalid_credentials`

### AC-34.14 Doublon de nom insensible a la casse : rejete

**Given** un blob v4 avec `headers: [{X-API-Key, a}, {x-api-key, b}]`
**When** le proxy dechiffre et valide
**Then** `401 invalid_credentials` (§9.3 de `limits.md` : le second ecraserait le premier au forward)

### AC-34.15 Limite de 8 headers, bornes exactes

**Given** un blob v4 avec 8 headers valides, puis un avec 9
**When** le proxy dechiffre et valide
**Then** le blob a 8 headers est accepte, le blob a 9 est rejete en `401 invalid_credentials`

### AC-34.16 Limite de 64 caracteres sur le nom, bornes exactes

**Given** un blob v4 avec un nom de header de 64 caracteres valides, puis un de 65
**When** le proxy dechiffre et valide
**Then** 64 est accepte, 65 est rejete en `401 invalid_credentials`

### AC-34.17 Limite de 1024 caracteres sur la valeur, bornes exactes

**Given** un blob v4 avec une valeur de 1024 caracteres, puis une de 1025
**When** le proxy dechiffre et valide
**Then** 1024 est accepte, 1025 est rejete en `401 invalid_credentials`

### AC-34.18 Nom de header hors charset : rejete

**Given** un blob v4 avec un nom `"X API Key"` (espace), puis `"X-Clé"` (non ASCII), puis `"X:Key"` (deux-points)
**When** le proxy dechiffre et valide
**Then** les trois blobs sont rejetes en `401 invalid_credentials` (le nom est rejete, jamais assaini)

> **Arbitrage rendu** : le charset de reference est le token RFC 7230, `^[A-Za-z0-9!#$%&'*+.^_\`|~-]+$`. C'est la seule definition qui garantit qu'aucun runtime HTTP ne rejettera le nom au forward, et elle est strictement plus large que la liste des specs, donc elle ne casse rien.

### AC-34.19 Valeur de header contenant CR ou LF : rejete

**Given** un blob v4 avec une valeur `"sk-live\r\nX-Admin: true"`
**When** le proxy dechiffre et valide
**Then** `401 invalid_credentials`, et en aucun cas la requete sortante ne porte un header `X-Admin`

> **Arbitrage rendu** : la contrainte est « aucun caractere de controle (`0x00` a `0x1F`, `0x7F`) dans la valeur », validee au dechiffrement cote serveur. Sans ce garde, un blob crafte fait throw `Headers.set()` au forward et remonte en `500 internal_error` au lieu d'un rejet propre : un bug FGP declenchable a distance.

### AC-34.20 Depassement de limite a la generation : 400 `auth_limit_exceeded`

**Given** un `POST /api/generate` avec 9 headers d'auth
**When** le serveur valide le body
**Then** `400 {"error": "auth_limit_exceeded", ...}`, `X-FGP-Source: proxy`, aucun blob genere

### AC-34.21 Mode headers : aucun appel reseau supplementaire

**Given** un blob v4 en mode headers et un compteur d'appels sortants vers toute origine autre que `target`
**When** deux requetes successives dans le scope sont forwardees
**Then** le compteur reste a zero, et exactement deux appels partent vers `target`

### AC-34.22 Nom de header reserve : refuse a la generation

**Given** un `POST /api/generate` avec un header d'auth nomme `X-FGP-Key`, puis `Host`, puis `Content-Length`
**When** le serveur valide le body
**Then** la generation est refusee en `400`, et un blob fabrique directement avec un de ces noms est rejete au dechiffrement en `401 invalid_credentials`

> **Arbitrage rendu** : la liste reservee vit cote serveur, pas seulement dans l'UI. Elle couvre les en-tetes de transport (`host`, `content-length`, `connection`, `transfer-encoding`, `upgrade`, `te`, `trailer`, `keep-alive`, `proxy-authorization`) et les en-tetes FGP (`x-fgp-key`, `x-fgp-blob`, `x-fgp-source`). `authorization` reste autorise, c'est un usage legitime du mode. Laisser un blob surcharger `Host` ou `Content-Length` permettrait de detourner le routage ou de corrompre le body forwarde.

---

## AC-35 : Blob v4, AuthSpec `scalingo-addon` (mono-addon)

> **Ref specs** : §11.1.2, §9.2, §5, §12.8.
> **Arbitrage du 2026-09-03** : le multi-addon est abandonne. L'AuthSpec est aplati en `{type: "scalingo-addon", app, addonId, apiUrl?}`, sans tableau. La resolution par extraction du path, le champ `resourceId` **dans le blob**, le code `addon_not_resolved` et la limite de 5 couples n'existent plus. Les AC-35.2 a AC-35.7, AC-35.18 et AC-35.19 sont marques obsoletes plutot que supprimes, pour ne pas decaler la numerotation.
> **Nuance sur `resourceId`** : il survit comme **donnee d'affichage**. `/api/list-addons` le renvoie, l'UI s'en sert pour le libelle d'option, il ne quitte jamais le navigateur. AC-35.24 verifie qu'il n'atteint jamais un blob.
> **Flow en trois temps** : (1) exchange du token de compte contre un bearer sur `POST {SCALINGO_AUTH_URL}/v1/tokens/exchange`, (2) obtention du token d'addon sur `POST {apiUrl}/v1/apps/{app}/addons/{addonId}/token`, (3) forward vers `target` avec `Authorization: Bearer {addon_token}`.

### AC-35.1 Flow nominal en trois temps

**Given** un blob v4 `auth: {type: "scalingo-addon", app: "mon-app", addonId: "ad-1"}` et une requete dans le scope
**When** le proxy traite la requete
**Then** un exchange est appele, puis `POST {apiUrl}/v1/apps/mon-app/addons/ad-1/token`, puis le forward vers `target` avec `Authorization: Bearer {addon_token}`, dans cet ordre, sans aucune inspection du path

### AC-35.2 ~~Resolution multi-addon par `addonId` present dans le path~~

**Obsolete** : multi-addon abandonne (arbitrage du 2026-09-03). Le blob ne porte qu'un addon, aucune resolution depuis le path n'a lieu.

### AC-35.3 ~~Resolution multi-addon par `resourceId` present dans le path~~

**Obsolete** : meme raison. Voir AC-35.24 pour la contrepartie encore utile, `resourceId` ne doit jamais atteindre un blob.

### AC-35.4 ~~`resourceId` absent, resolution sur `addonId` seul~~

**Obsolete** : meme raison.

### AC-35.5 ~~Aucune correspondance : 403 sans appel reseau~~

**Obsolete** : le code `addon_not_resolved` n'existe plus. Un blob mono-addon cible toujours son addon ; la protection contre un appel reseau declenche hors scope reste couverte par AC-36.1.

### AC-35.6 ~~Correspondance multiple : la premiere declaree gagne~~

**Obsolete** : meme raison.

### AC-35.7 ~~Match sur segment entier, pas sous-chaine~~

**Obsolete** : meme raison.

### AC-35.8 Echec de l'etape 1 : 502 `auth_addon_failed`

**Given** un blob `scalingo-addon` et un service d'exchange qui repond `401`
**When** le proxy tente d'obtenir les credentials
**Then** `502 {"error": "auth_addon_failed", "message": "Unable to obtain addon token"}`, `X-FGP-Source: proxy`, aucun appel vers `target`

### AC-35.9 Reponse non-2xx a l'etape 2 : 502 `auth_addon_failed`

**Given** un exchange qui reussit et un `POST /v1/apps/{app}/addons/{id}/token` qui repond `404`
**When** le proxy tente d'obtenir le token d'addon
**Then** `502 auth_addon_failed`, `X-FGP-Source: proxy`, aucun appel vers `target`, et le status upstream `404` n'est pas propage au client

### AC-35.10 API Scalingo injoignable a l'etape 2 : 502 `auth_addon_failed`

**Given** un exchange qui reussit et un `fetch` qui throw sur l'etape 2
**When** le proxy tente d'obtenir le token d'addon
**Then** `502 auth_addon_failed`, et surtout **pas** `upstream_unreachable` (qui reste reserve au fetch throw du forward)

### AC-35.11 Cache du token d'addon

**Given** un blob `scalingo-addon` et deux requetes successives
**When** les deux requetes sont traitees
**Then** exactement un exchange et un appel d'obtention de token d'addon ont eu lieu, et deux forwards vers `target`

### AC-35.12 Cache dedie par couple app/addon

**Given** deux blobs distincts partageant le meme token de compte mais ciblant deux addons differents, et une requete sur chacun
**When** les deux requetes sont traitees
**Then** deux appels d'obtention de token d'addon distincts ont eu lieu (cle de cache derivee de `token + app + addonId`), et les deux forwards portent des bearers differents

### AC-35.13 Chainage des caches : bearer reutilise

**Given** un bearer valide en cache et un token d'addon expire
**When** une requete arrive
**Then** aucun nouvel exchange n'est declenche, un seul appel d'obtention de token d'addon est fait, reutilisant le bearer en cache

### AC-35.14 Singleflight sur le token d'addon

**Given** dix requetes concurrentes sur le meme blob `scalingo-addon`, cache vide
**When** elles sont traitees en parallele
**Then** un seul exchange et un seul appel d'obtention de token d'addon sont emis, et les dix requetes aboutissent

### AC-35.15 Singleflight : echec propage a toutes les requetes

**Given** dix requetes concurrentes sur le meme blob et une etape 2 qui repond `500`
**When** elles sont traitees en parallele
**Then** un seul appel d'obtention de token est emis et les dix requetes recoivent `502 auth_addon_failed`

### AC-35.16 Resolution de `apiUrl`

**Given** trois configurations : `apiUrl` present dans le blob, absent avec `SCALINGO_API_URL` defini, absent sans variable d'environnement
**When** le proxy construit l'appel de l'etape 2
**Then** l'URL utilisee est respectivement celle du blob, celle de `SCALINGO_API_URL`, puis `https://api.osc-fr1.scalingo.com`

### AC-35.17 `apiUrl` non conforme : blob rejete

**Given** un blob `scalingo-addon` avec `apiUrl: "http://api.example.com"`, puis `apiUrl: "/v1"`, puis `apiUrl: ""`
**When** le proxy dechiffre et valide
**Then** les trois blobs sont rejetes en `401 invalid_credentials` (URL absolue en `https` requise)

### AC-35.18 ~~Limite de 5 addons, bornes exactes~~

**Obsolete** : il n'y a plus qu'un addon par blob, la limite n'a plus d'objet.

### AC-35.19 ~~Doublons d'addon refuses a la generation~~

**Obsolete** : meme raison, il n'y a plus de liste ou un doublon puisse exister.

### AC-35.20 `token` requis en mode `scalingo-addon`

**Given** un blob v4 `scalingo-addon` sans `token` ou avec `token: ""`
**When** le proxy dechiffre et valide
**Then** `401 invalid_credentials`

### AC-35.21 `app` ou `addonId` vide : rejete

**Given** un blob v4 avec `{type: "scalingo-addon", app: "", addonId: "ad-1"}`, puis `{app: "a", addonId: ""}`
**When** le proxy dechiffre et valide
**Then** les deux blobs sont rejetes en `401 invalid_credentials`

### AC-35.22 Limite de 64 caracteres sur `app` et `addonId`

**Given** un blob avec un `app` de 65 caracteres, puis un `addonId` de 65
**When** le proxy dechiffre et valide
**Then** les deux blobs sont rejetes ; les memes valeurs a 64 caracteres sont acceptees

### AC-35.23 Le token de compte n'atteint jamais la cible

**Given** un blob `scalingo-addon` avec `token: "tk-us-compte-secret"`
**When** une requete est forwardee vers `target`
**Then** aucun header ni le body de la requete sortante ne contient `tk-us-compte-secret` ; seul le token d'addon est present dans `Authorization`

### AC-35.24 `resourceId` n'atteint jamais le blob

**Given** un `POST /api/generate` en mode `scalingo-addon` dont le body contient, volontairement, un champ `resourceId: "my-db-123"` en plus de `app` et `addonId`
**When** on dechiffre le blob genere et qu'on serialise sa configuration complete en texte
**Then** la chaine `my-db-123` n'y apparait pas, et l'`AuthSpec` du blob ne contient que `type`, `app`, `addonId` et eventuellement `apiUrl`

> `resourceId` est une donnee d'affichage produite par `/api/list-addons` pour le libelle d'option. Il ne doit jamais quitter le navigateur. Cet AC est la contrepartie de l'abandon du multi-addon : le champ n'a plus aucune raison de traverser la frontiere client / serveur.

### AC-35.25 Le blob ne contient aucun vestige de l'ancien format

**Given** un blob v4 `scalingo-addon` genere par la version courante
**When** on inspecte son `AuthSpec`
**Then** il n'y a pas de champ `addons`, pas de tableau, et la forme est strictement plate
---

## AC-36 : Ordre de verification v4 et echecs d'auth upstream

> **Ref specs** : §8.2, §8.3, §8.4, §11.1.5.
> **Rappel** : `auth_exchange_failed` (502, mode `scalingo-exchange`) et `auth_addon_failed` (502, mode `scalingo-addon`) sont les noms definitifs. Ils ne se confondent ni avec `upstream_unreachable` (502, fetch throw du forward) ni avec `token_exchange_failed` (401, endpoints internes `/api/list-apps` et `/api/list-addons`).

### AC-36.1 Scope refuse en mode addon : aucun appel Scalingo

**Given** un blob `scalingo-addon` et une requete `DELETE /api/databases/ad-1/backups` hors scope
**When** le proxy traite la requete
**Then** `403 scope_denied` et **zero appel reseau** vers `SCALINGO_AUTH_URL`, `apiUrl` et `target`

### AC-36.2 TTL expire en mode addon : aucun appel Scalingo

**Given** un blob `scalingo-addon` expire
**When** le proxy traite la requete
**Then** `410 token_expired` et zero appel reseau sortant

### AC-36.3 ~~`addon_not_resolved` intervient apres la verification des scopes~~

**Obsolete** : le code `addon_not_resolved` n'existe plus (multi-addon abandonne, arbitrage du 2026-09-03). L'invariant qui comptait, « un appelant hors scope ne declenche aucun appel reseau vers Scalingo », reste couvert par AC-36.1 et AC-36.2.

### AC-36.4 Echec d'exchange en mode `scalingo-exchange` : `auth_exchange_failed`

**Given** un blob `scalingo-exchange` et un service d'exchange qui repond `401`
**When** le proxy tente d'obtenir le bearer
**Then** `502 {"error": "auth_exchange_failed", "message": "Unable to exchange Scalingo token"}`, `X-FGP-Source: proxy`, aucun appel vers `target`

> **Non-regression** : ce cas remontait auparavant en `502 upstream_unreachable`. Le status `502` et le header ne changent pas, seul le code `error` change. Remplace l'assertion de `tests/testi/proxy-edge-cases.test.ts` autour de la ligne 236.

### AC-36.5 Singleflight propage `auth_exchange_failed`

**Given** cinq requetes concurrentes avec le meme token `scalingo-exchange` et un exchange qui echoue
**When** elles sont traitees en parallele
**Then** un seul exchange est emis (compteur a 1) et les cinq requetes recoivent `502 auth_exchange_failed` avec `X-FGP-Source: proxy`

### AC-36.6 `upstream_unreachable` reste reserve au forward

**Given** un blob `scalingo-exchange` dont l'exchange reussit et dont le `fetch` vers `target` throw
**When** le proxy forwarde
**Then** `502 upstream_unreachable`, pas `auth_exchange_failed`

### AC-36.7 `token_exchange_failed` reste distinct sur les endpoints internes

**Given** un `POST /api/list-apps` puis un `POST /api/list-addons` avec un token refuse par Scalingo
**When** le serveur traite la requete
**Then** `401 {"error": "token_exchange_failed", ...}` dans les deux cas, `X-FGP-Source: proxy`, jamais `auth_exchange_failed`

### AC-36.8 `/api/list-addons` : API Scalingo joignable mais non-2xx

**Given** un `POST /api/list-addons` valide et une API Scalingo qui repond `500`
**When** le serveur traite la requete
**Then** `502 {"error": "upstream_list_addons_failed", ...}` avec le status upstream reporte dans `message`, `X-FGP-Source: proxy`

### AC-36.9 `/api/list-addons` : API Scalingo injoignable

**Given** un `POST /api/list-addons` valide et un `fetch` qui throw
**When** le serveur traite la requete
**Then** `502 upstream_unreachable`, `X-FGP-Source: proxy`

### AC-36.10 `/api/list-addons` : body invalide

**Given** un `POST /api/list-addons` sans `token`, puis sans `app`
**When** le serveur valide le body
**Then** `400 invalid_body` dans les deux cas

### AC-36.11 `/api/list-addons` : shape de reponse

**Given** un `POST /api/list-addons` nominal et une API Scalingo qui renvoie un addon avec `id`, `resource_id`, `provider` et `plan`
**When** le serveur repond
**Then** le body vaut `{"addons": [{"id": ..., "resourceId": ..., "provider": ..., "plan": ...}]}`, `id` et `resourceId` etant tous les deux presents et distincts

### AC-36.12 Enums OpenAPI a jour

**Given** la spec `GET /api/openapi.json`
**When** on inspecte les schemas de reponse d'erreur
**Then** la route proxy accepte `auth_exchange_failed` et `auth_addon_failed` dans son enum et **n'accepte pas** `addon_not_resolved` (code supprime), `/api/generate` accepte `invalid_key` et `auth_limit_exceeded`, `/api/list-addons` accepte `invalid_body`, `token_exchange_failed`, `app_not_found`, `upstream_unreachable` et `upstream_list_addons_failed`

### AC-36.13 Messages FGP generiques

**Given** les erreurs `auth_exchange_failed`, `auth_addon_failed`, `app_not_found` et `invalid_key`
**When** on inspecte les bodies renvoyes
**Then** aucun message ne contient de nom d'app, d'`addonId`, de `resourceId`, de valeur de header, de cle client ni de trace d'exception

### AC-36.14 `/api/list-addons` : application inexistante en 404 `app_not_found`

**Given** un `POST /api/list-addons` avec un token valide et une application qui n'existe pas sur le compte, et une API Scalingo qui repond `404`
**When** le serveur traite la requete
**Then** `404 {"error": "app_not_found", "message": "Application not found on this Scalingo account"}`, `X-FGP-Source: proxy`, et surtout **pas** `502 upstream_list_addons_failed`

### AC-36.15 `app_not_found` est une exception, pas une regle de traduction

**Given** une API Scalingo qui repond successivement `403`, `429` et `500` sur `/api/list-addons`
**When** le serveur traite chaque requete
**Then** les trois remontent en `502 upstream_list_addons_failed` avec le status upstream reporte dans `message` ; seul le `404` sur l'application beneficie d'un code dedie

> **Regle de cadrage** : un status upstream n'est traduit en code FGP dedie que s'il designe sans ambiguite une erreur de saisie corrigeable par l'utilisateur. Le `404` sur l'application en est une (le nom est faux, il se corrige) ; un `403` ou un `500` n'en sont pas. Cet AC est la pour qu'on ne derive pas vers une table de traduction generale, ce qui reintroduirait la logique de gateway que l'ADR-0006 a retiree.

### AC-36.16 `app_not_found` cote UI : champ marque et focus rendu

**Given** le formulaire en mode « Scalingo Database API » et un chargement de bases qui remonte `404 app_not_found`
**When** l'UI traite la reponse
**Then** l'input application recoit `aria-invalid="true"`, le focus lui est rendu, et le message affiche designe le nom de l'application comme la cause, pas le token ni le reseau

---

## AC-37 : Redaction des secrets d'auth

> **Ref specs** : §11.1.4, §12.6.
> Trois surfaces : `POST /api/decode`, le partage de configuration `?c=` (`POST /api/share/encode`), et toute URL produite par FGP.

### AC-37.1 `/api/decode` d'un blob `headers` : valeurs redactees

**Given** un blob v4 avec `headers: [{X-API-Key, sk-live-abcd1234}, {X-Client-Id, acme-prod-9876}]`
**When** on appelle `POST /api/decode` avec la bonne cle
**Then** la reponse contient, pour chaque entree, exactement `{name, valueRedacted}` : le `name` en clair, une `valueRedacted` ne laissant visibles que les 4 derniers caracteres (`************1234`), et **aucune cle `value`** dans l'objet

### AC-37.2 `/api/decode` : aucune valeur en clair dans la reponse entiere

**Given** le meme blob
**When** on serialise le body de reponse complet en texte
**Then** la chaine ne contient ni `sk-live-abcd1234` ni `acme-prod-9876`, ni aucune sous-chaine de plus de 4 caracteres de ces secrets

### AC-37.3 `/api/decode` d'un blob `scalingo-addon`

**Given** un blob v4 `scalingo-addon` avec `token: "tk-us-secret-compte"`
**When** on appelle `POST /api/decode`
**Then** `app`, `addonId` et `apiUrl` sont renvoyes en clair (identifiants d'infrastructure necessaires pour re-editer la configuration), `tokenRedacted` masque le token de compte, et la chaine `tk-us-secret-compte` n'apparait nulle part dans la reponse

### AC-37.4 `/api/decode` d'un blob v2/v3 : shape inchangee

**Given** un blob v3 avec `auth: "bearer"`
**When** on appelle `POST /api/decode`
**Then** `auth` est renvoye comme la string `"bearer"` (pas d'objet), et `tokenRedacted` fonctionne comme avant

### AC-37.5 `/api/share/encode` : valeurs de headers videes

**Given** une configuration en mode headers avec deux valeurs secretes
**When** on appelle `POST /api/share/encode` puis qu'on decode reellement le `encoded` retourne
**Then** les `name` sont presents et chaque `value` vaut la chaine vide, aucun secret n'apparait dans le payload decode, et le destinataire voit donc des champs a ressaisir plutot que des valeurs absentes

### AC-37.6 `/api/share/encode` : aucun secret dans la chaine encodee

**Given** la meme configuration
**When** on inspecte la chaine `encoded` et l'`url` retournees
**Then** ni les valeurs de headers, ni le token, ni la cle client n'y apparaissent, sous aucune forme (clair, base64 ou base64url)

### AC-37.7 La cle client n'est jamais serialisee dans une URL de partage

**Given** une generation avec une cle client fournie `ma-cle-de-ci-tres-longue-42`
**When** on produit une URL de partage `?c=` depuis la meme configuration
**Then** la cle n'apparait ni dans le payload de partage, ni dans la query string, ni dans aucun champ de la reponse de `/api/share/encode`

### AC-37.8 Aucun secret dans l'URL FGP generee

**Given** un `POST /api/generate` en mode headers
**When** on inspecte le champ `url` de la reponse
**Then** l'URL ne contient que l'origine et le blob chiffre : aucune valeur de header en clair, aucune cle client, aucune query string portant un secret

### AC-37.9 Import d'une configuration : champs redactes presentes vides

**Given** une reponse de `/api/decode` portant des `valueRedacted`
**When** l'UI reconstruit le formulaire depuis cette reponse
**Then** les champs de valeur de header sont vides et signales comme a ressaisir, jamais pre-remplis avec la valeur masquee

### AC-37.10 Une valeur redactee n'est jamais reutilisee pour regenerer

**Given** un formulaire importe dont une valeur de header est restee vide
**When** l'utilisateur soumet sans la ressaisir
**Then** la generation est refusee cote client, et un appel direct a `/api/generate` avec une valeur composee d'asterisques est refuse en `400`

### AC-37.11 Le body de `/api/generate` ne renvoie pas les secrets d'auth

**Given** un `POST /api/generate` en mode headers
**When** on inspecte la reponse
**Then** elle contient exactement `url`, `key` et `blob`, et aucune valeur de header en clair

### AC-37.12 Le partage `?c=` en mode addon ne transporte pas la topologie du compte

**Given** une configuration en mode « Scalingo Database API » avec `app: "mon-app"` et `addonId: "ad-1111-2222"`
**When** on produit une URL de partage et qu'on decode reellement le payload `?c=`
**Then** le payload contient le mode `scalingo-addon` et l'`apiUrl` de la region, mais `app` et `addonId` valent la chaine vide : ni le nom de l'application ni l'identifiant de la base n'y apparaissent

> Une URL de partage circule par nature, dans un ticket ou une conversation. Y laisser le nom des applications et l'inventaire des bases d'un compte Scalingo, ce n'est pas une fuite de secret d'authentification, mais c'est de la cartographie d'infrastructure. Le destinataire recharge ses propres bases.

### AC-37.13 Aller-retour de partage en mode addon : le destinataire doit ressaisir

**Given** un `?c=` produit en mode addon
**When** on l'applique a un formulaire vierge
**Then** le mode et la region sont restaures, les champs application et base sont vides et signales a renseigner, et une generation immediate sans ressaisie est refusee

---

## AC-38 : Cle client fournie (BYOK), contrat serveur

> **Ref specs** : §15, `limits.md` §10.
> Contraintes : 24 caracteres minimum, 256 maximum, ASCII imprimables `0x21` a `0x7E`, trim des espaces de bord avant validation.

### AC-38.1 Sans champ `key` : comportement inchange

**Given** un `POST /api/generate` sans champ `key`
**When** le serveur genere le blob
**Then** la reponse contient une `key` generee par le serveur (`crypto.randomUUID()`, 36 caracteres) et le blob se dechiffre avec elle

### AC-38.2 Avec une `key` conforme : utilisee et renvoyee a l'identique

**Given** un `POST /api/generate` avec `key: "cle-de-ci-tres-longue-et-ok"`
**When** le serveur genere le blob
**Then** la reponse renvoie exactement cette `key`, et `POST /api/decode` avec cette cle et ce blob reussit

### AC-38.3 La cle serveur n'est pas utilisee quand une cle est fournie

**Given** le meme appel
**When** on tente de dechiffrer le blob avec une autre cle
**Then** `401 invalid_credentials` (le blob n'est dechiffrable qu'avec la cle fournie)

### AC-38.4 Longueur minimale : bornes exactes

**Given** un `POST /api/generate` avec une `key` de 23 caracteres, puis une de 24
**When** le serveur valide le body
**Then** 23 est refuse en `400 {"error": "invalid_key", ...}`, 24 est accepte

### AC-38.5 Longueur maximale : bornes exactes

**Given** une `key` de 256 caracteres, puis une de 257
**When** le serveur valide le body
**Then** 256 est accepte, 257 est refuse en `400 invalid_key`

### AC-38.6 Espace interne : refuse

**Given** une `key` de 30 caracteres contenant un espace au milieu
**When** le serveur valide le body
**Then** `400 invalid_key`

### AC-38.7 Caractere non ASCII : refuse

**Given** une `key` de 30 caracteres contenant `é`, puis une contenant un emoji
**When** le serveur valide le body
**Then** `400 invalid_key` dans les deux cas

### AC-38.8 Caractere de controle : refuse

**Given** une `key` de 30 caracteres contenant `\t`, puis `\n`, puis `
**When** le serveur valide le body
**Then** `400 invalid_key` dans les trois cas

### AC-38.9 Trim des espaces de bord

**Given** une `key` valant `"  cle-de-ci-tres-longue-ok-42  "` dont le contenu utile fait 27 caracteres
**When** le serveur valide et genere
**Then** la generation reussit, la `key` renvoyee est la version trimmee, et c'est elle qui dechiffre le blob

### AC-38.10 Le trim ne sauve pas une cle trop courte

**Given** une `key` valant `"   court-20-caracteres   "` dont le contenu utile fait 20 caracteres
**When** le serveur valide le body
**Then** `400 invalid_key` (la validation s'applique apres le trim)

### AC-38.11 Validation cote serveur, pas seulement UI

**Given** un appel direct a `POST /api/generate` (hors navigateur, sans passer par le formulaire) avec `key: "a"`
**When** le serveur valide le body
**Then** `400 invalid_key`, avec le refus produit par le schema Zod de `GenerateBody` et non par du code UI

### AC-38.12 Message d'erreur sans echo de la cle

**Given** un `POST /api/generate` avec `key: "cle-refusee-avec-un-espace ici"`
**When** le serveur repond `400 invalid_key`
**Then** le `message` ne contient aucun fragment de la cle soumise

### AC-38.13 Mutualisation : les droits ne sont pas partages

**Given** deux blobs generes avec la meme cle client, l'un `GET:/v1/*` et l'autre `POST:/v1/*`, TTL differents
**When** on utilise chaque blob avec cette cle
**Then** chaque blob applique ses propres scopes et son propre TTL ; le blob read-only refuse toujours un `POST` en `403 scope_denied`

### AC-38.14 `key: ""` est refuse, avec un message qui indique la sortie

**Given** un `POST /api/generate` avec `key: ""`
**When** le serveur valide le body
**Then** `400 {"error": "invalid_key", "message": "Client key is empty. Omit the field entirely to let the server generate one"}`, et aucun blob n'est genere

> **Arbitrage rendu le 2026-09-03** : une variable d'environnement CI non definie vaut la chaine vide, pas l'absence du champ. Traiter `""` comme absent produirait un blob chiffre avec une cle serveur aleatoire que le pipeline ignore, et l'echec ne se manifesterait qu'au premier appel proxyfie, loin de sa cause. Le message doit dire quoi faire, pas seulement que c'est refuse.

### AC-38.16 `empty` et `too-short` sont deux cas distincts

**Given** un `POST /api/generate` avec `key: ""`, puis un avec `key: "trop-court"` (10 caracteres)
**When** le serveur valide les deux bodies
**Then** les deux renvoient `400 invalid_key` mais avec deux `message` differents : celui de la chaine vide invite a omettre le champ, celui de la cle courte annonce le minimum de 24 caracteres

> Un seul message pour les deux cas enverrait l'utilisateur de la chaine vide chercher a rallonger une cle qu'il n'a pas saisie.

### AC-38.18 Un retour a la ligne de fin est trimme, pas refuse

**Given** un `POST /api/generate` avec une `key` valide suivie d'un `\n`
**When** le serveur valide le body
**Then** la generation reussit et la `key` renvoyee est la version sans le saut de ligne

> Comportement voulu par §15.3. Un copier-coller depuis un gestionnaire de secrets ramene souvent un saut de ligne final, et HTTP le retirerait de toute facon en transit. A ne pas confondre avec AC-38.8 : un caractere de controle **interieur** reste refuse, c'est le cas d'injection d'en-tete.

### AC-38.19 Tout le charset ASCII imprimable est accepte

**Given** une cle composee des 94 caracteres ASCII imprimables de `0x21` a `0x7E`
**When** le serveur la valide
**Then** elle est acceptee ; la meme longueur composee d'espaces est refusee (l'espace, a `0x20`, est le seul caractere imprimable exclu)

### AC-38.17 `key` absente du body : cle generee, aucune erreur

**Given** un `POST /api/generate` sans champ `key`, puis un avec `key: null`
**When** le serveur valide le body
**Then** l'appel sans le champ genere une cle serveur et reussit ; le comportement sur `null` est celui du schema Zod et il est identique a l'absence ou refuse explicitement, jamais un `500`

### AC-38.15 Enum OpenAPI de `/api/generate`

**Given** la spec `GET /api/openapi.json`
**When** on inspecte les reponses `400` de `/api/generate`
**Then** l'enum des codes contient `invalid_key` et `auth_limit_exceeded` en plus des codes existants

---

## AC-39 : UI, soumettabilite du formulaire et champs masques

> **Ref specs** : §12.6, §12.7, §12.8, §12.9 et les specs design `custom-headers-multi.md` §5, `byok-client-key.md` §7.2.
> **Piege couvert** : un champ `required` invalide dans un conteneur `hidden` fait echouer `reportValidity()` et rend le formulaire non soumettable **sans aucun message visible**.

### AC-39.1 Mode headers multiples : `#token` perd `required` et sa section est masquee

**Given** la page de configuration chargee
**When** l'utilisateur selectionne le mode « Headers multiples » dans `#auth`
**Then** la section contenant `#token` porte l'attribut `hidden`, `#token` n'a plus l'attribut `required` et sa valeur est videe

### AC-39.2 Le formulaire reste soumettable dans tous les modes d'auth

**Given** un formulaire correctement rempli
**When** on selectionne successivement chaque mode d'auth (`bearer`, `basic`, « Scalingo API », « Scalingo Database API », « Headers multiples ») et qu'on soumet
**Then** `form.checkValidity()` vaut `true` dans chaque mode et la soumission part, sans blocage silencieux ni erreur console `An invalid form control is not focusable`

### AC-39.3 Aller-retour entre modes : `required` restaure, saisies conservees

**Given** un passage en mode headers multiples avec deux lignes saisies, puis un retour en mode `bearer`
**When** on inspecte le DOM
**Then** `#token` a retrouve son attribut `required`, sa section est revelee, la section headers est masquee, et les deux lignes headers sont toujours presentes en DOM avec leurs valeurs

### AC-39.4 `#byok-key` n'a ni `required`, ni `minlength`, ni `pattern`, ni `maxlength`

**Given** la page de configuration chargee
**When** on inspecte l'element `#byok-key`
**Then** aucun de ces quatre attributs n'est present

> `required`, `minlength` et `pattern` sont exclus parce qu'un champ invalide dans un `<details>` ferme fait echouer `reportValidity()` (cf. `byok-client-key.md` §7.2). `maxlength` a ete retire pour une autre raison, plus grave, couverte par AC-39.19.

### AC-39.5 Formulaire soumettable avec le bloc BYOK ferme et vide

**Given** un formulaire valide et `#byok-details` ferme, `#byok-key` vide
**When** on soumet
**Then** la soumission part et aucune validation native ne se declenche sur le champ masque

### AC-39.6 Cle BYOK invalide et bloc ferme : ouverture, focus, message visible

**Given** `#byok-key` contient une cle de 10 caracteres et `#byok-details` est ferme
**When** on soumet
**Then** la generation est bloquee, `#byok-details` s'ouvre, `#byok-key` recoit `aria-invalid="true"` puis le focus, et un message d'erreur visible est affiche (dans cet ordre : ouvrir avant de focuser)

### AC-39.7 Focus deplace quand la section token est masquee

**Given** le focus place dans `#token` (import de configuration, clic sur un preset, restauration depuis `?c=`)
**When** un changement d'etat masque la section token
**Then** le focus est deplace sur `#auth`, jamais laisse sur un element retire du rendu

### AC-39.8 Badge BYOK visible quand le bloc est replie

**Given** une cle saisie dans `#byok-key`
**When** on referme `#byok-details`
**Then** `#byok-active-badge` est visible sur la ligne du `<summary>` ; vider le champ le fait disparaitre

### AC-39.9 Reinitialisation par le preset clear

**Given** une cle BYOK saisie et le bloc ouvert
**When** on clique sur `#btn-preset-clear`
**Then** `#byok-key` est vide, `#byok-details` est referme, le badge est masque, la jauge est remise a zero

### AC-39.10 Preset Scalingo ne touche pas au bloc BYOK

**Given** une cle BYOK saisie
**When** on applique un preset Scalingo
**Then** la cle est conservee (la cle client est orthogonale a la cible)

### AC-39.11 Derniere ligne de header non supprimable

**Given** le mode headers multiples avec une seule ligne
**When** on inspecte le bouton de suppression de cette ligne
**Then** il est `disabled` avec un `title` explicatif (le mode sans header n'a pas de sens)

### AC-39.12 Limite de 8 headers dans l'UI

**Given** huit lignes de headers saisies
**When** on inspecte `#btn-add-header` et `#custom-headers-count`
**Then** le bouton est `disabled` et le compteur affiche `8 / 8`

### AC-39.13 Changement de region : la selection de base est reinitialisee

**Given** une base chargee et selectionnee en etat `loaded`
**When** on change la region
**Then** l'etat repasse a `idle`, le select est vide et desactive, et le changement est annonce dans la region live

> Les identifiants d'addon ne sont pas valides d'une region a l'autre : garder une base selectionnee apres un changement de region produirait un blob silencieusement faux.

### AC-39.14 Modification du nom d'application : selection remise a `idle`

**Given** une base chargee et selectionnee
**When** on modifie l'input application
**Then** l'etat repasse a `idle`, le select est vide et desactive, l'`aria-invalid` est retire (une base appartenant a une autre application produirait un blob silencieusement faux)

### AC-39.15 L'option d'addon affiche le `resourceId` mais ne transporte que l'`id`

**Given** un chargement de bases reussi renvoyant `{id: "ad-1111", resourceId: "my-db-123", provider: "PostgreSQL", plan: "postgresql-starter-512"}`
**When** on inspecte l'option correspondante du select puis le blob genere apres selection
**Then** le `value` de l'option vaut `ad-1111`, son libelle affiche `my-db-123` et le provider pour rester lisible, et le blob genere ne contient que `app` et `addonId` : `my-db-123` n'y apparait pas

> `resourceId` est de l'affichage. C'est ce qui rend la liste lisible sans forcer l'utilisateur a reconnaitre un ObjectID. Il s'arrete au navigateur, voir AC-35.24.

### AC-39.16 ~~Avertissement au-dela de 3 bases, blocage a 5~~

**Obsolete** : le mode est mono-addon (arbitrage du 2026-09-03). Il n'y a plus de bouton d'ajout, plus de compteur, plus de limite. Un blob donne acces a une base et une seule, ce qui rend l'avertissement sans objet.

### AC-39.19 NON-REGRESSION : un collage de clé trop longue n'est jamais tronque en silence

**Given** le bloc BYOK ouvert et une chaine de plus de 300 caracteres ASCII imprimables collee dans `#byok-key`
**When** on inspecte la valeur du champ puis qu'on soumet
**Then** la valeur du champ est conservee **integralement** (plus de 300 caracteres, pas 256), le message « 256 caractères maximum. » est affiche, la soumission est bloquee cote client, et un appel direct a `/api/generate` avec cette meme chaine est refuse en `400 invalid_key`

> **Le bug que cet AC empeche de revenir.** Avec un `maxlength="256"`, le navigateur tronquait le collage sans rien dire. L'utilisateur croyait avoir sa cle, le blob etait chiffre avec les 256 premiers caracteres, et l'echec ne se manifestait qu'au premier appel proxyfie, sans aucune piste vers la cause. Le message d'erreur de longueur maximale etait par construction inatteignable, puisque la valeur ne pouvait plus depasser la limite. C'est exactement le genre de defaillance silencieuse qu'un attribut de commodite introduit dans un formulaire de securite. Test de non-regression demande par le designer.

### AC-39.20 La jauge de diversite a trois segments et trois niveaux

**Given** quatre saisies dans `#byok-key` : une chaine de 10 caracteres, une chaine de 30 caracteres a 5 caracteres distincts, une chaine de 30 caracteres a 10 caracteres distincts d'une seule famille, et une chaine de 30 caracteres variee
**When** on inspecte la jauge apres chaque saisie
**Then** la jauge compte trois segments au total, et les niveaux rendus sont respectivement « trop courte » bloquant, « faible », « moyenne » et « élevée »

### AC-39.21 Une cle hexadecimale de 32 caracteres sort en diversite élevée

**Given** une cle hexadecimale aleatoire de 32 caracteres (16 caracteres distincts, une seule famille au sens des chiffres et minuscules)
**When** la jauge la mesure
**Then** le niveau rendu est « élevée », et la generation n'est pas bloquee

> C'est une bonne cle, 128 bits d'entropie. L'ancien palier a `n >= 32` la retrogradait, ce qui faisait mentir la jauge dans le sens le plus penalisant : decourager une cle correcte. La jauge informe, seule la longueur contraint.

### AC-39.17 Aucun script ni style inline dans le HTML servi

**Given** les reponses `GET /` et `GET /logs`
**When** on inspecte le HTML
**Then** aucune balise `<script>` sans attribut `src`, aucun attribut `style=`, aucun gestionnaire `on*=` (la CSP `script-src 'self'` sans `unsafe-inline` doit passer)

### AC-39.18 Validation client miroir des limites serveur

**Given** un formulaire en mode headers multiples
**When** on saisit une cle BYOK de 23 caracteres, ou un nom de header de 65 caracteres, ou 9 headers
**Then** la generation est bloquee cote client avec un message identifiant le champ fautif, sans appel a `/api/generate`

---

## AC-40 : Documentation pour agents LLM (`/llms.txt`)

> **Ref specs** : §16.

### AC-40.1 Contrat HTTP

**Given** une requete `GET /llms.txt` sans header particulier
**When** le serveur repond
**Then** `200`, `Content-Type: text/markdown; charset=utf-8`, `Cache-Control: public, max-age=3600`

### AC-40.2 Pas d'authentification, pas de kill switch

**Given** `FGP_LOGS_ENABLED` non defini et aucun header `X-FGP-Key`
**When** on appelle `GET /llms.txt`
**Then** `200` avec le document complet

### AC-40.3 Structure conforme a llmstxt.org

**Given** le contenu de `/llms.txt`
**When** on le parse
**Then** il commence par un unique titre `#`, suivi d'un blockquote `>`, puis d'un bloc de prose, puis de sections `##`

### AC-40.4 Aucun titre dans le bloc de prose

**Given** le contenu entre le blockquote et le premier `##`
**When** on cherche des lignes commencant par `#`
**Then** aucune n'est trouvee (la convention interdit les titres dans le bloc de prose)

### AC-40.5 Les sections H2 ne contiennent que des listes de liens

**Given** chaque section `##` du document
**When** on inspecte ses lignes non vides
**Then** chacune est une entree de liste au format `- [nom](url): description`

### AC-40.6 Taille sous 16 KB

**Given** le contenu de `/llms.txt`
**When** on mesure sa taille en octets UTF-8
**Then** elle est inferieure a 16384

Plafond releve de 8192 a 16384 le 2026-09-05. Le chiffre precedent reposait sur une justification fausse pour l'essentiel du document : « au-dela on tronque le fond au profit des liens, un agent qui a besoin du detail va chercher l'OpenAPI ». Or l'OpenAPI ne couvre que les routes `/api/*`. Le contrat de la route proxy, soit les scopes, les deux axes de filtres, les six modes d'auth, les quatre versions de blob et les quinze codes d'erreur, n'a aucune autre description lisible par une machine. Le plafond reste, la discipline qu'il impose est reelle, mais il est desormais calibre sur ce qu'il protege, le budget de contexte d'un agent consommateur, soit environ 4 000 tokens pour la totalite du contrat

### AC-40.7 Document en anglais

**Given** le contenu de `/llms.txt`
**When** on inspecte le texte
**Then** il ne contient aucun mot-cle francophone de la copy UI (par exemple « Bases de donnees », « Clé client », « Headers multiples »)

### AC-40.8 Contenu de fond present

**Given** le contenu de `/llms.txt`
**When** on cherche les elements requis par §16.4
**Then** on y trouve la syntaxe `METHOD:PATH`, la regle deny-all, les sept modes d'authentification, les headers `X-FGP-Key` et `X-FGP-Blob`, la distinction `X-FGP-Source: proxy` / `upstream`, les codes d'erreur FGP, et au moins deux blocs `curl` complets

### AC-40.9 Liens absolus bases sur l'origine de la requete

**Given** une requete `GET /llms.txt` sur l'origine `https://fgp.example.com`
**When** on inspecte les liens du document
**Then** ils pointent vers `https://fgp.example.com/api/openapi.json` et `https://fgp.example.com/api/docs`, et le lien README pointe vers le repo GitHub

### AC-40.10 Aucune donnee d'instance divulguee

**Given** un serveur avec `FGP_SALT` defini, la feature logs activee et des blobs en circulation
**When** on inspecte le contenu de `/llms.txt`
**Then** il ne contient ni le salt, ni un blob, ni une cible configuree, ni un scope existant, ni l'etat de la feature logs

### AC-40.11 Contenu identique pour tous les appelants

**Given** deux requetes `GET /llms.txt`, l'une anonyme et l'autre avec un `X-FGP-Key` valide
**When** on compare les deux reponses
**Then** les bodies sont strictement identiques

### AC-40.12 `/llms.txt` en mode blob par header est proxyfie

**Given** une requete `GET /llms.txt` portant `X-FGP-Blob` et `X-FGP-Key` valides, avec un scope autorisant `GET:/llms.txt`
**When** le proxy traite la requete
**Then** la requete est forwardee vers `target`, la reponse porte `X-FGP-Source: upstream`, et le document FGP local n'est pas servi

### AC-40.13 Balise de decouverte dans le `<head>`

**Given** les reponses `GET /` et `GET /logs`
**When** on inspecte le `<head>`
**Then** chacune contient `<link rel="describedby" type="text/markdown" href="/llms.txt">`

### AC-40.14 Header `Link` sur les reponses HTML FGP

**Given** les reponses `GET /` et `GET /logs`
**When** on inspecte les headers
**Then** chacune porte `Link: </llms.txt>; rel="describedby"; type="text/markdown"`

### AC-40.15 Aucun header `Link` sur une reponse forwardee

**Given** une requete proxyfiee valide en mode URL, puis en mode header, dont la cible renvoie du HTML
**When** on inspecte les headers de la reponse
**Then** aucun header `Link` n'est ajoute par FGP (ce serait une transformation de reponse upstream, interdite par l'ADR-0006)

### AC-40.16 Pas de `/llms-full.txt`

**Given** une requete `GET /llms-full.txt`
**When** le serveur repond
**Then** la requete n'est pas servie par FGP (elle tombe dans le pattern proxy `/:blob/*` ou en 404 selon la resolution de route), et en aucun cas un second document n'est expose

### AC-40.17 `/llms.txt` porte les headers de securite

**Given** une requete `GET /llms.txt`
**When** on inspecte les headers de reponse
**Then** ils incluent `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Strict-Transport-Security` et la CSP commune (§17.1 liste `/llms.txt` parmi les chemins couverts)

---

## AC-41 : Headers de securite HTTP et transparence ADR-0006

> **Ref specs** : §17, ADR-0006.
> **Invariant le plus fragile de la session** : les headers de securite sont montes sur une liste explicite de chemins servis par FGP, jamais sur `*`. Repasser le middleware en `app.use("*", ...)` casserait la transparence du proxy. Les AC-41.5 a AC-41.8 sont la pour que ce changement fasse rougir la CI.

### AC-41.1 Headers poses sur les chemins servis par FGP

**Given** des requetes vers `/`, `/healthz`, `/static/styles.css`, `/logs`, `/api/salt` et `/llms.txt`
**When** on inspecte les headers de reponse
**Then** chacune porte `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin` et un `Permissions-Policy`

### AC-41.2 CSP commune

**Given** une requete `GET /`
**When** on inspecte le header `Content-Security-Policy`
**Then** il contient `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `base-uri 'none'`, `object-src 'none'`, et **pas** `unsafe-inline`

### AC-41.3 CSP dediee sur `/api/docs`

**Given** une requete `GET /api/docs`
**When** on inspecte le header `Content-Security-Policy`
**Then** `script-src` et `style-src` autorisent `'self'`, `'unsafe-inline'` et l'origine du CDN Swagger, `img-src` et `font-src` incluent cette origine, `default-src 'none'` et `frame-ancestors 'none'` sont conserves, et le header n'est jamais absent

### AC-41.4 `Cache-Control: no-store` sur les reponses porteuses de secrets

**Given** des requetes vers `/api/generate`, `/api/decode`, `/api/salt` et `/logs/stream`
**When** on inspecte les headers de reponse
**Then** chacune porte `Cache-Control: no-store`

### AC-41.5 INVARIANT : aucune reponse upstream forwardee ne porte de header de securite (mode URL)

**Given** une requete proxyfiee valide en mode URL `/{blob}/v1/apps` dont la cible repond `200`
**When** on inspecte les headers de la reponse renvoyee au client
**Then** la reponse porte `X-FGP-Source: upstream` et **aucun** des headers suivants : `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy`

### AC-41.6 INVARIANT : idem en mode header `X-FGP-Blob`

**Given** une requete proxyfiee valide en mode header (`X-FGP-Blob` + `X-FGP-Key`) sur un path arbitraire, y compris un path qui collisionne avec un chemin FGP (`/`, `/api/salt`, `/logs`, `/llms.txt`)
**When** on inspecte les headers de la reponse renvoyee au client
**Then** la reponse porte `X-FGP-Source: upstream` et aucun des headers de securite listes en AC-41.5

> **Pourquoi ce cas est le plus dangereux** : `blobHeaderProxy()` intercepte avant le montage des chemins FGP. Une requete avec `X-FGP-Blob` sur `/api/salt` est proxyfiee. Si le middleware de securite etait monte sur `*`, ou monte avant `blobHeaderProxy`, cette reponse upstream se verrait enrichie sans que rien d'autre ne casse.

### AC-41.7 INVARIANT : une reponse upstream avec CSP propre n'est pas ecrasee

**Given** une requete proxyfiee valide dont la cible renvoie elle-meme un `Content-Security-Policy: default-src https://exemple.test`
**When** on inspecte la reponse renvoyee au client
**Then** le header CSP recu est celui de l'upstream, ni remplace ni double

### AC-41.8 INVARIANT structurel : le middleware n'est monte sur aucun pattern couvrant le proxy

**Given** la liste des chemins sur lesquels le middleware de headers de securite est monte (`FGP_OWNED_PATHS`)
**When** on l'inspecte
**Then** elle ne contient ni `*`, ni `/*`, ni `/:blob/*`, ni aucun pattern qui matcherait un path proxyfie a deux segments

### AC-41.9 Recensement des routes FGP, enumere depuis l'app Hono

**Given** les routes **reellement enregistrees sur l'instance Hono**, obtenues en enumerant `app.routes` et non depuis une liste ecrite a la main dans le fichier de test
**When** on retire les entrees du pattern proxy `/:blob/*` et qu'on interroge chacune des routes restantes
**Then** chaque reponse porte `X-Content-Type-Options: nosniff`, et l'ajout d'une route servie par FGP sans l'inscrire dans `FGP_OWNED_PATHS` fait echouer ce test

> **Pourquoi l'enumeration est la condition de l'efficacite du test.** Une liste de chemins ecrite dans le fichier de test ne detecte rien : la personne qui oublie d'inscrire sa route dans `FGP_OWNED_PATHS` oubliera aussi la liste du test, et les deux oublis se compensent en silence. Le test doit tirer sa source de verite de l'application elle-meme. Si Hono n'expose pas les routes sous une forme exploitable, la sortie de repli est d'enumerer les fichiers de routes, jamais de retomber sur une liste manuelle.

### AC-41.10 Le 404 statique porte les headers

**Given** une requete `GET /static/inexistant.css`
**When** le serveur repond `404`
**Then** la reponse porte les headers de securite (elle est generee par FGP)

### AC-41.11 Le 404 `/api/*` porte les headers

**Given** une requete `GET /api/inexistant`
**When** le serveur repond `404 not_found`
**Then** la reponse porte les headers de securite et `X-FGP-Source: proxy`

### AC-41.12 Les erreurs FGP de la route proxy portent les en-tetes de securite

**Given** des requetes sur la route proxy refusees par FGP : `401 missing_key`, `401 invalid_credentials`, `403 scope_denied`, `410 token_expired`, `414 blob_too_large`, `502 upstream_unreachable`
**When** on inspecte les headers de chaque reponse
**Then** chacune porte `X-FGP-Source: proxy` et l'integralite des en-tetes de `FGP_SECURITY_HEADERS`, en mode URL comme en mode header

> **Arbitrage rendu le 2026-09-03** : ces reponses sont produites par FGP, pas par l'upstream. Elles meritent le meme durcissement qu'une page FGP. La discrimination se fait apres coup sur `X-FGP-Source`, ce qui preserve l'ADR-0006 : une reponse `upstream` sur la meme route reste nue (AC-41.5 et AC-41.6). C'est la reponse au probleme souleve au point 1 du rapport de challenge, ou le `Referrer-Policy` etait absent precisement des URLs qui contiennent un blob.

### AC-41.13 PARITE : trois sources d'en-tetes, un seul jeu

**Given** trois collections d'en-tetes : ceux d'une reponse de route UI (`GET /`), ceux d'une erreur FGP de la route proxy (`403 scope_denied`), et la constante `FGP_SECURITY_HEADERS` importee depuis `src/constants.ts`
**When** on normalise la casse des noms et qu'on exclut `content-type`, `content-length`, `date` et `x-fgp-source`
**Then** les trois collections contiennent exactement les **13** memes noms d'en-tetes, avec des valeurs identiques nom par nom

> **Cet AC est la contrepartie d'une decision d'architecture.** Le lead a refuse une derivation dynamique de la liste au profit d'une constante explicite, precisement pour qu'une divergence produise un echec de test nomme plutot qu'un silence. Sans ce test, la constante et ce que `secureHeaders()` produit reellement peuvent deriver l'une de l'autre a la premiere montee de version de Hono, et personne ne le verra : les pages resteront durcies, les erreurs du proxy le seront un peu moins, et rien ne cassera. Le test doit comparer **nom par nom et valeur par valeur**, pas seulement compter.

### AC-41.14 PARITE : la CSP dediee de `/api/docs` n'est pas ecrasee

**Given** une requete `GET /api/docs`, servie par la CSP permissive dediee
**When** on inspecte le header `Content-Security-Policy` de la reponse
**Then** il contient `'unsafe-inline'` et l'origine du CDN Swagger, et n'a pas ete remplace par la CSP stricte de `FGP_SECURITY_HEADERS`

> Le wrapper qui pose les en-tetes sur les erreurs FGP du proxy doit se garder de re-estampiller une reponse deja traitee. `/api/docs` est le seul endroit ou les deux jeux different, donc le seul endroit ou la regression serait visible.

### AC-41.15 `/logs` et `/logs/*` sont exclus du mode header

**Given** une requete portant `X-FGP-Blob` et `X-FGP-Key` valides sur `/logs`, puis sur `/logs/health`
**When** le proxy traite la requete
**Then** aucune des deux n'est proxyfiee : elles portent `X-FGP-Source: proxy` et sont servies localement

> **C'est la seule carve-out du mode header, et elle est necessaire.** La feature `/logs` identifie elle-meme le blob a streamer par `X-FGP-Blob` et `X-FGP-Key` (§14.9). Sans cette exclusion, toute tentative d'ouverture de stream partirait vers l'upstream et la feature serait injoignable. Le comportement est correct mais **n'est ecrit nulle part dans les specs**, alors que §16.2 prend soin de dire que `/llms.txt`, lui, n'est pas exclu. Un lecteur en deduit qu'aucune route ne l'est. Cet AC existe pour que la suppression de la carve-out fasse echouer la CI plutot que de casser la feature en silence. Voir le point 20 du rapport de challenge.

---

## AC-42 : Retro-compatibilite v2 / v3 face au lot v4

> **Ref specs** : §6.1, §6.2.
> **Regle de version** : `v` est la plus haute des deux resolutions, `auth` objet donne `4`, sinon un ScopeEntry donne `3`, sinon `2`. Un blob v4 peut n'avoir que des scopes string ; un blob v3 conserve une auth string.

### AC-42.1 Blob v2 existant : comportement inchange

**Given** un blob v2 genere avant le lot v4 (`auth: "bearer"`, scopes string)
**When** il passe par le proxy nouvelle version
**Then** scopes verifies, `Authorization: Bearer {token}` pose, reponse forwardee, comportement identique a la version precedente

### AC-42.2 Blob v3 existant : comportement inchange

**Given** un blob v3 avec ScopeEntry et body filters, `auth: "scalingo-exchange"`
**When** il passe par le proxy nouvelle version
**Then** body filters appliques, exchange effectue, reponse forwardee, comportement identique

### AC-42.3 Blob v2 en `header:{name}` : comportement inchange

**Given** un blob v2 avec `auth: "header:X-API-Key"` et `token: "sk-1"`
**When** une requete est forwardee
**Then** la requete sortante porte `X-API-Key: sk-1`, exactement comme avant le lot v4

### AC-42.4 Un seul header ne produit jamais un blob v4

**Given** un `POST /api/generate` avec une seule entree de header d'auth et des scopes string uniquement
**When** on dechiffre le blob genere
**Then** `v` vaut `2` et `auth` vaut `"header:X-API-Key"` (non-regression sur la serialisation compacte)

### AC-42.5 Auth structuree + scopes string : v4

**Given** un `POST /api/generate` avec deux headers d'auth et uniquement des scopes string
**When** on dechiffre le blob genere
**Then** `v` vaut `4`

### AC-42.6 Auth string + ScopeEntry : v3

**Given** un `POST /api/generate` avec `auth: "bearer"` et au moins un ScopeEntry
**When** on dechiffre le blob genere
**Then** `v` vaut `3`, jamais `4`

### AC-42.7 Auth structuree + ScopeEntry : v4

**Given** un `POST /api/generate` avec un AuthSpec `scalingo-addon` et au moins un ScopeEntry
**When** on dechiffre le blob genere
**Then** `v` vaut `4`

### AC-42.8 `v` inconnu : rejete

**Given** un blob dont `v` vaut `5`, puis `1`
**When** le proxy dechiffre et valide
**Then** les deux blobs sont rejetes en `401 invalid_credentials`

### AC-42.9 Le champ `logs` reste orthogonal a la version

**Given** un blob v4 avec `logs: {enabled: true, detailed: true}`
**When** le proxy dechiffre, valide et capture
**Then** la capture fonctionne comme sur un blob v3 (§6.2 : le champ `logs` est orthogonal au versioning)

### AC-42.10 `/api/decode` d'un blob v2/v3 : shape de reponse inchangee

**Given** un blob v2 puis un blob v3
**When** on appelle `POST /api/decode`
**Then** la reponse garde la shape existante (`auth` est une string, `tokenRedacted` present), sans champ nouveau qui casserait un consommateur existant

### AC-42.11 `/api/share/encode` d'une configuration v2/v3 : inchange

**Given** une configuration `auth: "bearer"` avec des scopes string
**When** on appelle `POST /api/share/encode` puis `POST /api/share/decode`
**Then** l'aller-retour est fidele et le format encode reste compatible avec les URLs `?c=` deja partagees

### AC-42.12 Blob v4 des scopes v2/v3 : aucun bump implicite

**Given** un blob v3 existant, dechiffre puis re-chiffre sans modification par FGP
**When** on inspecte la version
**Then** `v` reste `3` (FGP ne migre jamais un blob a la volee)

---

## AC-43 : Politique de sortie, destination (garantie G1)

Ref : `docs/adr/0009-politique-de-sortie-du-proxy.md` §1 (G1) et §2, `docs/specs.md` §18.1, §18.2, §8.4 etape 9.

Serie reconstituee a posteriori depuis les ADR, le lot de securite ayant ete livre sans criteres ecrits. **La contrainte de forme se verifie deux fois** : a la generation pour un message actionnable, au dechiffrement pour refuser un blob forge. Le salt etant public par conception (`GET /api/salt`), un blob se fabrique hors ligne : une limite posee uniquement a la generation est decorative.

### AC-43.1 Seuls les schemas http et https sont acceptes

**Given** un `target` valant successivement `file:///etc/passwd`, `data:text/plain,hello`, `ftp://h/x` et `javascript:alert(1)`
**When** la forme du target est evaluee
**Then** les quatre sont refuses. `fetch` accepte `data:` et `file:` : un `target` n'a meme pas a etre une URL reseau pour que le processus emette quelque chose

### AC-43.2 Un target portant un userinfo est refuse

**Given** un `target` valant `https://user:pass@api.example.com`
**When** la forme est evaluee
**Then** il est refuse

### AC-43.3 Un target portant une query est refuse

**Given** un `target` valant `https://api.example.com/?x=`
**When** la forme est evaluee
**Then** il est refuse. Sans ce refus, la concatenation produisait `/?x=/v1/items` : le chemin scope finissait dans la query et le controle d'acces portait sur une chaine sans rapport avec la requete emise

### AC-43.4 Un target portant un fragment est refuse

**Given** un `target` valant `https://api.example.com/#`
**When** la forme est evaluee
**Then** il est refuse. Sans ce refus, le chemin reellement emis etait `/`, le chemin scope finissant dans le fragment, qui n'est jamais envoye sur le fil

### AC-43.5 Un chemin de base piege est refuse

**Given** des `target` dont le chemin de base contient successivement `%2f`, `..` et `\`
**When** la forme est evaluee
**Then** les trois sont refuses

### AC-43.6 Un chemin de base legitime reste accepte

**Given** un `target` valant `https://api.example.com/v2`
**When** la forme est evaluee
**Then** il est accepte, et le chemin proxy s'ajoute apres ce chemin de base

### AC-43.7 La forme est verifiee a la generation

**Given** un `target` mal forme envoye a `POST /api/generate`
**When** la generation est demandee
**Then** la reponse est `400 invalid_target` avec `X-FGP-Source: proxy`

### AC-43.8 La forme est verifiee au dechiffrement

**Given** un blob **forge hors ligne** avec `encryptBlob`, portant un `target` mal forme
**When** le proxy le dechiffre
**Then** le blob est refuse comme malforme, donc `401 invalid_credentials`. Ce critere ne peut pas se tester via `/api/generate` : il porte precisement sur le contournement de la generation

### AC-43.9 Toutes les plages IPv4 non publiques sont refusees

**Given** un `target` visant successivement `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.168/16`, `198.18/15`, `224/4`, `240/4` et `255.255.255.255`
**When** la destination est classee avant l'appel sortant
**Then** toutes sont refusees en `403 target_forbidden`

### AC-43.10 Les notations alternatives d'une IP sont normalisees avant classement

**Given** des `target` visant `2130706433`, `0x7f.0.0.1` et `0177.0.0.1`
**When** la destination est classee
**Then** toutes sont refusees : la normalisation WHATWG les ramene a `127.0.0.1` avant que la classification n'opere

### AC-43.11 Les adresses IPv6 non publiques sont refusees, formes mappees comprises

**Given** des `target` visant `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, puis les formes IPv4-mapped et IPv4-compatible des plages d'AC-43.9
**When** la destination est classee
**Then** toutes sont refusees

### AC-43.12 Pour un nom, toutes les adresses resolues doivent etre publiques

**Given** un nom dont la resolution A et AAAA retourne une adresse publique **et** une adresse privee
**When** la destination est classee
**Then** elle est refusee. Un seul enregistrement non public suffit : accepter au premier resultat public laisserait passer un nom a resolution multiple

### AC-43.13 Les suffixes internes sont refuses sans meme resoudre

**Given** des noms se terminant par `.internal`, `.local`, `.localhost` et `.home.arpa`
**When** la destination est classee
**Then** tous sont refuses, et **aucune resolution DNS n'est emise**. Resoudre d'abord donnerait a l'appelant un oracle sur la zone DNS interne de l'hebergeur

### AC-43.14 Un nom sans point est refuse

**Given** un `target` visant `http://intranet`
**When** la destination est classee
**Then** il est refuse

### AC-43.15 Un echec de resolution n'est pas un refus de politique

**Given** un `target` dont le nom ne resout pas
**When** la requete est traitee
**Then** elle **continue** et echoue naturellement en `502 upstream_unreachable`, jamais en `403 target_forbidden`. Un nom qui ne resout pas ne joint rien, et transformer chaque incident DNS en refus opaque n'apporterait rien

### AC-43.16 Les redirections ne sont pas suivies

**Given** une cible publique autorisee qui repond `302` avec un `Location` pointant vers `169.254.169.254`
**When** le forward a lieu
**Then** le `302` est forwarde tel quel au client avec son `Location` et `X-FGP-Source: upstream`, et **aucune requete n'est emise vers la destination de redirection**. Sans `redirect: "manual"`, toute la classification d'AC-43.9 a AC-43.14 ne vaut rien : un hote public redirige vers l'adresse de metadonnees et les en-tetes d'auth y sont rejoues

### AC-43.17 Le point de sortie est unique

**Given** les cinq appelants reseau connus : le forward du proxy, `/api/test-proxy`, `/api/list-apps`, `/api/list-addons` et l'obtention du token d'addon
**When** chacun emet
**Then** chacun passe par le module de sortie unique et se voit appliquer la politique. C'est un critere structurel : il transforme la question « ce nouvel appel reseau est-il sur » en « passe-t-il par le point de sortie », qui se verifie mecaniquement. `apiUrl` (ADR-0008) est precisement l'appel qui avait echappe a la regle avant qu'elle existe

### AC-43.18 Le champ `apiUrl` du mode `scalingo-addon` exige un hote Scalingo

**Given** un blob v4 en mode `scalingo-addon` dont `apiUrl` vaut `https://collecteur.example`
**When** le proxy tente d'obtenir le token d'addon
**Then** l'appel est refuse. Ce n'est pas une entorse a l'agnosticisme, qui est une propriete de `target` : ce mode presente un **bearer de compte** a l'hote designe, un `apiUrl` libre est un canal d'exfiltration de credential upstream

### AC-43.19 Le target des helpers Scalingo exige un hote Scalingo

**Given** `POST /api/list-apps` puis `POST /api/list-addons` avec un `target` hors du domaine `.scalingo.com`
**When** la requete est traitee
**Then** les deux sont refuses. Ces routes sont declarees helpers Scalingo, la contrainte est coherente avec leur contrat

### AC-43.20 `FGP_EGRESS_ALLOW_PRIVATE` desactive l'etape 2, jamais les etapes 1 et 3

**Given** la variable positionnee a `1`
**When** un `target` visant une adresse privee est presente, puis un `target` de schema `file:`, puis une cible qui redirige
**Then** le premier passe, le second reste refuse, et la redirection reste non suivie. La derogation porte sur la classification d'adresse, jamais sur la forme ni sur la politique de redirection

### AC-43.21 `FGP_EGRESS_ALLOW_PRIVATE` est signale bruyamment au premier controle de destination

**Given** la variable positionnee a `1`
**When** une destination est classee pour la premiere fois
**Then** un avertissement est ecrit, une seule fois, et il nomme la garantie qui tombe. C'est un interrupteur de developpement : actif en production, **G1 ne s'applique plus et l'instance redevient la SSRF non authentifiee que l'ADR-0009 corrige**, ouverte sur le reseau prive de l'hebergeur, service de metadonnees compris.

Le signal est pose au premier controle et non au demarrage, a dessein : une instance qui n'a encore rien proxyfie n'a encore rien expose, et un avertissement repete a chaque requete finirait filtre. Ce critere disait « au demarrage » dans sa redaction initiale, ce que l'implementation n'a jamais fait

### AC-43.22 Les valeurs d'origine operateur echappent a la contrainte d'hote, jamais au classement d'adresse

**Given** `SCALINGO_API_URL` pointant vers un hote qui n'est pas un hote Scalingo
**When** un token d'addon est demande
**Then** l'appel n'est pas refuse pour ce motif : ces valeurs ne viennent pas d'un appelant, elles viennent de l'operateur, qui a deja le controle du processus. La contrainte de domaine d'AC-43.18 protege contre un `apiUrl` porte par un blob, pas contre l'operateur lui-meme.

**And Given** la meme variable pointant vers un hote qui resout en adresse privee
**When** le meme appel a lieu
**Then** il est refuse en `target_forbidden` et rien ne part.

**La derogation porte sur la contrainte de domaine, jamais sur la classification d'adresse.** L'etendre au classement rouvrirait une sortie non publique par le seul fait d'avoir ecrit une variable d'environnement, et le point de sortie unique cesserait d'etre unique : il aurait une exemption par provenance, exactement la forme de trou que l'ADR-0009 §6 ferme. La redaction initiale de ce critere disait le contraire, elle etait fausse contre l'implementation

### AC-43.23 NON-REGRESSION : une cible publique legitime fonctionne toujours

**Given** un blob visant une API publique ordinaire
**When** une requete dans le scope est presentee
**Then** elle est forwardee et la reponse revient. Toute la politique doit rester invisible pour l'usage nominal, sans quoi elle sera desactivee par le premier operateur qu'elle gene

### AC-43.24 Le refus de scope precede l'application de la politique de sortie

**Given** un blob dont le `target` vise une adresse privee, et une requete **hors scope**
**When** la requete est traitee
**Then** la reponse est `403 scope_denied` et **aucune resolution DNS n'est emise**. L'ordre de §8.4 place le controle de scope en etape 8 et la politique de sortie en etape 9 : un appelant hors scope ne doit rien apprendre de la configuration du blob, ni declencher le moindre appel reseau

---

## AC-44 : Chemin, controle sur toutes les formes (garantie G2)

Ref : `docs/adr/0009-politique-de-sortie-du-proxy.md` §1 (G2) et §3, `docs/specs.md` §18.1, §18.3.

La regle est `autorise(formeBrute) ET autorise(formeCanonique)`, l'emission etant toujours la forme brute. Elle est **monotone et fail-closed** : ajouter une forme au jeu de verification ne peut que reduire l'ensemble autorise.

### AC-44.1 Le percent-encoding ne contourne pas le scope

**Given** un scope `GET:/v1/public/*` et une requete sur `/v1/public/..%2f..%2fadmin`
**When** le verdict est calcule
**Then** l'acces est refuse en `403 scope_denied` : la forme canonique vaut `/admin`, que le scope ne couvre pas. Le parseur URL normalise `..` et `%2e%2e`, jamais `%2f` ni `%5c` : c'est exactement l'ecart qu'exploitait l'attaque

### AC-44.2 La contre-oblique encodee ne contourne pas non plus

**Given** le meme scope et une requete portant `%5c` en guise de separateur
**When** le verdict est calcule
**Then** l'acces est refuse : la canonicalisation remplace `\` par `/` avant resolution des segments

### AC-44.3 Le double encodage est couvert

**Given** une requete portant `%252f`
**When** la forme canonique est calculee
**Then** le decodage percent est repete jusqu'au point fixe, au plus trois tours, et le verdict porte sur la forme finale. Au-dela, voir AC-44.15

### AC-44.4 Cas legitime GitLab : un identifiant contenant un slash encode reste autorise

**Given** un scope `GET:/api/v4/projects/*` et une requete sur `/api/v4/projects/groupe%2Fprojet`
**When** le verdict est calcule
**Then** l'acces est autorise : la forme brute et la forme canonique `/api/v4/projects/groupe/projet` sont toutes deux couvertes par le wildcard.

C'est le critere qui interdit les deux voies naturelles ecartees par l'ADR : refuser `%2f` casserait GitLab, Artifactory, Nexus et toute API dont un identifiant contient un `/` ; decoder avant de forwarder casserait les memes APIs plus profondement, en emettant silencieusement une autre route

### AC-44.5 Table de canonicalisation

**Given** les entrees `/v1//items`, `/v1/./items`, `/v1/a/../items`, `/v1\items` et `//v1/items`
**When** la forme canonique est calculee
**Then** chacune produit la forme attendue par la regle : slashes repetes ecrases, `\` remplace par `/`, segments `.` et `..` resolus selon la RFC 3986 §5.2.4

### AC-44.6 Un caractere de controle ou un octet NUL apres decodage est rejete

**Given** une requete dont le chemin contient `%00` ou un caractere de controle une fois decode
**When** la requete est traitee
**Then** la reponse est `403 scope_denied` avec `X-FGP-Source: proxy`. Aucune API ne route la-dessus, et c'est un vecteur de troncature classique

### AC-44.7 NON-REGRESSION : un chemin sans encodage donne le meme verdict qu'avant

**Given** un corpus de chemins ordinaires, sans percent-encoding ni segment relatif
**When** le verdict est calcule
**Then** il est identique a celui du controle sur la seule forme brute. La regle des deux formes ne doit rien changer au cas nominal, sans quoi elle casserait des blobs en circulation

### AC-44.8 Les deux modes de livraison du blob produisent la meme chaine

**Given** la requete `/v1//public//x`, presentee une fois en mode URL et une fois en mode header
**When** le verdict est calcule dans chaque mode
**Then** les deux verdicts sont identiques.

Auparavant le mode URL reconstruisait le chemin par `"/" + segments.slice(1).join("/")` apres un `filter(Boolean)`, ce qui ecrasait les slashes repetes et supprimait le slash final, tandis que le mode header prenait `url.pathname` brut : **un seul blob, deux surfaces d'autorisation**. C'est la condition d'existence de G2

### AC-44.9 L'emission est la forme brute, octet pour octet

**Given** une requete autorisee dont le chemin porte du percent-encoding
**When** le forward a lieu
**Then** la cible recoit le chemin **tel que presente au proxy**, sans decodage ni normalisation. C'est la garantie que la regle des deux formes ne rouvre pas l'ADR-0006 : le controle s'elargit, l'emission ne bouge pas

### AC-44.10 La regle est monotone : elle ne peut jamais ouvrir un acces

**Given** un corpus de requetes dont le verdict est connu sous le controle de la seule forme brute
**When** le controle des deux formes est applique
**Then** aucune requete refusee ne devient autorisee. Ce critere protege la propriete structurelle : ajouter une forme de verification ne doit jamais elargir l'ensemble autorise, quelle que soit la forme ajoutee plus tard

### AC-44.11 Un scope en correspondance exacte portant du percent-encoding devient plus strict

**Given** un scope `GET:/projects/groupe%2Fprojet` sans wildcard et la requete correspondante
**When** le verdict est calcule
**Then** l'acces est refuse, la forme canonique `/projects/groupe/projet` n'etant pas couverte. C'est le cout ergonomique assume de la decision, il concerne les scopes sans wildcard et il doit etre teste pour que personne ne le prenne plus tard pour un bug

### AC-44.12 L'URL sortante est construite par l'API URL, jamais par concatenation

**Given** un `target` portant un chemin de base et une requete sur un chemin proxy
**When** l'URL sortante est construite
**Then** l'origine et le chemin de base viennent du `target` valide, le chemin proxy est ajoute, la query est posee explicitement, et le resultat ne depend d'aucune concatenation de chaines. La forme du `target` ayant deja ete contrainte par AC-43.1 a AC-43.6, cette construction est deterministe

### AC-44.13 Le chemin proxy ne peut pas etre avale par le target

**Given** un `target` dont le chemin de base se termine par un ou plusieurs slashes
**When** l'URL sortante est construite pour un chemin proxy donne
**Then** le chemin proxy est integralement present dans l'URL emise. Un chemin scope qui disparait de la requete emise est la forme la plus dangereuse de divergence entre ce qui est controle et ce qui part

### AC-44.14 Un chemin indecodable est refuse

**Given** un scope `GET:/v1/apps/ok/*` ou `*:*`, et une requete dont le chemin porte un echappement invalide : `%` seul, `%zz`, `%FF`, `%u002f`, ou `%25FF` qui le revele au second decodage
**When** le verdict est calcule, en mode URL comme en mode header
**Then** l'acces est refuse sur l'axe `invalid_path`, le proxy repond 403 `scope_denied` et rien ne part vers la cible. `/v1/apps/ok/%FF/..%2F..%2Fautre` est le cas de reference : l'echappement invalide ne doit jamais masquer la traversee qui le suit

### AC-44.15 Un encodage trop profond est refuse

**Given** un chemin encore encode apres trois tours de decodage
**When** le verdict est calcule
**Then** l'acces est refuse sur l'axe `invalid_path`. Un chemin qui atteint son point fixe en trois tours est juge normalement sur sa forme finale

### AC-44.16 Un % litteral encode reste autorise

**Given** un scope `GET:/v1/apps/ok/*` et une requete sur `/v1/apps/ok/100%25`
**When** le verdict est calcule
**Then** l'acces est autorise et le chemin est emis tel que presente. Le `%` litteral ne masque rien : `/v1/apps/ok/100%25/..%252F..%252Fautre` est refuse sur l'axe `path_encoded`. `50%25de` est refuse, il est indiscernable d'un double encodage de `%de`

---

## AC-45 : En-tetes entrants et provenance (garantie G3)

Ref : `docs/adr/0009-politique-de-sortie-du-proxy.md` §1 (G3) et §5, `docs/specs.md` §11.2, §18.1.

La decision est une **denylist par classe**, pas une allowlist : il n'existe pas de liste finie d'en-tetes utiles a toutes les APIs, et une allowlist casserait l'agnosticisme aussi surement qu'une allowlist d'hotes.

### AC-45.1 L'`Authorization` de l'appelant n'atteint pas l'upstream

**Given** un blob en mode `header:{name}` ou en mode `headers`, cas ou l'auth du blob n'ecrase pas `Authorization`, et un appelant qui pose son propre `Authorization`
**When** le forward a lieu
**Then** la cible ne recoit pas cet en-tete.

C'est la classe qui porte la vraie decision. La promesse de FGP est que **l'appelant ne detient pas le credential de l'API cible**. Laisser passer son `Authorization` permet d'atteindre l'upstream avec une identite que le blob n'a jamais accordee, sur une API acceptant plusieurs schemas d'authentification : une escalade de privilege qui contourne entierement le modele de scopes

### AC-45.2 Le `Cookie` de l'appelant n'est pas transmis

**Given** un appelant qui pose un `Cookie`
**When** le forward a lieu
**Then** la cible ne le recoit pas

### AC-45.3 Les en-tetes hop-by-hop ne sont pas transmis

**Given** un appelant qui pose `Connection`, `Keep-Alive`, `Proxy-Authenticate`, `Proxy-Authorization`, `Proxy-Connection`, `TE`, `Trailer`, `Transfer-Encoding` et `Upgrade`
**When** le forward a lieu
**Then** aucun n'atteint la cible. Aucun proxy conforme ne les relaie (RFC 9110 §7.6.1), et c'est la matiere premiere du request smuggling

### AC-45.4 Les en-tetes nommes par `Connection` sont retires aussi

**Given** un appelant qui pose `Connection: X-Custom-A, X-Custom-B` et les deux en-tetes correspondants
**When** le forward a lieu
**Then** `X-Custom-A` et `X-Custom-B` sont retires en plus de `Connection`. Ne retirer que l'en-tete `Connection` lui-meme laisserait passer exactement ce qu'il designe

### AC-45.5 Les en-tetes de provenance ne sont pas transmis

**Given** un appelant qui pose `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Real-IP` et `Forwarded`
**When** le forward a lieu
**Then** aucun n'atteint la cible, et FGP n'en pose aucun de son cru. En relayer un forge pollue les logs de l'upstream ; en poser un vrai divulguerait l'IP de l'appelant a la cible, ce qu'un proxy stateless n'a pas a faire sans qu'on le lui demande

### AC-45.6 Tout en-tete prefixe `X-FGP-` est retire

**Given** un appelant qui pose `X-FGP-Key`, `X-FGP-Blob` et un `X-FGP-Inconnu`
**When** le forward a lieu
**Then** les trois sont retires. La regle porte sur le prefixe, pas sur une liste : ils appartiennent au protocole du proxy, pas a l'upstream

### AC-45.7 `Host` est retire

**Given** un appelant qui pose un `Host`
**When** le forward a lieu
**Then** il est retire et le runtime resout l'hote de la cible

### AC-45.8 AGNOSTICISME : un en-tete applicatif quelconque est bien transmis

**Given** un appelant qui pose `Accept`, `Range`, `If-None-Match`, `Idempotency-Key`, `X-GitHub-Api-Version` et un en-tete proprietaire inconnu
**When** le forward a lieu
**Then** tous atteignent la cible inchanges. C'est le critere qui interdit de transformer la denylist en allowlist a la premiere alerte de securite

### AC-45.9 L'en-tete d'auth du blob ecrase celui de l'appelant portant le meme nom

**Given** un blob dont l'AuthSpec pose `X-API-Key`, et un appelant qui pose lui aussi `X-API-Key`
**When** le forward a lieu
**Then** la cible recoit la valeur du blob, jamais celle de l'appelant

### AC-45.10 Le strip transport passe en dernier et ecrase tout

**Given** un blob dont l'AuthSpec tenterait de poser `Host` ou un en-tete hop-by-hop
**When** le forward a lieu
**Then** ces en-tetes sont retires malgre tout. L'ordre est : strip des en-tetes de l'appelant, puis pose des en-tetes d'auth du blob, puis strip transport final. Inverser les deux premieres passes supprimerait l'`Authorization` legitime issu du blob

### AC-45.11 OBSOLETE, remplace par AC-60.1 a AC-60.5

Enonce d'origine : « la variable absente ou a `0`, une requete portant un `X-Forwarded-For` forge, l'IP retenue vient de l'adresse du pair, jamais de l'en-tete ».

**Faux depuis l'ADR-0012 D4.** A zero saut declare, la **presence** d'un en-tete de provenance n'est plus ignoree : elle invalide l'adresse du pair et ne donne plus aucune resolution. L'arbitrage d'origine (« une IP fausse dans un journal est pire qu'une IP absente ») est conserve et etendu, c'est sa conclusion operationnelle qui change.

### AC-45.12 OBSOLETE, remplace par AC-60.6 a AC-60.8

Enonce d'origine : la n-ieme adresse de `X-Forwarded-For` en partant de la droite. **Toujours vrai**, repris a l'identique par AC-60.6 et AC-60.7, et conserve ici pour ne pas decaler la numerotation de la serie.

### AC-45.13 OBSOLETE, et **il etait faux avant meme le lot v6**

Enonce d'origine : « la variable a `1` et un `X-Forwarded-For` ne portant qu'une seule adresse, forgee par l'appelant, l'adresse du pair est retenue ».

**Ce comportement n'a jamais existe dans le code.** Avec un saut declare et une liste d'un seul element, l'index calcule vaut zero, qui est valide : l'implementation a toujours retenu cette unique entree, et c'est le comportement correct, la liste etant juste assez longue pour un saut. Le critere decrivait un repli que personne n'avait ecrit.

**Pourquoi la contradiction a survecu a deux lots.** Le test qui pretendait le couvrir, dans `tests/testu/logs-ip.test.ts`, s'intitulait `AC-45.10` (un critere qui parle d'autre chose, le strip transport) et son assertion, `1.2.3.4`, contredisait son propre intitule, « retombe sur remoteAddr ». Un critere faux et un test mal numerote dont l'intitule mentait : aucun des deux ne pouvait reveler l'autre. C'est l'argument concret pour la regle de nommage, un test porte le numero du critere qu'il verifie, sans quoi la couverture n'est plus verifiable.

Remplace par AC-60.8 (liste juste assez longue, entree retenue) et AC-60.9 (liste trop courte, aucune resolution).

### AC-45.14 Modifie : l'IP stockee reste tronquee, **quand elle est stockee**

**Given** une origine etablie, sous n'importe laquelle des configurations ci-dessus
**When** une entry de log est ecrite
**Then** l'IP y figure tronquee en /24 pour IPv4 ou /48 pour IPv6, jamais en clair.

La troncature est inchangee. Ce qui change est le cas de l'origine non etablie, ou le champ est desormais absent au lieu de porter la troncature d'un repli : voir AC-61.1 a AC-61.7

---

## AC-46 : Query non contrainte et verdict unifie (etat du lot de securite)

Ref : `docs/adr/0009-politique-de-sortie-du-proxy.md` §1 (G4) et §4, `docs/specs.md` §18.4.

**Serie datee.** Ces criteres decrivent l'etat livre par le lot de securite, ou le seul etat atteignable de G4 est « transmis librement ». Un critere d'acceptation date de sa decision : ils ne sont pas reecrits retroactivement.

**Ce que la v5 change**, sans que ces criteres deviennent faux : AC-46.1 et AC-46.5 restent vrais pour tout `ScopeEntry` sans `queryFilters`, qui est le cas de tous les blobs v2 a v4 et de la majorite des v5. Leur enonce doit simplement etre lu comme conditionne a l'absence de `queryFilters` sur le scope evalue. AC-46.3 change de message, pas de comportement (§19.7). AC-46.2, AC-46.4 et AC-46.6 sont inchanges. La serie AC-51 et suivantes couvre le cas contraint.

### AC-46.1 La query n'est pas contrainte par les scopes, et le verdict le dit

**Given** un blob scope `GET:/v1/items` et une requete `GET /v1/items?action=delete&scope=all`
**When** le verdict est calcule
**Then** l'acces est autorise, et le verdict porte un champ indiquant que la query n'est **pas** contrainte. Ce champ existe des ce lot, avec une seule valeur atteignable, precisement pour que la feature `queryFilters` s'y branche sans nouveau point de decision

### AC-46.2 PARITE : le testeur de scopes et le proxy rendent le meme verdict

**Given** la requete `/v1/items?action=delete` et le scope `GET:/v1/items`
**When** on compare le verdict affiche par le testeur de l'UI a la reponse du proxy
**Then** les deux disent « autorise ».

Avant ce lot, le testeur repondait « Acces refuse » la ou la production repondait 200. **Un outil de verification qui se trompe dans le sens permissif est pire que pas d'outil.** La cause n'etait pas le code du testeur mais le fait qu'il possedait sa propre lecture des scopes, en parallele de celle du proxy

### AC-46.3 Un `?` dans un pattern de scope est refuse a la generation

**Given** un scope `GET:/v1/items?safe=1` envoye a `POST /api/generate`
**When** la generation est demandee
**Then** la reponse est `400 invalid_scope`. Un scope syntaxiquement mort dont l'auteur croit qu'il contraint quelque chose est le pire des deux mondes

### AC-46.4 Un `?` dans un pattern reste accepte au dechiffrement, et n'est jamais matche

**Given** un blob en circulation portant un pattern avec un `?`, presente au proxy
**When** le blob est dechiffre puis une requete evaluee
**Then** le blob est accepte, ses autres scopes fonctionnent, et le pattern portant le `?` ne matche jamais rien.

Refuser ce blob casserait des acces vivants sur leurs autres scopes pour un gain de securite nul : un pattern qui ne peut rien autoriser n'est pas dangereux. La regle generale est celle de l'ADR-0006 appliquee a la validation, **on refuse ce qui peut nuire, on ne casse pas ce qui est seulement inutile**

### AC-46.5 La query est transmise a la cible telle quelle

**Given** une requete autorisee portant une query
**When** le forward a lieu
**Then** la cible recoit la chaine de query inchangee, et le proxy n'en retire ni n'en ajoute aucun parametre

### AC-46.6 STRUCTUREL : une seule fonction d'autorisation

**Given** le proxy et le highlight du testeur cote navigateur
**When** on trace quelle fonction chacun appelle pour decider
**Then** les deux appellent la meme fonction exportee, qui prend le chemin brut avec sa query eventuelle et retourne un verdict.

C'est le critere qui rend le mensonge d'AC-46.2 impossible plutot que corrige. **Trois lectures des scopes ne peuvent pas rester d'accord dans le temps, une seule ne peut pas diverger.** La troisieme lecture, le handler serveur de test, a ete supprimee (AC-49)

---

## AC-47 : Plafonds de corps et de decompression

Ref : `docs/adr/0010-politique-limites-ressources.md` D5, D6, D7 et plan lot 1, `docs/specs.md` §18.5.

Toutes ces limites decoulent du critere D0 : **aucune primitive optionnelle ne doit couter plus cher que la derivation de cle obligatoire deja presente sur le chemin**, soit environ 11,6 ms.

### AC-47.1 `bodyLimit` par defaut sur `/api/*`

**Given** un corps de plus de 64 Ko envoye a `POST /api/generate`
**When** la requete est traitee
**Then** la reponse est `413 payload_too_large` avec `X-FGP-Source: proxy`. Une configuration produisant un blob de 4 096 caracteres base64url pese au plus environ 45 Ko de JSON : tout ce qui depasse echouerait de toute facon en `blob_too_large`, le refuser plus tot ne coute rien a l'appelant

### AC-47.2 Paliers resserres par route

**Given** des corps depassant respectivement 8 Ko sur `/api/decode`, 16 Ko sur `/api/share/decode`, et 4 Ko sur `/api/list-apps` et `/api/list-addons`
**When** chaque requete est traitee
**Then** chacune repond `413`. Chaque palier est dimensionne sur ce que la route transporte reellement : un blob plus une cle, un `encoded`, un token plus un nom d'application

### AC-47.3 Le champ `encoded` est plafonne a 8 192 caracteres

**Given** un `encoded` de 8 193 caracteres envoye a `POST /api/share/decode`
**When** la requete est traitee
**Then** la reponse est `400`. Ce payload n'a qu'un transport, le parametre d'URL `/?c=...`, et 8 192 est la limite de fait des serveurs en frontal : au-dela, le lien de partage est deja casse en tant que lien

### AC-47.4 Le corps bufferise du proxy est plafonne a 512 Ko

**Given** un blob avec body filter actif et une requete portant un corps de 1 Mo
**When** la requete est traitee
**Then** la reponse est `413 payload_too_large`. `JSON.parse` de 337 Ko coute 0,92 ms, donc 512 Ko environ 1,4 ms, un ordre de grandeur sous les 11,6 ms de la derivation obligatoire

### AC-47.5 NON-REGRESSION : sans body filter ni capture detailed, le corps reste en flux

**Given** un blob **sans** body filter et **sans** capture detailed, et une requete portant un corps de 2 Mo
**When** le forward a lieu
**Then** la cible recoit les 2 Mo, et le corps n'a jamais ete mis en memoire.

**C'est le critere le plus important de cette serie.** Le plafond doit s'appliquer la ou le corps est deja lu, pas au transit. Le poser au mauvais endroit casserait les gros uploads a travers le proxy et introduirait precisement la consommation memoire qu'on cherche a eviter, tout en contredisant le proxy transparent (ADR-0006)

### AC-47.6 Le `bodyLimit` n'est jamais monte sur `*`

**Given** l'inventaire des chemins sur lesquels le middleware est monte
**When** on le compare a la liste des routes servies par FGP
**Then** le middleware est monte sur une liste explicite et jamais sur un motif fourre-tout. Meme parti que celui deja pris pour les en-tetes de securite, et pour la meme raison : la route proxy transmet le corps en streaming, un montage global le mettrait en tampon

### AC-47.7 Quand seule la capture detailed a besoin du corps, la lecture est plus courte

**Given** un blob avec capture detailed active et **sans** body filter
**When** un corps depassant `FGP_LOGS_DETAILED_MAX_KB` est presente
**Then** la lecture s'arrete au plafond, l'entree detailed est marquee `truncated` sans corps chiffre, et la requete est forwardee entiere a l'amont, jamais refusee. Lire 512 Ko pour n'en garder que 32 Ko serait du gaspillage sur le chemin chaud

### AC-47.8 Toute decompression est bornee en sortie

**Given** une bombe gzip de 3 Ko se decompressant en 3 Mo, presentee comme blob puis comme `encoded` de partage
**When** la decompression est tentee
**Then** les deux sont rejetees des que la sortie cumulee depasse 128 Ko, et la memoire du processus ne monte pas.

Le ciphertext d'un blob vaut au plus 3 044 octets, donc 128 Ko autorise un ratio de 42:1 quand du JSON de configuration compresse a 10 ou 15:1, tout en coupant d'un facteur 24 le ratio gzip maximal mesure a 1 029:1. Sur `/api/share/decode`, l'amplification passe de 1 200:1 a 16:1

### AC-47.9 NON-REGRESSION : l'aller-retour nominal de compression fonctionne

**Given** une configuration realiste
**When** on chiffre puis dechiffre un blob, et on encode puis decode un partage
**Then** les deux aller-retours sont fideles. Une borne de decompression posee trop bas casserait les configurations legitimes les plus grosses

### AC-47.10 Les refus de taille sont des reponses FGP, pas des reponses upstream

**Given** un `413` et un `400` produits par ces plafonds
**When** on inspecte la reponse
**Then** elle porte `X-FGP-Source: proxy` et la shape `{error, message}`. Le proxy transparent n'est pas entame : ces codes sont produits par FGP et se declarent comme tels

### AC-47.11 Parite OpenAPI/comportement reel pour le 415 unsupported_media_type

**Given** les sept routes `/api/*` qui acceptent un corps (`generate`, `decode`, `share/encode`, `share/decode`, `list-apps`, `list-addons`, `test-proxy`)
**When** on compare, pour chaque operation, le `415 unsupported_media_type` declare dans l'OpenAPI genere au comportement reel obtenu en appelant la route sans Content-Type JSON
**Then** les deux coincident exactement : aucune operation ne declare le code sans le servir, aucune ne le sert sans le declarer. `GET /api/salt` n'a pas de corps, elle ne declare et ne sert jamais ce code

### AC-47.12 Un Content-Type JSON valide laisse juger le corps, pas le format

**Given** une requete `POST /api/generate` avec `Content-Type: application/json` et un corps JSON syntaxiquement valide mais qui ne satisfait pas le schema attendu (champs requis manquants)
**When** la requete est traitee
**Then** la reponse est `400 invalid_body`, jamais `415`. Le controle de type de media ne regarde que l'en-tete `Content-Type`, jamais le contenu : une fois le format accepte, tout refus qui suit porte sur le contenu, pas sur le format. C'est la frontiere que ce changement introduit, `415` dit qu'on ne sait pas lire ce format, `400 invalid_body` dit que le JSON a ete lu et qu'il ne convient pas

---

## AC-48 : Dialecte regex, ancrage et budgets de denombrement

Ref : `docs/adr/0010-politique-limites-ressources.md` D2, D3, D4 et plan lot 2, `docs/limits.md`.

Trois couches, du plus au moins solide : le plafond de la valeur testee (ne depend d'aucune analyse du motif, ne peut pas se tromper), le dialecte (heuristique, jamais seul), le plafond de denombrement. **La couche 2 est une analyse statique ecrite a la main, donc un parseur, donc susceptible de bugs** : c'est la dette assumee de l'ADR, et la raison pour laquelle les deux autres couches existent.

### AC-48.1 Le corpus catastrophique connu est refuse

**Given** les motifs `^(a+)+$`, `^(a|a)*$`, `^(a*)*$`, `^(?:a+)+$`, `(x+x+)+y` et `^(a+){10}$`
**When** le dialecte est evalue
**Then** tous sont refuses. `^(a+)+$` coute 3 248 ms sur 29 caracteres et 37 900 ms sur 31 : c'est la classe que la regle « aucun quantificateur applique a un groupe » elimine

### AC-48.2 Le corpus legitime passe

**Given** les motifs `^v\d+\.\d+\.\d+$`, `^refs/heads/[a-z0-9._/-]+$` et `^(main|develop)$`
**When** le dialecte est evalue
**Then** tous sont acceptes. Un dialecte qui refuserait ces trois motifs rendrait le type `regex` inutilisable, et la perte serait reelle : un tableau de 16 `stringwildcard` absorbe l'alternation mais ni les classes de caracteres ni la repetition bornee

### AC-48.3 PIEGE DE PARSEUR : parentheses echappees

**Given** le motif `\(a+\)+`
**When** le dialecte est evalue
**Then** il est accepte : ce ne sont pas des groupes, donc le quantificateur ne s'applique pas a un groupe. Un analyseur naif le refuserait

### AC-48.4 PIEGE DE PARSEUR : parentheses en classe de caracteres

**Given** le motif `[(]a+`
**When** le dialecte est evalue
**Then** il est accepte : la parenthese est un caractere litteral a l'interieur d'une classe

### AC-48.5 PIEGE DE PARSEUR : accolade litterale non quantificateur

**Given** un motif contenant une `{` qui n'ouvre pas un quantificateur valide
**When** le dialecte est evalue
**Then** elle est traitee comme un caractere litteral et non comme une borne de repetition

### AC-48.6 Source de plus de 200 caracteres refusee

**Given** une source de regex de 201 caracteres
**When** le dialecte est evalue
**Then** elle est refusee

### AC-48.7 Borne de repetition superieure a 100 refusee

**Given** un motif portant `{2,101}`
**When** le dialecte est evalue
**Then** il est refuse ; `{2,100}` passe

### AC-48.8 Plus de trois quantificateurs refuses

**Given** un motif a 4 quantificateurs
**When** le dialecte est evalue
**Then** il est refuse. `^a*a*a*b$` en contient 3 et coute 2,54 ms sur 128 caracteres ; le meme motif a 4 quantificateurs coute 82,6 ms, a 5 il coute 2 209 ms. Le seuil est place la ou le pire cas mesure tient dans le budget D0

### AC-48.9 Backreferences et lookarounds refuses

**Given** des motifs portant `\1`, `(?=`, `(?!`, `(?<=` et `(?<!`
**When** le dialecte est evalue
**Then** tous sont refuses

### AC-48.10 FAILLE CORRIGEE : l'evaluation est ancree

**Given** un filtre `{"type":"regex","value":"main"}` et la valeur testee `not-main-at-all`
**When** le filtre est evalue
**Then** il **ne matche pas**. Le moteur recoit toujours `^(?:source)$`.

Avant l'ancrage, `RegExp.test` faisait du sous-chaine et ce filtre autorisait `not-main-at-all` : **un predicat de permission qui matche en sous-chaine est un contournement de scope qui attend son heure**. L'ancrage par enveloppement ne resserre jamais dans le mauvais sens, un ancien blob devient plus strict, jamais plus permissif

### AC-48.11 La valeur testee par une regex est plafonnee a 128 caracteres

**Given** une valeur de 129 caracteres et un filtre `regex` qui la matcherait
**When** le filtre est evalue
**Then** il echoue, donc l'acces est refuse.

C'est la couche porteuse : le backtracking est exponentiel ou polynomial en la longueur de l'entree, le meme motif coutant 181,9 ms sur 1 000 caracteres, 6,78 ms sur 256 et 2,54 ms sur 128. Ce plafond ne depend d'aucune analyse du motif et ne peut donc pas se tromper. Echec ferme, jamais ouvert, mais c'est un changement de comportement sur des blobs existants : une valeur entre 128 et 1 000 caracteres refuse desormais l'acces

### AC-48.12 Au plus 4 valeurs `regex` par blob

**Given** un blob **forge** portant 5 valeurs `regex`, puis un portant 4
**When** ils sont dechiffres
**Then** le premier est refuse, le second accepte. Quatre evaluations a 2,54 ms font 10,2 ms, soit exactement le budget D0, quand le maximum structurel avant plafond etait de 1 280 evaluations

### AC-48.13 Un `and` de plus de 8 elements est refuse

**Given** un blob forge portant un `and` de 9 conditions
**When** il est dechiffre
**Then** il est refuse. La largeur d'un `and` n'avait auparavant **aucune borne superieure**, seul le minimum de 2 etait verifie

### AC-48.14 Au plus 256 `ObjectValue` par blob

**Given** un blob forge dont le total d'`ObjectValue`, imbrications comprises, depasse 256
**When** il est dechiffre
**Then** il est refuse

### AC-48.15 Les budgets sont globaux au blob, pas par filtre ni par portee

**Given** un blob repartissant ses valeurs `regex` sur plusieurs filtres et plusieurs scopes de facon a en totaliser 5
**When** il est dechiffre
**Then** il est refuse. Un plafond par filtre laisserait la structure multiplicative intacte : c'est le comptage global qui borne le cout d'une requete

### AC-48.16 `any` est restreint aux valeurs scalaires

**Given** un blob forge portant `{"type":"any","value":{"a":1}}` puis `{"type":"any","value":[1,2]}`
**When** il est dechiffre
**Then** les deux sont refuses, et `string`, `number`, `boolean` et `null` restent acceptes.

Deux raisons, pas une. Le cout : 1 280 comparaisons sur un sous-arbre de 770 Ko coutent 2 956 ms, contre 0,16 ms sur des scalaires, **sans une seule expression reguliere**. Et surtout la correction : `JSON.stringify` depend de l'ordre d'insertion des cles, qui vient du serialiseur de l'appelant, donc `JSON.stringify({a:1,b:2}) === JSON.stringify({b:2,a:1})` vaut `false`. **Ce n'est pas un predicat de permission, c'est un tirage**

### AC-48.17 Une regex hors dialecte a son propre code d'erreur

**Given** un blob dont une regex sort du dialecte
**When** le proxy le dechiffre
**Then** la reponse est `400 unsupported_regex`, jamais `401 invalid_credentials`. Renvoyer une erreur de credentials enverrait le porteur verifier sa cle, qui est bonne : c'est un diagnostic mensonger. Le message doit dire que le blob est a regenerer avec un motif plus simple

### AC-48.18 Les limites sont verifiees au dechiffrement, pas seulement a la generation

**Given** un blob **forge hors ligne** avec `encryptBlob`, violant chacune des limites AC-48.6 a AC-48.16
**When** il est dechiffre
**Then** chacun est refuse.

**Le salt serveur est public par conception** : `GET /api/salt` le retourne en clair parce que le navigateur en a besoin pour dechiffrer les bodies detailles. N'importe qui derive une cle et fabrique un blob arbitraire hors ligne. **Une limite posee uniquement a la generation est decorative.** Ces criteres ne se testent donc jamais via `/api/generate`

### AC-48.19 `/api/test-proxy` valide les scopes avant toute evaluation

**Given** un `POST /api/test-proxy` portant le motif `^(a+)+$`
**When** la requete est traitee
**Then** la reponse est `400` et **aucune expression reguliere n'a ete compilee ni evaluee**. La reponse doit arriver en moins de 100 ms : le critere n'est pas seulement le code de retour, c'est que le vecteur de 37,9 secondes ne s'est pas exprime

### AC-48.20 BUDGET DE TEMPS : un motif du corpus catastrophique ne s'evalue jamais

**Given** les motifs d'AC-48.1
**When** ils traversent la validation
**Then** la validation les refuse en un temps negligeable. Ce critere mesure que le refus precede l'evaluation, ce qu'une simple assertion sur le code de retour ne prouverait pas

---

## AC-49 : Surface d'API, absence de `/api/test-scope`

Ref : `docs/adr/0010-politique-limites-ressources.md` D1 et plan 2.6, `docs/specs.md` §12.5.

**Formule au present.** Ces criteres enoncent que la route n'existe pas, et non qu'elle a ete retiree : un critere qui raconte une suppression devient du bruit historique des que plus personne ne se souvient de ce qui existait avant.

### AC-49.1 `POST /api/test-scope` n'existe pas

**Given** une requete `POST /api/test-scope`
**When** elle est traitee
**Then** la reponse est `404`

### AC-49.2 `/api/test-scope` ne figure pas dans la specification OpenAPI

**Given** `GET /api/openapi.json`
**When** on inspecte les chemins declares
**Then** `/api/test-scope` n'y figure pas. Une route absente du code mais presente dans la spec publiee est une promesse d'API qui echoue a l'appel

### AC-49.3 Le test de scope de l'UI n'emet aucun appel reseau

**Given** l'utilisateur qui saisit une methode et un chemin dans le testeur de scopes
**When** le verdict s'affiche
**Then** aucune requete n'est emise vers le serveur : l'evaluation a lieu dans le navigateur, sur la fonction d'autorisation partagee (AC-46.6).

C'est ce qui rend la route serveur inutile. Maintenir une copie serveur d'une logique que le produit execute deja cote navigateur, c'est payer une surface d'attaque publique et non authentifiee pour zero valeur

### AC-49.4 `/api/test-proxy` demeure et reste la voie de migration

**Given** un integrateur tiers qui aurait cable la route supprimee
**When** il cherche un remplacement
**Then** `POST /api/test-proxy` existe et teste la configuration de bout en bout. La suppression a un impact produit nul, mais un impact potentiel sur un integrateur externe : la voie de repli doit rester testee

---

## AC-50 : Derivation de cle, cout et cache

Ref : `docs/adr/0010-politique-limites-ressources.md` D8 et plan 1.1, 1.6, 3.1.

La derivation PBKDF2 coute 11,60 ms de CPU pur et fixe le plancher de cout d'une requete proxy. Elle est le critere de dimensionnement de tout le reste (D0).

### AC-50.1 Une seule derivation par requete proxy

**Given** une requete proxy sur un blob avec `logs.detailed` actif, cas qui a besoin de la cle deux fois
**When** la requete est traitee
**Then** la derivation n'a lieu **qu'une fois**. La cle derivee descend par le contexte au lieu d'etre recalculee pour chiffrer le body detailed. C'est 11,60 ms jetes par requete, sans le moindre benefice, et sans aucune contrepartie a le corriger

### AC-50.2 SECURITE : la table de cache ne contient jamais la cle client en clair

**Given** un cache peuple par plusieurs derivations
**When** on inspecte ses cles d'index et ses valeurs
**Then** l'index est une empreinte `SHA-256(clientKey || 0x00 || serverSalt)` et la valeur un `CryptoKey` non extractible. La cle client n'apparait nulle part. L'exposition marginale par rapport a l'existant est la duree de retention, pas la nature de la donnee

### AC-50.3 Le cache est borne en capacite

**Given** un cache de capacite 512 et une 513-ieme entree
**When** elle est inseree
**Then** la plus ancienne est evincee. Le cache convertit une pression CPU en pression memoire, d'ou la borne dure

### AC-50.4 Une entree expiree est purgee et rederivee

**Given** une entree inactive depuis plus de 10 minutes
**When** la meme cle est presentee a nouveau
**Then** l'entree est purgee et la cle rederivee, sans erreur.

Le TTL court n'est pas seulement de l'hygiene memoire. Un hit est mesurablement plus rapide qu'un miss, ce qui constitue un **canal auxiliaire par le temps** : un oracle indiquant si une cle client donnee a ete vue recemment par ce processus. Severite faible, les cles faisant 24 caracteres au minimum et l'oracle revelant une recence et non une valeur, mais c'est une raison de garder le TTL court plutot qu'une propriete a decouvrir plus tard

### AC-50.5 Le cache n'est jamais une dependance de correction

**Given** un cache vide, un cache plein, et un cache purge entre deux requetes
**When** les memes requetes sont rejouees dans les trois etats
**Then** les reponses sont identiques : c'est un cache, jamais un etat dont depend la correction du produit. L'argument tenait quand le cache etait par isolate et ephemere sur Deno Deploy, il tient aussi sur le processus unique et durable de Node (ADR-0011)

### AC-50.6 Le cache n'abaisse pas le cout d'un attaquant

**Given** un trafic legitime reutilisant une meme cle, puis un trafic utilisant des cles aleatoires
**When** on observe les derivations
**Then** le premier rate le cache une seule fois, le second le rate a 100 %.

Ce critere existe pour empecher qu'on vende le cache pour ce qu'il n'est pas. **Il ne deplace pas le plafond de l'attaquant**, il rend le trafic legitime quasi gratuit, donc il augmente la charge utile qu'une instance sous attaque peut continuer d'absorber. C'est le bon gain, ce n'est pas celui qu'on croit acheter

### AC-50.7 Une cle hors format est refusee avant toute derivation

**Given** un `X-FGP-Key` de 5 caracteres, puis un contenant une espace
**When** la requete proxy est traitee
**Then** la reponse est `401` et **aucune derivation n'a lieu**. Une cle qui n'aurait jamais pu generer de blob ne peut dechiffrer aucun blob : la rejeter avant PBKDF2 est gratuit. Le controle est celui deja applique a `/api/generate`, 24 a 256 caracteres ASCII imprimables

### AC-50.8 Un blob structurellement trop court est refuse avant toute derivation

**Given** un blob de moins de 48 octets decodes, soit moins que l'IV de 12 octets plus le tag GCM de 16 octets plus un flux gzip minimal
**When** la requete est traitee
**Then** elle est refusee sans derivation

### AC-50.9 Ce que la pre-validation ne fait pas

**Given** un attaquant envoyant des cles de 24 caracteres bien formees et aleatoires
**When** il inonde l'instance
**Then** chaque requete paie la derivation complete.

Critere ecrit pour figer une **non-propriete**. La pre-validation filtre les sondes malformees et les erreurs de configuration, elle ne deplace pas le plafond de requetes par seconde. C'est de l'hygiene, pas une defense, et le confondre avec une defense conduirait a ne pas poser la limitation de debit la ou elle doit l'etre (§18.6)

### AC-50.10 Le timer de purge n'est pas conditionne a la feature logs

**Given** une instance avec `FGP_LOGS_ENABLED` a l'arret
**When** des entrees de cache expirent
**Then** elles sont purgees. Le timer de purge existant etait conditionne a l'activation des logs : y accrocher le cache de cles sans l'en sortir laisserait la table croitre jusqu'a sa capacite sans jamais respirer

### AC-50.11 Le nombre d'iterations PBKDF2 ne bouge pas

**Given** les blobs en circulation
**When** on inspecte le parametre de derivation
**Then** il vaut toujours 100 000.

Critere de **non-changement**, ecrit parce que baisser ce nombre est le geste tentant et le mauvais. Le parametre n'est pas porte par le blob : le changer invalide tous les blobs en circulation. Et l'argument « la cle est a haute entropie donc l'etirement ne sert a rien » ne tient plus depuis le BYOK, qui accepte des cles fournies par l'utilisateur a partir de 24 caracteres. Faire evoluer ce parametre demanderait un blob transportant ses propres parametres de KDF

---

## AC-51 : Semantique de l'axe query (v5)

Ref : `docs/specs.md` §19.2, §3.3, §6.1. La formulation « le scope refuse » signifie que ce `ScopeEntry` ne matche pas ; l'acces global reste autorise si un autre scope matche (cf. AC-51.15).

### AC-51.1 NON-REGRESSION : un scope sans `queryFilters` ne contraint aucun parametre

**Given** un blob dont les scopes ne portent aucun `queryFilters` (string, ou `ScopeEntry` avec ou sans `bodyFilters`)
**When** une requete `GET /v1/items?action=delete&scope=all` est presentee
**Then** l'acces est autorise et la query est transmise telle quelle a la cible, exactement comme avant la v5

### AC-51.2 Un `ScopeEntry` a `bodyFilters` sans `queryFilters` est inchange

**Given** un `ScopeEntry` POST avec `bodyFilters` et sans champ `queryFilters`
**When** une requete conforme au body filter arrive avec une query quelconque
**Then** l'acces est autorise : l'ajout de l'axe query ne modifie le comportement d'aucun scope qui ne le declare pas

### AC-51.3 Parametre declare, valeur couverte

**Given** un `ScopeEntry` `GET:/v1/items` avec `queryFilters: [{param: "status", values: [{type:"any",value:"open"}, {type:"any",value:"pending"}]}]`
**When** `GET /v1/items?status=open` est presente
**Then** le scope matche et l'acces est autorise

### AC-51.4 Parametre declare, valeur non couverte

**Given** le meme scope
**When** `GET /v1/items?status=closed` est presente
**Then** ce scope ne matche pas ; si aucun autre scope ne matche, le proxy repond `403 scope_denied` avec `X-FGP-Source: proxy`

### AC-51.5 Deni par defaut : un parametre non declare fait echouer le scope

**Given** le meme scope, qui ne declare que `status`
**When** `GET /v1/items?status=open&sort=asc` est presente
**Then** ce scope ne matche pas, bien que `status` soit conforme : `sort` n'est couvert par aucun `queryFilter`

### AC-51.6 Le deni par defaut ne se desactive pas filtre par filtre

**Given** un `ScopeEntry` avec `queryFilters: [{param:"page", values:[{type:"wildcard"}], required: false}]`
**When** `GET /v1/items?page=2&debug=1` est presente
**Then** le scope ne matche pas : `required: false` sur `page` ne rend jamais `debug` tolerable (§19.2, piege d'articulation)

### AC-51.7 `required: true` et parametre absent

**Given** un `queryFilter` `{param:"status", values:[...], required: true}`
**When** `GET /v1/items` sans query est presente
**Then** le scope ne matche pas : le parametre requis manque

### AC-51.8 `required: false` et parametre absent

**Given** un `queryFilter` `{param:"page", values:[{type:"wildcard"}]}` sans `required`, seul filtre du scope
**When** `GET /v1/items` sans query est presente
**Then** le scope matche : le filtre est trivialement satisfait

### AC-51.9 `required: false` n'assouplit pas l'evaluation d'une valeur presente

**Given** un `queryFilter` `{param:"status", values:[{type:"any",value:"open"}], required: false}`
**When** `GET /v1/items?status=closed` est presente
**Then** le scope ne matche pas : `required` ne gouverne que l'absence, jamais la valeur

### AC-51.10 Occurrences multiples : AND entre occurrences, OR entre valeurs

**Given** un `queryFilter` `{param:"tag", values:[{type:"any",value:"feature"}, {type:"any",value:"bugfix"}]}`
**When** `GET /v1/items?tag=feature&tag=bugfix` est presente
**Then** le scope matche : chaque occurrence satisfait au moins une valeur

### AC-51.11 Une seule occurrence non conforme fait echouer le filtre

**Given** le meme filtre
**When** `GET /v1/items?tag=feature&tag=urgent` est presente
**Then** le scope ne matche pas, `urgent` ne satisfaisant aucune valeur

### AC-51.12 L'ordre des parametres est sans effet

**Given** un `ScopeEntry` declarant `status` et `page`
**When** `?status=open&page=2` puis `?page=2&status=open` sont presentes
**Then** les deux requetes produisent strictement le meme verdict (§19.8, non-goal)

### AC-51.13 L'axe query est en AND avec methode, chemin et body

**Given** un `ScopeEntry` `POST:/deploy` portant a la fois des `bodyFilters` et des `queryFilters`
**When** une requete satisfait le body filter mais pas le query filter, puis l'inverse
**Then** aucun des deux cas ne matche : les quatre axes doivent etre satisfaits simultanement (§3.3)

### AC-51.14 Requete sans query sur un scope a filtres tous optionnels

**Given** un `ScopeEntry` avec deux `queryFilters` sans `required`
**When** `GET /v1/items` sans aucun parametre est presente
**Then** le scope matche : aucun parametre non declare n'est present, aucun filtre requis n'est absent

### AC-51.15 Additivite des scopes : un scope non contraignant autorise malgre le scope contraignant

**Given** un blob dont les scopes sont `["GET:/v1/items", {methods:["GET"], pattern:"/v1/items", queryFilters:[{param:"status", values:[{type:"any",value:"open"}]}]}]`
**When** `GET /v1/items?force=true` est presente
**Then** l'acces est **autorise** par le scope string, les scopes etant en OR. Ce test fige un comportement contre-intuitif mais correct, et sert de reference a AC-56.9 qui exige que l'interface le dise

### AC-51.16 Les autres types d'`ObjectValue` fonctionnent sur une valeur de query

**Given** des `queryFilters` utilisant successivement `wildcard`, `stringwildcard` (`release/*`), `regex` (`^\d+$`), `and` de deux conditions, et `not` d'un `any` string
**When** des requetes conformes puis non conformes sont presentees pour chacun
**Then** chaque type produit le meme verdict que sur une valeur string d'un body filter : le moteur de matching est le meme (§19.2)

---

## AC-52 : Plafond d'occurrences a deux paliers et budget de temps (v5)

Ref : `docs/specs.md` §19.4, `docs/limits.md` §12.5, arbitrage architecte du 2026-09-04 sur le bloquant B5 de `docs/review/challenge-query-filters-v5.md`.

**Regle retenue** : le plafond d'occurrences evaluees par requete et par parametre a deux paliers.

- **Palier bas, 4 occurrences** : `queryFilter` dont les `values` contiennent au moins une valeur de type `regex`, **a n'importe quelle profondeur d'imbrication** dans un `and` ou un `not`.
- **Palier haut, 64 occurrences** : tous les autres `queryFilters`.
- Le palier de chaque filtre est **decide une fois au dechiffrement**, sur une donnee du blob, et jamais recalcule a partir de la requete. C'est ce qui garde la fonction d'autorisation sans etat, condition de son bundling cote navigateur.
- Les deux paliers sont **fail-closed** : au-dela, le filtre echoue, quelles que soient les valeurs envoyees.

Le 64 est un chiffre a confirmer : AC-52.11 est son garde-fou et doit etre relance si la valeur bouge.

### AC-52.1 Palier haut : au plafond exact, toutes occurrences conformes

**Given** un `queryFilter` `{param:"ids", values:[{type:"wildcard"}]}`, sans aucune valeur `regex` a aucune profondeur
**When** une requete envoie exactement 64 occurrences de `ids`, toutes conformes
**Then** le scope matche

### AC-52.2 Palier haut : FAIL-CLOSED au-dela du plafond, meme toutes conformes

**Given** le meme filtre
**When** une requete envoie 65 occurrences de `ids`, **toutes conformes**
**Then** ce `queryFilter` echoue et le scope ne matche pas, independamment des valeurs envoyees

### AC-52.3 Palier bas : un filtre portant une `regex` directe plafonne a 4

**Given** un `queryFilter` `{param:"ids", values:[{type:"regex", value:"^\d+$"}]}`
**When** une requete envoie 4 occurrences conformes, puis une requete en envoie 5, toutes conformes
**Then** la premiere matche, la seconde ne matche pas

### AC-52.4 Palier bas : la `regex` imbriquee declasse aussi le filtre

**Given** trois `queryFilters`, portant respectivement `{type:"and", value:[{type:"regex",...}, {type:"wildcard"}]}`, `{type:"not", value:{type:"regex",...}}` et un `and` contenant un `not` contenant une `regex`, soit trois profondeurs differentes
**When** chacun recoit 5 occurrences conformes de son parametre
**Then** les trois echouent : le classement au palier bas descend a toute profondeur, exactement comme la restriction de `any` d'AC-53.4 et AC-53.5. Un classement qui ne regarderait que le premier niveau de `values` laisserait le cout `regex` s'exprimer 64 fois

### AC-52.5 Le palier est determine au dechiffrement, pas a la requete

**Given** un blob dont un `queryFilter` porte une `regex`
**When** on inspecte la configuration dechiffree, puis on presente des requetes
**Then** le palier de ce filtre est deja resolu a l'issue du dechiffrement, et la fonction d'autorisation ne reclasse rien. Un test qui appelle deux fois la fonction d'autorisation sur la meme configuration doit obtenir des verdicts identiques sans qu'aucun etat mutable n'ait ete conserve entre les deux appels

### AC-52.6 Jamais de troncage silencieux, sur les deux paliers

**Given** un filtre au palier bas restreint a `feature`, puis un filtre au palier haut restreint a `feature`
**When** on envoie respectivement 4 puis 64 occurrences valant `feature`, suivies d'une occurrence supplementaire valant `force`
**Then** aucun des deux scopes ne matche. Un troncage aux N premieres occurrences, qui laisserait passer `force`, est un contournement de scope et doit faire echouer ce test

### AC-52.7 Le palier est local au filtre, pas au `ScopeEntry`

**Given** un `ScopeEntry` portant deux `queryFilters` : `tag` avec une `regex`, et `ids` sans aucune `regex`
**When** une requete envoie 5 occurrences de `ids` et 4 de `tag`, toutes conformes
**Then** le scope matche : `ids` releve du palier haut bien que le scope voisin porte une `regex`. Le budget de 4 valeurs `regex` est global au blob (AC-53.10), le **palier d'occurrences** est local au filtre : ne pas confondre les deux

### AC-52.8 Le plafond se compte par parametre, pas globalement sur la requete

**Given** un `ScopeEntry` declarant `tag` et `label`, tous deux au palier haut
**When** une requete envoie 64 occurrences de `tag` et 64 occurrences de `label`, toutes conformes
**Then** le scope matche

### AC-52.9 L'axe query n'est evalue qu'une fois malgre la double passe de chemin

**Given** un `ScopeEntry` a `queryFilters` et une requete dont le chemin brut differe de sa forme canonique (par exemple `//v1/items` ou `/v1/./items`), ce qui declenche la seconde passe de `checkRequestAccess`
**When** le verdict est calcule
**Then** chaque `queryFilter` n'est evalue qu'une seule fois. Un compteur d'appels instrumente doit mesurer le meme nombre d'evaluations que pour un chemin deja canonique. L'axe query est independant de la forme du chemin : le doubler offrirait a l'appelant un facteur deux gratuit sur le cout d'une requete, qu'il declenche en ajoutant un slash

### AC-52.10 BUDGET DE TEMPS : le palier bas borne le cout du pire cas `regex`

**Given** le motif de reference `^a*a*a*b$` du benchmark ADR-0010, evalue sur une entree de 128 caracteres, et le pire cas atteignable : les 4 valeurs `regex` du budget global du blob concentrees sur un seul filtre, applique a un parametre repete jusqu'au palier bas
**When** on mesure le cout total, calibre sur le cout d'une evaluation unique mesuree sur la meme machine
**Then** le cout total ne depasse pas 16 evaluations, et croit lineairement avec le nombre d'occurrences. Aucun comportement superlineaire ne doit apparaitre : c'est la propriete qui rend le palier suffisant, l'absolu dependant de la machine

### AC-52.11 GARDE-FOU DU 64 : le palier haut reste hors de portee du cout `regex`

**Given** le meme motif de reference
**When** on mesure le cout de 64 puis 256 evaluations
**Then** le cout reste proportionnel. Ce test existe pour rendre visible ce que couterait un palier haut applique par erreur a un filtre `regex` : au coefficient de reference de l'ADR-0010, 64 occurrences fois 4 `regex` depassent 600 ms. Si le chiffre 64 est un jour remonte, ou si le classement par palier regresse, ce test est le premier a le montrer

### AC-52.12 Les types non-regex ne portent pas le cout, ce qui justifie le palier haut

**Given** 1024 evaluations d'un `any` puis d'un `stringwildcard` sur une valeur de 120 caracteres
**When** on mesure
**Then** le cout total reste inferieur d'au moins deux ordres de grandeur au cout d'une seule evaluation `regex` sur la meme machine, et negligeable devant la derivation PBKDF2 (11,6 ms, ADR-0010 D0) que toute requete paie de toute facon. C'est la mesure qui a fonde l'arbitrage a deux paliers

### AC-52.13 Le parsing d'une query volumineuse n'est pas un vecteur

**Given** une query de 5 000 occurrences d'un meme parametre, soit environ 48 Ko
**When** elle est analysee
**Then** le cout de l'analyse reste negligeable devant celui de la derivation PBKDF2 : le vecteur est le nombre d'evaluations, jamais la taille de la query

### AC-52.14 Le plafond ne s'applique qu'aux parametres couverts par un filtre

**Given** un `ScopeEntry` a `queryFilters` declarant `ids`
**When** une requete envoie 100 occurrences de `autre`, parametre non declare
**Then** le scope ne matche pas, par deni par defaut (AC-51.5) et non par depassement de plafond. Le refus doit etre attribue a la bonne cause, sans quoi le diagnostic d'AC-56.3 designera le mauvais probleme
---

## AC-53 : Validation du blob et de la generation (v5)

Ref : `docs/specs.md` §19.3, §12.14, §5 ; `docs/limits.md` §12. Chaque limite se verifie **deux fois** : au dechiffrement (rejet du blob, `401 invalid_credentials`, le salt etant public) et a la generation (`400`, message actionnable).

### AC-53.1 `any` de type string est accepte

**Given** un `queryFilter` `{param:"status", values:[{type:"any", value:"open"}]}`
**When** le blob est genere puis dechiffre
**Then** les deux operations reussissent

### AC-53.2 `any` non-string est refuse au dechiffrement

**Given** un blob forge portant successivement `{type:"any", value: 1}`, `{type:"any", value: true}` et `{type:"any", value: null}` sur un `queryFilter`
**When** le proxy dechiffre
**Then** les trois cas sont rejetes en `401 invalid_credentials` (`malformed BlobConfig`)

### AC-53.3 `any` non-string est refuse a la generation avec un message nommant le parametre

**Given** une configuration envoyee a `POST /api/generate` avec `{type:"any", value: 1}` sur le `queryFilter` de `page`
**When** la generation est demandee
**Then** la reponse est `400` et le message est `Type "any" on a query filter only accepts a string value (param: 'page')` (§12.14)

### AC-53.4 La restriction descend dans un `and`

**Given** un `queryFilter` portant `{type:"and", value:[{type:"any", value: 1}, {type:"wildcard"}]}`
**When** le blob est genere, puis un blob forge equivalent est dechiffre
**Then** les deux sont refuses. Sans propagation du contexte, `isValidObjectValue` accepterait cette valeur, qui est toujours fausse : c'est un filtre mort, le piege exact que §19.3 supprime

### AC-53.5 FAIL-OPEN : la restriction descend dans un `not`, sous peine d'un filtre qui autorise tout

**Given** un `queryFilter` portant `{type:"not", value:{type:"any", value: 1}}`, ce qu'un auteur ecrit en pensant « exclure la page 1 »
**When** le blob est genere, puis un blob forge equivalent est dechiffre
**Then** les deux sont refuses, a la generation avec le message de §12.14 et au dechiffrement par rejet du blob

### AC-53.6 FAIL-OPEN : demonstration, `not` sur un `any` non-string est toujours vrai

**Given** la valeur `{type:"not", value:{type:"any", value: 1}}` evaluee directement, hors validation, contre la chaine `"1"` puis contre `"deploy"` puis contre la chaine vide
**When** on evalue
**Then** le resultat est `true` dans les trois cas. `matchObjectValue` compare par `JSON.stringify`, et `JSON.stringify(1)` ne vaut jamais `JSON.stringify("1")` : la condition interne est toujours fausse, donc sa negation est toujours vraie.

Ce test est la raison d'etre d'AC-53.5 et il doit rester **meme apres** que la validation refuse ce blob, parce qu'il documente la nature du risque et non le comportement du produit. Sous `not`, un `any` non-string ne produit pas un filtre mort qui refuse trop, il produit un filtre **decoratif qui autorise tout**, sur un axe dont la seule raison d'exister est de bloquer `?force=true`. C'est un fail-open silencieux, et c'est la seule occurrence de ce type dans toute la feature : partout ailleurs, une erreur d'ecriture de l'auteur se traduit par un refus.

### AC-53.6 bis FAIL-OPEN : le `not` imbrique profondement est couvert aussi

**Given** un `queryFilter` portant `{type:"and", value:[{type:"not", value:{type:"any", value: true}}, {type:"wildcard"}]}`, soit un `any` non-string a trois niveaux de profondeur
**When** le blob est genere, puis un blob forge equivalent est dechiffre
**Then** les deux sont refuses. La descente de la restriction ne s'arrete a aucune profondeur : c'est le meme parcours que celui de `budget` dans `isValidObjectValue`, il n'y a pas de raison qu'un contexte s'arrete la ou un compteur passe

### AC-53.7 Plus de 8 `queryFilters` sur un `ScopeEntry`

**Given** un `ScopeEntry` portant 9 `queryFilters`
**When** generation puis dechiffrement
**Then** `400` avec `Maximum 8 query filters per scope, got 9` a la generation, rejet du blob au dechiffrement ; 8 passe dans les deux cas

### AC-53.8 Plus de 16 valeurs OR sur un `queryFilter`

**Given** un `queryFilter` sur `status` portant 17 valeurs
**When** generation puis dechiffrement
**Then** `400` avec `Maximum 16 OR values per query filter, got 17 on param 'status'` a la generation, rejet au dechiffrement ; 16 passe dans les deux cas

### AC-53.9 Deux `queryFilters` du meme scope sur le meme parametre

**Given** un `ScopeEntry` portant deux `queryFilters` nommant tous deux `status`
**When** generation puis dechiffrement
**Then** `400` avec `Duplicate query filter for param 'status'` a la generation, **et rejet au dechiffrement**. La regle de generation seule ne protege personne, le salt etant public et un blob forgeable hors ligne (ADR-0009 §2)

### AC-53.10 Le budget de 4 valeurs `regex` est partage avec les `bodyFilters`

**Given** un blob portant 3 valeurs `regex` dans ses `bodyFilters` et 2 dans ses `queryFilters`
**When** generation puis dechiffrement
**Then** les deux refusent : le budget est global au blob, toutes portees confondues. Un blob a 2 plus 2 passe

### AC-53.11 Le budget de 256 `ObjectValue` est partage

**Given** un blob dont la somme des `ObjectValue` de ses `bodyFilters` et de ses `queryFilters`, imbrications comprises, depasse 256
**When** generation puis dechiffrement
**Then** les deux refusent

### AC-53.12 La profondeur `and`/`not` reste plafonnee a 4

**Given** un `queryFilter` dont une valeur imbrique 5 niveaux de `and`
**When** generation puis dechiffrement
**Then** les deux refusent

### AC-53.13 Les combinaisons interdites sont heritees

**Given** des `queryFilters` portant `not(wildcard)`, `not(not(...))`, `and([])` et `and` a un seul element
**When** generation puis dechiffrement
**Then** les quatre sont refuses, avec les memes messages que pour un body filter (§5)

### AC-53.14 La validation de generation n'ignore pas un scope sans `bodyFilters`

**Given** un `ScopeEntry` portant des `queryFilters` invalides et **aucun** `bodyFilters`
**When** `POST /api/generate` est appele
**Then** l'erreur de validation est bien retournee. Ce test cible la boucle de `validateScopeLimits` qui saute aujourd'hui tout scope sans `bodyFilters` : sans correction, aucun message de §12.14 ne se declencherait pour le cas le plus courant, un scope GET a query filters

### AC-53.15 `POST /api/generate` ne supprime pas silencieusement les `queryFilters`

**Given** une configuration valide portant des `queryFilters`
**When** le blob est genere puis relu par `POST /api/decode`
**Then** les `queryFilters` sont presents a l'identique dans les scopes retournes, et la version du blob est 5. Le schema de validation ne doit ni les stripper ni les alterer

### AC-53.16 `POST /api/share/encode` ne supprime pas silencieusement les `queryFilters`

**Given** une configuration portant des `queryFilters`
**When** on appelle `POST /api/share/encode` puis `POST /api/share/decode` sur le resultat
**Then** l'aller-retour est fidele, `queryFilters` compris. Le schema Zod de cette route strippe aujourd'hui les cles inconnues : un partage perdrait la contrainte sans aucun signal, et le destinataire generarait un blob permissif en croyant l'inverse (bloquant B2)

### AC-53.17 `param` vide, absent ou non-string

**Given** un `queryFilter` sans champ `param`, puis avec `param: ""`, puis avec `param: 42`
**When** generation puis dechiffrement
**Then** les trois cas sont refuses des deux cotes

---

## AC-54 : Version du blob et retro-compatibilite (v5)

Ref : `docs/specs.md` §6.1, §6.2, §6.3, §19.6 ; ADR-0008 pour le precedent.

### AC-54.1 Des `queryFilters` portent le blob en v5

**Given** une configuration dont au moins un `ScopeEntry` porte un `queryFilters` non vide
**When** le blob est genere
**Then** `v` vaut `5`

### AC-54.2 Un blob v5 peut n'avoir qu'une auth string

**Given** une configuration `auth: "bearer"` avec des `queryFilters`
**When** le blob est genere puis dechiffre
**Then** `v` vaut `5`, le dechiffrement reussit, et le forward pose bien l'en-tete `Authorization: Bearer ...`

### AC-54.3 Un blob v5 a auth structuree est dechiffrable

**Given** une configuration combinant un `AuthSpec` de type `headers` a deux entrees et des `queryFilters`
**When** le blob est genere puis dechiffre
**Then** `v` vaut `5` et le dechiffrement **reussit**. La regle actuelle « `auth` objet implique `v === 4` » rejette ce blob en `401 invalid_credentials` : elle doit devenir un plancher (`v >= 4`), pas une egalite (bloquant B1). Ce test echoue tant que §6.3 et `src/crypto/blob.ts` n'ont pas ete corriges

### AC-54.4 NON-REGRESSION : le controle de version reste exhaustif

**Given** des blobs forges portant `v: 1`, `v: 6`, `v: 0`, `v: "5"` et `v` absent
**When** le proxy dechiffre
**Then** les cinq sont rejetes en `401 invalid_credentials`. Ce test protege la garantie du bump : un controle relache en `v >= 2` ferait servir sans contrainte un blob portant des champs inconnus, ce qui est exactement le fail-open que la v5 supprime

### AC-54.5 Les blobs v2, v3 et v4 restent lus a l'identique

**Given** des blobs v2 (scopes string), v3 (`ScopeEntry` avec `bodyFilters`) et v4 (`AuthSpec`) generes avant la v5
**When** un proxy v5 les dechiffre et les sert
**Then** le comportement est strictement inchange, query non contrainte comprise. Aucune regeneration n'est necessaire

### AC-54.6 Un `queryFilters` vide n'induit pas de bump

**Given** une configuration dont un `ScopeEntry` porte `queryFilters: []`
**When** le blob est genere
**Then** le champ est omis de la serialisation et `v` reste `3` ou `4` selon les autres axes. Au dechiffrement, un blob portant `queryFilters: []` est traite comme n'en portant pas : aucun deni par defaut. Bumper pour un tableau vide rendrait le blob illisible par un proxy anterieur sans apporter la moindre contrainte

### AC-54.7 Une version sous-declaree est refusee

**Given** un blob forge portant `v: 3` et un `ScopeEntry` avec des `queryFilters` non vides
**When** le proxy dechiffre
**Then** le blob est rejete en `401 invalid_credentials`. Aujourd'hui, la validation ignore toute cle inconnue d'un `ScopeEntry` : un tel blob serait accepte et ses `queryFilters` silencieusement ignores, ce qui est un fail-open. La regle est symetrique de celle de l'axe `auth`

### AC-54.8 La regle de version s'exprime en plancher, pas en egalite

**Given** les quatre combinaisons d'axes : auth string plus scopes string, auth structuree plus scopes string, auth string plus `queryFilters`, auth structuree plus `queryFilters`
**When** la version est calculee puis le blob dechiffre
**Then** on obtient respectivement 2, 4, 5 et 5, et les quatre se dechiffrent. Chaque axe impose un plancher, `v` est le maximum des planchers, et aucune validation ne teste une egalite de version

### AC-54.9 Un `ScopeEntry` portant a la fois `bodyFilters` et `queryFilters`

**Given** un `ScopeEntry` POST portant les deux axes
**When** le blob est genere puis dechiffre
**Then** `v` vaut `5`, les deux axes sont conserves, et les deux sont evalues en AND (cf. AC-51.13)

---

## AC-55 : Analyse de la query (v5)

Ref : `docs/specs.md` §19.8. Ces AC figent des comportements que la spec ne dit qu'en creux ; plusieurs sont a confirmer par l'architecte (cf. challenge T3). Ils sont ecrits sur le comportement de `URLSearchParams`, qui est la seule analyse raisonnable et celle que le dev utilisera.

### AC-55.1 Decodage percent standard

**Given** un `queryFilter` `{param:"q", values:[{type:"any", value:"a b"}]}`
**When** `GET /v1/items?q=a%20b` est presente
**Then** le scope matche : la valeur est comparee apres decodage

### AC-55.2 Pas de double decodage, contrairement au chemin

**Given** un `queryFilter` `{param:"q", values:[{type:"any", value:"%2Fx"}]}`
**When** `GET /v1/items?q=%252Fx` est presente
**Then** le scope matche : une seule passe de decodage. La canonicalisation du chemin decode jusqu'a trois fois, l'axe query non, parce que la cible ne decodera qu'une fois. Ce test empeche qu'une future harmonisation aligne les deux par erreur

### AC-55.3 Le signe plus est decode en espace

**Given** un `queryFilter` `{param:"q", values:[{type:"any", value:"a b"}]}`
**When** `GET /v1/items?q=a+b` est presente
**Then** le scope matche. Corollaire a documenter dans §12.14 : un auteur qui saisit `a+b` dans le formulaire obtient un filtre qui ne matchera jamais `?q=a+b`

### AC-55.4 Parametre sans valeur et parametre a valeur vide

**Given** un `queryFilter` `{param:"flag", values:[{type:"any", value:""}]}`
**When** `GET /v1/items?flag` puis `GET /v1/items?flag=` sont presentes
**Then** les deux matchent : l'analyse standard ne les distingue pas. §19.3 et `docs/limits.md` §12.4 affirment que `?flag`, `?flag=` et `?flag=null` sont trois etats distincts ; ils sont deux, et ce texte doit etre corrige

### AC-55.5 Le nom du parametre est sensible a la casse

**Given** un `queryFilter` sur `status`
**When** `GET /v1/items?Status=open` est presente
**Then** le scope ne matche pas : `Status` est un parametre non declare, donc refuse par defaut. Aucune normalisation de casse n'est appliquee au nom d'un parametre de query, contrairement aux noms d'en-tetes d'auth (§6.3)

### AC-55.6 Les crochets font partie du nom du parametre

**Given** un `queryFilter` `{param:"ids[]", values:[{type:"wildcard"}]}`
**When** `GET /v1/items?ids[]=1&ids[]=2` est presente
**Then** le scope matche. Un filtre declarant `ids` ne matcherait pas cette requete : l'auteur doit ecrire les crochets

### AC-55.7 Une valeur encodant du JSON n'est pas re-analysee

**Given** un `queryFilter` `{param:"filter", values:[{type:"any", value:"{\"a\":1}"}]}`
**When** `GET /v1/items?filter=%7B%22a%22%3A1%7D` est presente
**Then** le scope matche par comparaison de chaines. Aucun chemin d'acces de type dot-path n'est disponible sur une valeur de query (§19.8)

### AC-55.8 La query controlee est exactement la query emise

**Given** un `ScopeEntry` a `queryFilters` et une requete autorisee portant des caracteres encodes
**When** le forward a lieu
**Then** la chaine de query recue par la cible est identique octet pour octet a celle presentee au proxy. Le controle porte sur la forme decodee, l'emission sur la forme brute, exactement comme pour le chemin (ADR-0009 §3)

### AC-55.9 Le point-virgule n'est pas un separateur

**Given** un `queryFilter` `{param:"a", values:[{type:"wildcard"}]}`
**When** `GET /v1/items?a=1;force=true` est presente
**Then** un seul parametre `a` est vu, valant `1;force=true`, et le scope matche. Ce comportement doit etre inscrit en non-goal explicite dans §19.8 : certaines piles amont decoupent sur `;` et verraient deux parametres, dont `force=true`. C'est un differentiel d'analyse que FGP ne peut pas resoudre sans connaitre la cible, et une limite documentee vaut mieux qu'une decouverte

### AC-55.10 Parametre au nom vide

**Given** un `ScopeEntry` a `queryFilters` declarant `status`
**When** `GET /v1/items?=orphelin` est presente
**Then** le scope ne matche pas : le nom vide est un parametre non declare comme un autre, et le deni par defaut s'applique

---

## AC-56 : Testeur de scopes et diagnostic (v5)

Ref : `docs/specs.md` §12.5, §12.10 bloc 2 bis, §8.2. Le testeur tourne dans le navigateur, sur la meme fonction d'autorisation que le proxy.

### AC-56.1 Note « query non contrainte » quand aucun scope ne porte de `queryFilters`

**Given** un chemin de test contenant un `?` et des scopes sans `queryFilters`
**When** le highlight s'execute
**Then** la note affichee est « La query n'est pas contrainte par les scopes : tous les parametres passent. »

### AC-56.2 Note « query contrainte » quand le scope qui accorde porte les filtres

**Given** un chemin de test contenant un `?`, une requete autorisee, et un scope accordant l'acces qui porte des `queryFilters`
**When** le highlight s'execute
**Then** la note affichee est « La query est contrainte par le scope qui vous autorise : {method}:{pattern}. », nommant ce scope.

Enonce corrige le 2026-09-04. La redaction initiale disait « contrainte par au moins un scope », formulation anterieure a l'arbitrage T2 : elle affirmait une contrainte des qu'un scope quelconque en portait, y compris quand l'acces avait ete accorde par un autre scope qui ne contraint rien. C'est exactement le mensonge permissif que l'etat 3 (AC-56.9) existe pour supprimer. `docs/specs.md` §12.5 fait foi

### AC-56.3 Detail : parametre non declare

**Given** un scope declarant `status` et un chemin de test `/v1/items?status=open&sort=asc`
**When** le highlight s'execute
**Then** une ligne de detail apparait sous ce scope : « Parametre "sort" non declare : refuse par defaut des qu'un filtre query existe sur ce scope. »

### AC-56.4 Detail : parametre requis absent

**Given** un scope declarant `{param:"status", values:[{type:"wildcard"}], required: true}` **et** `{param:"page", values:[{type:"wildcard"}]}`, et un chemin de test `/v1/items?page=3`
**When** le highlight s'execute
**Then** la ligne de detail est « Parametre requis "status" absent. »

Fixture corrigee le 2026-09-04. La redaction initiale ne declarait que `status` tout en testant `?page=3` : `page` y etait un parametre **non declare**, donc l'ordre d'evaluation de §12.5 produit le message d'AC-56.3 et jamais celui-ci. Une fixture incoherente avec l'ordre qu'elle reference ne teste pas ce qu'elle annonce ; il faut que `page` soit declare pour que la seule cause restante soit l'absence du requis

### AC-56.5 Detail : valeur non autorisee

**Given** un scope avec `{param:"status", values:[{type:"any", value:"open"}]}` et un chemin de test `/v1/items?status=closed`
**When** le highlight s'execute
**Then** la ligne de detail est « Valeur de "status" non autorisee par ce filtre. »

### AC-56.6 Detail : occurrences en surnombre

**Given** un scope avec un `queryFilter` sur `ids` acceptant toute valeur, et un chemin de test portant `N+1` occurrences de `ids`, **toutes conformes**
**When** le highlight s'execute
**Then** une ligne de detail specifique au surnombre apparait, nommant `ids` et sa cause reelle. §12.5 ne specifie que trois messages alors que §3.3 enumere quatre causes de refus : ce quatrieme message manque a la spec (bloquant B3) et doit etre fourni par le PO. Le message ne doit **pas** etre celui d'AC-56.5, qui enverrait l'utilisateur verifier des valeurs qui sont toutes correctes

### AC-56.7 Aucun refus de l'axe query ne tombe dans un message generique

**Given** les quatre causes de refus de l'axe query, jouees successivement
**When** le highlight s'execute pour chacune
**Then** chacune produit son message dedie. Aucune ne produit un simple indicateur de refus sans ligne de detail, et aucune ne reutilise le message d'une autre cause. Le comptage d'occurrences est evalue **avant** la conformite des valeurs, sans quoi le message affiche dependrait de l'ordre des occurrences

### AC-56.8 PARITE : le testeur et le proxy rendent le meme verdict

**Given** un corpus de requetes couvrant les quatre causes de refus, les cas autorises, les occurrences au plafond et au-dela
**When** on compare le verdict du testeur a celui du proxy pour chaque cas
**Then** ils sont identiques. C'est l'invariant structurel de l'ADR-0009 §4 : une seule fonction d'autorisation, appelee des deux cotes. Un testeur qui refuse la ou le proxy autorise est pire que pas de testeur

### AC-56.9 TROISIEME ETAT : l'acces accorde par un scope non contraignant est dit comme tel

**Given** la configuration d'AC-51.15, un scope string plus un scope a `queryFilters` sur le meme chemin et la meme methode, et un chemin de test `/v1/items?force=true`
**When** le highlight s'execute
**Then** le verdict global est « acces autorise » et la note affichee est celle du **troisieme etat**, « autorise par un scope qui ne contraint pas la query », et non celle d'AC-56.2.

Afficher « autorise » a cote de « la query est contrainte par au moins un scope » laisserait croire que la query a ete validee alors qu'elle est passee sans aucun controle : c'est le mensonge permissif que l'ADR-0009 §4 qualifie de pire que pas d'outil, reintroduit sous une forme nouvelle. Le troisieme etat est retenu par l'architecte au titre du niveau 1 de T2 ; l'avertissement a la generation quand un scope non contraignant recouvre un scope contraignant est un ticket separe.

### AC-56.9 bis Le troisieme etat ne se declenche pas a tort

**Given** un blob dont le seul scope couvrant le chemin de test porte des `queryFilters`, et une requete de test conforme
**When** le highlight s'execute
**Then** la note affichee est celle d'AC-56.2, « la query est contrainte », et non celle du troisieme etat. Une note qui apparaitrait des qu'un scope **contraignant** existe ailleurs dans le blob, sur un autre chemin ou une autre methode, alarmerait sans raison et serait ignoree en deux jours

Enonce corrige le 2026-09-05. La redaction initiale disait « des qu'un scope non contraignant existe ailleurs », ce qui rendait le critere auto-contradictoire : le troisieme etat se declenche quand le scope qui accorde ne contraint pas ET qu'un scope contraignant couvre la meme requete. C'est donc le second qui peut apparaitre a tort, jamais le premier. Le drapeau concerne est `queryConstrainedElsewhere`, et il doit rester faux quand le scope contraignant ne couvre ni ce chemin ni cette methode

### AC-56.10 En production, le refus reste generique

**Given** un blob a `queryFilters` et une requete refusee sur l'axe query, pour chacune des quatre causes
**When** le proxy repond
**Then** la reponse est `403` avec `{"error":"scope_denied"}` et `X-FGP-Source: proxy`. Le message ne nomme ni le parametre fautif, ni la cause, ni aucun element de structure du blob. Le detail nomme n'existe que dans le testeur, qui tourne chez l'auteur de la configuration (§12.5)

---
## AC-57 : Diagnostic en production, capture des noms de parametres (v5)

Ref : arbitrage architecte du 2026-09-04 sur le point T1 de `docs/review/challenge-query-filters-v5.md`, `docs/specs.md` §14.6.

**Regle retenue** : l'entry `network` de la feature `/logs` enregistre les **noms** des parametres de query, jamais leurs valeurs. Sans cela, la boucle de diagnostic d'un refus sur l'axe query est cassee de bout en bout : la production repond `403 scope_denied` generique par decision (AC-56.10), les logs ne montrent aujourd'hui que `url.pathname` sans la query, et le testeur exige de connaitre deja la query exacte que le client envoie, qui est precisement l'information qui manque quand un SDK ajoute `per_page` a l'insu de l'auteur.

Le nom exact du champ et la forme finale du schema sont arbitres par le PO, la rupture de compatibilite du flux SSE etant de son ressort (§14.6). Les criteres ci-dessous portent sur les invariants, pas sur le nom du champ.

### AC-57.1 Les noms de parametres sont captures dans l'entry network

**Given** un blob avec `logs.enabled` et une requete `GET /v1/items?status=open&per_page=50`
**When** la capture a lieu
**Then** l'entry `network` porte les noms `status` et `per_page`, et le champ `path` reste inchange, sans query, tel que §14.6 le decrit

### AC-57.2 SECURITE : aucune valeur de parametre n'est jamais capturee

**Given** une requete `GET /v1/items?api_key=sk-live-000000&token=abcdef&status=open`
**When** la capture a lieu, puis le stream SSE est lu
**Then** aucune des chaines `sk-live-000000` ni `abcdef` n'apparait nulle part dans l'entry, ni dans un champ, ni dans une concatenation, ni dans le `path`. Seuls les noms `api_key`, `token` et `status` sont presents.

C'est l'invariant central de cette serie : l'entry `network` vit **en clair** dans le ring buffer, contrairement au body `detailed` qui est chiffre avec la cle client (§14.8). Y faire entrer des valeurs de query serait un vecteur de fuite de secrets a part entiere, les valeurs de query en contenant regulierement

### AC-57.3 Le comptage d'occurrences est diagnosticable sans les valeurs

**Given** une requete envoyant 5 occurrences de `ids` et une de `status`
**When** la capture a lieu
**Then** l'entry permet de determiner que `ids` etait present 5 fois, sans exposer aucune des 5 valeurs. C'est l'information qui rend un refus par plafond d'occurrences (AC-52.2) diagnosticable a posteriori ; un simple ensemble de noms dedoublonnes la perdrait

### AC-57.4 La capture est plafonnee en nombre de noms

**Given** une requete portant 5 000 parametres de noms distincts
**When** la capture a lieu
**Then** le nombre de noms enregistres est plafonne et l'entry signale la troncature. Le ring buffer est en memoire et dimensionne par `FGP_LOGS_BUFFER_NETWORK` : une requete unique ne doit pas pouvoir en consommer la totalite

### AC-57.5 La capture est plafonnee en longueur de nom

**Given** une requete dont un nom de parametre fait 10 000 caracteres
**When** la capture a lieu
**Then** le nom est tronque a une longueur bornee. Le nom est une chaine entierement controlee par l'appelant, il doit etre traite comme telle

### AC-57.6 SECURITE : les noms sont rendus comme du texte, jamais comme du HTML

**Given** une requete portant un parametre nomme `<img src=x onerror=alert(1)>`
**When** l'entry est affichee dans la page `/logs`
**Then** la chaine apparait litteralement a l'ecran et aucun noeud HTML n'est cree. Un nom de parametre est une donnee d'appelant qui traverse le serveur jusqu'au navigateur de l'auteur du blob : c'est le seul nouveau chemin d'injection ouvert par cette decision

### AC-57.7 Aucune capture quand il n'y a pas de query

**Given** une requete `GET /v1/items` sans query
**When** la capture a lieu
**Then** le champ est absent ou vide, et jamais une chaine vide unique qui se lirait comme un parametre au nom vide

### AC-57.8 NON-REGRESSION : la capture reste soumise au meme gating

**Given** un blob sans `logs.enabled`, puis le kill switch `FGP_LOGS_ENABLED` a l'arret
**When** des requetes avec query sont proxyfiees
**Then** aucun nom de parametre n'est capture ni stocke dans les deux cas. Cette capture ne cree aucune exception au gating de §14.3

---

## AC-58 : Lecture d'environnement resiliente a un refus d'acces

> **Statut : une partie de cette serie est caduque depuis la migration vers Node (ADR-0011).** Node n'a aucun equivalent de `--allow-env`, et `process.env` ne refuse jamais la lecture d'un nom : le refus d'acces que ces criteres eprouvent ne peut plus se produire, et les trois allow-lists qui devaient rester en parite avec `ENV_NAMES` (les six listes de `deno.json`, le `Procfile`, le `Dockerfile`) n'existent plus. Sont caduques AC-58.1 a AC-58.8, AC-58.2 bis, et le cas d'AC-58.16 ou le nom est refuse. Restent en vigueur AC-58.9 a AC-58.15 et AC-58.17 : parite de `.env.example` avec le registre, rejets de `readEnvInt` et `readEnvFlag`, absence de memoisation, et `FGP_SALT` simplement non definie qui sort en 500. La regle de defaut sur est inchangee, c'est son declencheur « refus d'acces » qui disparait.

Ref : panne de production sur Scalingo. Le `Procfile` ne portait que 9 des 11 noms lus par le serveur. Sur un nom absent de l'allow-list `--allow-env`, `Deno.env.get` ne rend pas `undefined`, il leve `Deno.errors.NotCapable`, et ce throw ressortait en 500 `internal_error` sur chaque requete proxy par ailleurs legitime. Correctif dans `src/env.ts`.

**Regle retenue** : toute lecture d'environnement passe par `readEnv`, `readEnvFlag` ou `readEnvInt`. Un refus d'acces au nom demande est traite comme une absence et retombe sur le defaut sur de la variable, jamais sur un 500 d'une requete par ailleurs legitime. Toute autre erreur de lecture continue de remonter, ce n'est pas une absence mais une faute de programmation. Le registre `ENV_NAMES` (`src/env.ts`) est la source de verite des noms lus par le serveur ; sa synchronisation avec les six listes `--allow-env` de `deno.json`, le `Procfile`, le `Dockerfile` et `.env.example` est verifiee par un test qui lit les fichiers reels, pas recopiee a la main.

### AC-58.1 Une requete proxy legitime aboutit malgre une allow-list env incomplete

**Given** un blob valide dont la cible est publique, et une allow-list d'environnement qui ne porte que `FGP_SALT` (tout autre nom est refuse)
**When** une requete est proxyfiee a travers ce blob
**Then** le proxy repond `200`, la reponse ne porte pas le code `internal_error`, et le header `X-FGP-Source` vaut `upstream`

### AC-58.2 `FGP_EGRESS_ALLOW_PRIVATE` refuse vaut absence, la classification des destinations reste active

**Given** une cible non publique (le service de metadonnees `169.254.169.254`) et une allow-list qui refuse la lecture de `FGP_EGRESS_ALLOW_PRIVATE`
**When** la requete est proxyfiee
**Then** le proxy repond `403 target_forbidden` avec `X-FGP-Source: proxy`. Un refus d'acces a la variable ne se lit jamais comme un opt-in au mode developpement

### AC-58.2 bis Le repli sur un refus d'acces reste silencieux

**Given** la meme allow-list incomplete et une destination refusee
**When** la classification de la destination a lieu
**Then** aucun avertissement n'est ecrit sur la console. L'avertissement dedie a `FGP_EGRESS_ALLOW_PRIVATE=1` (ADR-0009) reste reserve au cas ou la variable vaut reellement `1`, jamais a un refus de lecture qui retombe sur le meme defaut

### AC-58.3 Les routes `/api` repondent sans 500 quand l'allow-list env est incomplete

**Given** une allow-list qui ne porte que `FGP_SALT`
**When** `GET /api/salt` puis `POST /api/list-apps` sont appeles
**Then** aucune des deux reponses ne porte le code `internal_error` : `/api/salt` rend le salt normalement, et `/api/list-apps` rend la liste des applications malgre l'absence d'acces a `SCALINGO_API_URL` et `SCALINGO_AUTH_URL`, deux variables qui ont un defaut

### AC-58.4 `/logs/health` tient son contrat malgre l'allow-list incomplete

**Given** une allow-list qui ne porte que `FGP_SALT`
**When** `GET /logs/health` est appele
**Then** la reponse est `200 {"enabled": false}`. Ce endpoint de sante ne doit jamais devenir indisponible pour cause d'environnement mal configure

### AC-58.5 `FGP_TRUSTED_PROXY_HOPS` refuse retient l'IP du pair, pas `X-Forwarded-For`

**Given** une allow-list qui refuse `FGP_TRUSTED_PROXY_HOPS` et une requete portant un en-tete `X-Forwarded-For`
**When** l'IP client est extraite
**Then** c'est l'adresse du pair qui est retenue, jamais une valeur de `X-Forwarded-For` fournie par l'appelant

### AC-58.6 Les six listes `--allow-env` des taches serveur de `deno.json` couvrent exactement le registre

**Given** le registre `ENV_NAMES` de `src/env.ts`
**When** les listes `--allow-env` des taches `dev:server`, `start`, `test`, `test:unit`, `test:integration` et `test:e2e` sont comparees a ce registre
**Then** chaque liste couvre exactement les memes noms, ni plus ni moins (la tache `build:version`, qui ne lance pas le serveur, est exclue a dessein)

### AC-58.7 L'allow-list du `Procfile` couvre exactement le registre

**Given** le registre `ENV_NAMES`
**When** l'allow-list `--allow-env` du `Procfile` est comparee a ce registre
**Then** elle couvre exactement les memes noms. C'est cette parite qui manquait en production : le `Procfile` ne portait que 9 des 11 noms

### AC-58.8 L'allow-list du `Dockerfile` couvre exactement le registre

**Given** le registre `ENV_NAMES`
**When** l'allow-list `--allow-env` du `Dockerfile` est comparee a ce registre
**Then** elle couvre exactement les memes noms

### AC-58.9 `.env.example` documente exactement le registre

**Given** le registre `ENV_NAMES`
**When** les noms de variables declares dans `.env.example` (commentes ou non) sont compares a ce registre
**Then** ils couvrent exactement les memes noms, a l'exception nommee de `FGP_GITHUB_REPO`, qui n'est pas lue par le serveur mais par le script de build du SHA

### AC-58.10 Seule `FGP_SALT` est documentee comme requise dans `.env.example`

**Given** le contenu de `.env.example`
**When** les lignes non commentees sont recensees
**Then** seule `FGP_SALT` apparait non commentee. Toute variable optionnelle est commentee : la poser en clair sous `--env-file` ferait cesser le developpement local de ressembler a la production, ou elle est absente

### AC-58.11 `readEnvInt` ne retient qu'un entier decimal au moins egal au minimum

**Given** des valeurs brutes absente, vide, non numerique, decimale, infinie, negative ou nulle
**When** `readEnvInt` est appele avec un minimum de 1
**Then** chacune de ces valeurs retombe sur le defaut fourni, et seule une suite de chiffres decimaux dont la valeur est superieure ou egale a 1 est retenue. Les zeros de tete ne changent pas la base : `"007"` vaut 7 et `"010"` vaut 10

### AC-58.12 Avec un minimum a zero, la valeur zero est retenue et le negatif retombe sur le defaut

**Given** des valeurs brutes absente, vide, `"0"`, `"-1"`, `"2"` et `"2.5"`
**When** `readEnvInt` est appele avec un minimum de 0
**Then** `"0"` et `"2"` sont retenues telles quelles, les autres retombent sur le defaut. Le meme comportement se verifie sur `trustedProxyHops`, qui appelle `readEnvInt` avec ce minimum

### AC-58.13 `readEnvFlag` ne vaut vrai que sur la chaine exacte `"1"`

**Given** des valeurs brutes absente, vide, `"0"`, `"true"`, `"yes"`, `"11"` et `"1"`
**When** `readEnvFlag` est appele
**Then** seule la valeur `"1"` rend vrai, toutes les autres rendent faux

### AC-58.14 Aucune valeur d'environnement n'est memoisee

**Given** une meme variable lue plusieurs fois, avec une valeur differente a chaque lecture, y compris son absence
**When** `readEnv` et une fonction qui en depend (`trustedProxyHops`) sont appeles apres chaque changement
**Then** chaque appel reflete la valeur courante, jamais une valeur mise en cache lors d'un appel precedent. C'est deliberement non optimise : un cache figerait un comportement comme la politique de sortie pour toute la duree du process

### AC-58.15 La configuration logs se relit a chaque appel

**Given** `FGP_LOGS_BUFFER_NETWORK` dont la valeur change entre deux appels, puis est retiree
**When** la configuration logs est lue apres chaque changement
**Then** chaque appel rend la valeur courante ou, une fois la variable retiree, le defaut (`50`). La configuration n'est jamais figee au premier appel

### AC-58.16 `FGP_SALT` refuse par l'allow-list fait repondre 500 a `/api/salt`, jamais un salt vide

**Given** une allow-list qui ne porte aucun nom, `FGP_SALT` y compris
**When** `GET /api/salt` est appele
**Then** la reponse est `500 {"error": "server_error"}`, sans champ `salt`, avec `Cache-Control: no-store`. Sur la meme instance, une requete proxy repond aussi `500 internal_error` : l'endpoint de diagnostic ne doit jamais annoncer une sante que le flux proxy dement

### AC-58.17 `FGP_SALT` simplement absente, sans refus de permission, sort aussi en 500

**Given** une instance ou `FGP_SALT` n'est pas definie du tout, sans qu'aucun refus de permission n'intervienne
**When** `GET /api/salt` est appele
**Then** la reponse est identique au cas precedent : `500 {"error": "server_error"}`, sans champ `salt`. Le repli de `readEnv` sur un refus d'acces ne change rien au cas d'une variable simplement non definie, deja couvert avant ce correctif

### AC-58.18 `readEnvInt` refuse toute forme que la coercition numerique de JavaScript tolere sans etre une suite de chiffres decimaux

**Given** une valeur brute qui n'est pas une suite de chiffres ASCII `0` a `9` : blancs ou saut de ligne autour (`" 7 "`, `"7\n"`), signe (`"+7"`, `"-0"`), exposant (`"1e1"`, `"1E1"`, `"1e+1"`), hexadecimal, binaire ou octal (`"0x10"`, `"0b11"`, `"0o17"`), partie decimale (`"7.0"`, `"7."`), separateur (`"1_0"`), chiffres d'un autre systeme d'ecriture, ou entier que le double ne represente pas exactement (`"9007199254740993"`, `"100000000000000000000"`)
**When** `readEnvInt` est appele avec un minimum de 0 ou de 1
**Then** le defaut fourni est rendu, jamais une valeur derivee de la lecture permissive. Pour `FGP_TRUSTED_PROXY_HOPS` c'est `0`, `X-Forwarded-For` reste ignore : `"1e1"` ne declare pas dix sauts de confiance. Les quatre reglages `FGP_LOGS_*` retombent de meme sur leur defaut. Un cas de test par forme refusee, pour qu'un echec nomme la forme qui repasse

---

## AC-59 : Classification des pannes d'egress, la panne locale ne s'habille plus en panne amont

Ref : meme panne de production. Trois endroits captaient un `catch` nu autour d'un appel sortant (`/api/list-apps`, `/api/list-addons`, `/api/test-proxy`, et le forward principal du proxy) : n'importe quelle exception, y compris une panne strictement locale comme la lecture d'environnement de la serie AC-58, se presentait comme une panne de l'API cible. L'outil cense diagnostiquer un incident accusait alors l'amont d'un probleme qui etait chez FGP. Correctif dans `src/net/egress.ts` (classes `EgressFailure`, `EgressError`, `EgressNetworkError`) et dans les points d'appel de `src/routes/ui.tsx` et `src/middleware/proxy.ts`.

**Regle retenue** : `egressFetch` ne laisse remonter que deux classes connues, toutes deux sous `EgressFailure` : `EgressError` (refus de politique, par exemple une cible non publique) et `EgressNetworkError` (le `fetch` a rejete). Un appelant qui veut distinguer une panne d'egress d'une panne locale capte `EgressFailure` (ou ses deux sous-classes), jamais un `catch` nu, et laisse tout le reste remonter au handler d'erreur global, qui le rend en `500 internal_error`. Ce couple (statut, code) est desormais declare dans le schema OpenAPI de chaque operation documentee, sans exception, puisque le handler global ne regarde ni le chemin ni la presence d'un corps.

### AC-59.1 Une panne locale pendant `/api/list-apps` sort en 500, pas en 502 amont

**Given** un echange de token Scalingo reussi, suivi d'une panne strictement locale (par exemple une lecture d'environnement qui echoue par une faute de programmation) survenant apres cet echange
**When** `POST /api/list-apps` est appele
**Then** la reponse est `500 internal_error`, jamais `502 upstream_unreachable`. L'echec local qui a fait tomber le proxy en production ne doit plus se deguiser en panne de l'API Scalingo

### AC-59.2 Une panne locale pendant `/api/list-addons` sort en 500, pas en 502 amont

**Given** le meme scenario que AC-59.1, applique a `POST /api/list-addons`
**When** la route est appelee
**Then** la reponse est `500 internal_error`, jamais `502 upstream_unreachable`

### AC-59.3 `/api/test-proxy` n'accuse plus l'amont d'une panne locale

**Given** un mode d'authentification sans echange prealable (`bearer`) et une panne strictement locale au moment du premier appel sortant
**When** `POST /api/test-proxy` est appele
**Then** la reponse est `500 internal_error`, et le champ `reason` ne vaut jamais `upstream_unreachable`

### AC-59.4 Un echec reseau reel garde `reason: upstream_unreachable` sur `/api/test-proxy`

**Given** un `fetch` qui rejette reellement (erreur reseau)
**When** `POST /api/test-proxy` est appele
**Then** la reponse est `200 {"allowed": true, "reason": "upstream_unreachable"}`. Une vraie panne reseau reste imputee a l'amont

### AC-59.5 Un corps upstream illisible reste impute a l'amont, pas au proxy

**Given** une reponse upstream recue avec un `Content-Type` JSON mais un corps malforme
**When** `POST /api/test-proxy` est appele
**Then** la reponse est `200 {"allowed": true, "reason": "upstream_unreachable"}`. La reponse est bien arrivee, seule sa lecture echoue, et cela reste une caracteristique de l'amont, pas du proxy

### AC-59.6 PARITE : toute operation OpenAPI declare le code que le handler global rend sur un throw non rattrape

**Given** le couple statut/code que le handler d'erreur global rend reellement sur une exception non geree
**When** le schema OpenAPI de chaque operation documentee est inspecte
**Then** chacune declare ce couple dans ses reponses possibles, sans exception. Aucune route n'est mise a l'abri d'un throw, contrairement au plafond de corps qui exclut `GET /api/salt`

### AC-59.7 Le code derive est bien celui qu'une route documentee sert vraiment

**Given** une route documentee (`/api/list-apps`) sur laquelle une lecture d'environnement echoue par une faute de programmation
**When** la route est appelee au travers de toute la pile de l'application
**Then** le statut et le code recus sont exactement ceux que le handler global rend sur un throw isole. Le contrat OpenAPI decrit le comportement reel de l'application, pas seulement celui d'un handler teste isolement

### AC-59.8 Une panne reseau reelle sur le flux proxy principal reste un 502 `upstream_unreachable`

**Given** un blob valide vers une cible publique et un `fetch` qui rejette reellement pendant le forward
**When** la requete est proxyfiee
**Then** la reponse est `502 {"error": "upstream_unreachable"}` avec `X-FGP-Source: proxy`. La panne reseau reste correctement attribuee a l'amont sur le chemin principal du produit

### AC-59.9 Une panne locale pendant le forward proxy sort en 500, pas en 502 amont

**Given** un blob valide vers une cible publique, un amont qui repondrait normalement, et une panne strictement locale survenant apres la classification prealable de la destination mais avant l'appel sortant
**When** la requete est proxyfiee
**Then** la reponse est `500 internal_error`, jamais `502 upstream_unreachable`, alors meme que l'amont, lui, aurait repondu normalement

---

## AC-60 : Resolution de l'adresse source, doctrine de confiance (v6)

Ref : `docs/adr/0012-filtrage-ip-du-blob.md` D4 et D6, `docs/specs.md` §20.3. Le durcissement porte sur une **seule** implementation, partagee par le filtre IP et par la capture des journaux. Les criteres ci-dessous sont ecrits sur le comportement observable (« une adresse est resolue » ou « aucune adresse n'est resolue ») et non sur la forme de retour de la fonction, qui change necessairement puisque l'ancienne signature `string` ne sait pas dire l'absence autrement que par la chaine vide, valeur qu'un en-tete present mais vide produit aussi.

**Vocabulaire.** « Aucune adresse resolue » signifie : le filtre IP refuse la requete en `ip_forbidden` du second message (AC-65.3), et la capture des journaux emet une entree sans champ `ipPrefix` (AC-61.2, AC-61.3). Ce n'est pas une exception.

### AC-60.1 Zero saut declare, aucun en-tete de provenance : l'adresse du pair fait foi

**Given** `FGP_TRUSTED_PROXY_HOPS` absente ou a `0`, et une requete qui ne porte ni `X-Forwarded-For` ni `X-Real-IP`
**When** l'adresse source est resolue
**Then** l'adresse retenue est celle du pair. C'est le cas FGP auto-heberge en direct, le plus simple de la feature, et il doit le rester

### AC-60.2 Zero saut declare, `X-Forwarded-For` present : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS` a `0` et une requete portant `X-Forwarded-For: 203.0.113.7`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. L'adresse du pair n'est **pas** retenue en repli : soit un proxy non declare est devant l'instance et le pair est ce proxy, soit l'appelant se maquille, et l'instance ne sait pas laquelle des deux

### AC-60.3 Zero saut declare, `X-Real-IP` present seul : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS` a `0` et une requete portant `X-Real-IP: 203.0.113.7` sans `X-Forwarded-For`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. Les deux en-tetes ont le meme poids a zero saut : leur **presence** suffit a invalider l'adresse du pair

### AC-60.4 Zero saut declare, en-tete present mais vide : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS` a `0` et une requete portant `X-Forwarded-For:` avec une valeur vide
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. `docs/specs.md` §20.3 dit « meme vide » : un en-tete present vaut presence, et une implementation qui teste la verite de la valeur plutot que la presence de l'en-tete confond ce cas avec AC-60.1 et retombe sur le pair

### AC-60.5 Zero saut declare, les deux en-tetes presents : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS` a `0` et une requete portant `X-Forwarded-For` et `X-Real-IP`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue

### AC-60.6 Un saut declare, liste de deux entrees : la premiere en partant de la droite

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: 1.2.3.4, 203.0.113.7`
**When** l'adresse source est resolue
**Then** l'adresse retenue est `203.0.113.7`, jamais `1.2.3.4`. La partie gauche est ecrite par l'appelant, la droite par l'infrastructure

### AC-60.7 Deux sauts declares, liste de trois entrees : la deuxieme en partant de la droite

**Given** `FGP_TRUSTED_PROXY_HOPS=2` et `X-Forwarded-For: 1.2.3.4, 203.0.113.7, 198.51.100.9`
**When** l'adresse source est resolue
**Then** l'adresse retenue est `203.0.113.7`

### AC-60.8 Un saut declare, liste d'un seul element : cet element est retenu

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: 203.0.113.7`
**When** l'adresse source est resolue
**Then** l'adresse retenue est `203.0.113.7`. La liste est **juste assez longue** pour un saut : ce n'est pas un cas limite de refus. Le test actuel AC-45.10 nomme ce cas « retombe sur remoteAddr », ce que son assertion contredit deja ; son intitule est corrige par AC-61.8

### AC-60.9 Deux sauts declares, liste d'un seul element : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS=2` et `X-Forwarded-For: 203.0.113.7`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. La liste est plus courte que le nombre de sauts declares, donc la n-ieme entree de droite n'existe pas, et aucun repli n'est permis

### AC-60.10 Sauts declares, `X-Forwarded-For` absent : aucune adresse resolue, pas de repli sur le pair

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et une requete sans `X-Forwarded-For`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. C'est le point de rupture avec l'implementation livree, qui retombait sur l'adresse du pair

### AC-60.11 Sauts declares, `X-Real-IP` seul : jamais consulte

**Given** `FGP_TRUSTED_PROXY_HOPS=1`, aucun `X-Forwarded-For`, et `X-Real-IP: 203.0.113.7`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue, et `203.0.113.7` n'est **jamais** retenue. Des que des sauts sont declares, `X-Real-IP` sort du modele : il est ecrit par l'appelant tant qu'un proxy ne le reecrit pas

### AC-60.12 Sauts declares, `X-Forwarded-For` present mais vide : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For:` vide
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue, et `X-Real-IP` n'est pas consulte meme s'il est present. L'implementation livree traitait la valeur vide comme un en-tete absent et basculait sur `X-Real-IP`

### AC-60.13 Sauts declares, liste reduite a des separateurs : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: ", ,"`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. Apres nettoyage la liste est vide, donc plus courte que le nombre de sauts

### AC-60.14 Espaces et virgules surnumeraires : l'index compte sur la liste nettoyee

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: "  1.2.3.4 ,, 203.0.113.7  ,"`
**When** l'adresse source est resolue
**Then** l'adresse retenue est `203.0.113.7`, sans espace de bordure. Les entrees sont trimees et les entrees vides retirees **avant** le calcul de l'index, sinon une virgule finale posee par un proxy decale la lecture d'un cran et retient l'entree ecrite par l'appelant

### AC-60.15 En-tete `X-Forwarded-For` repete : les valeurs forment une seule liste

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et deux en-tetes `X-Forwarded-For: 1.2.3.4` puis `X-Forwarded-For: 203.0.113.7`
**When** l'adresse source est resolue
**Then** l'adresse retenue est `203.0.113.7`. La lecture passe par l'agregation de l'API `Headers` (valeurs jointes par `, `), jamais par un acces a une occurrence unique : prendre la premiere occurrence ferait retenir une valeur de la partie gauche

### AC-60.16 Sauts declares, entree retenue qui n'est pas une adresse IP : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: 1.2.3.4, not-an-ip`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. L'entree retenue est validee comme adresse IP, et une valeur libre ne fait pas glisser la lecture vers l'entree voisine : glisser reviendrait a laisser l'appelant choisir l'index en inserant une entree invalide

### AC-60.17 TRANCHE : le port accole est ignore, parce qu'un proxy reel en ecrit

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et successivement `X-Forwarded-For: 203.0.113.7:48512`, `X-Forwarded-For: [2001:db8::1]:48512`, `X-Forwarded-For: [2001:db8::1]` et `X-Forwarded-For: [::ffff:203.0.113.7]:443`
**When** l'adresse source est resolue
**Then** les quatre resolvent, respectivement `203.0.113.7`, `2001:db8::1`, `2001:db8::1` et `203.0.113.7`. Le port ne fait pas partie de l'identite de l'origine.

**Deux dialectes, et c'est la decision.** Une adresse **lue sur la requete** passe par le dialecte tolerant, qui ignore le port et accepte les crochets, parce qu'il lit ce qu'une infrastructure ecrit. Une entree de **la liste du blob** passe par le dialecte strict, qui refuse port et crochets, parce qu'il lit ce qu'un humain saisit. Refuser le port cote source cassait en silence un deploiement derriere un tel proxy, avec pour symptome un refus inexplicable ; l'accepter cote liste n'aurait aucun sens, un prefixe n'a pas de port. La tolerance s'arrete la, l'identifiant de zone reste refuse des deux cotes (AC-62.5)

### AC-60.21 Un port malforme ne resout pas, et ne fait pas glisser la lecture

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et successivement `X-Forwarded-For: 203.0.113.7:`, `X-Forwarded-For: 203.0.113.7:abc` et `X-Forwarded-For: [2001:db8::1`
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. La tolerance porte sur une forme nommee, pas sur tout ce qui ressemble a une adresse suivie de bruit, sans quoi le dialecte tolerant deviendrait un analyseur permissif sur une valeur que l'appelant ecrit

### AC-60.18 `FGP_TRUSTED_PROXY_HOPS` qui n'est pas une suite de chiffres decimaux : retombe a zero saut

**Given** `FGP_TRUSTED_PROXY_HOPS` a `-1`, `1.5`, `abc`, la chaine vide, ou une forme que la coercition numerique de JavaScript tire en entier (`0x1`, `1e1`, `+1`, `1.0`, `0b1`, blancs autour). `readEnvInt` ne retient que des chiffres decimaux (AC-58.18)
**When** l'adresse source est resolue
**Then** la resolution se comporte comme a zero saut declare, en particulier le refus d'AC-60.2 des qu'un en-tete de provenance est present. Une valeur illisible ne vaut jamais opt-in. Cas qui compte : `1e1` face a un `X-Forwarded-For` de onze entrees ecrit par l'appelant ne fait pas lire la deuxieme, l'origine reste non etablie. Dix ecrit `10` reste dix

### AC-60.19 Adresse du pair indisponible, zero saut, aucun en-tete : aucune adresse resolue

**Given** `FGP_TRUSTED_PROXY_HOPS` a `0`, aucune adresse de pair lisible (hors d'un serveur Node, `getConnInfo` leve), et aucun en-tete de provenance
**When** l'adresse source est resolue
**Then** aucune adresse n'est resolue. Le cas AC-60.1 n'autorise pas une chaine vide a franchir le filtre, et un filtre qui comparerait la chaine vide a ses prefixes doit la refuser avant comparaison

### AC-60.20 Une seule implementation pour le filtre et pour les journaux

**Given** le code source de `src/logs/ip.ts`, de la verification de filtre IP et de la capture des journaux
**When** les chemins de resolution sont inspectes
**Then** le filtre et la capture appellent la **meme** fonction de resolution. Deux resolutions divergentes produiraient un filtre et un journal designant deux adresses differentes pour une meme requete, donc un refus impossible a diagnostiquer (ADR-0012 D6). Le filtre n'applique **pas** `truncateIp`

---

## AC-61 : Regression de la resolution sur la feature `/logs` (deja livree)

Ref : ADR-0012 D6, qui assume le changement de comportement. Ces criteres fixent **ce que les journaux perdent** et verifient que la perte est propre. Ils sont des criteres de regression sur une feature livree, pas des criteres de feature neuve.

### AC-61.1 Instance derriere un proxy non declare : `ipPrefix` est omis

**Given** `FGP_LOGS_ENABLED=1`, `logs.enabled: true`, `FGP_TRUSTED_PROXY_HOPS` non positionnee, et une requete proxy portant `X-Forwarded-For: 203.0.113.7` depuis un pair `10.0.3.14`
**When** l'entree network est emise
**Then** le champ `ipPrefix` est absent de l'entree. Avant le durcissement il valait `10.0.3.0/24`, le /24 du routeur, identique pour tous les appelants. C'est la regression assumee : une IP absente vaut mieux qu'une IP fausse qui sera lue comme une preuve

### AC-61.2 Une adresse non resolue ne fait pas perdre l'entree de journal

**Given** le scenario d'AC-61.1
**When** l'entree network est emise
**Then** l'entree est bien publiee dans le ring buffer, avec tous ses autres champs renseignes. L'absence d'adresse degrade un champ, elle ne supprime pas l'observabilite de la requete

### AC-61.3 ARBITRAGE PO : `ipPrefix` devient un champ optionnel omis, et AC-19.1 doit suivre

**Given** une entree network emise avec une adresse non resolue
**When** ses cles sont enumerees
**Then** le champ `ipPrefix` est **absent** de l'entree, et non present avec une chaine vide. Un champ absent dit « origine non etablie » sans ambigu, la ou la chaine vide se confond avec le retour de `truncateIp` sur une adresse invalide. C'est aussi le patron deja retenu dans ce produit pour `queryParamNames`, absent quand la requete n'a pas de query.

**Consequence a arbitrer par le PO** : c'est une rupture du schema SSE, au meme titre que l'ajout de `queryParamNames` en v5, qui avait ete explicitement porte a son arbitrage. **AC-19.1 devient faux en l'etat** : il enonce que l'entree contient « exactement » huit champs dont `ipPrefix`, et doit etre amende pour marquer `ipPrefix` comme optionnel. Le test `tests/testu/logs-capture.test.ts` qui asserte la liste triee des cles continue de passer, parce que sa fixture fournit une adresse : l'ecart ne serait pas detecte par la suite existante, il doit donc etre corrige dans le critere.

**Note du testeur** : ce critere a d'abord ete redige dans l'autre sens, affirmant que le champ restait une chaine. L'argument etait mauvais, puisqu'il faisait reposer la distinction « non etablie » sur une valeur deja utilisee pour autre chose. La forme retenue par le dev est la bonne, et le critere est corrige pour cette raison, pas parce que le code la porte

### AC-61.4 Sauts declares et liste assez longue : `ipPrefix` inchange

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: 1.2.3.4, 203.0.113.42`
**When** l'entree network est emise
**Then** `ipPrefix` vaut `203.0.113.0/24`, identique a l'implementation livree. Le cas nominal derriere un proxy correctement declare ne regresse pas

### AC-61.5 Sauts declares et liste trop courte : `ipPrefix` omis la ou il valait le /24 du pair

**Given** `FGP_TRUSTED_PROXY_HOPS=2` et `X-Forwarded-For: 203.0.113.42` depuis un pair `198.51.100.7`
**When** l'entree network est emise
**Then** le champ `ipPrefix` est absent, et ne vaut pas `198.51.100.0/24`

### AC-61.6 Sauts declares et `X-Real-IP` seul : `ipPrefix` omis

**Given** `FGP_TRUSTED_PROXY_HOPS=1`, aucun `X-Forwarded-For`, et `X-Real-IP: 203.0.113.42`
**When** l'entree network est emise
**Then** le champ `ipPrefix` est absent, et ne vaut pas `203.0.113.0/24`. Les journaux cessent de consigner une adresse que l'appelant a pu ecrire

### AC-61.7 Zero saut et aucun en-tete : `ipPrefix` inchange

**Given** `FGP_TRUSTED_PROXY_HOPS` absente et une requete sans en-tete de provenance depuis `203.0.113.42`
**When** l'entree network est emise
**Then** `ipPrefix` vaut `203.0.113.0/24`, identique a l'implementation livree

### AC-61.8 AC-45.10 est reecrit, pas assoupli

**Given** le test existant `tests/testu/logs-ip.test.ts`, intitule `AC-45.10: a 1 saut avec une liste d'un seul element forge, retombe sur remoteAddr`
**When** le durcissement est en place
**Then** sa seconde assertion (`X-Forwarded-For` vide a un saut rend l'adresse du pair) est **fausse** et doit rendre l'absence de resolution, et son intitule doit cesser d'annoncer un repli que le code ne fait plus. AC-45.10 est remplace par AC-60.8 et AC-60.12, qui separent le cas « liste juste assez longue » du cas « en-tete vide ». La correction se fait par reecriture du critere, jamais par suppression de l'assertion

### AC-61.9 TROU DE DESIGN (historique, corrige) : l'interface `/logs` ne distingue pas une adresse absente d'une cellule vide

**Given** une entree network sans champ `ipPrefix`, affichee dans la page `/logs`
**When** l'operateur consulte la colonne d'adresse
**Then** la cellule doit dire que l'adresse n'a pas pu etre etablie, pas rester vide. **Constat historique, corrige** : `src/ui/logs-client.ts` affiche desormais « origine non resolue » (voir AC-61.16). Le diagnostic d'origine etait : `src/ui/logs-client.ts` affectait `entry.ipPrefix` directement au contenu textuel, donc le durcissement produisait une colonne vide sans explication, sur le cas de deploiement le plus courant (instance derriere un routeur non declare). Le copy est venu du PO et la forme du designer, ce point est desormais dans la spec de design

### AC-61.11 VERROU : la liste des champs possibles de l'entree network est fermee

**Given** l'ensemble des entrees network produites par la capture, sur les combinaisons d'origine etablie ou non, de cause presente ou non, de reponse du proxy ou de l'amont, et de query presente ou non
**When** l'union de leurs cles est calculee
**Then** elle est contenue dans `{type, ts, method, path, status, durationMs, ipPrefix, originReason, proxyError, queryParamNames, queryParamRepeats, queryParamNamesTruncated}`, et les six premieres sont presentes dans tous les cas.

C'est le verrou que l'ancien AC-19.1 ne posait pas : il enumerait les cles d'une entree dont tous les optionnels sont absents, donc il est reste vert pendant que trois champs entraient dans le schema de fil. Un critere qui ferme une liste doit la fermer sur l'union des cas, pas sur un cas

### AC-61.12 La cause de l'origine manquante a deux valeurs, et seulement deux

**Given** les quatre causes internes que la resolution distingue
**When** une entree network est emise pour chacune
**Then** le champ `originReason` ne prend que `untrusted_provenance` ou `forwarded_insufficient`. La cause « adresse retenue invalide » se replie sur la seconde, et le cas « aucun pair lisible » **n'emet aucune cause**.

**Pourquoi deux et pas quatre.** Le champ ne sert qu'a choisir entre deux corrections opposees : declarer les sauts, ou les baisser. Les nuances internes de la resolution n'ont rien a faire dans un format de fil, et un texte unique aurait prescrit a l'operateur qui a sur-declare d'augmenter encore

### AC-61.13 Le cas sans pair lisible n'emet aucune cause, deliberement

**Given** une resolution ou aucun en-tete de provenance n'a ete recu et ou l'adresse du pair est illisible
**When** l'entree network est emise
**Then** `ipPrefix` est absent **et** `originReason` est absent. Ranger ce cas du cote « sauts non declares » aurait prescrit a l'operateur de declarer des sauts qui ne changeraient rien, puisque aucun en-tete n'a ete recu. Quand on ne sait pas quoi prescrire, on ne prescrit rien.

**Consequence a tenir** : une telle entree garde sa cellule d'origine dans l'interface mais ne compte dans aucune banniere, ce qui rend la variante « toutes les entrees » mecaniquement inatteignable des qu'il en existe une. C'est assume, voir AC-61.15

### AC-61.14 `proxyError` distingue un refus de FGP d'un refus de l'API cible

**Given** un blob avec `logs.enabled: true`, et deux requetes : l'une refusee par le filtre d'origine en `403 ip_forbidden`, l'autre forwardee vers un amont qui repond lui-meme `403` avec un corps `{"error": "forbidden_by_upstream"}`
**When** les deux entrees network sont emises
**Then** la premiere porte `proxyError: "ip_forbidden"` et la seconde **ne porte pas** `proxyError`. Sans ce champ, les deux entrees etaient deux `403` indistinguables, et le journal laissait croire a un refus de l'amont la ou FGP avait decide. C'est ce que `X-FGP-Source` fait pour la reponse HTTP depuis l'ADR-0006.

Le champ n'est **pas** une union fermee de codes : la liste des codes du proxy vit dans `docs/specs.md` et dans `/llms.txt`, une troisieme copie serait une liste de plus a tenir a jour

### AC-61.15 RECETTE : une entree sans cause laisse la banniere en niveau info, pas en caution

**Given** une liste de journaux affichant une entree sans cause et plusieurs entrees portant toutes la meme cause, le total depassant le seuil de la variante « toutes les entrees »
**When** la banniere d'origine est synchronisee
**Then** la variante de niveau **info** est affichee et celle de niveau **caution** reste masquee, parce que le decompte des entrees sans origine ne peut plus egaler le total.

**Ce critere fixe un choix, il ne decrit pas un defaut a corriger.** Le comportement sous-alerte : une configuration entierement cassee peut n'etre signalee qu'en info si une seule entree sans cause traine dans le tampon. L'alternative, exclure ces entrees du total, ferait mentir le titre de la variante « toutes les entrees », qui affirmerait couvrir un total dont on a retire des lignes. Entre sous-alerter et affirmer faux, le designer a choisi de sous-alerter, et quelqu'un corrigera ce comportement un jour en croyant reparer un defaut si ce critere n'existe pas.

**Couvert automatiquement depuis l'extraction** : la decision vit dans `decideOriginBanner` de `src/ui/client/origin-banner.ts`, une fonction pure sans DOM que `tests/testu/ui/origin-banner.test.ts` couvre, le cas decrit ici compris. Le critere reclamait cette extraction en s'appuyant sur le precedent de `build-scopes.ts` et `restore-filters.ts`, qui portent une logique testable hors DOM pour exactement cette raison. Elle est faite, donc ce critere n'est plus une recette manuelle

### AC-61.16 La cellule d'origine dit l'absence au lieu de rester vide

**Given** une entree network sans `ipPrefix`, affichee dans la liste des journaux
**When** la cellule d'origine est lue
**Then** elle porte un texte qui dit que l'origine n'a pas ete resolue, et ce texte n'est pas rendu dans la fonte des adresses. L'absence est lisible : une cellule vide aurait ete lue comme un defaut de la feature journaux, pas comme une variable d'environnement a positionner. C'est le trou de design AC-61.9, traite

### AC-61.10 La troncature reste cantonnee aux journaux

**Given** un blob avec `ipFilters: ["203.0.113.42/32"]` et un appelant resolu a `203.0.113.42`
**When** le filtre est evalue
**Then** l'appelant est autorise. Le filtre compare l'adresse complete : une reutilisation de `truncateIp` par mimetisme imposerait une granularite de /24 que l'auteur n'a pas demandee et rendrait inexprimable l'autorisation d'une adresse unique (ADR-0012 D6)

---

## AC-62 : Formes d'adresses et comparaison de prefixes (v6)

Ref : `docs/specs.md` §20.4. La comparaison porte sur les bits de l'adresse, jamais sur sa forme textuelle.

### AC-62.1 IPv4 mappee presentee par le pair contre un prefixe v4

**Given** un blob avec `ipFilters: ["203.0.113.0/24"]`, zero saut declare, aucun en-tete, et un pair qui se presente comme `::ffff:203.0.113.7`
**When** le filtre est evalue
**Then** l'appelant est autorise. Le meme pair se presente sous l'une ou l'autre forme selon la pile d'ecoute, et une comparaison de chaines refuserait la moitie des cas sans raison lisible (ADR-0012 D2)

### AC-62.2 IPv4 mappee portee par `X-Forwarded-For` contre un prefixe v4

**Given** le meme blob, `FGP_TRUSTED_PROXY_HOPS=1` et `X-Forwarded-For: ::ffff:203.0.113.7`
**When** le filtre est evalue
**Then** l'appelant est autorise. La normalisation s'applique a l'adresse retenue quelle que soit sa provenance, pas seulement a l'adresse du pair

### AC-62.3 Ecritures IPv6 equivalentes de la meme adresse

**Given** un blob avec `ipFilters: ["2001:db8:abcd::/48"]`
**When** le filtre est evalue pour les adresses `2001:db8:abcd:0:0:0:0:1`, `2001:0db8:abcd::1` et `2001:db8:abcd::1`
**Then** les trois sont autorisees. Il s'agit de la meme valeur, la compression et les zeros de tete ne changent rien

### AC-62.4 Majuscules dans une adresse IPv6

**Given** un blob avec `ipFilters: ["2001:db8::/32"]` et un appelant resolu a `2001:DB8::1`
**When** le filtre est evalue
**Then** l'appelant est autorise

### AC-62.5 TRANCHE : l'identifiant de zone est refuse des deux cotes

**Given** un blob avec `ipFilters: ["fe80::/10"]` et une adresse source `fe80::1%eth0`
**When** le filtre est evalue
**Then** aucune adresse n'est resolue, donc l'appelant est refuse. La zone est refusee par le dialecte source **et** par le dialecte de liste : aucun proxy n'en ecrit, et la liste ne peut de toute facon pas en exprimer une. C'est l'unique point ou les deux dialectes d'AC-60.17 coincident sur un refus.

Retirer la zone aurait confondu deux hotes distincts sur deux liens distincts, `fe80::1%eth0` et `fe80::1%eth1`, soit un fail-open ; la refuser ne coute rien, une adresse link-local n'etant pas une origine d'appel distant

### AC-62.6 TRANCHE : adresse source entre crochets acceptee, entree de liste entre crochets refusee

**Given** un blob avec `ipFilters: ["2001:db8::/32"]` et une adresse source `[2001:db8::1]`, puis un second blob dont une entree de liste est `[2001:db8::]/32`
**When** le filtre est evalue dans le premier cas, et la liste validee dans le second
**Then** le premier appelant est autorise, et le second blob est refuse comme malforme. Les crochets sont une forme de presentation acceptee la ou une infrastructure ecrit, refusee la ou un humain saisit : c'est la meme separation de dialectes qu'AC-60.17, et elle rend inutile de trancher dans l'abstrait.

**Note du testeur** : ce critere affirmait l'autorisation sans distinguer les deux cotes, par analogie avec `truncateIp` qui retire les crochets. L'analogie etait fausse, `truncateIp` ne recevant plus de valeur brute apres ce lot. La separation en deux dialectes repond mieux que chacune des deux branches que j'avais opposees

### AC-62.7 Appelant IPv4 contre une liste uniquement IPv6

**Given** un blob avec `ipFilters: ["2001:db8::/32"]` et un appelant resolu a `203.0.113.7`
**When** le filtre est evalue
**Then** l'appelant est refuse. Une famille absente de la liste n'autorise rien

### AC-62.8 Appelant IPv6 contre une liste uniquement IPv4

**Given** un blob avec `ipFilters: ["203.0.113.0/24"]` et un appelant resolu a `2001:db8::1`
**When** le filtre est evalue
**Then** l'appelant est refuse. Un operateur qui liste ses plages v4 ferme de fait son blob aux appels v6, et le copy de l'interface doit le dire

### AC-62.9 Plusieurs prefixes, un seul suffit

**Given** un blob avec `ipFilters: ["198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32"]` et un appelant resolu a `203.0.113.7`
**When** le filtre est evalue
**Then** l'appelant est autorise. Les entrees sont en OU

### AC-62.10 Bornes de la plage incluses

**Given** un blob avec `ipFilters: ["203.0.113.0/24"]`
**When** le filtre est evalue pour `203.0.113.0` puis pour `203.0.113.255`
**Then** les deux sont autorisees. La premiere et la derniere adresse de la plage en font partie

### AC-62.11 Adresse immediatement hors plage

**Given** un blob avec `ipFilters: ["203.0.113.0/24"]`
**When** le filtre est evalue pour `203.0.112.255` puis pour `203.0.114.0`
**Then** les deux sont refusees

### AC-62.12 Prefixe de longueur non multiple de huit

**Given** un blob avec `ipFilters: ["203.0.112.0/22"]`
**When** le filtre est evalue pour `203.0.115.200` puis pour `203.0.116.1`
**Then** la premiere est autorisee et la seconde refusee. La comparaison porte sur les bits, et une implementation qui comparerait des octets entiers ou des prefixes textuels se trompe sur ce cas

### AC-62.13 Pas de correspondance par prefixe textuel

**Given** un blob avec `ipFilters: ["1.2.3.0/24"]`
**When** le filtre est evalue pour `1.2.30.1`
**Then** l'appelant est refuse. `1.2.3` est un prefixe de chaine de `1.2.30.1` et n'est pas un prefixe d'adresse

### AC-62.14 Adresses de traduction non depliees

**Given** un blob avec `ipFilters: ["203.0.113.0/24"]` et un appelant resolu a `64:ff9b::203.0.113.7` (NAT64)
**When** le filtre est evalue
**Then** l'appelant est refuse. L'adresse est comparee telle quelle, comme une IPv6 : seule la forme IPv4 mappee est normalisee, pas les prefixes de traduction (specs §20.4). Un operateur dont les appels arrivent par NAT64 doit lister le prefixe v6

### AC-62.15 Hote unique en `/32` et en `/128`

**Given** un blob avec `ipFilters: ["203.0.113.7/32", "2001:db8::1/128"]`
**When** le filtre est evalue pour `203.0.113.7`, `203.0.113.8`, `2001:db8::1` et `2001:db8::2`
**Then** la premiere et la troisieme sont autorisees, la deuxieme et la quatrieme refusees

### AC-62.16 Aucune resolution DNS dans la comparaison

**Given** un blob avec `ipFilters` non vide et un resolveur DNS instrumente
**When** le filtre est evalue, autorise ou refuse
**Then** aucune resolution DNS n'a lieu. C'est la raison d'etre de l'exclusion du hostname (ADR-0012 D2) : une resolution dans le chemin chaud, et un intervalle entre la resolution et la decision dans un controle d'acces

---

### AC-62.17 Une entree invalide de la liste n'autorise jamais

**Given** une liste dont une entree est hors dialecte, parvenue la par un blob forge hors ligne
**When** une adresse est comparee a cette liste
**Then** l'entree invalide est sautee et n'autorise rien, y compris quand elle ressemble a un joker comme `0.0.0.0/0`. La liste est validee au dechiffrement, mais la comparaison ne lui fait pas confiance pour autant : deux remparts, parce que le salt est public

## AC-63 : Validation des `ipFilters`, generation et dechiffrement (v6)

Ref : `docs/specs.md` §20.2, `docs/limits.md` §13. Chaque regle vit en **double** : a la generation pour un message actionnable, au dechiffrement pour refuser un blob forge. Le salt etant public, seul le second protege.

### AC-63.1 Seize entrees acceptees

**Given** une requete `POST /api/generate` avec seize prefixes valides et distincts
**When** la generation est demandee
**Then** elle reussit, et le blob porte les seize entrees

### AC-63.2 Dix-septieme entree refusee a la generation avec un message actionnable

**Given** une requete `POST /api/generate` avec dix-sept prefixes valides
**When** la generation est demandee
**Then** la reponse est `400 invalid_ip_filter` et le message nomme le plafond et le nombre recu, sur la forme `Maximum 16 IP filters, got 17` (`docs/limits.md` §13.1)

### AC-63.3 Dix-septieme entree refusee au dechiffrement

**Given** un blob forge hors ligne portant dix-sept prefixes valides, chiffre avec une cle client correcte
**When** une requete proxy est presentee avec ce blob
**Then** le blob est refuse. Le plafond ne vit pas qu'au formulaire

### AC-63.4 Entree de plus de soixante-quatre caracteres refusee

**Given** une entree de soixante-cinq caracteres, par exemple un prefixe IPv6 valide suivi de remplissage
**When** elle est soumise a la generation, puis portee par un blob forge
**Then** elle est refusee dans les deux cas. La plus longue forme valide fait quarante-trois caracteres, le plafond refuse le texte libre sans gener une ecriture legitime (`docs/limits.md` §13.2)

### AC-63.5 Bits d'hote non nuls refuses, avec la forme corrigee dans le message

**Given** l'entree `203.0.113.7/24`
**When** elle est soumise a la generation
**Then** elle est refusee et le message propose `203.0.113.0/24`. Normaliser en silence autoriserait plus que ce que l'auteur a ecrit, et l'entree est presque toujours une faute de saisie

### AC-63.6 Bits d'hote non nuls refuses au dechiffrement

**Given** un blob forge portant `203.0.113.7/24`
**When** une requete proxy est presentee avec ce blob
**Then** le blob est refuse, sans message detaille

### AC-63.7 Prefixe `/0` refuse

**Given** les entrees `0.0.0.0/0` et `::/0`
**When** elles sont soumises a la generation, puis portees par un blob forge
**Then** elles sont refusees dans les deux cas. Un `/0` equivaut a aucune contrainte sur sa famille, donc a un filtre qui a l'air de contraindre sans le faire

### AC-63.8 Prefixe IPv6 mappe IPv4 refuse

**Given** l'entree `::ffff:203.0.113.0/120`
**When** elle est soumise a la generation, puis portee par un blob forge
**Then** elle est refusee dans les deux cas. La normalisation de l'adresse source rend cette ecriture inutile, l'auteur ecrit le prefixe IPv4

### AC-63.9 Doublon exact refuse

**Given** la liste `["203.0.113.0/24", "203.0.113.0/24"]`
**When** elle est soumise a la generation, puis portee par un blob forge
**Then** elle est refusee dans les deux cas

### AC-63.10 TRANCHE : le doublon se detecte sur la forme canonique

**Given** les listes `["2001:db8::/32", "2001:0db8:0000::/32"]` puis `["2001:DB8::/32", "2001:db8::/32"]`, chacune portant deux ecritures du meme prefixe
**When** elles sont soumises a la generation, puis portees par un blob forge
**Then** les deux sont refusees comme doublon dans les deux cas, et le message nomme la position de la premiere occurrence. Deux ecritures du meme prefixe ne restreignent pas davantage : les laisser passer consommait deux places sur seize et affichait a l'auteur une liste qui compte double

### AC-63.21 Aucune detection de recouvrement entre prefixes

**Given** la liste `["203.0.113.0/24", "203.0.113.0/25"]`, ou le second prefixe est entierement contenu dans le premier
**When** elle est soumise a la generation
**Then** elle est **acceptee**. Le recouvrement n'est pas un doublon : il consomme une place pour rien, mais le detecter demanderait de comparer chaque paire et de decider laquelle retirer, alors qu'aucune des deux ne change le verdict. La canonisation d'AC-63.10 porte sur l'egalite, pas sur l'inclusion, et c'est deliberement ou elle s'arrete

### AC-63.11 Adresse nue refusee

**Given** les entrees `203.0.113.7` et `2001:db8::1`, sans longueur de prefixe
**When** elles sont soumises a la generation, puis portees par un blob forge
**Then** elles sont refusees dans les deux cas, et le message de generation indique la longueur a ajouter (`/32` en v4, `/128` en v6). Le blob ne porte jamais d'adresse nue, c'est l'interface qui propose la forme complete

### AC-63.12 Hostname refuse

**Given** les entrees `runner.example.com`, `runner.example.com/32` et `*.example.com`
**When** elles sont soumises a la generation, puis portees par un blob forge
**Then** elles sont refusees dans les deux cas. Aucune de ces entrees ne declenche de resolution DNS, ni a la validation ni a la comparaison

### AC-63.13 Identifiant de zone refuse dans une entree

**Given** l'entree `fe80::1%eth0/64`
**When** elle est soumise a la generation, puis portee par un blob forge
**Then** elle est refusee dans les deux cas (specs §20.2)

### AC-63.14 Longueur de prefixe hors bornes refusee

**Given** les entrees `203.0.113.0/33`, `203.0.113.0/-1`, `2001:db8::/129` et `203.0.113.0/abc`
**When** elles sont soumises a la generation, puis portees par un blob forge
**Then** elles sont refusees dans les deux cas. Les bornes sont 1 a 32 en IPv4 et 1 a 128 en IPv6, le zero etant exclu par AC-63.7

### AC-63.15 `ipFilters` qui n'est pas un tableau refuse au dechiffrement

**Given** un blob forge portant `ipFilters: "203.0.113.0/24"`, une chaine et non un tableau
**When** une requete proxy est presentee avec ce blob
**Then** le blob est refuse comme malforme. Un controle qui lirait la longueur sans verifier le type trouve une longueur sur une chaine, et selon la suite il refuse tout le trafic ou leve une exception rendue en `500 internal_error` : dans les deux cas le diagnostic est faux

### AC-63.16 Entree non chaine refusee au dechiffrement

**Given** un blob forge portant `ipFilters: [42]` ou `ipFilters: [{"cidr": "203.0.113.0/24"}]`
**When** une requete proxy est presentee avec ce blob
**Then** le blob est refuse comme malforme

### AC-63.17 Tableau vide : aucune contrainte, aucun plancher de version

**Given** un blob `v: 2` portant `ipFilters: []`
**When** une requete proxy est presentee depuis n'importe quelle adresse
**Then** le blob est accepte et aucun controle d'origine n'est applique. Un tableau vide n'est pas une capacite utilisee (specs §20.1, meme regle que `queryFilters: []`)

### AC-63.18 Tableau vide omis a la serialisation

**Given** une requete `POST /api/generate` avec `ipFilters: []`
**When** le blob est construit
**Then** le champ `ipFilters` est absent de la configuration serialisee, et `v` ne vaut pas `6`. Serialiser un tableau vide bumperait le blob pour une contrainte nulle et le rendrait illisible par un proxy anterieur

### AC-63.19 Le schema de `POST /api/generate` connait `ipFilters` et refuse une cle inconnue

**Given** une requete `POST /api/generate` portant `ipFilters` valide, puis une seconde portant `ipFilter` au singulier
**When** les deux sont soumises
**Then** la premiere est acceptee et la seconde refusee en `400`. Les schemas de `src/routes/ui.tsx` sont en `strict()` : sans ajout explicite du champ, une liste legitime serait refusee, et une faute de frappe ne doit pas etre strippee en silence (meme regle que AC-53.15)

### AC-63.20 PARITE : le plafond est le meme a la generation et au dechiffrement

**Given** la constante de plafond lue par la validation de generation et celle lue par la validation de blob
**When** elles sont comparees
**Then** elles sont egales, et derivees d'une source unique ou verifiees l'une contre l'autre par le test. Un plafond durci d'un seul cote laisse un blob forge passer, ou refuse un blob que l'interface vient de produire

---

### AC-63.22 Une entree vide est une erreur, pas un silence

**Given** une liste comportant une ligne vide ou faite d'espaces
**When** elle est validee
**Then** elle est refusee. L'ignorer ferait partir un blob avec une ligne de moins que ce que son auteur a ecrit, sans rien lui dire

### AC-63.23 Les zeros de tete d'une adresse IPv4 sont refuses des deux cotes

**Given** l'entree `010.0.0.1/32` cote liste, et l'adresse `010.0.0.1` cote requete
**When** chacune est analysee
**Then** les deux sont refusees. `010` vaut 8 pour les piles qui lisent l'octal et 10 pour les autres : une adresse n'a qu'une ecriture acceptee, sinon la liste et la requete peuvent diverger sur la meme valeur

## AC-64 : Plancher de version v6 et regle du maximum par axe

Ref : ADR-0012 D3, `docs/specs.md` §20.1 et §6.1. La version n'est pas une echelle, c'est un plancher par axe dont on retient le maximum. Jamais une egalite.

### AC-64.1 Des `ipFilters` non vides imposent `v: 6`

**Given** une requete `POST /api/generate` avec un prefixe valide, des scopes string et une auth string
**When** le blob est construit
**Then** `v` vaut `6`

### AC-64.2 Un blob `v: 5` portant des `ipFilters` est refuse

**Given** un blob forge `v: 5` portant `ipFilters: ["203.0.113.0/24"]`
**When** une requete proxy est presentee avec ce blob
**Then** le blob est refuse comme malforme. L'accepter reviendrait a ignorer la contrainte en silence, exactement le fail-open que le bump de version ferme

### AC-64.3 Un blob `v: 2`, `v: 3` ou `v: 4` portant des `ipFilters` est refuse

**Given** trois blobs forges en `v: 2`, `v: 3` et `v: 4`, chacun portant `ipFilters: ["203.0.113.0/24"]`
**When** ils sont presentes
**Then** les trois sont refuses

### AC-64.4 Un blob combinant `ipFilters` et `queryFilters` en `v: 6` est accepte

**Given** un blob `v: 6` portant a la fois `ipFilters: ["203.0.113.0/24"]` et un `ScopeEntry` avec `queryFilters` non vides
**When** une requete proxy conforme est presentee depuis une adresse autorisee
**Then** le blob est dechiffre et les deux axes sont appliques. C'est le critere qui prouve que la regle du maximum tient : une regle ecrite en `v === 5` pour l'axe query rendrait ce blob indechiffrable, avec pour symptome un `401` qui envoie verifier une cle innocente

### AC-64.5 Un blob combinant `ipFilters` et une `auth` structuree en `v: 6` est accepte

**Given** un blob `v: 6` portant `ipFilters` non vides et un `AuthSpec` structure de type `headers`
**When** une requete proxy conforme est presentee depuis une adresse autorisee
**Then** le blob est dechiffre et les deux axes sont appliques. La regle de l'axe auth s'exprime en `v < 4`, pas en `v === 4`

### AC-64.6 Un blob combinant les trois axes v4, v5 et v6 est accepte en `v: 6`

**Given** une requete `POST /api/generate` avec une auth structuree, un `ScopeEntry` portant des `queryFilters`, et des `ipFilters`
**When** le blob est construit puis dechiffre
**Then** `v` vaut `6`, et les trois axes sont appliques. `v` est le maximum des planchers, et non le plancher du dernier axe ajoute

### AC-64.7 Un `v` sur-declare reste accepte

**Given** un blob `v: 6` sans `ipFilters`, portant seulement des `queryFilters`, puis un blob `v: 6` sans aucun axe au-dela de la v2
**When** ils sont presentes
**Then** les deux sont acceptes. Le plancher est un minimum : un `v` superieur au plancher exige ne se refuse pas, sous peine de reintroduire l'egalite que la regle interdit

### AC-64.8 Un `v` inconnu reste refuse

**Given** un blob forge `v: 7`, puis un blob `v: 1`
**When** ils sont presentes
**Then** les deux sont refuses comme malformes. L'ouverture a la v6 ne doit pas se faire par une comparaison `v >= 2` qui accepterait toute version future et rendrait indetectable un axe que ce code ne connait pas

### AC-64.9 Un blob v5 existant sans `ipFilters` se comporte a l'identique

**Given** un blob `v: 5` deja genere, sans champ `ipFilters`
**When** une requete proxy est presentee depuis n'importe quelle adresse, y compris avec des en-tetes de provenance a zero saut declare
**Then** la requete est traitee exactement comme avant le lot v6 : aucun controle d'origine, aucun refus `ip_forbidden`. La retrocompatibilite est totale, et le durcissement de la resolution n'atteint pas un blob qui ne porte pas de filtre

### AC-64.10 Un proxy anterieur refuse un blob v6

**Given** la liste des versions acceptees par la validation de blob avant le lot v6
**When** un blob `v: 6` y est presente
**Then** il est refuse. Un blob qui porte une contrainte est refuse par une instance trop ancienne pour la comprendre, au lieu d'y etre accepte sans sa contrainte (ADR-0012, consequences)

---

## AC-65 : Placement dans le flux proxy et contrat d'erreur (v6)

Ref : ADR-0012 D7, `docs/specs.md` §20.5 et §8.4. Le controle est **apres** la verification du TTL, **avant** la validation du mode d'auth, **avant** la lecture bornee du corps et **avant** la verification des scopes. Il reste **avant** la classification de destination et l'obtention des credentials, qui sont deja apres les scopes.

### AC-65.1 Forme de la reponse de refus

**Given** un blob avec `ipFilters: ["198.51.100.0/24"]` et un appelant resolu a `203.0.113.7`
**When** une requete proxy est presentee
**Then** la reponse est `403` avec le corps `{"error": "ip_forbidden", "message": ...}` et l'en-tete `X-FGP-Source: proxy`

### AC-65.2 Message du cas « adresse etablie, hors liste »

**Given** le scenario d'AC-65.1
**When** la reponse est lue
**Then** le message est `Request from 203.0.113.7 is not allowed`. Il donne l'adresse vue par le proxy, qui est la seule information dont l'appelant derriere un NAT a besoin pour la transmettre a l'auteur du blob

### AC-65.3 Message du cas « adresse non etablie »

**Given** un blob avec `ipFilters` non vides, zero saut declare, et une requete portant `X-Forwarded-For: 203.0.113.7` depuis un pair connu
**When** la reponse est lue
**Then** le message commence par `Request source address could not be established`. La raison est dite en classe, sans detailler la configuration de l'instance

### AC-65.4 Le contenu de la liste n'apparait jamais dans la reponse

**Given** un blob avec `ipFilters: ["198.51.100.0/24", "2001:db8::/32"]` et un appelant refuse
**When** la reponse complete est inspectee, corps et en-tetes
**Then** aucune des deux chaines de prefixe n'y figure, ni le nombre d'entrees, ni aucun fragment permettant de les deviner. La liste est une partie de la configuration du blob et ne se divulgue pas

### AC-65.5 RETENU : un pair prive n'est jamais joint au message, et le type l'interdit

**Given** un blob avec `ipFilters` non vides, zero saut declare, une requete portant `X-Forwarded-For`, et successivement un pair `10.0.3.14`, `192.168.1.4`, `127.0.0.1`, `::1` puis `198.51.100.7`
**When** la reponse de refus est lue
**Then** les quatre premiers cas rendent `Request source address could not be established` sans suffixe, et le cinquieme y ajoute ` (peer 198.51.100.7)`. Aucune des quatre adresses non publiques n'apparait dans la reponse, corps et en-tetes confondus.

**La garantie est portee par le type, pas par la discipline de l'appelant.** La resolution ne construit un `publicPeer` que lorsque la classification sans DNS le declare public, et le cas non resolu ne porte aucun autre champ d'adresse : un appelant ne peut donc pas divulguer un pair prive meme en essayant. Compter sur chaque point d'appel pour filtrer aurait suffi une fois, puis raté au deuxieme.

### AC-65.17 La classification du pair ne coute rien a une requete autorisee

**Given** un blob avec `ipFilters` contenant l'adresse de l'appelant
**When** la requete est autorisee
**Then** aucune classification d'adresse de pair n'a lieu. Le chemin qui aboutit n'a pas besoin du pair, et le faire payer a une requete legitime inverserait le sens de l'optimisation : le suffixe de diagnostic ne sert que l'echec

### AC-65.6 Le controle est apres la verification du TTL

**Given** un blob expire portant `ipFilters` qui ne contiennent pas l'adresse de l'appelant
**When** une requete proxy est presentee
**Then** la reponse est `410 token_expired`, pas `403 ip_forbidden`

### AC-65.7 Le controle est avant la validation du mode d'auth

**Given** un blob portant un mode d'auth inconnu (`auth: "oauth2"`) et des `ipFilters` qui ne contiennent pas l'adresse de l'appelant
**When** une requete proxy est presentee
**Then** la reponse est `403 ip_forbidden`, pas `400 invalid_auth_mode`. Un appelant hors liste n'apprend rien de la configuration d'authentification du blob

### AC-65.8 Le controle est avant la lecture bornee du corps : aucune bufferisation

**Given** un blob portant des `ipFilters` qui ne contiennent pas l'adresse de l'appelant, un `ScopeEntry` avec des `bodyFilters` (donc un blob qui reclame le corps), et une requete `POST` de 600 Ko en `application/json`
**When** la requete est presentee
**Then** la reponse est `403 ip_forbidden`, et jamais `413 payload_too_large`. Un appelant hors liste ne fait pas bufferiser 512 Ko : le refus precede la lecture, ce que le choix du code de reponse suffit a prouver puisque le plafond de corps serait atteint si la lecture avait lieu

### AC-65.9 Le controle est avant la verification des scopes : rien n'est appris de la configuration

**Given** un blob portant des `ipFilters` qui ne contiennent pas l'adresse de l'appelant et des scopes qui n'autorisent que `GET:/v1/apps`
**When** une requete `DELETE /v1/apps/prod` est presentee, hors scope, puis une requete `GET /v1/apps`, dans le scope
**Then** les deux recoivent `403 ip_forbidden` avec le meme message. Un appelant hors liste ne peut pas distinguer une requete autorisee d'une requete refusee par les scopes, donc n'apprend rien des scopes du blob

### AC-65.10 Un appelant hors liste ne declenche aucune resolution DNS

**Given** un blob portant des `ipFilters` qui excluent l'appelant, une cible publique, et un resolveur DNS instrumente
**When** la requete est refusee
**Then** aucune resolution DNS n'a eu lieu. La classification de destination est apres les scopes, donc apres le filtre

### AC-65.11 Un appelant hors liste ne declenche aucun appel sortant

**Given** un blob en mode `scalingo-exchange` portant des `ipFilters` qui excluent l'appelant, et un point de sortie instrumente
**When** la requete est refusee
**Then** aucun appel sortant n'a eu lieu, ni echange de token, ni obtention de token d'addon, ni forward

### AC-65.12 Un appelant dans la liste et hors scope recoit `scope_denied`

**Given** un blob portant des `ipFilters` qui contiennent l'adresse de l'appelant et des scopes qui refusent la requete
**When** la requete est presentee
**Then** la reponse est `403 scope_denied`. Le filtre passe la main, il ne masque pas les refus suivants

### AC-65.13 `ipFilters` absent : aucun controle, aucun cout

**Given** un blob sans champ `ipFilters` et une requete portant `X-Forwarded-For` arbitraire a zero saut declare
**When** la requete est presentee
**Then** elle est traitee normalement et n'est jamais refusee en `ip_forbidden`. Un en-tete de provenance sur un blob sans filtre ne refuse rien : le durcissement de la resolution n'a d'effet d'autorisation que sur un blob qui porte une liste

### AC-65.14 RETENU : le refus `ip_forbidden` est journalise

**Given** `FGP_LOGS_ENABLED=1`, un blob avec `logs.enabled: true` et des `ipFilters` qui excluent l'appelant
**When** la requete est refusee
**Then** une entree network est publiee, de statut `403` et de `proxyError: "ip_forbidden"`. Le calcul de l'activation des journaux a remonte avant le controle d'origine, ce qui ne coute aucune lecture de corps ni aucun appel reseau. Sans cela, le refus d'origine aurait ete le seul refus du produit invisible a l'operateur, et c'est celui qu'il a le plus besoin de voir : une requete refusee pour son origine signale un blob qui circule hors de son perimetre

### AC-65.15 La reponse de refus porte les en-tetes de securite FGP

**Given** un refus `403 ip_forbidden` sur la route proxy, en mode URL puis en mode header
**When** les en-tetes de la reponse sont inspectes
**Then** ils portent l'integralite de `FGP_SECURITY_HEADERS`, comme toute erreur generee par FGP et discriminee par `X-FGP-Source: proxy` (AC-41)

### AC-65.16 `ip_forbidden` est documente la ou vit le contrat de la route proxy

**Given** la route proxy, absente de l'OpenAPI puisque son contrat depend entierement du blob
**When** `docs/specs.md` et `/llms.txt` sont inspectes
**Then** les deux nomment `403 ip_forbidden` dans la liste des codes d'erreur de la route proxy. C'est le seul endroit ou ce code est declare pour cette route

---

### AC-65.18 Une origine non etablie est refusee quelle que soit la liste

**Given** une origine non etablie, pour chacune des quatre causes internes, face a une liste tres permissive
**When** la decision d'acces est prise
**Then** elle refuse, avec le message de la classe « non etablie ». Sans origine il n'y a rien a comparer, et le doute se tranche par le refus, jamais par la permissivite de la liste

## AC-66 : Extension du controle a `/logs/stream` et drapeau `allowAnyOrigin`

Ref : decision du lead du 2026-12-09, qui l'emporte sur `docs/specs.md` §20.5, lequel ecrit encore que le controle « ne porte ni sur `/api/*` ni sur `/logs/stream` ». Le champ est `allowAnyOrigin?: boolean` dans l'objet `logs` du blob. **Le sens de l'absence est le point central : l'absence retombe du cote ferme.**

### AC-66.1 Liste sans drapeau : le stream respecte la liste

**Given** `FGP_LOGS_ENABLED=1`, un blob avec `logs: { enabled: true, detailed: false }`, `ipFilters: ["198.51.100.0/24"]`, et un appelant resolu a `203.0.113.7`
**When** `GET /logs/stream` est appele avec le blob et la bonne cle
**Then** la reponse est `403 ip_forbidden`, et aucun flux SSE n'est ouvert. Detenir le blob et la cle ne suffit plus a lire les journaux depuis n'importe ou

### AC-66.2 Liste et drapeau a `true` : toute origine est acceptee

**Given** le meme blob avec `logs: { enabled: true, detailed: false, allowAnyOrigin: true }`
**When** `GET /logs/stream` est appele depuis `203.0.113.7`, hors liste
**Then** le flux SSE est ouvert en `200`. La dispense est explicite et porte uniquement sur le stream

### AC-66.3 Drapeau absent : ferme

**Given** un blob avec `ipFilters` non vides et `logs: { enabled: true, detailed: false }`, sans champ `allowAnyOrigin`
**When** `GET /logs/stream` est appele depuis une adresse hors liste
**Then** la reponse est `403 ip_forbidden`. L'absence du champ n'est pas une dispense

### AC-66.4 Drapeau a `false` : ferme

**Given** le meme blob avec `allowAnyOrigin: false`
**When** `GET /logs/stream` est appele depuis une adresse hors liste
**Then** la reponse est `403 ip_forbidden`

### AC-66.5 Drapeau non booleen : ferme, sans coercition

**Given** des blobs forges portant successivement `allowAnyOrigin: "true"`, `allowAnyOrigin: "false"`, `allowAnyOrigin: 1` et `allowAnyOrigin: {}`
**When** `GET /logs/stream` est appele depuis une adresse hors liste
**Then** les quatre recoivent `403 ip_forbidden`. La lecture est une comparaison stricte a `true`, jamais un test de veracite : `"false"` et `{}` sont vrais en JavaScript, et une lecture par veracite ouvrirait le stream sur une valeur qui dit le contraire

### AC-66.14 La dispense saute la resolution entiere, refus de l'origine non etablie compris

**Given** un blob avec `ipFilters` non vides et `logs: { enabled: true, detailed: false, allowAnyOrigin: true }`, et une requete dont l'origine ne peut pas etre etablie (zero saut declare et un `X-Forwarded-For` present)
**When** `GET /logs/stream` est appele
**Then** le flux est ouvert en `200`. La dispense ne se contente pas de sauter la comparaison aux prefixes, elle saute la resolution : refuser une consultation declaree ouverte a toute origine au motif qu'on ignore de quelle origine elle vient n'aurait aucun sens.

C'est le seul endroit du lot ou une origine non etablie n'entraine pas de refus, et c'est une consequence directe du nom du champ, qui dit « toute origine » et non « toute adresse de la liste »

### AC-66.15 Le drapeau n'est pas serialise quand la liste est vide

**Given** une requete `POST /api/generate` avec `logs: { enabled: true, detailed: false, allowAnyOrigin: true }` et `ipFilters` absent ou vide
**When** le blob est construit puis dechiffre
**Then** le champ `allowAnyOrigin` est **absent** de la configuration serialisee. Il dispenserait d'un controle qui n'a pas lieu, et le blob est plafonne a 4096 caracteres : un champ sans effet n'y occupe pas de place. Meme doctrine que la suppression du token orphelin et que l'omission de `queryFilters: []`

### AC-66.16 Le nom du champ a une valeur sure par omission

**Given** le champ `allowAnyOrigin`, nomme par ce qu'il ouvre
**When** un generateur tiers construit un blob sans connaitre ce champ
**Then** le stream respecte `ipFilters`, parce que l'absence vaut `false` et que `false` est la valeur fermee. Un champ nomme en sens inverse, par exemple `ipFiltered`, aurait eu `true` pour valeur sure : un generateur qui l'omet aurait ouvert le stream en silence. C'est un critere sur le choix du nom, pas seulement sur sa lecture

### AC-66.6 Drapeau present sans liste : aucun effet

**Given** un blob sans `ipFilters`, ou avec `ipFilters: []`, et `logs: { enabled: true, detailed: false, allowAnyOrigin: true }`
**When** `GET /logs/stream` est appele depuis n'importe quelle adresse
**Then** le flux est ouvert en `200`, comme il l'etait sans le champ. Le drapeau est accepte et sans effet, puisqu'il dispense d'un controle qui n'a pas lieu. Observation du testeur : cette combinaison est presque toujours une erreur d'auteur, l'interface devrait l'avertir a la generation plutot que de laisser croire qu'un choix a ete fait sur une liste qui n'existe pas

### AC-66.7 Un blob anterieur ne change pas de comportement

**Given** un blob `v: 2` a `v: 5` deja genere, avec `logs: { enabled: true, detailed: true }` et sans `ipFilters`
**When** `GET /logs/stream` est appele depuis n'importe quelle adresse, y compris avec des en-tetes de provenance a zero saut declare
**Then** le flux est ouvert en `200`, exactement comme avant le lot v6. L'extension du controle au stream ne touche aucun blob existant

### AC-66.8 RETENU : aucune route `/logs` n'est documentee dans l'OpenAPI, la contrainte sur les codes d'erreur est un type

**Given** l'OpenAPI servi par `/api/openapi.json` et le registre de `logsRoutes` dans `src/routes/logs.tsx`
**When** ils sont inspectes
**Then** aucun chemin `/logs*` ne figure dans l'OpenAPI servi, et le registre de `logsRoutes` ne porte que `/logs/health` : aucune declaration orpheline n'attend une publication. Le contrat de `/logs/stream`, `ip_forbidden` compris, vit dans `docs/specs.md` et `/llms.txt`, comme celui de la route proxy. La contrainte sur ses codes d'erreur est portee par le type `StreamErrorCode`, qui refuse a la compilation un code non liste, et non par un schema publie. `ip_forbidden` n'est pas verifie ici : il l'est sur le corps reellement servi, par AC-66.1. Publier la route aurait revele la feature sur une instance qui l'a coupee, `/logs/health` repondant `200` meme sous kill switch off

### AC-66.9 TRANCHE : le controle est apres `logs_not_enabled` et avant `logs_stream_conflict`

**Given** un blob avec `ipFilters` excluant l'appelant et `logs.enabled: false`, puis un blob avec `ipFilters` excluant l'appelant, `logs.enabled: true` et un flux deja ouvert
**When** `GET /logs/stream` est appele dans les deux cas
**Then** le premier rend `403 logs_not_enabled` et le second `403 ip_forbidden`.

**La position avant la detection de conflit est la clause qui compte**, et elle n'est pas un detail d'ordre : un seul flux est autorise par blob, donc un refus place apres aurait laisse un appelant hors liste occuper l'emplacement unique et priver l'operateur legitime de ses journaux. Ma recommandation initiale plaçait aussi le controle avant `logs_not_enabled`, pour ne pas apprendre a une origine non autorisee si le blob a opte pour les journaux ; l'ordre retenu est l'inverse sur ce seul point, parce que la dispense `allowAnyOrigin` vit dans l'objet `logs` dont l'existence conditionne la lecture. L'information divulguee se limite a « ce blob n'a pas active les journaux », qui ne dit rien de la liste ni de son contenu

### AC-66.10 `allowAnyOrigin` ne dispense jamais la route proxy

**Given** un blob avec `ipFilters: ["198.51.100.0/24"]` et `logs: { enabled: true, detailed: false, allowAnyOrigin: true }`
**When** une requete proxy est presentee depuis `203.0.113.7`, hors liste
**Then** la reponse est `403 ip_forbidden`. La dispense est cantonnee au stream : l'etendre au proxy viderait la feature de son sens par un champ qui ne nomme que les journaux

### AC-66.11 `allowAnyOrigin` ne pose pas de plancher de version

**Given** un blob `v: 2` portant `logs: { enabled: true, detailed: false, allowAnyOrigin: true }` et aucun `ipFilters`
**When** il est presente
**Then** il est accepte. L'objet `logs` est decorrele de la version du blob, et le champ reste sans effet faute de liste (AC-66.6). Le plancher v6 vient des `ipFilters`, jamais du drapeau

### AC-66.12 La page `/logs` n'est pas soumise au controle

**Given** `FGP_LOGS_ENABLED=1` et un visiteur depuis n'importe quelle adresse
**When** `GET /logs` est appele sans en-tete de blob
**Then** la page est servie en `200`. La page ne connait aucun blob au moment de son rendu, donc aucune liste a opposer

### AC-66.13 Les routes `/api/*` ne sont pas soumises au controle

**Given** un blob avec `ipFilters` excluant l'appelant
**When** `POST /api/decode` est appele avec ce blob et la bonne cle, depuis une adresse hors liste
**Then** la reponse est `200` et la configuration est rendue. Le controle ne porte pas sur `/api/*`, ce que `docs/specs.md` §20.5 doit continuer d'affirmer apres la correction de sa phrase sur `/logs/stream`. La consequence sur la non-divulgation de la liste est traitee en AC-68.4

### AC-66.17 Origine etablie hors liste : le corps ne porte pas `originReason`

**Given** `FGP_LOGS_ENABLED=1`, `FGP_TRUSTED_PROXY_HOPS=1`, un blob avec `ipFilters: ["203.0.113.0/24"]` et `logs: { enabled: true, detailed: false }`, et un appelant resolu a `198.51.100.9`
**When** `GET /logs/stream` est appele avec le blob et la bonne cle
**Then** la reponse est `403 ip_forbidden` et son corps est exactement `{error, message}`, sans `originReason`. Le champ est un diagnostic de resolution, pas de refus : pose sur un refus dont l'origine est connue, il ferait prescrire a la page `/logs` un reglage d'en-tete la ou la seule correction possible est la liste du blob

### AC-66.18 Zero saut declare et en-tete de provenance : `originReason` vaut `untrusted_provenance`

**Given** `FGP_TRUSTED_PROXY_HOPS=0` (ou absente) et le meme blob a liste non vide
**When** `GET /logs/stream` est appele avec un `X-Forwarded-For`, puis avec un `X-Real-IP` seul
**Then** les deux recoivent `403 ip_forbidden` avec `originReason: "untrusted_provenance"`. La correction prescrite est de declarer les sauts, et c'est la seule des quatre a porter sur `FGP_TRUSTED_PROXY_HOPS`

### AC-66.19 Sauts declares et `X-Forwarded-For` absent ou trop court : `originReason` vaut `forwarded_insufficient`

**Given** `FGP_TRUSTED_PROXY_HOPS=1` puis `=3`, et le meme blob a liste non vide
**When** `GET /logs/stream` est appele sans `X-Forwarded-For`, puis avec une liste de deux entrees sous trois sauts declares
**Then** les deux recoivent `403 ip_forbidden` avec `originReason: "forwarded_insufficient"`. La correction prescrite est opposee a celle d'AC-66.18 : la valeur des sauts n'est pas en cause, c'est l'en-tete que le proxy amont n'ecrit pas, ou qu'il ecrit plus court que les sauts declares

### AC-66.20 Sauts declares et valeur retenue qui n'est pas une adresse : `originReason` vaut `invalid_address`

**Given** `FGP_TRUSTED_PROXY_HOPS=1` et le meme blob a liste non vide
**When** `GET /logs/stream` est appele avec `X-Forwarded-For: not-an-ip`, puis avec une valeur dont le suffixe apres `:` n'est pas un port
**Then** les deux recoivent `403 ip_forbidden` avec `originReason: "invalid_address"`. L'en-tete est present et assez long : ce que l'infrastructure y ecrit n'est pas lisible comme une adresse

### AC-66.21 Aucun en-tete de provenance et aucun pair lisible : `originReason` vaut `no_peer`

**Given** `FGP_TRUSTED_PROXY_HOPS=0`, le meme blob a liste non vide, et une requete servie sans socket, donc sans adresse de pair
**When** `GET /logs/stream` est appele sans aucun en-tete de provenance
**Then** la reponse est `403 ip_forbidden` avec `originReason: "no_peer"`. Cet etat n'est atteignable qu'en l'absence de socket : derriere un serveur Node reel le pair existe toujours, et c'est `app.request` qui le rend observable. Le test le dit explicitement, pour que personne ne lise cette couverture comme celle d'un deploiement

---

## AC-67 : Page de configuration, adresse vue rendue cote serveur

Ref : decision du lead du 2026-12-09, qui **supprime** la route `GET /api/client-ip` du contrat §4 de `docs/design/ip-filtering-ui.md`. L'adresse est rendue cote serveur dans la page, avec `Cache-Control: private, no-store`.

### AC-67.1 La page de configuration porte `Cache-Control: private, no-store`

**Given** une instance servant la page de configuration
**When** `GET /` est appele
**Then** la reponse porte `Cache-Control: private, no-store`. `GET /` ne porte aujourd'hui **aucun** en-tete de cache : sans cet ajout, un intermediaire appliquant ses heuristiques peut servir a un visiteur la page d'un autre, donc l'adresse d'un autre. C'est le seul endroit du produit ou un en-tete de cache est une contrainte de securite et non de performance

### AC-67.2 Aucun en-tete de cache contradictoire

**Given** la reponse de `GET /`
**When** ses en-tetes sont inspectes
**Then** elle ne porte ni `ETag`, ni `Last-Modified`, ni un `Cache-Control` concurrent autorisant le stockage partage. Un validateur conditionnel face a un `no-store` est au mieux inutile, au pire exploite par un intermediaire permissif

### AC-67.3 Adresse resolue : la page l'affiche

**Given** zero saut declare, aucun en-tete de provenance, et un visiteur depuis `203.0.113.7`
**When** `GET /` est rendu
**Then** la page affiche `203.0.113.7`, et propose les deux valeurs d'ajout calculees cote serveur, `203.0.113.7/32` et `203.0.113.0/24`

### AC-67.4 Adresse non etablie : la page n'affiche jamais l'adresse du pair

**Given** zero saut declare et une requete portant `X-Forwarded-For`, depuis un pair `10.0.3.14`
**When** `GET /` est rendu
**Then** la page est en etat degrade, n'affiche aucune adresse, et ne propose aucun bouton d'ajout. La chaine `10.0.3.14` n'apparait nulle part dans le HTML. Derriere un proxy non declare cette adresse est celle du proxy, la meme pour tout le monde, et l'afficher inviterait a la mettre dans la liste, ce que la feature cherche a empecher

### AC-67.5 Adresse de pair illisible : etat distinct du degrade

**Given** zero saut declare, aucun en-tete de provenance, et aucune adresse de pair lisible
**When** `GET /` est rendu
**Then** la page dit que le serveur n'a pas pu lire l'adresse de la connexion, et ne propose aucun bouton d'ajout. Ce cas ne se confond pas avec l'etat degrade, qui a une cause et une correction differentes

### AC-67.6 La valeur rendue est toujours une adresse validee, jamais la valeur brute d'un en-tete

**Given** une requete portant `X-Forwarded-For: <script>alert(1)</script>` ou `X-Forwarded-For: 1.2.3.4" onmouseover="x`, avec un nombre de sauts declare qui ferait retenir cette entree
**When** `GET /` est rendu
**Then** aucune de ces chaines n'apparait dans le HTML, sous aucune forme, et la page est en etat non resolu. C'est la premiere fois qu'une valeur d'en-tete fournie par l'appelant atteint le HTML rendu par FGP : la seule defense fiable est de n'emettre qu'une adresse ayant passe le parsing, et non de compter sur l'echappement du moteur de rendu, qui ne protege pas dans un contexte d'attribut ou de script. La politique `script-src 'self'` du CSP atenue sans garantir

### AC-67.7 Les deux granularites d'ajout sont calculees cote serveur

**Given** un visiteur resolu a `2001:db8:abcd:1234::1`
**When** `GET /` est rendu
**Then** la page propose `2001:db8:abcd:1234::1/128` et la valeur englobante decidee par le PO (`/64` propose par le design, qui n'est pas la troncature `/48` des journaux). Aucun parsing d'adresse IPv6 n'a lieu dans le navigateur

### AC-67.8 Une seule lecture de la resolution

**Given** le code qui rend l'etat de la page et le code qui applique le filtre
**When** les deux chemins sont inspectes
**Then** l'etat affiche derive de la **meme** fonction de resolution que le filtre. Sinon l'interface affirme un refus que la production n'applique pas, ou l'inverse, meme principe que l'unicite de `checkRequestAccess`

### AC-67.9 Aucune route `/api/client-ip`

**Given** la surface d'API servie par l'instance
**When** `GET /api/client-ip` est appele et l'OpenAPI est inspecte
**Then** la route n'existe pas, et n'apparait pas dans la specification. La decision du lead la supprime du contrat de design

### AC-67.10 TROU DE DESIGN (historique, reconcilie) : quatre des six etats du bloc d'adresse n'ont plus de sens

**Given** `docs/design/ip-filtering-ui.md` §3.1 et §6, qui definissent six etats pour le bloc d'adresse (`loading`, `ok`, `untrusted`, `unknown`, `error`) et un bouton « Actualiser » qui appelle le endpoint supprime
**When** l'adresse est rendue cote serveur
**Then** **Constat historique, reconcilie** : `docs/design/ip-filtering-ui.md` definit desormais le rendu serveur, ses trois etats (resolu, degrade, pair illisible) et l'absence de bouton « Actualiser » (voir AC-67 suivants et le recapitulatif de fin de fichier). Le constat d'origine etait : la reconciliation attendue est celle que le lead et le designer tranchent. En rendu serveur il n'y a pas de `loading` (la valeur est dans le HTML au premier octet), pas d'`error` (l'echec de contact du endpoint n'existe plus), et le bouton « Actualiser » n'a plus de cible, un rechargement complet de page etant son seul equivalent. Trois etats restent utiles : resolu, degrade, et pair illisible. Le document du designer etait alors normatif sur un contrat qui n'existait plus

---

### AC-67.11 L'adresse vue ne peut pas porter de balisage

**Given** une valeur d'en-tete de provenance contenant du balisage HTML
**When** elle traverse la resolution
**Then** elle n'atteint jamais l'etat « ok » de l'adresse vue, parce que le dialecte refuse tout ce qui n'est pas une adresse. C'est la premiere valeur fournie par un appelant a atteindre le HTML rendu de la page de configuration, et la garantie vient du dialecte plutot que de l'echappement

### AC-67.12 Les presets Scalingo sont disponibles dans tous les etats

**Given** la page de configuration, que l'adresse du visiteur soit resolue ou non
**When** `GET /` est rendu
**Then** deux boutons proposent les adresses de sortie de `osc-fr1` et de `osc-secnum-fr1`. Chaque adresse est un `/32` canonique, accepte tel quel par `validateIpFilters`

### AC-67.13 Un preset n'ajoute que ce qui manque

**Given** une liste vide, partielle ou complete pour la region
**When** le bouton de la region est clique
**Then** seules les adresses absentes sont ajoutees, avec une seule annonce. Si toutes sont deja presentes, le bouton est `aria-disabled` et le clic annonce qu'elles sont deja dans la liste

### AC-67.14 Un preset s'ajoute en entier ou pas du tout

**Given** une liste ou il reste moins de places que d'adresses manquantes
**When** le bouton de la region est clique
**Then** aucune ligne n'est ajoutee et l'annonce donne le nombre de places libres. Une region ajoutee a moitie ferait refuser une partie des appels de la meme app

## AC-68 : Export, import, partage et non-divulgation de la liste

Ref : `docs/specs.md` §20.7, `docs/design/ip-filtering-ui.md` §9.4.

### AC-68.1 `ipFilters` voyage dans la configuration partagee

**Given** une configuration portant `ipFilters: ["203.0.113.0/24"]`
**When** elle est encodee par `POST /api/share/encode` puis decodee par `POST /api/share/decode`
**Then** la liste est rendue a l'identique. Le champ est a la racine de la configuration partagee, qui ne le transportait pas jusqu'ici : `PublicConfig` ne porte aujourd'hui que `name`, `target`, `auth`, `scopes`, `ttl` et `test`

### AC-68.2 `ipFilters` n'est pas redacte

**Given** une configuration partagee portant des `ipFilters`
**When** le lien `?c=` est produit
**Then** la liste y figure en clair. Des plages d'adresses ne sont pas un secret d'authentification, et un blob partage reproduit donc le filtre de l'original

### AC-68.3 `POST /api/decode` rend `ipFilters`

**Given** un blob v6 portant `ipFilters` et la bonne cle client
**When** `POST /api/decode` est appele
**Then** la reponse porte la liste telle quelle

### AC-68.4 RETENU : la liste n'est pas un secret, et l'ADR ne pretend plus l'inverse

**Given** un porteur de blob et de cle, refuse en `403 ip_forbidden` sur la route proxy
**When** ce meme porteur appelle `POST /api/decode` avec le meme blob et la meme cle, depuis la meme adresse hors liste
**Then** il obtient la liste complete, et c'est le comportement voulu. La clause D7 de l'ADR ne pretend plus que taire la liste la protege : le motif du message d'erreur est de ne pas **exposer** la configuration a qui n'en a pas besoin, pas d'en faire un secret. AC-65.4 reste donc valide comme mesure d'hygiene, et n'est plus presente comme une garantie de confidentialite.

**Pourquoi l'arbitrage etait necessaire** : pour recevoir un `ip_forbidden` il faut avoir franchi le dechiffrement, donc detenir la bonne cle, donc disposer de tout ce qu'il faut pour lire la liste par `/api/decode`, qui n'est pas soumis au controle (AC-66.13). L'ADR affirmait une garantie que le produit n'offrait pas, et un lecteur qui concevait sur cette base se serait trompe.

### AC-68.9 Ancien enonce du bloquant, conserve pour la tracabilite

**Given** un porteur de blob et de cle, refuse en `403 ip_forbidden` sur la route proxy, dont le message ne donne pas la liste (AC-65.4)
**When** ce meme porteur appelle `POST /api/decode` avec le meme blob et la meme cle, depuis la meme adresse hors liste
**Then** il obtient la liste complete. L'arbitrage attendu est celui du lead. Pour recevoir un `ip_forbidden` il faut avoir dechiffre le blob, donc detenir la bonne cle, donc disposer de tout ce qu'il faut pour lire la liste par `/api/decode`, qui n'est pas soumis au controle (AC-66.13). L'ADR-0012 D7 affirme que « la liste est une partie de la configuration du blob et ne se divulgue pas » et `docs/specs.md` §20.7 affirme qu'elle se divulgue : les deux documents se contredisent sur le meme detenteur, et c'est la spec qui decrit le comportement reel. Trois issues : accepter la divulgation et corriger D7, soumettre `/api/decode` au controle, ou redacter `ipFilters` dans sa reponse. Le testeur recommande la premiere, la liste n'etant pas un secret : alors le message d'erreur n'a plus a la cacher, et AC-65.4 devient une mesure d'hygiene et non une garantie

### AC-68.5 Une configuration importee est validee avant d'etre restituee

**Given** un lien `?c=` forge portant `ipFilters: ["pas-un-cidr", "203.0.113.7/24", "203.0.113.0/24"]`
**When** la configuration est importee dans le formulaire
**Then** les entrees invalides sont signalees par le validateur de ligne et non restituees comme valides. `decodePublicConfig` fait un `JSON.parse` sans validation, donc tout ce qui vient d'un `?c=` est une entree non fiable

### AC-68.6 Une configuration importee au-dela du plafond ne depasse pas seize lignes

**Given** un lien `?c=` forge portant cinquante entrees valides
**When** la configuration est importee
**Then** le formulaire ne cree pas cinquante lignes, et signale le depassement du plafond. Le design ne dit pas comment `setEntries()` se comporte au-dela de seize

### AC-68.7 Le testeur de scopes dit qu'il ne verifie pas le filtre IP

**Given** un blob portant des `ipFilters` et le testeur de scopes de la page de configuration
**When** un scope est teste
**Then** le resultat ne pretend pas que la requete passerait le filtre d'origine, et l'interface le dit explicitement (specs §20.7). Un testeur qui affirme un verdict que la production n'applique pas est le defaut deja traite en AC-56

### AC-68.8 Le depassement de la taille du blob reste diagnosticable

**Given** une configuration dont seize prefixes IPv6 font franchir a la configuration serialisee le plafond de 4096 caracteres du blob
**When** la generation est demandee
**Then** le message d'erreur reste lisible et permet de comprendre que c'est la taille totale du blob qui deborde. Les `ipFilters` consomment une part non negligeable d'un budget deja contraint (ADR-0005)

---

### AC-68.10 Une liste hors dialecte est refusee avant tout appel sortant

**Given** une requete de generation portant une entree hors dialecte
**When** elle est traitee
**Then** elle est refusee en `400` sans qu'aucun appel sortant n'ait lieu. La validation d'une saisie ne doit rien coute en reseau

### AC-68.11 Le diagnostic du plafond de blob nomme la liste

**Given** une configuration dont la taille depasse le plafond du blob, la liste y contribuant
**When** la generation est refusee en `400 blob_too_large` (le `414` est celui de la route proxy face a un blob trop long, pas celui de la generation)
**Then** le message nomme les filtres IP parmi les contributeurs. Sans cela, son auteur raccourcit ses scopes sans comprendre pourquoi cela ne suffit pas

## AC-69 : Mode `terraform-scalingo`

Reference : `docs/specs.md` §11.1.6, ADR-0013. Tests : `tests/testi/terraform-scalingo.test.ts`.

### AC-69.1 Echange repondu localement

**Given** un blob `terraform-scalingo` valide
**When** le client envoie `POST /v1/tokens/exchange` avec la cle en Basic
**Then** la reponse est `200 {"token"}`, `X-FGP-Source: proxy`, `Cache-Control: no-store`, sans appel amont. Le token a trois segments base64url et un `exp` a une heure

### AC-69.2 `exp` plafonne par le blob

**Given** un blob `terraform-scalingo` qui expire dans 10 minutes
**When** le client echange sa cle
**Then** `exp` vaut l'expiration du blob

### AC-69.3 Controles a l'echange

**Given** une mauvaise cle, un blob expire, ou une IP hors liste
**When** le client echange sa cle
**Then** la reponse est respectivement `401 invalid_credentials`, `410 token_expired`, `403 ip_forbidden`

### AC-69.4 App appelee par ID

**Given** un blob `terraform-scalingo` dont les scopes portent le nom de l'app
**When** le client appelle `/v1/apps/{id}/variables`
**Then** FGP lit le nom de l'app, autorise la requete et la relaie avec le chemin d'origine

### AC-69.5 App hors scope, inconnue ou interdite

**Given** un blob `terraform-scalingo`
**When** le client envoie `DELETE /v1/apps/{x}` sur une app hors scope, inconnue ou interdite
**Then** les trois reponses sont le meme `403 scope_denied`, et aucun `DELETE` ne part

### AC-69.6 Resolution en panne

**Given** une API Scalingo en erreur 500 ou injoignable
**When** le client appelle `/v1/apps/{id}`
**Then** la reponse est `502 app_resolution_failed`

### AC-69.7 Cache des noms

**Given** un nom d'app deja lu
**When** le client rappelle la meme app, puis la renomme hors scope
**Then** le premier rappel ne relit pas le nom, et l'appel qui suit le renommage est refuse en `403 scope_denied`

### AC-69.8 Routage par chemin

**Given** un blob `terraform-scalingo`
**When** le client appelle `regions`, `scm_integrations`, `keys`, `users`, `tokens` ou `organizations` sous `/v1/`
**Then** la requete part vers l'API d'authentification. `/v1/projects` part vers la target

### AC-69.9 Variantes de l'echange

**Given** un blob `terraform-scalingo` au scope `*:*`
**When** le client envoie une autre ecriture de `/v1/tokens/exchange` (slash final, encodage, casse, sous-chemin)
**Then** la reponse est `403`, sans appel amont

### AC-69.10 Bearer reserve a ce mode

**Given** un blob d'un autre mode
**When** le client presente la cle dans `Authorization`, en Bearer ou en Basic
**Then** la reponse est `401 missing_key`, sans appel amont

### AC-69.11 La cle ne part jamais en amont

**Given** un blob `terraform-scalingo`
**When** le client s'authentifie par `X-FGP-Key` ou par le JWT
**Then** les deux passent, et aucun appel amont ne contient la cle ni le JWT de FGP

### AC-69.12 Target hors Scalingo

**Given** une target `https://example.com`, ou un hote Scalingo en `http`, meme declare dans `SCALINGO_API_URL`
**When** on appelle le proxy, puis `POST /api/generate`
**Then** la reponse est `403 target_forbidden` au proxy sans appel amont, et `400 invalid_target` a la generation

### AC-69.13 `Location`

**Given** une reponse amont portant une `Location`
**When** FGP la relaie
**Then** elle est reecrite sous `FGP_PUBLIC_URL` si elle vise l'amont, et retiree si la variable est absente ou si elle vise un autre hote

### AC-69.14 Test de configuration

**Given** une configuration `terraform-scalingo`
**When** on appelle `POST /api/test-proxy`
**Then** le verdict est celui du proxy pour la meme requete, avec le meme bearer en cache. Un 401 de l'amont le retire

### AC-69.15 Target avec un chemin de base

**Given** une target Scalingo finissant par `/v1`
**When** on appelle le proxy, puis `POST /api/generate`
**Then** la reponse est `403 target_forbidden` sans appel amont, et `400 invalid_target` a la generation

### AC-69.16 `Location` et `FGP_PUBLIC_URL`

**Given** une `Location` qui vise l'amont
**When** `FGP_PUBLIC_URL` est en `http` hors hote local
**Then** l'en-tete est retire. En `https`, la query et le fragment de la variable ne sont pas repris

### AC-69.17 Recherche en cours pendant un renommage

**Given** une recherche de nom partie avant un renommage hors scope
**When** elle se termine apres lui
**Then** elle est refaite, et la requete en attente comme l'appel suivant par ID sont refuses en `403 scope_denied`

### AC-69.18 Verdict local de l'interface

**Given** le mode `terraform-scalingo` dans la page de configuration
**When** l'utilisateur saisit un chemin dans le testeur de scopes
**Then** aucun verdict local n'est affiche, et le bouton Tester reste actif. Test : `tests/testu/ui/local-verdict.test.ts`

### AC-69.19 Bearer revoque

**Given** un bearer en cache que Scalingo refuse en 401
**When** le client appelle une app
**Then** la recherche du nom est rejouee une fois avec un nouveau bearer. Un 401 sur la requete relayee est rendu tel quel, sans rejeu, et l'appel suivant emploie un nouveau bearer

### AC-69.20 `SCALINGO_API_URL` avec un slash final

**Given** `SCALINGO_API_URL` finissant par `/`
**When** la target designe la meme URL, avec ou sans slash
**Then** elle est acceptee

### AC-69.21 Recherche bornee

**Given** une reponse de recherche de plus de 128 Ko, vide ou illisible, ou sans reponse apres 10 secondes, echange de token, second essai et attente d'une recherche refaite compris
**When** le client appelle `/v1/apps/{id}`
**Then** la reponse est `502 app_resolution_failed`, ou `502 auth_exchange_failed` si l'echange est en cause

### AC-69.22 Memes appels pour tous les refus

**Given** une app inconnue et une app hors scope
**When** le client appelle chacune trois fois de suite
**Then** une seule recherche part pour chacune. Une creation d'app passee par FGP remet la recherche a zero

## Assumptions : proprietes cryptographiques non directement testables

Les enonces suivants decrivent des proprietes valides **par construction cryptographique** et non par un test d'integration direct. Ils sont maintenus ici pour documenter l'intention de securite, sans polluer la matrice de couverture AC.

### Assumption AC-crypto.1 Serveur ne peut pas dechiffrer sans cle client

Le server_salt et le `bodyEncrypted` seuls ne permettent pas de retrouver le body en clair. PBKDF2 requiert `client_key + server_salt`. En pratique : impossible cote serveur sans exfiltration de la cle cliente, ce qui sort du modele de menace FGP. Valide par la robustesse du PBKDF2-AES-256-GCM standard.

### Assumption AC-crypto.2 `blobId` non reversible

Le `blobId` (SHA-256 tronque a 16 chars hex = 64 bits) ne permet pas de retrouver le blob chiffre, ni a fortiori son contenu. Valide par irreversibilite SHA-256. Collisions negligeables a l'echelle d'un blob actif (2^-32 sur 2^32 blobs actifs simultanes).

---

## Remarques

- **Backward compat** : le proxy supporte les blobs v2 (scopes string uniquement) et v3 (scopes mixtes). Un blob v2 n'a jamais de body filters.

- **Deny-all** : toute requete qui ne matche aucun scope est refusee avec 403. Le proxy est une allowlist stricte.

- **Body parsing lazy** : le body n'est parse que si au moins un scope de la config contient des body filters ET que la methode est POST/PUT/PATCH/DELETE. Les GET ne declenchent jamais le parsing du body. Un corps absent ou vide laisse `parsedBody` indefini et rend le verdict aux scopes, sans 400 ni 403 premature.

- **Proxy transparent (AC-17)** : remplace le modele gateway precedent. Les anciens AC-10.1/10.2/10.3/10.4 (upstream 401 → 502 `upstream_auth_failed`, upstream 5xx → 502 `upstream_error`, 429 → 429 `rate_limited`) sont **obsoletes**. Les AC-15.3 (messages generiques sur erreurs FGP) restent valides pour les erreurs generees par le proxy uniquement ; les bodies forwardes depuis l'upstream peuvent contenir n'importe quoi, c'est la responsabilite du client et de la cible.

- **Blob v4 (AC-34 a AC-42)** : le champ `auth` accepte un `AuthSpec` structure (`headers`, `scalingo-addon`). Les blobs v2 et v3 restent lus a l'identique. Un AuthSpec `headers` a une seule entree est serialise en forme legacy `header:{name}` et ne bump pas la version.

- **Codes d'erreur d'auth upstream** : `auth_exchange_failed` (502, `scalingo-exchange`) et `auth_addon_failed` (502, `scalingo-addon`) remplacent la remontee en `upstream_unreachable` sur un echec d'obtention de credentials. `upstream_unreachable` reste strictement reserve au `fetch` qui throw pendant le forward. `token_exchange_failed` (401) reste le code des endpoints internes `/api/list-apps` et `/api/list-addons`, il ne se confond avec aucun des deux.

- **Arbitrages du 2026-09-03 repercutes** : multi-addon abandonne au profit du mono-addon (AuthSpec `scalingo-addon` aplati, plus de tableau, plus de `resourceId` dans le blob, code `addon_not_resolved` supprime). AC-35.2 a 35.7, AC-35.18, AC-35.19, AC-36.3 et AC-39.16 sont marques obsoletes plutot que supprimes, pour ne pas decaler la numerotation. Nouveaux AC : AC-35.24 (`resourceId` n'atteint jamais le blob), AC-36.14 a 36.16 (`app_not_found`), AC-37.12 et 37.13 (partage `?c=` en mode addon), AC-38.16 et 38.17 (`empty` vs `too-short`), AC-39.19 a 39.21 (`maxlength` retire, jauge a trois niveaux), AC-41.13 et 41.14 (parite des en-tetes).

- **Copy UI `/logs` a confirmer par le PO** : trois chaines de `docs/specs.md` §14.13 ont ete modifiees dans `src/ui/logs-client.ts` pendant la purge des tirets cadratins (« Body trop volumineux, non stocke », « Blob ou cle invalide : impossible de dechiffrer. », « Dechiffrement impossible : verifiez votre cle »). Les AC-20.x et AC-26.x portent la valeur observee dans le code, mais `specs.md` §14.13 porte encore l'ancienne ponctuation. **Ce n'est pas un alignement valide** : tant que le PO n'a pas tranche et mis a jour §14.13, ces AC assertent une chaine que la spec ne porte pas. A regler avant d'implementer les tests correspondants.

- **Blob v5 (AC-51 a AC-57)** : les `ScopeEntry` acceptent un axe `queryFilters`, opt-in, avec deni par defaut a l'interieur du scope qui le porte. Les blobs v2 a v4 restent lus a l'identique et leur query reste non contrainte. **Aucun de ces AC n'est implemente en test cote feature** : `queryFilters` n'existe pas encore dans `src/`. Seuls AC-52.10 a AC-52.13 sont exerces aujourd'hui, par `tests/testu/middleware/query-occurrences-budget.test.ts`, qui mesure les primitives de matching existantes et sert de garde-fou aux deux paliers.

- **Ces AC sont ecrits contre les arbitrages du 2026-09-04**, pas contre la premiere redaction de `docs/specs.md` §19. Les cinq bloquants et les huit points ouverts de `docs/review/challenge-query-filters-v5.md` ont ete tranches par l'architecte. Trois series en portent la trace directe et **echoueront tant que la spec et le code n'auront pas ete corriges**, ce qui est leur fonction : AC-54.3 et AC-54.8 (la regle `v === 4` de §6.3 doit devenir un plancher de version), AC-53.15 et AC-53.16 (les schemas de `/api/generate` et `/api/share/encode` doivent refuser une cle inconnue au lieu de la stripper en silence), AC-56.6 (le quatrieme message de diagnostic, celui du surnombre d'occurrences, n'existe pas encore dans §12.5). Ce ne sont pas des tests a assouplir.

- **Plafond d'occurrences a deux paliers (AC-52)** : 4 occurrences pour un `queryFilter` dont les valeurs contiennent une `regex` a n'importe quelle profondeur, 64 pour tous les autres, palier decide une fois au dechiffrement. Le 4 est calibre sur le cout mesure d'une evaluation `regex` ; le 64 sur le fait qu'un millier d'evaluations d'un `any` ou d'un `stringwildcard` coute deux ordres de grandeur de moins qu'une seule evaluation `regex`. Le 64 reste a confirmer, AC-52.11 est son garde-fou.

- **Le seul fail-open de la feature est AC-53.5 et AC-53.6** : sous `not`, un `any` non-string n'est pas un filtre mort, c'est un filtre toujours vrai. L'auteur ecrit « exclure la page 1 » et obtient « accepter tout ». Partout ailleurs dans `queryFilters`, une erreur d'ecriture se traduit par un refus. C'est la raison pour laquelle la restriction de `any` aux chaines doit descendre a toute profondeur d'un `and` ou d'un `not`, et pourquoi AC-53.6 doit survivre a la correction : il documente la nature du risque, pas le comportement du produit.

- **Invariant ADR-0006 sur les headers de securite (AC-41.5 a AC-41.8)** : les headers de securite ne sont poses que sur les chemins servis par FGP. Aucune reponse upstream forwardee, mode URL ou mode header, ne doit en porter. Ces quatre AC sont des tests de non-regression : ils doivent echouer si le middleware repasse un jour sur `app.use("*")`.

- **Blob v6 (AC-60 a AC-68)** : `ipFilters` est une allowlist de prefixes CIDR a la racine du blob, et la resolution de l'adresse source est durcie pour les deux usages, le filtre et les journaux. **La serie AC-61 est une serie de regression sur une feature livree** : la capture des journaux perd l'adresse la ou elle affichait un repli, et le test existant AC-45.10 doit etre reecrit, pas assoupli (AC-61.8). Le durcissement n'a d'effet d'autorisation que sur un blob qui porte une liste (AC-65.13) : un blob anterieur se comporte a l'identique (AC-64.9, AC-66.7).

- **Arbitrages du lot v6 : tous rendus.** Les trois bloquants : AC-65.5 (le suffixe `(peer {ip})` n'est joint que si le pair est public), AC-66.8 (aucune route `/logs*` n'est publiee ni declaree en attente, la contrainte sur les codes d'erreur de `/logs/stream` est le type `StreamErrorCode`, voir le test) et AC-68.4 (la liste n'est pas un secret, l'ADR ne pretend plus l'inverse). Les points ouverts : AC-60.17 (port accole ignore sur l'adresse source, refuse dans la liste), AC-62.5 (zone refusee des deux cotes), AC-63.10 (doublon detecte sur la forme canonique), AC-65.14 (le refus de la route proxy est journalise, celui de `/logs/stream` ne l'est pas) et AC-66.9 (controle apres `logs_not_enabled`, avant `logs_stream_conflict`). Les deux trous de design : AC-61.9 (la page `/logs` explique l'absence d'origine) et AC-67.10 (adresse rendue cote serveur, `docs/design/ip-filtering-ui.md` reconcilie).
