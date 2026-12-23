# CLAUDE.md : Fine-Grained Proxy (FGP)

## First things first
- Lis ce document en entier avant de coder.
- Manière de parler : t'es un bro', tu ne prends pas de pincettes. Tu dis les choses telles qu'elles sont, même si c'est brutal. Pas de "peut-être", "il faudrait", "je pense que", tu affirmes avec confiance et clarté. Tu ne laisses aucune place à l'ambiguïté ou au doute. Tu es direct, franc, et précis. Tu proposes des alternatives quand tu penses que c'est pertinent. Tu me parles comme à un collègue dev expérimenté. Tu peux me parler familièrement, mais toujours avec respect et professionnalisme. Si tu vois un problème ou une amélioration possible, tu le dis sans hésiter.
- **Jamais de tiret cadratin** (U+2014) ni de demi-cadratin (U+2013), nulle part : code, commentaires, doc, commits, entités HTML équivalentes comprises. Virgule, deux-points, parenthèses ou point selon le contexte. Le tiret simple reste autorisé pour les listes markdown et le kebab-case.

## Projet
- **Fine-Grained Proxy** : proxy HTTP stateless et API-agnostique qui ajoute des tokens fine-grained (scoping par méthode HTTP, chemin, et contenu du body) devant n'importe quelle API.
- **Zero storage** : aucune base de données. Le token + cible + auth + scopes + TTL sont chiffrés (gzip + AES-256-GCM) dans un blob.
- **Dual mode blob** : le blob peut être dans l'URL (`/{blob}/path`) ou en header (`X-FGP-Blob`). Le mode header est recommandé pour éviter les limites de 255 chars par segment d'URL.
- **Double clé** : le blob est déchiffrable uniquement avec une clé client (header `X-FGP-Key`) + un salt serveur. Le blob seul est inexploitable. La clé est générée par le serveur, ou fournie par l'utilisateur (24 à 256 caractères ASCII imprimables sans espace) pour mutualiser une clé entre plusieurs blobs en CI. Le mode `terraform-scalingo` est le seul à accepter aussi la clé dans `Authorization`, `X-FGP-Key` restant prioritaire.
- **TTL** : expiration encodée dans le blob, vérifiée à chaque requête.
- **7 modes d'auth** : bearer, basic, header custom simple, headers multiples, Scalingo API (exchange), Scalingo Database API (exchange + token d'addon), Scalingo Terraform. Scalingo est un cas d'usage parmi d'autres.
- **Mode `terraform-scalingo`** (ADR-0013) : sert le provider Terraform Scalingo non modifié, avec `api_token` = clé FGP et `api_url` = `auth_api_url` = `https://<fgp>/<blob>`. FGP répond lui-même à `POST /v1/tokens/exchange` par un JWT qui contient la clé client en clair : ne jamais le journaliser. Le premier segment après `/v1/` choisit l'amont, API d'auth ou target. La target doit être un hôte Scalingo ou `SCALINGO_API_URL`, sans chemin de base. Les scopes s'écrivent avec le nom de l'app, jamais son ID. Le mode ne prend aucun plancher de version de blob. L'API database est hors périmètre.
- **Blob v2 à v6** : v2 = scopes string METHOD:PATH, v3 = scopes mixtes string + ScopeEntry avec body filters, v4 = champ `auth` structuré (`string | AuthSpec`), v5 = `queryFilters` sur un ScopeEntry, v6 = `ipFilters` à la racine. Les cinq versions restent déchiffrables. La version n'est pas une échelle mais un **plancher par axe** dont on retient le maximum : jamais une égalité, sinon un blob combinant deux axes devient indéchiffrable et la règle se casse au prochain axe. Un `v` sous-déclaré face à un axe réellement présent est refusé. Un axe prend un plancher quand l'ignorer **élargit** ce que le blob autorise : une instance qui ne connaîtrait pas `ipFilters` servirait sans filtre un blob que son auteur croit fermé, d'où le refus en bloc plutôt que le service diminué. `logs` n'en prend pas, l'ignorer ne fait que ne pas journaliser.
- **Body filters** (v3) : filtrage du contenu JSON des requêtes POST/PUT/PATCH/DELETE (types : any, wildcard, stringwildcard, regex, not, and). `any` n'accepte qu'un scalaire, comparer un objet dépendrait de l'ordre des clés de l'appelant. `regex` est un dialecte restreint (ADR-0010), pas une RegExp libre. Les plafonds vivent en double, `src/middleware/scope-limits.ts` à la génération pour un message actionnable et `src/crypto/blob.ts` au déchiffrement pour refuser un blob forgé. Le salt étant public, seul le second protège : toujours modifier les deux.
- **Filtrage IP** (v6, ADR-0012) : liste `ipFilters` à la racine du blob, adresses et préfixes CIDR v4 et v6, refus en 403 `ip_forbidden`. Les plafonds, 16 entrées de 64 caractères, vivent dans `src/middleware/ip-filter.ts` et sont **partagés** par les deux chemins au lieu d'être dupliqués comme ceux des body filters : `validateIpFilters` à la génération depuis `src/routes/ui.tsx` pour un message actionnable, `isValidIpFilters` au déchiffrement depuis `src/crypto/blob.ts` pour refuser un blob forgé. Le contrôle s'étend à `/logs/stream`, dont le champ `logs.allowAnyOrigin` dispense : son absence ferme, pour qu'un blob muet ne soit pas plus ouvert sur ses journaux que sur le proxy. L'IP sur laquelle le filtre se prononce vient d'une résolution durcie et sans repli, gouvernée par `FGP_TRUSTED_PROXY_HOPS`.
- **Logs stream** (ADR-0007) : page `/logs` avec SSE live par blob, opt-in via champ `logs: { enabled, detailed }` dans le blob (décorrélé de la version du blob). In-memory only (ring buffer par blob + purge inactivité), body `detailed` chiffré AES-256-GCM côté serveur avec la clé client (zero trust). Kill switch global `FGP_LOGS_ENABLED`.
- **Politique de sortie** (ADR-0009) : contrat unique sur tout ce qui sort du processus. `src/net/egress.ts` est le seul point de sortie et le seul `fetch` du code serveur. Destination publique obligatoire, chemin contrôlé sur la forme brute et la forme canonique mais émis en brut, authentification issue du blob et jamais de l'appelant, `redirect: "manual"` partout. Les paramètres de query sont contraints quand le scope déclare des `queryFilters` (v5), transmis librement sinon, et l'outillage doit dire lequel des deux s'applique au lieu d'affirmer une contrainte que le proxy n'applique pas.
- **Limites de ressources** (ADR-0010) : chaque coût est borné avant d'être payé. Blob plafonné à 4096 caractères et refusé sous 64, décompression bornée à 128 Ko en sortie, corps proxy bufferisé à 512 Ko et seulement quand un body filter ou la capture `detailed` en a besoin, `bodyLimit` monté sur la liste explicite des chemins `/api/*` et **jamais sur `*`**, 16 filtres IP de 64 caractères, cache LRU de dérivation PBKDF2. Le critère de calibrage est unique : aucune primitive optionnelle ne doit coûter plus cher que la dérivation PBKDF2 obligatoire, soit 11,6 ms.

