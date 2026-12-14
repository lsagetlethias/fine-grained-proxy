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
votre filtrage IP donne foi. Un saut de moins echoue du cote ferme, l'origine reste seulement
non etablie et aucun blob filtre ne passe.

## Verifier depuis l'exterieur

La page de configuration affiche l'adresse que le serveur retient pour le visiteur, rendue cote
serveur. C'est le point de controle, et il ne demande ni blob ni logs actives.

Relevez d'abord votre adresse publique par une voie independante de l'instance :

```bash
dig +short myip.opendns.com @resolver1.opendns.com
```

Demandez ensuite la page et lisez l'adresse vue :

```bash
curl -s https://votre-instance/ | grep -o 'id="ip-seen-value"[^>]*>[^<]*'
```

Les deux doivent coincider. Rejouez alors l'appel avec un `X-Forwarded-For` forge, d'une puis de
plusieurs entrees :

```bash
curl -s -H 'X-Forwarded-For: 11.11.11.11, 22.22.22.22' https://votre-instance/ | grep -o 'id="ip-seen-value"[^>]*>[^<]*'
```

L'adresse vue ne doit pas bouger. Si elle affiche une adresse que vous venez d'ecrire, la valeur
est trop haute et tout `ipFilters` de vos blobs est contournable. Si elle affiche
`Non déterminée`, la valeur est trop haute egalement, ou le reverse proxy devant l'instance
n'ecrit pas `X-Forwarded-For`.

## Appliquer le changement

La variable est lue a chaque requete, mais elle n'atteint le processus qu'a la recreation du
conteneur : recharger le reverse proxy ne suffit pas. Sur une plateforme qui deploie sans
coupure, l'ancien conteneur et le nouveau servent cote a cote quelques secondes, et une
verification lancee dans cette fenetre peut repondre l'ancien comportement. Attendez la fin du
deploiement avant de conclure.
