# ADR 0013 : Mode d'auth `terraform-scalingo`

- **Date** : 2026-12-23
- **Statut** : Accepted

## Contexte

Le provider Terraform Scalingo (vérifié sur la 2.8.1) n'accepte que trois réglages utiles : `api_token`, `api_url` et `auth_api_url`. Il ne sait pas envoyer `X-FGP-Key`. Il échange son token contre un JWT par `POST /v1/tokens/exchange`, puis envoie ce JWT en Bearer sur chaque requête.

Trois faits contraignent la solution :

- Il n'y a qu'un `api_token`, donc un seul blob pour l'API principale et l'API d'authentification.
- Après la création, le provider désigne une app par son ID. Les scopes sont écrits par des humains, avec le nom de l'app.
- Le provider lit `exp` dans le JWT sans vérifier la signature, dont le base64url doit rester valide.

Configuration côté client :

```hcl
provider "scalingo" {
  api_token    = "<clé FGP>"
  api_url      = "https://<fgp>/<blob>"
  auth_api_url = "https://<fgp>/<blob>"
  region       = ""
}
```

Traduire un ID en nom demande un appel à Scalingo avant le contrôle des scopes. Le flow refusait jusqu'ici tout appel réseau avant ce contrôle (ADR-0009). C'est le point principal à trancher.

## Décision

Un mode d'auth en chaîne, `terraform-scalingo`. Il ne prend aucun plancher de version de blob : une instance qui ne le connaît pas refuse déjà le blob en 400 `invalid_auth_mode`.

### D1 : l'échange de token est répondu par FGP

`POST /v1/tokens/exchange` n'est jamais relayé. FGP lit la clé dans le Basic (`:<clé>`), déchiffre le blob, contrôle le mode, l'expiration et l'IP, puis rend `{"token": "<jwt>"}` avec `Cache-Control: no-store`. Le Basic n'est lu que sur cette route.

Toute autre écriture de ce chemin (`.json`, slash final, casse, encodage, autre méthode) est refusée en 403 `scope_denied`. Relayée, elle pourrait rendre un vrai token Scalingo à l'appelant, même avec un scope large.

### D2 : le JWT transporte la clé, il ne prouve rien

Le JWT porte `exp` et `fgp_key`, signé en HS256. FGP ne vérifie ni la signature ni `exp` à la réception. L'autorité reste le déchiffrement AEAD du blob, son TTL et ses filtres, contrôlés à chaque requête. `exp` vaut une heure, plafonnée par l'expiration du blob.

La clé est lisible dans le JWT. Il est donc aussi sensible que `X-FGP-Key` et n'apparaît dans aucun journal.

### D3 : le Bearer n'est lu qu'en dernier recours

`X-FGP-Key` reste prioritaire. Sans cet en-tête, la clé est cherchée dans le claim `fgp_key` du Bearer. Un Bearer sans ce claim donne `missing_key`, comme avant. Si le blob déchiffré porte un autre mode, la requête est refusée en 401 `missing_key`.

### D4 : routage par chemin

Le premier segment après `/v1/` choisit l'amont. `regions`, `scm_integrations`, `keys`, `users`, `tokens` et `organizations` vont vers l'API d'authentification. Le reste va vers la target du blob.

Dans ce mode, un chemin dont la forme brute diffère de la forme canonique est refusé en 403 `scope_denied`. Le routage et la résolution d'app lisent ainsi exactement ce que l'amont lira. Le client Go du provider n'encode aucun chemin, il n'est donc pas concerné.

### D5 : la target doit être un hôte Scalingo

Le token Scalingo réel est échangé puis envoyé avant que les scopes aient parlé. La target doit donc être un hôte Scalingo en `https`, ou l'URL déclarée par l'opérateur dans `SCALINGO_API_URL`. Le `http` n'est admis que pour une URL opérateur hors `scalingo.com`, un mock par exemple. Sinon : 400 à la génération, 403 `target_forbidden` au proxy.

Une target avec un chemin de base est refusée de la même façon. Il décalerait tous les contrôles de chemin : avec `https://auth.scalingo.com/v1`, l'échange de token s'atteindrait par `/tokens/exchange`.

### D6 : un appel amont borné précède les scopes

Pour `/v1/apps/{x}` et ses sous-chemins, FGP appelle `GET /v1/apps/{x}` sur la target et vérifie les scopes sur `/v1/apps/{nom}/...`. La requête émise garde le chemin d'origine.