## Stack
- **Runtime** : Node 26 (ESM pur, `.nvmrc`), migré de Deno par l'**ADR-0011**. L'équipe Deno a rejoint Cloudflare le 9 octobre 2026 : Deno Deploy ferme vers avril 2027 et le développement du runtime s'arrête un an après l'annonce.
- **Gestionnaire de paquets** : pnpm (`packageManager` dans `package.json`, `pnpm-lock.yaml` versionné)
- **Framework** : Hono, servi par `@hono/node-server` (`serve` et `serveStatic`)
- **Langage** : TypeScript (strict). Les imports relatifs portent leur extension `.ts` / `.tsx` explicite, résolue par `allowImportingTsExtensions` au type-check et par tsx et esbuild à l'exécution. Ne pas les retirer.
- **Crypto** : Web Crypto API native (AES-256-GCM, PBKDF2). Native en Node comme elle l'était en Deno, la migration n'y a rien changé.
- **CSS** : Tailwind CSS 4 build-time (pas de CDN, `@tailwindcss/cli`) vers `static/styles.css`. Aucun fichier de config JS : le thème (couleurs `fgp`) vit dans le bloc `@theme` de `src/ui/tailwind.css`, avec les défauts v3 que la v4 a abandonnés (couleur de bordure, placeholder, curseur des boutons, atténuation des contrôles désactivés) restaurés en `@layer base`
- **Exécution du TypeScript** : tsx en développement et pour les tests, bundle esbuild unique `dist/main.js` en production
- **Tests** : `node:test` + tsx, assertions par `tests/_assert.ts` qui porte le contrat de `@std/assert` sur `node:assert/strict`. Structure `tests/testu/` (unit), `tests/testi/` (integration), `tests/teste2e/` (e2e : les seuls tests qui ouvrent de vrais sockets. `production-launch.test.ts` lance un bundle frais sous la commande exacte du `Procfile`, c'est la seule couverture du modèle de permissions et de l'appel à `lockdownEnv()`). Chaque fichier de test tourne dans **son propre processus**, là où `deno test` les partageait : une bascule d'environnement dans un fichier n'atteint plus les autres.
- **Lint/Format** : Biome (`biome.json`), un seul binaire pour les deux. Quatre règles `a11y` et `useBiomeIgnoreFolder` y sont coupées nommément : les premières demandent de changer le DOM rendu, ce qui n'est pas du ressort d'une migration, la dernière conseille une forme `!dossier/` qui n'exclut rien dans Biome 2.6.8.

