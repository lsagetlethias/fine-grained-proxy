# Activity Log : Fine-Grained Proxy

## 2026-04-08 : Initialisation du projet

- **Changements** :
  - Init repo git + Deno/Hono
  - Structure : `src/`, `tests/testu|testi|teste2e/`, `docs/adr/`
  - CLAUDE.md avec conventions projet
  - 4 skills locaux adaptés de roadmaps-faciles (verif, add-tests, sync-docs, check-review-pr)
  - Skills marketplace installés (deno-expert, deno-guidance, typescript-e2e-testing, code-review, architecture-decision)
  - ADR-0001 : choix stack Hono/Deno/Web Crypto
  - Setup équipe (lead dev, dev, PO, designer, testeur)
- **Décisions** :
  - Hono sur Deno plutôt que Fresh (trop lourd) ou Koa/Node (pas de crypto native)
  - Zero storage avec double clé (blob URL + header client + salt serveur)
  - Bearer cache in-memory chiffré avec clé utilisateur
  - Auth Scalingo : API token → exchange → bearer 1h
- **ADR** : ADR-0001 (Stack technique)
- **Prochaines étapes** : ~~terminées dans la même session~~

## 2026-04-08 : Implémentation complète + refonte agnostique

- **Changements** :
  - Module crypto complet (AES-256-GCM, PBKDF2, gzip, base64url)
  - Client auth Scalingo (token exchange, cache bearer, singleflight)
  - Middleware proxy avec scope matching et forward
  - UI de configuration (Hono JSX + Tailwind CDN)
  - Specs v1.1 rédigées par le PO, challengées par le testeur → 50+ critères d'acceptation
  - Refonte scopes v2 : proxy agnostique avec patterns METHOD:PATH génériques
  - 4 modes d'auth : bearer, basic, scalingo-exchange, header custom
  - Chiffrement côté serveur (revert du client-side proposé par le PO)
  - BlobConfig v2 avec target, auth, scopes string[]
  - OpenAPI 3.0 spec + Swagger UI (/api/docs) + validation Zod
  - Premier commit (95 tests, 15 fichiers source)