La résolution est systématique, que `{x}` soit un nom ou un ID. Deviner l'un ou l'autre d'après la forme serait contournable par une app nommée comme un ID.

Cet appel est accepté avant les scopes parce qu'il est borné :

- **Appelant** : il a déjà présenté une clé qui déchiffre le blob, dans le TTL et depuis une IP admise.
- **Forme** : un seul `GET`, vers une seule route, sur une target contrainte par D5. `{x}` et le nom rendu suivent `^[A-Za-z0-9_-]{1,64}$`.
- **Information** : une app introuvable, interdite ou hors scope donne le même 403 `scope_denied`. Le nom résolu n'est jamais rendu.
- **Coût** : cache de 30 secondes et 1000 entrées, requêtes simultanées mutualisées. Une app introuvable ou interdite est gardée aussi, sinon le nombre d'appels amont et la latence la distingueraient d'une app hors scope.
- **Durée et taille** : 10 secondes au plus pour toute la recherche, échange de token, résolution DNS, second essai et attente d'une recherche refaite compris. Réponse lue dans la limite de 128 Ko.

Les autres échecs de résolution donnent 502 `app_resolution_failed`.

Le cache des noms est vidé en entier après toute création, modification ou suppression d'app passée par la même instance, renommage compris, même sans réponse de l'amont. Une recherche en cours à ce moment est refaite, et les requêtes qui l'attendaient reçoivent le nouveau résultat. Un changement fait ailleurs est vu au plus tard 30 secondes après.

Si Scalingo répond 401 à la recherche, le bearer en cache est retiré et la recherche rejouée une fois. Un 401 sur la requête relayée retire aussi le bearer, sans rejouer la requête.

Les scopes s'écrivent avec le nom, jamais avec l'ID.

### D7 : `Location` ne doit pas faire sortir la clé

Scalingo rend une `Location` absolue sur les opérations longues. Le provider la suit en envoyant son Bearer, donc la clé FGP partirait chez Scalingo en clair.

Si `FGP_PUBLIC_URL` est définie et que l'URL vise l'amont utilisé, elle est réécrite vers `<FGP_PUBLIC_URL>/<blob>/...`. Sinon l'en-tête est retiré, et le provider n'attend pas la fin de l'opération. Le schéma public n'est pas deviné depuis la requête : une erreur enverrait la clé en `http`. Pour la même raison, une `FGP_PUBLIC_URL` en `http` vaut absence dans ce mode, sauf sur un hôte local. Sa query et son fragment sont ignorés.

C'est une dérogation à la transparence de l'ADR-0006, limitée à ce mode.

## Options envisagées

### Option A : résoudre l'app avant les scopes (retenue)

- **Avantages** : provider non modifié, scopes lisibles avec le nom de l'app, app hors scope refusée même par son ID.
- **Inconvénients** : un appel amont et un échange de token avant le contrôle des scopes, une latence en plus sur un cache froid.

### Option B : mettre les ID dans les scopes

- **Avantages** : aucun appel amont, ordre des contrôles inchangé.
- **Inconvénients** : l'ID n'existe pas avant le premier `apply`. Il faudrait régénérer le blob après chaque création.

### Option C : vérifier les scopes sur la réponse amont

- **Avantages** : aucun appel en plus pour une lecture.
- **Inconvénients** : une écriture serait déjà appliquée au moment du refus. Écartée.

### Option D : contrôler d'abord la méthode et le motif, sans l'app

- **Avantages** : moins d'appels pour un appelant hors scope.
- **Inconvénients** : une seconde lecture des scopes à côté de `checkRequestAccess`, que le projet interdit. Écartée.

## Conséquences

- L'ADR-0009 garde sa règle générale. Ce mode en est la seule exception.
- Une clé valide sur un blob de ce mode permet de provoquer des `GET /v1/apps/{x}` amont hors scope, sans en voir le résultat.
- `POST:/v1/apps` autorise la création de n'importe quelle app. Pour limiter le nom, ajouter un body filter sur `app.name`.
- Un renommage vers un nom hors scope rend l'app inaccessible ensuite.
- `GET:/v1/apps` liste toutes les apps du compte.
- Le blob est dans l'URL. Certains hébergeurs limitent un segment à 255 caractères.
- L'API database est hors périmètre.

## Liens

- [ADR-0006](0006-proxy-transparent-erreurs-upstream.md), [ADR-0009](0009-politique-de-sortie-du-proxy.md), [ADR-0010](0010-politique-limites-ressources.md), [ADR-0012](0012-filtrage-ip-du-blob.md)