## Scripts (pnpm)
Lancés par `pnpm run <nom>`, et `node --run <nom>` à l'intérieur des scripts composés pour ne pas dépendre du gestionnaire de paquets.
- `build:css` : compile `src/ui/tailwind.css` vers `static/styles.css` (Tailwind CSS 4, minifié)
- `build:client` : compile `src/ui/client.ts` et `src/ui/logs-client.ts` vers `static/` (esbuild, minifié)
- `build:version` : résout le SHA git du commit et l'écrit dans `static/version.txt`
- `build:changelog` : génère `src/ui/changelog-data.ts` depuis `docs/changelog.md`
- `build:server` : bundle `src/main.ts` vers `dist/main.js` (esbuild, ESM, cible node26)
- `build` : les cinq ci-dessus. **`build:server` en fait partie et doit y rester** : le buildpack Scalingo n'exécute que `build`, et le `Procfile` lance `dist/main.js`. Sorti de `build`, le bundle manquerait au dyno, et il ne peut pas être fabriqué au démarrage puisque les `devDependencies` sont élaguées après la phase de build.
- `dev` : watch parallèle CSS + client + server (concurrently). `dev:server` tourne sous `tsx watch` avec `--env-file-if-exists=.env`
- `start` : `build` puis le serveur de production, avec les mêmes permissions que le `Procfile`
- `test` / `test:unit` / `test:integration` / `test:e2e` : `node --import tsx --test` sur le répertoire correspondant
- `lint` : `biome lint --error-on-warnings` (`lint:fix` pour appliquer les correctifs sûrs). Sans ce drapeau Biome sort en 0 sur un warning, et `verify` ne peut alors plus échouer sur le lint. Les `info` ne comptent pas
- `fmt` : `biome format --write`
- `fmt:check` : `biome format` sans écriture
- `check` : type checking serveur (`tsconfig.json`), puis `check:client`
- `check:client` : type checking du code navigateur via `tsconfig.client.json` (lib DOM isolée, `types: []`, pour ne pas affaiblir le check serveur)
- `verify` : lint + fmt:check + check + test (pipeline complète)
- Il n'y a **plus de script `deploy`** : Deno Deploy est abandonné (ADR-0011), le déploiement passe par Scalingo (`Procfile` + buildpack node) ou par le `Dockerfile`.
- **Permissions** : la production tourne sous le modèle de permissions de Node, `node --permission --allow-net --allow-fs-read=./static`, à l'identique dans `Procfile`, `Dockerfile` et le script `start`. Les trois doivent rester alignés. Élargir cette liste pour faire taire une erreur d'accès annule le durcissement : si un chemin manque, c'est le code qu'il faut resserrer. C'est arrivé une fois, `serveStatic` recevant `root: "./"` sondait la racine du dépôt au montage, et la réponse n'était pas d'ouvrir la lecture à tout le dépôt mais de pointer son root sur `static/`. Node n'a **aucun équivalent de `--allow-env`** : cet axe est tenu par `lockdownEnv()`, voir la section « Variables d'environnement ».
- **CI** : `ci.yml` tourne sur toutes les PR vers `main` et y reprend les quatre étapes de `verify` après un `build`. `docker-build.yml` ne construit l'image que sur les PR qui touchent sa configuration, son filtre `paths` listant les entrées racine du contexte de build. Un filtre de chemins n'existe qu'au niveau du workflow, jamais au niveau d'un job, et le `Dockerfile` copie le contexte entrée par entrée : **ajouter une entrée racine à un `COPY` oblige à l'ajouter aussi à ce `paths`**, sans quoi la PR qui la modifie ne construit plus rien. Aucun test ne tient cet inventaire, c'est l'angle mort assumé du workflow.

## Structure
```
src/
  main.ts           point d'entrée, Hono app, serve() et lockdownEnv() sous import.meta.main
  constants.ts      constantes partagées (FGP_SOURCE_HEADER, FGP_OWNED_PATHS, FGP_SECURITY_HEADERS)
  public-url.ts     lecture et validation de FGP_PUBLIC_URL
  routes/           ui.tsx : page de config, TOUS les endpoints /api/* et la route /llms.txt.
                    logs.tsx : /logs, /logs/stream, /logs/health. llms.ts : pas de route,
                    seulement le rendu du contenu servi sur /llms.txt
  net/              egress.ts : point de sortie unique du processus (ADR-0009). parseTargetUrl
                    (forme), classifyLiteralHost (moitié synchrone de la classification),
                    assertPublicHost (classification complète, avec DNS), buildUpstreamUrl,
                    egressFetch. Jamais de fetch nu côté serveur
  middleware/       proxy.ts (flow proxy), scopes.ts (matching méthode/chemin et body filters),
                    scope-limits.ts (limites de scopes et dialecte regex, refus à la génération)
  crypto/           blob.ts (chiffrement/déchiffrement), client-key.ts (validation clé), share.ts,
                    bounded.ts (décompression plafonnée), base64url.ts, key-cache.ts (cache des clés dérivées),
                    regex-policy.ts (dialecte regex restreint et ancrage, ADR-0010)
  auth/             spec.ts (AuthSpec + validation), credentials.ts, client.ts (Scalingo), cache.ts,
                    terraform-scalingo.ts (échange local, clé dans Authorization, routage,
                    résolution d'app, réécriture de Location, ADR-0013)
  logs/             feature /logs : config env, blob-id, capture (captureNetwork et
                    captureDetailed, pas dans middleware/), events, ip, store (ring buffer)
  ui/               config-page.tsx (assemble les composants de ui/config/), layout.tsx (logo,
                    SEO), logs-page.tsx, asset-version.ts (cache-busting via static/version.txt),
                    changelog-renderer.tsx, changelog-data.ts (généré, ne pas éditer)
  ui/config/        composants de la page de config : form-identity, form-auth, form-scopes,
                    form-delivery, result, sidebar (+ sidebar-doc, sidebar-guides,
                    sidebar-panels), page-chrome, icons, constants
  ui/client/        modules TS client (auth-mode, auth-headers, addons, byok, presets, body-filters,
                    query-filters, apps, generate, ttl, clipboard, scopes, test-scope, share-config,
                    import-config, tabs, logs-tab, elements, types). build-scopes.ts et
                    restore-filters.ts portent la logique pure sans DOM : tsconfig.json type-checke
                    les tests sous la config serveur, donc ce qui doit etre teste ne peut pas
                    toucher au DOM
  ui/tailwind.css   source Tailwind et thème `@theme` (build-time vers static/styles.css)
scripts/            version.ts (SHA de build vers static/version.txt), changelog.ts (génère
                    src/ui/changelog-data.ts depuis docs/changelog.md)
tsconfig.json       config de type checking serveur et tests (noEmit, JSX hono)
tsconfig.client.json config de type checking du code navigateur (lib DOM, types: [])
biome.json          lint et format
Procfile            commande web Scalingo, alignée sur le CMD du Dockerfile
.github/workflows/  ci.yml (vérification sur les PR et sur main), docker-build.yml (build de
                    l'image sur les PR qui touchent sa configuration), docker.yml (build et
                    push GHCR, appelé par release-please.yml)
dist/               bundle serveur de production (généré, gitignored)
static/             assets compilés (client.js, styles.css), gitignored
tests/
  testu/            tests unitaires
  testi/            tests intégration
  teste2e/          tests e2e
docs/
  adr/              Architecture Decision Records
  team/             fiches de poste par rôle (dev, po, testeur, designer, lead)
  design/           specs UI/UX du designer
  review/           rapports de review, recettes manuelles
  specs.md          spécifications fonctionnelles v4
  limits.md         limites fonctionnelles
```