- **Décisions** :
  - ADR-0002 : Chiffrement côté serveur (pas client-side). Risque XSS, cohérence avec caldav2ics
  - ADR-0003 : Proxy agnostique, scopes METHOD:PATH génériques. Plus de couplage Scalingo
  - Bearer cache en clair en mémoire (pas chiffré), clé = hash(token) pour partage entre blobs
  - Scopes canoniques dans le blob (pas d'alias write/vars)
  - OpenAPI plutôt que markdown statique pour la doc API
- **Process** :
  - Équipe 5 rôles (lead dev, dev, PO, designer, testeur) : le testeur a challengé le PO efficacement
  - Feedback : le designer ne touche pas à main.ts, le dev doit respecter les pauses, doc API non négociable
  - Copilotage archi avec l'utilisateur sur les décisions structurantes (server-side crypto, proxy agnostique)
- **Prochaines étapes** : ~~terminées dans les sessions suivantes~~

## 2026-04-08 → 2026-04-09 : Tailscale, OpenAPI, guides déploiement, README

- **Changements** :
  - Compatibilité reverse proxy (X-Forwarded-Host/Proto pour Tailscale)
  - Guides de déploiement : Deno Deploy + Scalingo
  - README.md complet
- **Prochaines étapes** : ~~terminées dans la session suivante~~

## 2026-04-09 : Body filters, limites fonctionnelles, and/not, UI split

- **Changements** :
  - ADR-0004 : Body filters et scopes structurés (blob v3)
  - Implémentation body filters : ObjectValue (any, wildcard, stringwildcard, and, not)
  - ScopeEntry structurés avec bodyFilters optionnels dans `scopes.ts`
  - Backward compat v2/v3 dans `decryptBlob` et `checkAccess`
  - Validation limites dans `blob.ts` : profondeur and/not (4), body filters/scope (8), valeurs OR (16), ScopeEntry (10), dot-path (6)
  - Combinaisons interdites : not(wildcard), not(not), and([]), and(1)
  - Validation limites côté API dans `ui.tsx` (`validateScopeLimits`, `validateObjectValue`)
  - Body parsing conditionnel dans `proxy.ts` (lazy, seulement si body filters + POST/PUT/PATCH)
  - UI body filters : panel accordéon par scope, types exact/wildcard/glob/not/and avec sous-conditions
  - UI layout split : formulaire 3/5 + guide 2/5
  - UI dark mode (Tailwind media query)
  - Limites fonctionnelles documentées dans `docs/limits.md`
  - Specs v3, acceptance criteria v2 synchronisés avec le code
- **Décisions** :
  - ADR-0004 : discriminated union `ObjectValue` avec `type` comme discriminant. Extensible sans casser l'existant
  - Blob v3 auto-détecté (si au moins un ScopeEntry → v3, sinon v2)
  - Body filters JSON only (pas de form-data/multipart)
  - Limites structurelles bornées pour prévenir DoS par blob crafté
- **Prochaines étapes** : ~~terminées dans la session suivante~~

## 2026-04-09 : Extraction JS, zod 4, recette, UX fixes

- **Changements** :
  - Extraction JS inline (1400 lignes string template) → `src/ui/client.ts` typé
  - Build pipeline esbuild → `static/client.js` (32.5KB minifié, gitignored)
  - `deno task dev` avec concurrently (esbuild watch + deno serve watch en parallèle)
  - Migration zod 3.24 → zod 4 + @hono/zod-openapi 0.19 → 1.2
  - Migration `deno run` → `deno serve` (export `{ port, fetch }`)
  - Phase recette complète : dev /verif, designer review skills, testeur tests statique, PO recette visuelle
  - UX fixes : presets label + hint, guide deploy Deno Deploy mis à jour (console.deno.com)
  - 263 tests, 0 failed
- **Décisions** :
  - Client TS + esbuild plutôt que Vite (Hono recommande Vite mais pas de plugin Deno natif)
  - concurrently pour les tasks parallèles (pas d'équivalent Deno natif)
  - zod 4 compatible via @hono/zod-openapi 1.2 (la 0.19 ne marchait pas avec zod 4)
- **Prochaines étapes** : ~~terminées dans la session suivante~~

## 2026-04-09 : Tailwind build-time, regex body filter, preset enrichi, logo, SEO, split modules, a11y

- **Changements** :
  - Tailwind CDN → build-time CSS : `tailwind.config.js` + `src/ui/tailwind.css` → `static/styles.css` via `deno task build:css`
  - Task `deno task build` unifiée (CSS + client JS), `deno task deploy` ajoutée
  - `deno task dev` avec watch parallèle CSS + client + server (concurrently 3 processus)
  - Découpage `src/ui/client.ts` → 9 modules dans `src/ui/client/` (presets, body-filters, apps, generate, ttl, clipboard, scopes, elements, types)
  - Body filter type `regex` implémenté : `new RegExp(value).test(bodyValue)`, validé au déchiffrement du blob
  - Regex disponible dans l'UI (body filters, not, and sub-conditions)
  - Preset Scalingo enrichi : permissions par app (read, deploy avec branches, vars read/write, scale/restart) via `AppsPermissionsState`
  - Logo SVG inline (bouclier + cadenas) dans `layout.tsx`, utilisé comme favicon data-URI
  - SEO meta complet : description, theme-color, canonical, Open Graph, Twitter Card
  - Palette couleurs custom `fgp-*` dans Tailwind config
  - Dark mode via `darkMode: "media"` (Tailwind) au lieu de classes manuelles
  - Accessibilité : `aria-label` sur les inputs body filters
- **Décisions** :
  - Tailwind 3 build-time (pas Tailwind 4) pour compatibilité Deno stable
  - Regex validée au decrypt (pas seulement à la génération) pour se protéger des blobs craftés
  - Palette fgp-* custom plutôt que les couleurs Tailwind par défaut pour une identité visuelle propre
- **Prochaines étapes** :
  - Premier déploiement Deno Deploy
  - Test e2e avec un vrai token Scalingo

## 2026-04-16 : Dual mode blob, header X-FGP-Blob

- **Changements** :
  - Nouveau middleware `blobHeaderProxy()` monté en catch-all avant toutes les routes
  - Factorisation logique proxy dans `handleProxy(c, blobRaw, proxyPath)` (plus de duplication)
  - `proxyMiddleware()` simplifié, délègue à `handleProxy`
  - Header `X-FGP-Blob` strippé avant forward (comme `X-FGP-Key`)
  - API `/api/generate` retourne `{ url, key, blob }` (champ `blob` ajouté)
  - UI : champ blob copiable dans les résultats, double exemple curl (URL + header mode)
  - Doc aside : encart "Mode header (recommandé)" avec mention limite 255 chars
  - 8 tests d'intégration AC-14.1 à AC-14.8 (header mode, fallback URL, strip headers, erreurs, query string)
  - 295 tests, 0 failed
- **Décisions** :
  - ADR-0005 : Dual mode blob URL/header. Header prioritaire, URL en fallback
  - Catch-all middleware (`*`) pour le header mode plutôt qu'une route dédiée
  - Pas de breaking change : mode URL inchangé, champ `blob` additionnel dans la réponse API

## 2026-04-16 : Section "Tester un scope" (UI + API)

- **Changements** :
  - Nouvel endpoint `POST /api/test-scope` (Zod/OpenAPI) : vérifie si une requête (méthode + path + body) est autorisée par un jeu de scopes
  - Module client `src/ui/client/test-scope.ts` : matching client-side (matchPath, parseScope), debounce 150ms, appel API pour body filters
  - Section `<details>` dans le formulaire : méthode, path, body JSON, indicateurs ✓/✗ temps réel par scope, bouton Tester
  - Doc wildcard "minimum 1 caractère" dans specs.md + limits.md
  - Specs section test-scope dans specs.md (highlight temps réel, run API, body JSON)
  - 10 tests d'intégration AC-15.1 à AC-15.9
  - Fiches de poste par rôle dans `docs/team/` (lead, dev, po, testeur, designer)
- **Décisions** :
  - Pas d'ADR : outil de debug UI, pas structurant
  - Matching client-side pour le temps réel (debounce) + appel API uniquement pour les body filters (besoin serveur)

## 2026-04-16 : URL publique `?c=` (config sharing)

- **Changements** :
  - Partage de configuration via paramètre URL `?c=` : gzip + base64url de `{target, auth, scopes, ttl}` (sans token)
  - Auto-update temps réel dans la barre d'adresse via `history.replaceState`
  - Decode au chargement : pré-remplissage automatique du formulaire
  - Module client `src/ui/client/share-config.ts`
  - Suppression de la section share-url (doublon avec la barre d'adresse)
  - Reset du formulaire vide le paramètre `?c=`
- **Décisions** :
  - Pas d'ADR : encoding standard, pas de décision structurante
  - Pas de token dans l'URL partagée (sécurité)

## 2026-04-16 : Import FGP (decode blob)

- **Changements** :
  - Nouvel endpoint `POST /api/decode` : déchiffre un blob avec sa clé client, retourne la config complète avec token redacté
  - Module client `src/ui/client/import-config.ts` : bouton "Importer" dans les presets, extraction blob depuis URL ou brut
  - Pré-remplissage du formulaire après import, token laissé vide (redacté affiché en status)
  - 7 tests d'intégration AC-16
- **Décisions** :
  - Token toujours redacté dans la réponse decode (sécurité, jamais renvoyé en clair)

## 2026-04-16 : Fiches de poste, .env, doc, UX polish

- **Changements** :
  - Fiches de poste par rôle dans `docs/team/` : lead, dev, po, testeur, designer
  - `.env.example` + `.env` + `--env-file` dans deno.json
  - Doc aside "Partage & import" dans l'UI
  - Nouvel endpoint `POST /api/test-proxy` : test end-to-end avec vrai appel API cible
  - Endpoints `POST /api/share/encode` et `POST /api/share/decode` pour URLs publiques
  - Champ "Nom de la configuration" dans le formulaire (cosmétique, inclus dans `?c=`)
  - Body filters inclus dans l'URL publique `?c=`
  - Presets réorganisés en `<details>/<summary>` (accordéons)
  - Fix pipe methods (`GET|POST`) dans le scope matching
  - `version.txt` build-time pour le SHA git dans le footer
  - Onglets Doc / Exemples / Changelog dans l'aside UI (module `tabs.ts`)
  - 312 tests, 0 failed
- **Prochaines étapes** :
  - Premier déploiement Deno Deploy
  - Test e2e avec un vrai token Scalingo

## 2026-04-22 : Feature /logs, stream SSE par blob (in-memory, opt-in, zero trust)

- **Changements** :
  - Nouveau module `src/logs/` : `config.ts` (env `FGP_LOGS_*`), `blob-id.ts` (hash blob → id stable), `events.ts` (types `LogEntry` network/detailed), `capture.ts` (fabrication entry + chiffrement body detailed avec clé client), `store.ts` (ring buffer par blob + subscribe/flushSince + purge inactivité), `ip.ts` (extraction IP derrière reverse proxy).
  - Nouveau routeur `src/routes/logs.tsx` : `GET /logs` (page UI), `GET /logs/stream` (SSE avec heartbeat 15s + cursor `?since=`), `GET /logs/health` (toujours 200, expose `enabled`). Gating via `logsEnabled()` → 404 quand off. 403 `logs_not_enabled` si le blob n'a pas opt-in. 409 `logs_stream_conflict` si un stream est déjà actif sur ce blob.
  - Instrumentation `src/middleware/proxy.ts` : capture opt-in par blob (`config.logs?.enabled === true`) après forward, body detailed chiffré AES-256-GCM avec la clé dérivée client avant push dans le ring buffer.
  - `src/crypto/blob.ts` : champ optionnel `logs: { enabled, detailed }` ajouté à `BlobConfig` **sans bump de version** (v3 reste v3, non-cassant rétro et forward).
  - UI config-page : onglet `logs-tab` pour activer/configurer la feature par blob, inclusion dans `?c=`, message informatif quand `FGP_LOGS_ENABLED=0` côté serveur (via `/logs/health`).
  - Nouvelle page `src/ui/logs-page.tsx` + client `src/ui/logs-client.ts` : consommation SSE via `fetch` streaming (pas `EventSource` pour pouvoir envoyer `X-FGP-Blob` + `X-FGP-Key` en headers), déchiffrement body detailed dans le navigateur, reconnect avec cursor.
  - 5 nouveaux env vars : `FGP_LOGS_ENABLED`, `FGP_LOGS_BUFFER_NETWORK`, `FGP_LOGS_BUFFER_DETAILED`, `FGP_LOGS_INACTIVITY_MIN`, `FGP_LOGS_DETAILED_MAX_KB`.
  - ADR-0007 rédigé avec 7 choix structurants (in-memory only, opt-in par blob sans bump version, kill switch global, body chiffré client-side, SSE via fetch, cursor `since`, ring buffer court + purge).
  - Specs §14 + AC + docs/design/logs-page-and-tab.md + entrée changelog.
  - 4 fichiers de tests ajoutés : `tests/testi/logs-endpoints.test.ts`, `tests/testu/logs-blob-id.test.ts`, `tests/testu/logs-capture.test.ts`, `tests/testu/logs-ip.test.ts`, `tests/testu/logs-store.test.ts`.
- **Décisions** :
  - ADR-0007 : in-memory only (pas de DB) pour rester cohérent avec zero storage ; opt-in par blob via champ optionnel (pas de bump v4, YAGNI) ; body detailed chiffré côté serveur avec clé client (zero trust, même en dump mémoire le serveur ne peut pas lire) ; SSE `fetch` (headers custom impossibles avec `EventSource`) ; kill switch env var pour désactivation à chaud sans toucher aux blobs émis.
  - `/logs/health` exposé même quand feature off : permet à l'UI config d'afficher un message explicatif plutôt que de laisser l'utilisateur découvrir le 404.
  - 1 stream max par blob pour éviter l'abus, sans rate limiter IP (IP spoofable). Trade-off accepté.
  - Exclusions assumées documentées : pas de multipart, pas de headers de requête, pas de body de réponse, pas de target upstream capturée (prévention fuite).
- **ADR** : ADR-0007
- **Process** :
  - Multi-agent orchestré : PO → specs §14 + ADR-0007 + schéma blob (champ `logs` optionnel) ; Testeur → AC Given/When/Then ; Designer → wireframe page + onglet dans `docs/design/logs-page-and-tab.md` ; Dev → implémentation modules logs + routes + UI + tests ; Lead → review structurelle + commit + sync-docs.
  - Copilotage archi avec l'utilisateur sur les 7 arbitrages structurants avant dispatch, puis sur 10 détails fins pendant l'impl.
- **Prochaines étapes** :
  - Monitoring RAM en prod sur instances à fort trafic (le ring buffer est borné mais ~330 KB/blob worst case à surveiller)
  - Tests e2e `/logs` reportés (cohérent avec le suivi e2e global dans `MEMORY.md → project_fgp_followups.md`)
  - Premier déploiement Deno Deploy toujours en attente

## 2026-04-22 : Proxy transparent + header X-FGP-Source

- **Changements** :
  - Refactor `src/middleware/proxy.ts` : suppression des transformations de status upstream (plus de `upstream_error`, `upstream_auth_failed`, `rate_limited`). Toute réponse upstream est forwardée telle quelle (status/body/headers, seul `Set-Cookie` strippé).
  - Nouveau header `X-FGP-Source` sur toutes les réponses : `upstream` pour les réponses forwardées, `proxy` pour les erreurs FGP et `upstream_unreachable`.
  - Nouvelle erreur FGP `502 upstream_unreachable` (seul 502 légitime, fetch throw uniquement).
  - `app.onError` global dans `src/main.ts` → `500 internal_error` avec shape FGP + `X-FGP-Source: proxy`, pas de leak de stack ni de message sensible.
  - Harmonisation `POST /api/list-apps` dans `src/routes/ui.tsx` : modèle hybride (pas proxy transparent car contrat JSON stable attendu par l'UI). `upstream_unreachable` sur fetch throw, `upstream_list_apps_failed` sur upstream non-OK, `token_exchange_failed` sur échec exchange, tous avec `X-FGP-Source: proxy`.
  - Nouveau fichier `src/constants.ts` : `FGP_SOURCE_HEADER`, constantes `proxy`/`upstream`, codes d'erreur canoniques.
  - OpenAPI schemas de réponse stricts par route : union `z.enum([...])` sur les error codes autorisés.
  - ADR-0006 : "Proxy transparent vs gateway opinionated pour les erreurs upstream".
  - Specs v3 section 8 entièrement refactorée (sous-sections 8.1 forward transparent, 8.2 erreurs FGP, 8.3 endpoints internes hybrides, 8.4 ordre de vérification). AC-15.3 scopée explicitement aux réponses `X-FGP-Source: proxy`.
  - AC-17 rédigés (AC-17.1 → AC-17.35) couvrant forward transparent + header discriminant + endpoints internes + onError.
  - 4 tests de régression bonus : `no-token-leak.test.ts`, `onerror.test.ts`, `proxy-transparent.test.ts` + durcissement `headers.test.ts`.
  - Changelog UI mis à jour par le dev (breaking change contrat API signalé).
  - 342 tests, 0 failed.
- **Décisions** :
  - ADR-0006 : forward transparent total + header `X-FGP-Source` plutôt que gateway opinionated. Breaking change du contrat API (les clients qui matchaient sur `upstream_error`/`upstream_auth_failed`/`rate_limited` dans le body doivent migrer sur `X-FGP-Source` + status/body upstream natifs).
  - Helper `/api/list-apps` non transparent : shape dédiée `upstream_list_apps_failed` parce que c'est un helper FGP consommé par l'UI, pas un proxy. Arbitrage validé par le lead.
  - Les anciens AC-10.1/10.2/10.3/10.4 sont marqués obsolètes (remplacés par AC-17).
  - `Set-Cookie` toujours strippé : seule entorse à la transparence, justifiée par la nature stateless du proxy.
- **ADR** : ADR-0006
- **Process** :
  - Copilotage archi avec l'utilisateur sur le nouveau modèle (validé avant dispatch).
  - Multi-agent : PO → specs + ADR, testeur → AC-17 + challenge wording, dev → implé + 4 tests bonus + OpenAPI strict, lead → review structurelle + verify + sync-docs.
  - Testeur a signalé deux incohérences pendant la session : AC-15.3 wording (corrigé dans specs 8.2) et AC-17.33 wording (corrigé pour matcher la livraison `upstream_list_apps_failed`).
- **Prochaines étapes** :
  - Tests e2e reportés (suivi dans `MEMORY.md` → `project_fgp_followups.md`, pas droppés, à ressortir plus tard avec un vrai token Scalingo)
  - Premier déploiement Deno Deploy toujours en attente

## 2026-09-03 : Blob v4 (auth structurée), BYOK, /llms.txt, durcissement sécurité

- **Changements** :
  - Blob v4 : le champ `auth` accepte une union `string | AuthSpec`, même pattern que les scopes v3. Deux nouveaux modes structurés, `{type:"headers"}` (jusqu'à 8 headers d'authentification) et `{type:"scalingo-addon"}` (token d'addon Scalingo obtenu en trois temps, renouvelé automatiquement). Les blobs v2 et v3 restent lisibles sans régénération.
  - Sérialisation compacte : un AuthSpec `headers` à une seule entrée retombe sur la forme legacy `header:{name}` et le blob reste v2/v3.
  - Redaction étendue : les valeurs de headers sont des secrets au même titre que `token`, donc redactées par `POST /api/decode`, retirées des URLs de partage `?c=`, et à ressaisir à l'import. Le mode addon ne partage que le mode et la région, jamais `app` ni `addonId`.
  - BYOK : `POST /api/generate` accepte un champ `key` optionnel (24 à 256 caractères, ASCII imprimable sans espace). Jauge « Diversité » à trois niveaux dans l'UI, avertissement de mutualisation, section repliable où un champ non vide vaut activation.
  - Nouvelle route `GET /llms.txt` (convention llmstxt.org), en anglais, découvrable par balise `<link rel="describedby">` et header HTTP `Link` sur les réponses HTML FGP.
  - En-têtes de sécurité HTTP (CSP `default-src 'none'`, `nosniff`, `no-referrer`, HSTS, COOP/CORP, Permissions-Policy) sur une liste explicite de chemins FGP, plus les erreurs `X-FGP-Source: proxy` de la route proxy. CSP dédiée pour `/api/docs` à cause du CDN Swagger.
  - Nouveaux codes d'erreur : `auth_exchange_failed` et `auth_addon_failed` (502) remplacent `upstream_unreachable` sur un échec d'authentification, `invalid_key` et `auth_limit_exceeded` (400) à la génération, `app_not_found` (404) sur le nouveau helper `POST /api/list-addons`.
  - Correction `PORT` : la variable était documentée mais sans effet sous `deno serve`, le serveur écoutait 8000 quoi qu'il arrive. Passage à un `Deno.serve()` explicite, la doc devient vraie.
  - Correction image Docker : les assets compilés n'étaient pas embarqués, l'UI y sortait sans CSS ni JavaScript.
  - Specs passées en 4.0, `docs/limits.md` étendu aux limites d'auth structurée et à la clé BYOK, entrée de changelog datée.
  - Nettoyage complet des tirets cadratins sur la documentation et le code, plus alignement doc/code sur les chaînes qui ont un miroir exact.
- **Décisions** :
  - ADR-0008 : union `string | AuthSpec` plutôt que des champs frères au niveau du blob, qui auraient rendu structurellement possible un blob incohérent (`auth: "bearer"` avec un `addonId`).
  - Multi-addon écarté : la résolution par extraction du path reposait sur une ambiguïté de la documentation Scalingo qu'aucun test ne pouvait lever, seulement confirmer. Un blob porte donc exactement une base de données. Réouvrable après recette sur un vrai compte.
  - Renommage UI des deux modes Scalingo en « Scalingo API » et « Scalingo Database API », libellés seuls, valeurs stockées inchangées pour ne casser aucun blob.
  - `key: ""` refusé plutôt que traité comme absent : en CI une variable non définie s'interpole en chaîne vide, et l'accepter produirait un blob chiffré avec une clé que le pipeline n'a jamais reçue.
  - Middleware de sécurité jamais monté sur `*` : la transparence de l'ADR-0006 est garantie par construction et non par une condition d'exclusion. La couverture de la liste explicite est verrouillée par un test de recensement des routes.
  - Jauge BYOK libellée « Diversité » et non « Force » : avec un plancher à 24 caractères, il n'y a pas de gradient de sécurité à afficher, et une heuristique de diversité n'attrape que les clés répétitives, pas les phrases de passe.
- **ADR** : ADR-0008
- **Process** :
  - Copilotage archi avec l'utilisateur sur les quatre lots, puis six arbitrages en cours de session dont quatre invalidant des specs déjà écrites.
  - Le PO a signalé la fuite des valeurs de headers dans les URLs de partage `?c=`, non repérée par le lead ni le designer.
  - Le testeur a posé un veto sur le multi-addon et trouvé la carve-out `/logs` non documentée. Le designer a corrigé une affirmation fausse des specs sur ce que détecte la jauge BYOK.
  - Le dev sécu a démontré par mesure que `X-FGP-Source` n'est pas posé sur toutes les réponses FGP, ce qui a invalidé une réécriture du périmètre des en-têtes de sécurité proposée par le PO.
- **Prochaines étapes** :
  - Recette manuelle du mode Scalingo Database API sur un vrai compte, condition d'entrée du multi-addon
  - Auto-hébergement des assets Swagger dans `/static/` pour supprimer la CSP dédiée de `/api/docs`
  - Tests e2e toujours reportés, premier déploiement Deno Deploy toujours en attente

## 2026-09-04 : Refactor config-page, correctifs de review, déploiement Scalingo

- **Changements** :
  - Refactor `src/ui/config-page.tsx` : 1962 lignes découpées en douze composants sous `src/ui/config/` (blocs de formulaire, sidebar, panneaux doc, résultat, chrome de page, icônes). Le fichier d'entrée tombe à 54 lignes. Rendu HTML prouvé identique octet pour octet avant et après.
  - Extraction des règles de limites de scopes vers `src/middleware/scope-limits.ts`, hors de la couche route.
  - Correctif cache bearer : le hit était testé par truthiness, donc une valeur vide était traitée comme un miss et relançait un exchange. Test explicite sur `null`.
  - Correctif auth legacy : `auth: "header:"` passait la validation (`startsWith("header:")` est vrai sur la chaîne exacte) puis faisait lever une TypeError à `Headers.set("", token)`, soit un 500 sur un blob malformé. La validation réutilise `checkHeaderName`, déjà écrit pour les AuthSpec structurés. Ferme au passage `header:Host` et les autres noms réservés, jusque-là acceptés par cette voie. Le mode legacy était le seul chemin d'authentification à ne passer par aucune validation de nom.
  - Correctif `validateScopeLimits` : le schéma Zod type `not.value` en `unknown` et `and.value` en tableau d'`unknown`, mais la validation castait directement et pouvait throw sur l'accès à `.type`, donc un 500 au lieu d'un 400 actionnable. Garde `isRecord` en entrée et checks explicites, vérifiés sur sept formes.
  - Correctif copy import : le message post-import demandait de fournir le token même en mode headers multiples, où il n'existe pas et où sa section est masquée. Message désormais conditionnel au mode d'authentification.
  - Correctif guide UI : le panneau doc décrivait encore la sélection multi-base par identifiant dans le chemin, retirée avec l'abandon du multi-addon. Le texte annonçait une fonctionnalité inexistante à l'endroit exact où l'utilisateur découvre le mode.
  - Correctif dépendances : `@std/testing` et `@std/crypto` étaient déclarés dans `deno.json` sans être importés nulle part. Ils tiraient six entrées transitives dans le lock et le faisaient osciller, `deno install` les exigeant et `deno check` les retirant. Un `check` suivi d'un commit du lock cassait la CI au `--frozen` suivant, ce qui est arrivé une fois. Après retrait, le lock a le même hash après `install`, `check` et `test`.
  - Correctif rendu des diagrammes Mermaid du deck : les libellés sortaient de leurs boîtes par intermittence. Chromium ne refait pas le layout du texte SVG quand une custom property utilisée seulement dans `transform` change, et la variable d'échelle de Slidev vaut zéro tant que son observateur n'a pas mesuré le conteneur. Correctif d'une ligne dans `presentation/style.css`.
  - Contribution externe de revolunet (PR #1) : déploiement Scalingo par buildpack. Corrigée en #6, son `Procfile` utilisait `deno serve`, qui ne démarre pas un module sans `export default { fetch }`, donc elle était périmée par notre passage à `Deno.serve()`. Permissions alignées sur le Dockerfile, documentation réalignée sur trois points.
  - Documentation : entrée de changelog complétée, specs et ADR déjà à jour depuis la synchro précédente.
- **Décisions** :
  - Découpage de `src/routes/ui.tsx` **explicitement écarté** et argumenté : 42 des 47 schémas Zod ne servent qu'à un seul endpoint. Le couplage y est vertical, route par route, et un découpage horizontal (schémas d'un côté, handlers de l'autre) éloignerait chaque schéma de son unique consommateur. Ne pas le retenter sans lire cet argument.
  - Le refactor de `config-page.tsx` est validé par une preuve d'équivalence du HTML rendu, pas par une relecture. C'est ce qui autorise un découpage de cette taille sans changelog : rien ne change pour l'utilisateur, et ça se démontre.
  - Trois correctifs sur cinq portent sur des chemins jamais sortis en production (copy d'import, guide UI, valeurs malformées d'un endpoint v4), donc hors changelog. Les deux autres touchent du code livré et deviennent des entrées utilisateur.
- **ADR** : aucun nouveau. Le refactor ne change aucune décision d'architecture, et l'argument sur `ui.tsx` est un choix de découpage de fichiers, pas un pattern structurant.
- **Process** :
  - Cinq des correctifs viennent des reviews automatiques de PR, sur du code déjà relu par un humain. Le cache, la validation legacy et le cast de `unknown` sont trois angles morts classiques de la relecture.
  - Première contribution externe du dépôt, périmée entre son ouverture et son merge par un changement d'infrastructure de notre côté.
- **Prochaines étapes** :
  - Recette manuelle du mode Scalingo Database API sur un vrai compte, condition d'entrée du multi-addon
  - Auto-hébergement des assets Swagger dans `/static/` pour supprimer la CSP dédiée de `/api/docs`
  - Tests e2e toujours reportés

## 2026-09-06 : @hono/zod-openapi 1.6.3, 415 unsupported_media_type sur /api/*

- **Changements** :
  - Montée de version `@hono/zod-openapi` 1.6.2 → 1.6.3 : un `Content-Type` absent ou différent de `application/json` sur une route `/api/*` à corps est désormais refusé en `415 unsupported_media_type`, avant toute lecture du corps. Sept routes concernées : `generate`, `decode`, `share/encode`, `share/decode`, `list-apps`, `list-addons`, `test-proxy`. `GET /api/salt` n'a pas de corps et n'est jamais concernée.
  - Le 400 `invalid_body` reste inchangé et distinct : il signale un JSON lu puis rejeté par le schéma, quand le 415 signale un format illisible avant toute lecture. Avant ce changement les deux cas tombaient dans le même 400.
  - Les sept routes déclarent le 415 dans l'OpenAPI servi, un test dérive la parité entre la déclaration et le comportement réel plutôt que de la coder en dur.
  - Documentation : specs (§8.3), critères d'acceptation (AC-47.11, AC-47.12) et changelog mis à jour.
- **Décisions** :
  - Le 415 n'a pas été ajouté à la liste des codes d'erreur de la route proxy dans `/llms.txt` ni au panneau Doc de l'UI. Ces deux surfaces documentent exclusivement les erreurs reçues en consommant une URL FGP (`/{blob}/*`) ; le 415 est une erreur des endpoints internes `/api/*`, jamais atteignable via le formulaire puisque le client JS de l'UI pose toujours `Content-Type: application/json`. L'y ajouter aurait été factuellement faux et aurait cassé le test de parité qui compte 15 codes proxy dans `/llms.txt`. Une note informative a été ajoutée à `/llms.txt` hors de cette liste, à destination d'un agent qui construit lui-même une requête vers `/api/generate`.
- **Process** :
  - Session reprise après l'interruption réseau d'un agent précédent en plein milieu de la tâche : le code (bump de version, schémas OpenAPI, tests) était déjà livré et vérifié, seule la documentation restait à faire.
- **Prochaines étapes** :
  - Lancer `deno task build` (ou au moins `build:changelog`) avant déploiement pour propager la nouvelle entrée de changelog dans l'UI

## 2026-09-14 : Panne Scalingo (allow-list env incomplète), classes d'échec d'egress, 26 AC rédigées

- **Changements** :
  - Panne de production identifiée sur Scalingo : le `Procfile` ne portait que 9 des 11 variables d'environnement lues par le serveur. Sur un nom absent de l'allow-list `--allow-env`, `Deno.env.get` ne rend pas `undefined`, il lève `Deno.errors.NotCapable`, et ce throw ressortait en `500 internal_error` sur chaque requête proxy légitime : le processus tournait, le flux proxy était mort.
  - `src/env.ts` créé, seul lecteur d'environnement du code serveur : `readEnv`, `readEnvFlag`, `readEnvInt`, registre `ENV_NAMES` qui type les noms lus. Le catch ne traite comme absence que le refus d'accès (`NotCapable`, `PermissionDenied`), tout le reste remonte, `TypeError` sur clé malformée compris. 18 sites de lecture basculés, aucune mémoïsation. `Procfile` aligné sur les 11 variables.
  - `src/net/egress.ts` : `egressFetch` ne laisse plus remonter que deux classes sous `EgressFailure` (`EgressError` pour un refus de politique, `EgressNetworkError` pour un `fetch` qui rejette). Corrige trois catch nus (`/api/list-apps`, `/api/list-addons`, `/api/test-proxy`) et celui du forward proxy principal, qui déguisaient une panne locale (par exemple une lecture d'environnement refusée) en panne de l'API cible.
  - Le `500 internal_error` d'`app.onError`, jusque-là absent de tout schéma OpenAPI alors qu'il peut frapper les huit opérations documentées, y est désormais déclaré. Un test dérive le couple statut/code depuis le handler réellement monté plutôt que de le recopier à la main.
  - `GET /api/salt` répond `500 server_error` quand `FGP_SALT` est indisponible, au lieu d'un salt vide qui laissait croire que tout allait bien.
  - `deno task deploy` passe de `deployctl` (Deno Deploy Classic, éteint le 20 juillet 2026) à `deno deploy`, intégré au runtime. Nouveau champ `deploy` dans `deno.json` (`org`, `app`, `include`, `exclude`).
  - Documentation : 26 critères d'acceptation rédigés dans `docs/acceptance-criteria.md` (AC-58.1 à AC-58.17, AC-59.1 à AC-59.9), absents alors que les tests qui les portent existaient déjà. Specs (§8.3, §10, §14.12, §18.5), changelog, `docs/deno-deploy.md` (mécanisme `include`/`exclude` du champ `deploy`, absent du guide) et `README.md` (incohérence corrigée sur le moment où l'avertissement `FGP_EGRESS_ALLOW_PRIVATE` est écrit) mis à jour.
- **Décisions** :
  - Le contrat d'ajout d'une variable d'environnement passe de trois endroits documentés à six : le registre `ENV_NAMES`, les six listes `--allow-env` de `deno.json`, le `Procfile`, le `Dockerfile`, `.env.example`, et la documentation. Les cinq premiers sont verrouillés par un test de parité qui lit les fichiers réels (`tests/testu/env-registry.test.ts`) ; la documentation reste à la charge de la revue.
  - Absence de mémoïsation dans `src/env.ts` : un cache figerait un comportement comme la politique de sortie pour la durée du process et ferait dépendre le résultat des tests de l'ordre des fichiers exécutés dans un même run.
- **ADR** : aucun. Explicitement écarté du périmètre de cette session.
- **Process** :
  - Le PO a rédigé les 26 AC Given/When/Then directement depuis les tests déjà écrits (`tests/testi/env-denied.test.ts`, `tests/testu/env-registry.test.ts`, `tests/testu/env-read.test.ts`, `tests/testi/egress-failure-classes.test.ts`, `tests/testi/openapi-internal-error.test.ts`), en l'absence de tout critère existant pour ces deux séries. Rédaction exceptionnelle à la place du testeur, sur demande explicite du lead.
- **Prochaines étapes** :
  - Recette manuelle du mode Scalingo Database API sur un vrai compte, condition d'entrée du multi-addon (follow-up de longue date, toujours ouvert)
  - Tests e2e toujours reportés
  - Vérifier en situation réelle que le nouveau mécanisme `include`/`exclude` de `deno.json` embarque bien `static/` et `src/ui/changelog-data.ts` au premier déploiement suivant ce changement

## 2026-11-19 : Migration du runtime de Deno vers Node 26

- **Changements** :
  - Runtime : Node 26, ESM pur, pnpm. `deno.json`, `deno.client.json`, `deno.lock` et `.buildpacks` supprimés, remplacés par `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `tsconfig.client.json`, `biome.json` et `.nvmrc`. Les 355 imports relatifs gardent leur extension `.ts` explicite, résolue par `allowImportingTsExtensions`, tsx et esbuild.
  - Serveur : `Deno.serve` devient `serve` de `@hono/node-server`, `serveStatic` de `hono/deno` devient celui de `@hono/node-server/serve-static`, et l'IP du pair passe par `getConnInfo` sans que `extractClientIp` ni `truncateIp` ne bougent.
  - `Deno.resolveDns` devient `resolve4` / `resolve6` de `node:dns/promises`, à type `Resolver` inchangé, donc sans toucher l'injection des tests. `Deno.env.get` devient `process.env`, `Deno.readTextFileSync` et `Deno.writeTextFile` deviennent `node:fs`, `Deno.Command` devient `spawnSync`.
  - `@std/encoding/base64url` remplacé par `src/crypto/base64url.ts`, sur `Buffer` mais **validant** : `Buffer.from(s, "base64url")` n'échoue jamais sur une entrée invalide, là où `@std` lève. Parité vérifiée par test différentiel contre `jsr:@std/encoding@1.0.11` exécuté sous Deno, sur 2267 chaînes dont 1536 refus.
  - Tests : 848 `Deno.test` convertis vers `node:test` par codemod déterministe, pas fichier par fichier. `tests/_assert.ts` porte le contrat de `@std/assert` sur `node:assert/strict`, ce qui laisse les 848 sites d'appel inchangés. `tests/testi/env-denied.test.ts` supprimé, son scénario étant devenu impossible. 877 tests, 876 verts, 1 `todo`.
  - Lint et format : Biome remplace `deno lint` et `deno fmt`, 31 fichiers reformatés. Quatre règles `a11y` et `useBiomeIgnoreFolder` coupées nommément.
  - `lockdownEnv()` ajouté à `src/env.ts` et appelé au démarrage du serveur : retire de `process.env` tout nom absent de `ENV_NAMES` et de `HOST_ENV_NAMES`. 83 variables retirées sur cette machine, 3 dans le conteneur.
  - Déploiement : Deno Deploy abandonné, `docs/deno-deploy.md` supprimé. `Procfile`, `Dockerfile` (sur `node:26-alpine`, étage final sans `node_modules`, 259 Mo) et le script `start` alignés sur `node --permission --allow-net --allow-fs-read=./static dist/main.js`. CI sur `actions/setup-node` et pnpm.
- **Décisions** :
  - Node plutôt que Cloudflare Workers, la cible de sortie officielle de Deno Deploy : l'état en mémoire du produit (ring buffer de `/logs`, intervalle de purge, cache de dérivation PBKDF2) ne survit pas au modèle d'isolate. Workers aurait été une seconde migration.
  - TypeScript 5.9.3 et non 7.0.2, pourtant `latest` : on ne cumule pas deux inconnues pendant une migration. Le passage à TS 7 est un follow-up d'une ligne.
  - Aucune réduction du volume de tests. Ces 848 tests sont la seule preuve que la migration ne change rien ; les couper avant, c'est migrer à l'aveugle. La réduction se fera sur des données de couverture, après.
  - Fidélité avant élégance : aucun refactoring au passage, aucun bug adjacent corrigé, le diff doit se lire comme une traduction.
  - Les règles `a11y` de Biome ne sont pas satisfaites mais désactivées : les corriger changerait le DOM rendu, ce qu'une migration ne fait pas.
- **Écarts de comportement imposés par le runtime** (détaillés dans l'ADR-0011) :
  - Node décode `gzip`, `x-gzip`, `deflate`, `br` et `zstd` là où Deno n'en décodait que deux. `RUNTIME_DECODED_ENCODINGS` recalibré sur une mesure : mal calibrée, une réponse `deflate` repartait décodée mais annoncée compressée.
  - Ni un `Range` ni un `Accept-Encoding: identity` ne désactivent plus le décodage. Sur un 206, un fragment de flux compressé est inflaté en clair partiel plausible, pas vidé : la première rédaction de l'ADR-0011 et de ce journal annonçait un corps vide, c'était faux et la review l'a mesuré. La moitié corrigeable l'a été, `Content-Range` tombe maintenant avec `Content-Encoding` et `Content-Length`.
  - `await reader.cancel()` sur une branche de `tee()` ne résout qu'une fois les deux branches annulées, ce qui est le comportement spécifié. Deux tests ne se terminaient jamais au lieu de rendre un 413.
  - Un `setInterval` de purge sans `.unref()` tenait la boucle d'événements ouverte dans chaque processus de test : `pnpm test` ne rendait pas la main, tous tests verts. C'est exactement ce que `sanitizeOps` signalait et que `node:test` ne signale plus.
- **ADR** : ADR-0011 (migration Deno vers Node), ADR-0001 partiellement remplacé.
- **Process** : cinq lots de fichiers disjoints en parallèle (src, scripts, deploy, tests, docs), puis vérification et arbitrages repris en main par le lead. Le lot `deploy` avait élargi la permission de lecture à `./` pour contourner un `serveStatic` dont le `root` était resté à `./` : corrigé à la cause, le root pointe sur `static/` et la permission est redevenue celle de Deno.
- **Prochaines étapes** :
  - Réduction du volume de tests sur données de couverture (`node --test --experimental-test-coverage`), cible ~600 tests sans perte de lignes couvertes
  - Passe a11y pour lever les quatre règles Biome désactivées
  - Les 16 avertissements Biome restants (`noNonNullAssertion`, `useTemplate`, `useImportType`), hors périmètre de migration
  - Première exécution réelle de la CI et premier déploiement Scalingo à observer, notamment la disponibilité de Node 26 sur le buildpack
  - Recette manuelle du mode Scalingo Database API (follow-up de longue date, toujours ouvert)
  - Tests e2e toujours reportés, le trou est désormais visible dans chaque run par un `todo`

## 2026-12-08 : Filtrage IP d'un blob, specs et documentation (PO)

- **Changements** :
  - `docs/specs.md` passe en 6.0 : nouvelle section 20 (filtrage IP, doctrine de confiance de l'adresse source, comparaison, contrat d'erreur, hors périmètre), US-12, copy UI en 12.15, `ip_forbidden` dans les tables d'erreurs et l'ordre de vérification (§8.4), `invalid_ip_filter` à la génération, plancher v6 dans §6.1, §6.2 et §6.5, rôle de contrôle d'accès de `FGP_TRUSTED_PROXY_HOPS` en §14.12
  - `docs/limits.md` : section 13 (16 entrées, 64 caractères, formes refusées) et trois lignes dans le tableau récapitulatif
  - `docs/changelog.md`, `README.md` et `docs/scalingo-deploy.md` : le rôle de `FGP_TRUSTED_PROXY_HOPS` n'est plus seulement la journalisation
  - `src/routes/llms.ts` : section filtrage IP et code `ip_forbidden` (texte uniquement)
- **Décisions** (design arrêté par le lead avec l'utilisateur) :
  - `ipFilters` à la racine du blob, allowlist CIDR v4 et v6, plancher v6, absent ou vide égale aucune contrainte
  - L'adresse source se décide sur la configuration de l'instance : hops à 0 sans `X-Forwarded-For` ni `X-Real-IP`, le pair ; hops à 0 avec l'un des deux, origine non résolue, qui ne franchit aucun filtre et ne refuse que si le blob porte des `ipFilters` ; hops au-dessus de 0, n-ième de `X-Forwarded-For` en partant de la droite
  - Refus dans le doute, au prix d'un déni de service possible sur une instance mal configurée, assumé
  - Contrôle après le TTL, avant la validation d'auth et la lecture du corps
- **Arbitrages du lead intégrés** : résolution stricte unique pour le filtre et les journaux (les journaux perdent leur repli, **Breaking** au changelog), contrôle étendu à `/logs/stream` avec dispense `logs.allowAnyOrigin` (ADR-0012 D10), code `invalid_ip_filter`, adresse du visiteur rendue côté serveur sans route `/api`, pas de redaction d'`ipFilters`
- **Copy et schéma ajoutés en cours de lot** : cellule et deux bannières `/logs` par cause (libellés qui désignent où regarder sans trancher la cause), message de refus d'origine sur `/logs`, trois ajouts au schéma SSE (champ de cause, code d'erreur FGP, `ipPrefix` omis), mesure du coût du filtre (13,6 µs au pire contre 10,5 ms de PBKDF2)
- **ADR** : ADR-0012 (écrit par le lead)
- **Prochaines étapes** : recette navigateur de la page `/logs` et de la section filtrage IP, `CLAUDE.md` à mettre à jour par le lead

## 2026-12-11 : Body filters sur les requêtes DELETE

- **Changements** :
  - `methodsWithBody` (`src/middleware/proxy.ts`) couvre DELETE : un scope DELETE porteur de `bodyFilters` était refusé systématiquement, `parsedBody` restant indéfini et `decideBodyFilters` refusant une absence de corps.
  - Le corps n'est examiné que s'il est non vide. L'ajout seul de DELETE refusait en retour tous les DELETE nus, qui sont la forme courante de la méthode : `scopesHaveBodyFilters` est un prédicat global au blob, donc un filtre posé sur un scope POST faisait échouer un DELETE sans corps sur le défaut de `Content-Type: application/json`.
  - Les deux listes du navigateur suivent celle du proxy : `METHODS_WITH_BODY` (`ui/client/test-scope.ts`) sans quoi le testeur de scope affiche un refus que la production n'applique pas, et `ELIGIBLE_METHODS` (`ui/client/scopes.ts`) sans quoi le formulaire n'offre pas de body filters sur un scope DELETE.
  - Copy UI, `/llms.txt`, specs, AC, README et CLAUDE.md alignés sur les quatre méthodes.
- **Tests** : 5 tests d'intégration DELETE dont 2 de non-régression sur le DELETE nu, 3 tests d'éligibilité côté formulaire, et un test de parité qui lit les trois sources et refuse une divergence (vérifié en le faisant échouer). `pnpm run verify` : 899 tests, 0 échec.
- **Décisions** :
  - Un corps absent ou vide ne refuse jamais sur le `Content-Type` : le verdict revient aux scopes. Le fail-closed reste tenu par `decideBodyFilters`, qui refuse déjà une absence pour un scope porteur de filtres.
  - Pas d'ADR : le correctif tient dans le cadre de l'ADR-0004 (body filters) et de l'ADR-0010 (limites), il n'en modifie aucune décision.
- **Prochaines étapes** : aucune ouverte par ce correctif.

## 2026-12-12 : Suites CodeRabbit du filtrage IP, documentation (PO)

- **Changements** :
  - `docs/acceptance-criteria.md` : AC-68.11 corrigé, la génération d'un blob trop grand sort en `400 blob_too_large`, le `414` est celui de la route proxy
  - `docs/review/recette-manuelle-ip-filtres.md` : démarrage avec `FGP_LOGS_ENABLED=1`, séquence C refondue (token de test, preuve par `/logs/stream` avec `FGP_TRUSTED_PROXY_HOPS=1` et contrôle positif de la dispense), cinq scénarios ajoutés (A.8, A.9, B.4, C.7, C.8)
  - `docs/specs.md` §20.7 : l'import décoche la dispense de lecture des journaux, une entrée non textuelle refuse la liste, annonces lecteur d'écran
  - `docs/changelog.md` : cinq items du 12 décembre
- **Décisions** : l'import revient au défaut qui ferme car `/api/decode` n'expose pas `logs`
- **Prochaines étapes** : exécuter la recette en navigateur avec lecteur d'écran (A.9, C.8)

## 2026-12-14 : Guide du cas reverse proxy générique (PO)

- **Déclencheur** : l'instance `fgp.incubateur.ademe.fr` affichait l'avertissement de l'onglet filtrage IP. Elle tourne sur Coolify derrière Traefik 3.8.1 exposé directement, sans tunnel Cloudflare, et `FGP_TRUSTED_PROXY_HOPS` n'était pas positionnée. L'opérateur l'a posée à 1. Vérifié de l'extérieur : l'adresse vue est l'adresse publique réelle, et elle ne bouge pas avec un `X-Forwarded-For` forgé d'une, deux ou trois entrées. Aucun code applicatif modifié : config d'instance plus lacune de documentation.
- **Changements** :
  - `docs/reverse-proxy.md` (nouveau) : image Docker derrière un reverse proxy exploité par l'opérateur. Compter les sauts (0 sans reverse proxy, 1 derrière un reverse proxy exposé, 2 avec un CDN ou un WAF devant), vérifier la valeur depuis l'extérieur, appliquer le changement
  - La vérification s'appuie sur l'adresse que la page de configuration rend côté serveur (`ip-seen-value`) : ni blob ni logs activés requis. Méthode : relever son adresse publique par DNS, lire l'adresse vue, rejouer l'appel avec un `X-Forwarded-For` forgé et vérifier qu'elle ne bouge pas
  - Deux pièges documentés : la variable n'atteint le processus qu'à la recréation du conteneur, et un déploiement sans coupure fait coexister ancien et nouveau conteneur quelques secondes, donc une vérification trop précoce répond l'ancien comportement
  - Liens croisés : section Documentation du `README.md`, section « Alternative : Docker » de `docs/scalingo-deploy.md`
- **Décisions** :
  - `docs/reverse-proxy.md` est rédigé sans accents, comme `README.md` et `docs/scalingo-deploy.md`
  - Pas de changelog : aucun comportement du produit ne change, et une section datée sans release serait orpheline
  - Pas d'ADR : aucune décision structurante, le guide applique l'ADR-0012
- **Prochaines étapes** : aucune ouverte.
