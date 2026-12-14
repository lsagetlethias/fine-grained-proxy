# FGP derriere un reverse proxy

L'image Docker se deploie telle quelle sur toute plateforme qui accepte une image. Une seule
variable depend alors de votre infrastructure et d'aucune autre source : `FGP_TRUSTED_PROXY_HOPS`.
Cette page dit comment la compter et comment verifier qu'elle est juste. Sur Scalingo la reponse
est connue d'avance, c'est `1`, et le [guide Scalingo](scalingo-deploy.md) porte le raisonnement
complet sur ce qu'une valeur fausse coute.

## Compter les sauts

Comptez les proxys qui ecrivent `X-Forwarded-For` entre l'appelant et le conteneur, pas les
machines traversees.

| Chaine devant le conteneur | Valeur |
|----------------------------|--------|
| Aucune, le conteneur est expose directement | `0` |
| Un reverse proxy expose sur internet : nginx, Caddy, Traefik, y compris celui que posent Coolify, Dokku ou CapRover | `1` |
| Un CDN ou un WAF devant ce reverse proxy | `2` |

Ne declarez jamais plus de sauts qu'il n'y en a. L'adresse retenue est la n-ieme de
`X-Forwarded-For` en partant de la droite : un saut de trop fait tomber l'index dans la partie
gauche de l'en-tete, celle que l'appelant ecrit, donc l'appelant choisit l'adresse a laquelle
votre filtrage IP donne foi.

Un saut de moins n'est pas sur pour autant. L'index designe alors un intermediaire de votre
propre chaine, la meme adresse pour tous les appelants : derriere un CDN puis un reverse proxy
declares comme un seul saut, l'instance retient l'adresse du CDN. Un `ipFilters` ecrit sur
l'adresse d'un appelant legitime refuse donc tout le monde, et un `ipFilters` qui contiendrait
cette adresse d'intermediaire les autorise tous. L'origine n'est laissee non etablie que dans
deux cas : un `X-Forwarded-For` plus court que le nombre de sauts declares, et un en-tete de
provenance recu alors que la valeur est `0`.

## Fermer l'acces direct au conteneur

Toute valeur superieure a `0` suppose que le conteneur n'est joignable que par les proxys que
vous comptez. Si son port reste accessible autrement, un appelant qui s'y adresse en direct ecrit
lui-meme le seul `X-Forwarded-For` de la requete, donc choisit l'adresse que l'instance retient,
et franchit n'importe quel `ipFilters`. Fermez ce port a tout ce qui n'est pas le reverse proxy,
et verifiez chaque chemin qui mene au conteneur : publication de port sur l'hote, adresse du
reseau interne, tunnel. La verification ci-dessous passe par le proxy et ne dit rien de ces
chemins, il faut les examiner un par un.

## Verifier depuis l'exterieur

La page de configuration affiche l'adresse que le serveur retient pour le visiteur, rendue cote
serveur. C'est le point de controle, et il ne demande ni blob ni logs actives.

Relevez d'abord votre adresse publique par une voie independante de l'instance :

```bash
dig +short myip.opendns.com @resolver1.opendns.com
```

Les deux mesures doivent porter sur la meme famille d'adresses. Sur un client a double pile,
`curl` peut sortir en IPv6 la ou `dig` vient de demander une IPv4, et les deux adresses different
alors sans que rien ne soit mal configure. Le `-4` ci-dessous force les appels du meme cote que
`dig`.

Demandez ensuite la page et lisez l'adresse vue :

```bash
curl -4 -s https://votre-instance/ | grep -o 'id="ip-seen-value"[^>]*>[^<]*'
```

Les deux doivent coincider. Rejouez alors l'appel avec un `X-Forwarded-For` forge, d'une puis de
plusieurs entrees :

```bash
curl -4 -s -H 'X-Forwarded-For: 11.11.11.11, 22.22.22.22' https://votre-instance/ | grep -o 'id="ip-seen-value"[^>]*>[^<]*'
```

L'adresse vue ne doit pas bouger. Si elle affiche une adresse que vous venez d'ecrire, la valeur
est trop haute et tout `ipFilters` de vos blobs est contournable.

`Non déterminée` se lit selon la valeur posee. A `0` sur une instance exposee directement, c'est
la reponse attendue du dernier appel : l'instance refuse une provenance qu'elle ne peut pas
authentifier, et l'appel sans en-tete, lui, doit bien afficher votre adresse. Au-dessus de `0`,
c'est un defaut : soit la valeur depasse le nombre de proxys reels, soit le reverse proxy devant
l'instance n'ecrit pas `X-Forwarded-For`. Et si le premier appel repond deja `Non déterminée`
alors que la valeur est `0`, c'est qu'un proxy non declare est devant l'instance.

## Appliquer le changement

La variable est lue a chaque requete, mais elle n'atteint le processus qu'a la recreation du
conteneur : recharger le reverse proxy ne suffit pas. Sur une plateforme qui deploie sans
coupure, l'ancien conteneur et le nouveau servent cote a cote quelques secondes, et une
verification lancee dans cette fenetre peut repondre l'ancien comportement. Attendez la fin du
deploiement avant de conclure.