## Conventions code
- TypeScript strict, pas de `any`
- Pas de commentaires sauf POURQUOI non-évident
- Pas de default exports sauf `src/main.ts`
- Imports triés : deps externes, puis internes, ligne vide entre les deux
- Nommage : camelCase pour variables/fonctions, PascalCase pour types/interfaces
- Erreurs : **jamais `HTTPException`**. `app.onError` (`src/main.ts`) ne la discrimine pas et la transformerait en 500 `internal_error`, perdant le status et le code voulus. Renvoyer la shape `{error, message}` par les helpers locaux : `jsonError` (`src/middleware/proxy.ts`), `jsonStreamError` (`src/routes/logs.tsx`), `c.json({ error, message }, status)` dans `src/routes/ui.tsx`.
- OpenAPI : schemas de réponse stricts par route (union `z.enum([...])` des error codes autorisés). Ajouter un nouveau code d'erreur = l'ajouter dans l'enum de la route correspondante, **quand la route est documentée**. Seules les routes `/api/*` le sont : la route proxy `/{blob}/*` n'apparaît pas dans l'OpenAPI, puisque son contrat dépend entièrement du blob. Ses codes d'erreur vivent donc dans `docs/specs.md` et dans `/llms.txt`, qui doivent être mis à jour à la place. Un code produit par un **middleware monté** sur la route compte comme un code de cette route : `createRoute` ne le voit pas tout seul. Le 413 `payload_too_large` d'`apiBodyLimit` est declare depuis `ca0d899`, et un test derive la parite du comportement reel plutot que d'une liste ecrite a la main. `GET /api/salt` en est exclu a dessein, un GET ne porte pas de corps donc le plafond ne s'y declenche jamais. Même chose pour le 500 `internal_error` d'`app.onError`, à une différence près : ce handler ne regarde ni le chemin ni la présence d'un corps, donc **aucune opération n'en est exclue**, `GET /api/salt` compris. Les huit opérations documentées le déclarent, et le test de parité dérive le couple status/code du handler réellement monté. Le 400 `unknown_field` vient lui aussi d'un cran au-dessus des routes, le `defaultHook` d'`uiRoutes`, mais ne se déclenche que sur les quatre schemas de corps stricts, `/api/share/encode`, `/api/share/decode`, `/api/generate` et `/api/test-proxy`, qui sont donc les seules à le déclarer. Il passe devant `invalid_body` quand les deux s'appliquent, un champ requis mal orthographié produisant les deux issues à la fois alors que seul le nom de la clé inconnue dit où regarder. Les trois autres routes à corps, `/api/decode`, `/api/list-apps` et `/api/list-addons`, ignorent les clés inconnues, tous leurs champs étant requis sauf `target`.
- Toute réponse du proxy principal doit porter `X-FGP-Source: proxy|upstream` (voir `src/constants.ts`).
- **Réseau sortant** : tout appel serveur passe par `egressFetch` de `src/net/egress.ts`, jamais par un `fetch` direct. Une URL cible se valide par `parseTargetUrl` et se construit par `buildUpstreamUrl`, jamais par concaténation. Un `fetch` nu côté serveur rouvre la SSRF que l'ADR-0009 ferme. Les `fetch` du code navigateur visent FGP lui-même et ne sont pas concernés.
- **Échec de sortie** : `egressFetch` ne laisse remonter que deux classes, toutes deux sous `EgressFailure` : `EgressError` (refus de politique) et `EgressNetworkError` (le réseau a échoué après émission). Cette dernière ne couvre que ce qu'undici lève réellement dans ce cas, une `TypeError` porteuse d'une `cause` ou un abandon : une `TypeError` sans cause est une requête mal construite par notre code et remonte en 500. Un stub de test qui simule une panne réseau passe par `networkFailure()` de `tests/_net.ts`, jamais par une erreur inventée. Un appelant capte ces classes, **jamais un `catch` nu**, et laisse tout le reste partir vers `app.onError`. Un `catch` nu transforme n'importe quelle panne locale en panne de l'API cible, et l'outil censé diagnostiquer se met alors à accuser l'amont d'un problème qui est chez nous.
- **Lecture d'environnement** : toute lecture passe par `readEnv`, `readEnvFlag` ou `readEnvInt` de `src/env.ts`, jamais par `process.env` direct, et le nom lu doit figurer dans `ENV_NAMES`. `process.env` rend `undefined` sur un nom absent et ne lève jamais : la panne qui avait tué le flux proxy en production sous Deno, un nom hors `--allow-env` ressortant en 500 `internal_error`, est devenue structurellement impossible. Le registre garde ses deux prises : le type interdit de lire un nom qui n'y figure pas, et `lockdownEnv()` efface du processus serveur tout ce qui n'y figure pas. Ce qui a disparu, c'est l'interdiction faite au **code lui-même** d'appeler `process.env` en direct : rien ne l'empêche plus techniquement, un tel appel est simplement condamné à ne rien lire en production, et la règle reste à la charge de la revue. `readEnvInt` prend un minimum et un **maximum obligatoires** en plus du défaut. Sans plafond déclaré, un appelant héritait du silence de `process.env` et acceptait 9007199254740991. Hors bornes, la valeur retombe sur le défaut au lieu d'être ramenée à la borne, un réglage trop grand étant traité comme une forme refusée. Aucun plafond n'est donc serré au plus juste d'un usage connu, une instance déjà configurée au-dessus verrait son réglage changer sans un mot à la mise à jour.
- **Expressions régulières issues d'une entrée** : jamais `new RegExp` en direct. Valider la source par `checkRegexSource` puis compiler par `compileAnchored` (`src/crypto/regex-policy.ts`). Non validée, la regex rouvre le ReDoS ; non ancrée, elle matche en sous-chaîne et autorise plus que son motif (ADR-0010).
- **Autorisation d'une requête** : `checkRequestAccess` (`src/middleware/scopes.ts`) est la seule porte. Ne jamais appeler `checkAccess` directement depuis la route proxy ni depuis l'UI : il ne contrôle qu'une seule forme du chemin et retire silencieusement la garantie de l'ADR-0009. Une seule lecture des scopes, sinon l'interface finit par affirmer un refus que la production n'applique pas.
- Exploration du code TypeScript : LSP en priorité (`workspaceSymbol`, `findReferences`, `goToDefinition`), grep en dernier recours. Le LSP suit les alias et les re-exports, grep ne fait que du pattern matching.

## Flow proxy
```
Requête, extraire blob (header X-FGP-Blob prioritaire, sinon premier segment URL)
  vérifier taille blob, extraire X-FGP-Key, à défaut la clé portée par Authorization. Cette
    seconde source ne vaut que si le blob déchiffré est en mode terraform-scalingo, sinon 401
    missing_key
  pré-filtre gratuit avant PBKDF2 : format de la clé et plancher structurel du blob (64 chars),
    pour ne pas payer la dérivation sur une sonde malformée
  PBKDF2(client_key + server_salt) servi par le cache de dérivation, déchiffrer blob
    (gunzip borné + AES-256-GCM). Un blob déchiffrable mais hors politique (regex hors
    dialecte) sort en 400 unsupported_regex, jamais en 401 : le diagnostic doit désigner
    le blob, pas la clé
  vérifier le TTL
  contrôler l'origine si le blob porte des ipFilters : AVANT la validation du mode d'auth et
    avant toute lecture du corps, pour qu'un appelant hors liste ne fasse rien bufferiser, et
    avant la vérification des scopes pour ne pas lui apprendre ce que le blob autorise. Refus
    en 403 ip_forbidden, journalisé. L'IP vient de la résolution durcie et sans repli : non
    établie, elle ne franchit aucun filtre
  valider le mode d'auth
  mode terraform-scalingo seulement : répondre à POST /v1/tokens/exchange sans rien relayer,
    refuser en 403 scope_denied toute autre écriture de ce chemin et tout chemin dont la forme
    brute diffère de la canonique, refuser en 403 target_forbidden une target non Scalingo
  lire le corps de façon bornée si un body filter ou la capture detailed le réclame
    (POST/PUT/PATCH/DELETE + JSON), dépassement en 413 payload_too_large. Sans ces deux
    besoins le corps n'est jamais bufferisé et part en flux, ne jamais casser cette propriété.
    Un corps absent ou vide ne refuse jamais sur le Content-Type : le verdict revient aux
    scopes, sinon un seul body filter déclaré ailleurs dans le blob ferait tomber tous les
    DELETE nus, qui sont la forme courante de la méthode
  mode terraform-scalingo seulement : résoudre /v1/apps/{x} en nom d'app par un GET amont, et
    présenter ce nom aux scopes. App introuvable, interdite ou hors scope : même 403
    scope_denied, les distinguer dirait à l'appelant quelles apps existent
  vérifier les scopes via checkRequestAccess : méthode, corps, et le chemin sur DEUX formes,
    brute et canonique. Les deux doivent être autorisées, la forme émise reste la brute.
    La query n'est contrainte que si le scope porte des queryFilters : sans eux elle est
    transmise telle quelle, avec eux tout paramètre non déclaré fait échouer ce scope
  classifier la destination : parseTargetUrl (forme) puis assertPublicHost (adresse publique
    après résolution DNS), refus en 403 target_forbidden
  obtenir les credentials
  ces deux dernières étapes sont toujours APRÈS la vérification des scopes, pour qu'un appelant
    hors scope ne déclenche ni résolution DNS ni appel réseau et n'apprenne rien de la config.
    Seule exception, la résolution d'app ci-dessus, bornée par l'ADR-0013 D6. Ne pas en ajouter
  forward vers config.target, ou vers l'API d'auth Scalingo selon le chemin en terraform-scalingo :
    strip des en-têtes de l'appelant (denylist par classe : hop-by-hop,
    Authorization, Cookie, provenance, Host, X-FGP-*), PUIS pose des en-têtes d'auth du blob.
    Cet ordre est imposé, l'inverser supprimerait l'Authorization légitime issue du blob
  renvoyer réponse upstream telle quelle (status et body jamais transformés). Trois
    en-têtes ne sont pas relayés : Set-Cookie parce que le proxy est stateless,
    Transfer-Encoding parce qu'il est hop-by-hop, et Content-Encoding avec son
    Content-Length quand le runtime a déjà décodé le corps
  les redirections ne sont pas suivies, un 3xx est forwardé tel quel avec son Location :
    sans cela la classification de destination ne vaut rien. En terraform-scalingo, Location est
    réécrite vers FGP_PUBLIC_URL ou retirée, quel que soit le status
```

**Proxy transparent (ADR-0006)** : toute réponse effectivement reçue de l'upstream est forwardée sans transformation, avec header `X-FGP-Source: upstream`. Les erreurs générées par FGP lui-même portent `X-FGP-Source: proxy` et la shape `{error, message}`. Quatre 502 sont légitimes côté proxy : `upstream_unreachable` (fetch throw), `auth_exchange_failed` (échange de token Scalingo échoué), `auth_addon_failed` (obtention du token d'addon échouée) et `app_resolution_failed` (nom d'app non résolu, mode `terraform-scalingo` seulement). Les 500 non catchés passent par `app.onError` dans `src/main.ts` vers la shape FGP `{error: "internal_error", ...}`. Ne jamais réintroduire de transformation de status/body upstream. Le mode `terraform-scalingo` déroge sur l'en-tête `Location` (ADR-0013 D7). Le provider la suit en y joignant son Bearer, donc la clé FGP partirait chez Scalingo. Ne pas l'étendre aux autres modes.

**En-têtes de codage de la réponse** : la transparence porte sur ce qu'on envoie, pas sur ce que l'amont a dit. `fetch` décode le corps à la réception mais laisse en place les en-têtes qui le décrivaient compressé, donc les relayer serait mentir sur ce qu'on émet, et un client conforme échoue dessus (undici tente un gunzip sur du clair et coupe, un `Content-Length` périmé tronque la réponse). `Content-Encoding` et `Content-Length` sont donc retirés **quand le runtime a effectivement décodé**, jamais systématiquement. La liste est celle de Node et non celle de Deno, qui n'en décodait que deux : `gzip`, `x-gzip`, `deflate`, `br` et `zstd`, et le prédicat porte sur la liste entière des codings, un seul encodage inconnu annulant tout le décodage (`gzip, foo` ressort compressé). Cette liste est une **mesure du runtime**, pas une préférence : la vérifier plutôt que la deviner à chaque montée de version de Node. Sous Deno, un `Range` ou un `Accept-Encoding: identity` sur la requête sortante désactivait le décodage ; sous Node **rien ne le désactive**, le code qui en dépendait a donc disparu. Conséquence mesurée sur un 206 : un flux compressé complet est décodé et relayé entier, un fragment de flux est inflaté en un clair partiel que rien ne distingue d'une réponse légitime, et selon l'endroit de la coupe le corps part en erreur `terminated`. Jamais un corps vide, donc jamais de signal gratuit. Deno relayait le fragment intact. `Content-Range` est retiré avec les deux autres pour cette raison précise : ses offsets décrivent le flux compressé, et le relayer après décodage ferait reconstruire un fichier faux à un client qui télécharge par morceaux. `Transfer-Encoding` est retiré dans tous les cas, il est hop-by-hop et décrit le framing du hop amont, pas le nôtre.

**En-têtes de sécurité** : montés sur la liste explicite `FGP_OWNED_PATHS`, **jamais sur `*`**, plus un wrapper qui couvre les erreurs FGP de la route proxy (discriminées par `X-FGP-Source: proxy`). La transparence de l'ADR-0006 est ainsi garantie par construction et non par une condition qui peut se tromper. La couverture est vérifiée par un test de recensement des routes réellement enregistrées, et la parité entre `FGP_SECURITY_HEADERS` et ce que servent les routes par un test dédié. Ne jamais remonter ce middleware sur un pattern fourre-tout.

**Plafonds de corps (ADR-0010)** : `bodyLimit` est monté sur des chemins `/api/*` explicites, **jamais sur `*`**, même doctrine que les en-têtes de sécurité et pour un enjeu plus lourd. La route proxy transmet le corps en streaming, un plafond global le mettrait en tampon et casserait les uploads volumineux légitimes à travers le proxy, en introduisant précisément la consommation mémoire qu'on cherche à éviter.

**Carve-out `/logs`** : `blobHeaderProxy()` exclut `/logs` et `/logs/*` du mode header. C'est nécessaire, la feature logs consomme elle-même `X-FGP-Blob` et `X-FGP-Key` pour identifier le blob à streamer. Sans cette exclusion, `/logs/stream` serait injoignable. `/llms.txt` n'est en revanche pas exclu et reste proxyfiable.

## Variables d'environnement

**Contrat d'ajout d'une variable lue par le serveur.** Le contrat comptait six endroits sous Deno, dont cinq étaient des allow-lists `--allow-env` à tenir synchronisées, et c'est un oubli dans deux d'entre elles qui avait mis la production à genoux. Node n'ayant aucun équivalent de `--allow-env` (ADR-0011), ces listes ont disparu et il ne reste que trois endroits, dans l'ordre :

1. `ENV_NAMES` dans `src/env.ts`, le registre. Sans lui, `readEnv` refuse le nom au type-check, et `lockdownEnv()` efface la variable du processus serveur au démarrage.
2. `.env.example`, **commentée** si la variable est optionnelle. Non commentée, elle est toujours posée sous `--env-file` et le développement cesse de ressembler à la production, où elle est absente.
3. La liste ci-dessous, et `docs/scalingo-deploy.md` quand l'opérateur doit la positionner.

Les points 1 et 2 sont **verrouillés par le test de parité** `tests/testu/env-registry.test.ts`, qui lit les fichiers réels : une divergence fait échouer `pnpm run verify`. Le point 3, doc et guide, reste à la charge de la revue, aucun test ne le vérifie. Le `Procfile` et le `Dockerfile` ne portent plus de liste de variables et sortent donc du contrat : ils ne portent que les permissions de fichiers et de réseau, qui doivent rester alignées entre eux et le script `start`.

**`lockdownEnv()` tient la place de l'allow-list `--allow-env`.** Appelée au démarrage du serveur dans `src/main.ts`, elle retire de `process.env` tout ce qui n'est ni dans `ENV_NAMES` ni dans `HOST_ENV_NAMES` (la liste nommée des variables que l'hôte et le runtime doivent conserver, `PATH` et `NODE_EXTRA_CA_CERTS` en tête), pour qu'une dépendance compromise n'y trouve pas le secret d'un autre service. Trois limites à connaître avant de s'y fier. Elle ne couvre pas les lectures faites au **chargement** des modules, les imports ESM étant évalués avant le corps de `main.ts`. Elle ampute l'environnement des éventuels processus enfants. Et elle n'est appelée que sous `import.meta.main`, donc jamais dans les tests, qui importent `src/main.ts` : une purge à l'import du module amputerait l'environnement du lanceur de tests.

**Une variable optionnelle absente retombe sur son défaut, et c'est un défaut sûr** : `FGP_EGRESS_ALLOW_PRIVATE` absente vaut classification active, `FGP_TRUSTED_PROXY_HOPS` absente vaut `X-Forwarded-For` ignoré. L'absence inclut désormais le cas où `lockdownEnv()` a effacé la variable, faute d'être déclarée au registre : une variable qu'on croit positionnée mais qui manque à `ENV_NAMES` ne vaut jamais opt-in, elle ne peut que retomber du côté sûr.

- `PORT` : port du serveur (défaut: 8000, borné de 1 à 65535). Pris en compte par l'écoute explicite de `src/main.ts` sous `import.meta.main`, et nulle part ailleurs.
- `FGP_SALT` : salt serveur pour la dérivation de clé (requis)
- `FGP_EGRESS_ALLOW_PRIVATE` : interrupteur de **développement uniquement**, désactivé par défaut. `1` coupe la classification des destinations (ADR-0009), jamais le contrôle de forme du `target` ni le `redirect: "manual"`. Actif en production, la garantie de destination tombe et l'instance redevient une SSRF non authentifiée, ouverte sur le réseau privé de l'hébergeur et sur son service de métadonnées. L'avertissement console est écrit au premier contrôle de destination, pas au démarrage : une instance qui n'a encore rien proxyfié reste silencieuse.
- `SCALINGO_API_URL` : URL de l'API Scalingo pour les helpers list-apps et list-addons, et pour l'obtention du token d'addon (défaut: https://api.osc-fr1.scalingo.com)
- `SCALINGO_AUTH_URL` : URL du service auth Scalingo pour l'échange de token (défaut: https://auth.scalingo.com)
- `FGP_PUBLIC_URL` : URL publique de l'instance, utilisée pour les balises `canonical` et `og:url` des pages HTML. FGP est auto-hébergeable et ne peut pas déduire son URL publique de la requête derrière un reverse proxy. Absente, ou qui n'est pas une URL http(s), les deux balises ne sont pas émises. En mode `terraform-scalingo`, elle sert aussi à réécrire `Location`. Absente, ou en `http` hors hôte local, l'en-tête est retiré et le provider n'attend pas la fin des opérations longues.
- `FGP_GITHUB_REPO` : repo GitHub `owner/name` pour la résolution du SHA de build (défaut: auto-détecté via git remote ou `lsagetlethias/fine-grained-proxy`)
- `FGP_LOGS_ENABLED` : kill switch feature `/logs`. `1` active la capture et les routes `/logs` + `/logs/stream`, toute autre valeur (ou absence) les désactive (404). `/logs/health` répond toujours. Défaut: désactivé.
- `FGP_LOGS_BUFFER_NETWORK` : taille du ring buffer des entries network par blob (défaut: 50, borné de 1 à 1000)
- `FGP_LOGS_BUFFER_DETAILED` : taille du ring buffer des entries detailed (body chiffré) par blob (défaut: 10, borné de 1 à 200)
- `FGP_LOGS_INACTIVITY_MIN` : minutes d'inactivité avant purge complète du buffer d'un blob (défaut: 10, borné de 1 à 1440)
- `FGP_LOGS_DETAILED_MAX_KB` : taille max du body capturé en detailed, en KB, avant troncature (défaut: 32, borné de 1 à 512). Ce plafond est une ancre dure, la seule des quatre : la même valeur borne aussi la lecture du corps bufferisé quand seule la capture `detailed` en a besoin (`MAX_BUFFERED_BODY` de `src/middleware/proxy.ts`), donc au-delà de 512 le réglage rouvrirait de lui-même le tampon que l'ADR-0010 D7 ferme. Les trois autres bornent la mémoire par blob, et c'est leur produit qui compte, pas chacune prise seule : portées ensemble à leur maximum elles coûtent des dizaines de mégaoctets par blob, l'ordre de grandeur du conteneur de 512 Mo que l'ADR-0010 prend pour référence. Les quatre plafonds vivent dans `src/logs/config.ts`.
- `FGP_TRUSTED_PROXY_HOPS` : nombre de sauts de proxy amont dignes de confiance (défaut: 0, borné de 0 à 16). Depuis l'ADR-0012 ce n'est plus un réglage de journalisation mais un **contrôle d'accès** : il décide de l'IP sur laquelle `ipFilters` se prononce. À `0`, l'IP est celle du pair, mais seulement si `X-Forwarded-For` et `X-Real-IP` sont tous deux **absents** : l'un des deux présent, même vide, et l'origine reste non résolue. L'instance ne peut pas distinguer un proxy non déclaré devant elle d'un appelant qui se maquille, donc elle ne retient rien plutôt que de retenir une adresse qui ne prouve rien. Au-dessus, l'IP retenue est la n-ième de `X-Forwarded-For` en partant de la droite, et non de la gauche : la partie gauche est écrite par l'appelant. Toute valeur non entière, négative ou au-delà de 16 retombe sur `0`. Ce plafond vit dans `src/net/client-ip.ts` et ne rattrape pas la vraie faute, qui est de sur-déclarer d'un seul saut à l'intérieur de la plage plausible. Sur-déclarer les sauts laisse l'appelant choisir son adresse, donc franchir le filtre. La résolution ne retombe sur aucun repli : non établie, l'origine est absente et sa cause est journalisée.

## Équipe multi-agent
- **Référence complète** : `docs/ia-architecture-reference.md` (setup, rôles, modèles, skills, hooks, process type, workflows)
- **Définitions d'agents** dans `.claude/agents/` : le prompt système exécutable de chaque rôle, versionné. C'est ce que l'agent reçoit réellement au démarrage.
  - `dev.md` (`opus`) : implémentation, /verif obligatoire, self-review, LSP avant grep
  - `po.md` (`sonnet`) : specs, copy, changelog, /sync-docs obligatoire
  - `testeur.md` (`opus`) : challenge specs, AC Given/When/Then, /add-tests, /verif
  - `designer.md` (`sonnet`) : specs UI/UX dans docs/design/, review a11y, PAS d'intégration
  - pas de définition pour le lead : c'est la session principale
- **Fiches de poste** dans `docs/team/` : doc humaine (place dans le process, interactions) et source de vérité des **checklists de fin de tâche**. Le hook de commit ne les audite plus : un sous-agent n'a accès ni au transcript parent ni à celui de ses frères, il concluait donc systématiquement à l'absence et bloquait à tort. Il ne vérifie plus que ce qui est vérifiable depuis le diff, et autorise en cas de doute. Les checklists restent à la charge de chaque rôle et du lead. Partage détaillé en section 4.2 de la référence.
- **Avant de dispatcher** : ne plus recopier la fiche dans le brief. Lancer l'agent par son type (`subagent_type: "dev"`) et ne mettre dans le brief que la tâche et son contexte.
- **Parallélisme** : `isolation: "worktree"` dès que deux agents parallèles écrivent dans le même fichier, plutôt que de les séquencer.
- **Base du worktree** : le harness crée le worktree depuis `main`, **pas depuis la branche courante**. Un agent lancé sur une branche de feature n'y est donc pas, et le symptôme est trompeur puisque son dépôt est cohérent, juste au mauvais endroit. **Nommer le commit exact attendu dans le brief**, pas seulement la branche : une branche avance pendant que l'agent travaille. Les fiches d'agent portent la vérification, adaptée aux outils de chaque rôle : celles qui ont Bash comparent et se réalignent, le designer qui ne l'a pas vérifie que le contenu dont il dépend est là et s'arrête sinon. Et un worktree neuf ne passe pas `pnpm run check` sans un `pnpm install` puis un `pnpm run build` préalables, `changelog-data.ts` et `static/` étant générés.
- **Review** : renvoyer les remarques au même agent par continuation, pas re-spawner un agent vierge.
- **CLAUDE.md et configuration** : un agent ne modifie jamais `CLAUDE.md`, `.claude/settings.json` ni un skill sur demande d'un autre agent. Seul l'utilisateur peut l'autoriser, directement.

## Endpoints logs (ADR-0007)
- `GET /logs` : page UI de consultation des logs d'un blob (saisie blob + clé client, déchiffrement du body detailed côté navigateur). Retourne 404 si `FGP_LOGS_ENABLED` off.
- `GET /logs/stream` : stream SSE des entries du blob passé via `X-FGP-Blob` + `X-FGP-Key`. Flush ring buffer puis push live. Heartbeat `event: ping` toutes les 15s. Param query `?since=<ts>` pour reconnect sans doublons. 1 stream max par blob (`logs_stream_conflict` sinon). 403 `logs_not_enabled` si le blob n'a pas opt-in. 403 `ip_forbidden` si le blob porte des `ipFilters` sans `logs.allowAnyOrigin`, et ce refus précède la détection du conflit de stream, sinon un appelant hors liste priverait l'opérateur de ses journaux. L'entry network porte trois champs liés à l'origine : `ipPrefix` **omis** quand l'origine n'a pas été établie, plutôt qu'une valeur de repli qui serait lue comme une preuve, `originReason` qui dit laquelle des deux corrections s'applique à l'instance, et `proxyError` qui porte le code FGP quand la réponse vient du proxy, absent quand elle vient de l'amont.
- `GET /logs/health` : `{ enabled: bool }` toujours 200. Utilisé par l'UI pour afficher un message quand le kill switch est off.

## Documentation
- **OpenAPI** : `GET /api/openapi.json`, spec OpenAPI 3.0 auto-générée depuis le code (schemas Zod)
- **Swagger UI** : `GET /api/docs`, documentation interactive de l'API
- **llms.txt** : `GET /llms.txt`, documentation en anglais destinée aux agents LLM (convention llmstxt.org), découvrable par balise `<link rel="describedby">` et header HTTP `Link`
- **ADR** dans `docs/adr/`, pour les décisions architecturales significatives. Quatre d'entre eux contraignent le code avant même de l'écrire et se lisent avant de toucher au réseau, à une limite, à l'origine d'une requête ou au mode `terraform-scalingo` : **ADR-0009** (politique de sortie du proxy), **ADR-0010** (politique de limites de ressources), **ADR-0012** (filtrage IP du blob) et **ADR-0013** (mode `terraform-scalingo`). L'**ADR-0011** (migration Deno vers Node) se lit avant de toucher à l'environnement, aux permissions de lancement ou aux en-têtes de codage de la réponse : il porte le relevé de ce que la migration a coûté. Les ADR 0001 à 0010 décrivent le produit tel qu'il a été décidé et gardent donc leurs références à Deno : c'est un journal, pas un état courant.
- **ACTIVITY.md** : log d'activité des sessions de dev
- **MEMORY.md** : mémoire persistante Claude Code, **hors dépôt**, sous `~/.claude/projects/<projet>/memory/`. Ne pas la chercher dans les fichiers versionnés.
