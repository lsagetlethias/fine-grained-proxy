# ADR 0012 : Filtrage IP du blob

- **Date** : 2026-12-08
- **Statut** : Accepted

## Contexte

Un blob FGP contraint aujourd'hui quatre axes : la méthode, le chemin, le contenu du corps et, depuis la v5, les paramètres de query. Les quatre portent sur **ce que l'appelant demande**. Aucun ne porte sur **d'où il appelle**.

Le cas d'usage qui manque est toujours le même. Un blob est posé dans les secrets d'un CI, il voyage dans des logs de build, il traîne dans un historique de shell, il est copié dans un ticket. Son porteur peut l'utiliser depuis n'importe où jusqu'à son expiration. Un opérateur qui sait que ses appels légitimes sortent d'une plage connue, les runners d'une forge ou la sortie NAT d'un bureau, veut pouvoir le dire au blob.

L'**ADR-0009 §5** a déjà tranché la question de l'IP, mais pour un seul usage et avec un seul enjeu. Les en-têtes de provenance sont strippés à la sortie, et l'IP de l'appelant n'est reconstruite que pour le journal de la feature `/logs`, sous `FGP_TRUSTED_PROXY_HOPS`. L'arbitrage de l'époque est explicite : le défaut `0` dégrade la précision du journal derrière un routeur non déclaré, et c'est acceptable parce qu'une IP fausse dans un journal est pire qu'une IP absente, et parce que le champ est de toute façon tronqué en /24 ou /48.

Brancher un contrôle d'accès sur cette même résolution change l'enjeu sans changer le mécanisme. C'est le sujet de cet ADR.

## Décision

### D1. `ipFilters` à la racine du blob, pas sur un `ScopeEntry`

Le champ est `ipFilters?: string[]` sur `BlobConfig`. Absent ou vide, il ne contraint rien, et tous les blobs antérieurs restent valides.

La granularité par scope a été écartée. Le besoin réel se formule « ce token ne vaut que depuis mes runners », jamais « ce chemin depuis ce /24 ». Porté par un `ScopeEntry`, le filtre aurait hérité de la sémantique de matching des scopes, où un scope qui échoue laisse les autres tenter leur chance : une origine refusée par un scope mais acceptée par un autre produirait un verdict que personne ne peut lire dans sa propre configuration. À la racine, le filtre est une condition d'usage du blob entier, et son verdict est binaire.

### D2. Allowlist de préfixes CIDR, et rien d'autre

Préfixes CIDR v4 et v6 uniquement. Trois formes sont refusées, chacune pour une raison propre.

**Pas de nom d'hôte.** Il faudrait le résoudre, donc mettre une requête DNS dans le chemin critique de chaque appel, et un intervalle entre la résolution et la décision dans un contrôle d'accès. L'ADR-0009 assume déjà un rebinding DNS ouvert sur la destination, où la défense réelle est au niveau réseau. L'ouvrir une seconde fois sur l'identité de l'appelant serait gratuit.

**Pas de regex.** Une adresse IP a plusieurs écritures pour une même valeur, et un motif textuel en couvre une seule. Le dialecte restreint de l'ADR-0010 ne change rien à ce défaut, qui n'est pas un problème de ReDoS mais de modèle.

**Pas de denylist.** Un token fine-grained accorde, il n'interdit pas. Une liste de refus laisse tout le reste de l'Internet autorisé, ce qui est l'inverse de la promesse du champ.

Les adresses IPv4 mappées en IPv6, de forme `::ffff:a.b.c.d`, sont normalisées vers leur forme v4 avant comparaison. Le même pair se présente sous l'une ou l'autre selon la pile d'écoute, et un filtre qui comparerait des chaînes refuserait la moitié des cas sans raison lisible.

### D3. Nouvel axe, donc plancher `v6`

La version du blob n'est pas une échelle, c'est un plancher par axe dont on retient le maximum. Les `ipFilters` posent un plancher `6`, et la symétrie déjà en place s'applique : un blob qui porte des `ipFilters` en déclarant un `v` inférieur à `6` est refusé comme malformé. L'accepter reviendrait à ignorer la contrainte en silence, exactement le fail-open que le bump de version ferme.

### D4. La confiance dans l'IP source se décide sur la configuration, pas sur la bonne foi de l'appelant

C'est la clause centrale. Trois cas, dans cet ordre.

1. **`FGP_TRUSTED_PROXY_HOPS > 0`** : l'IP retenue est la n-ième de `X-Forwarded-For` en partant de la droite. `X-Real-IP` n'est jamais consulté, et un `X-Forwarded-For` absent ou plus court que le nombre de sauts déclarés donne un refus, pas un repli. L'ADR-0009 §5 décrivait pour les journaux un repli vers `X-Real-IP` puis vers l'adresse du pair : acceptable pour un journal, intenable pour un contrôle d'accès, puisque `X-Real-IP` est écrit par l'appelant tant qu'un proxy ne le réécrit pas, et que l'adresse du pair derrière un routeur est celle du routeur.
2. **`FGP_TRUSTED_PROXY_HOPS = 0`, et ni `X-Forwarded-For` ni `X-Real-IP` sur la requête** : l'adresse du pair fait foi. C'est FGP auto-hébergé en direct, le cas le plus simple de la feature, et il doit le rester.
3. **`FGP_TRUSTED_PROXY_HOPS = 0`, mais un de ces deux en-têtes présent** : la requête est refusée. Soit un proxy non déclaré se trouve devant l'instance et l'adresse du pair est la sienne, soit l'appelant tente de se maquiller. L'instance ne sait pas laquelle des deux, donc elle ne sait pas qui appelle.

Le cas 3 a un prix, assumé. Sur une instance mal configurée, n'importe qui peut coller un `X-Forwarded-For` arbitraire et faire refuser un blob légitime. C'est un déni de service qu'un appelant s'infligerait à lui-même, et il pousse l'opérateur à déclarer ses sauts. L'alternative était de retomber sur l'adresse du pair en ignorant l'en-tête, et derrière le routeur d'un hébergeur cette adresse est la même pour tout le monde : l'opérateur y mettrait l'IP du routeur dans sa liste et ouvrirait son blob à l'Internet entier en croyant l'avoir fermé. Un refus lisible vaut mieux qu'une autorisation qui se croit restrictive.

### D5. `FGP_TRUSTED_PROXY_HOPS` cesse d'être un réglage de journalisation

La variable ne change pas de forme, elle change de portée. Mal positionnée, elle ne dégrade plus la précision d'un journal, elle refuse des requêtes. Sa documentation doit le dire, et sa valeur devient une étape de déploiement pour toute instance qui veut filtrer par IP, au même titre que `FGP_SALT`.

Le défaut reste `0`. Une variable optionnelle absente retombe sur son défaut sûr, et le défaut sûr d'un contrôle d'accès est de ne faire confiance à aucun en-tête.

### D6. Le filtre compare l'IP complète, la troncature reste aux logs

`truncateIp` ramène l'adresse à un /24 ou un /48 pour le journal, parce qu'un journal n'a pas besoin de l'adresse exacte. Le filtre, lui, compare l'adresse telle qu'elle a été résolue. Réutiliser la troncature par mimétisme imposerait au filtre une granularité de /24 que l'opérateur n'a pas demandée, et rendrait inexprimable l'autorisation d'une adresse unique.

Les deux usages partagent la résolution de l'IP et la normalisation IPv6, pas la troncature. Et c'est la résolution durcie de D4 qui est partagée, pas celle que l'ADR-0009 avait décrite : les journaux héritent du durcissement et perdent l'adresse là où ils affichaient jusqu'ici un repli. C'est un changement de comportement sur une feature déjà livrée, et il va dans le sens de la doctrine que l'ADR-0009 avait lui-même posée, une IP absente valant mieux qu'une IP fausse qui sera lue comme une preuve. Deux résolutions divergentes auraient produit un filtre et un journal désignant deux adresses différentes pour une même requête, donc un refus impossible à diagnostiquer.

### D7. Placement dans le flux et contrat d'erreur

Le contrôle se place après la vérification du TTL, avant la validation du mode d'auth et avant la lecture bornée du corps. Un appelant hors liste ne doit pas faire bufferiser un corps de 512 Ko.

Il reste **avant** la vérification des scopes, à l'inverse de la classification de destination et de l'obtention des credentials, qui sont après. La raison est que ces deux dernières déclenchent une résolution DNS et un appel réseau, et qu'un appelant hors scope ne doit rien en apprendre. Le filtre IP ne déclenche rien du tout, et refuser l'origine avant d'évaluer la demande évite d'apprendre à une origine non autorisée quels scopes porte le blob qu'elle détient.

L'erreur est un `403` de code `ip_forbidden`, avec `X-FGP-Source: proxy` et la shape `{error, message}`. Le message renvoie l'IP telle que le proxy l'a vue, et pas le contenu de la liste. L'appelant derrière un NAT ne connaît pas l'adresse que le proxy observe, et sans elle il ne peut pas diagnostiquer un refus légitime.

**Taire la liste dans le message n'est pas une protection, et cet ADR ne le prétend pas.** Pour recevoir ce refus il faut avoir déchiffré le blob, donc détenir la clé, donc pouvoir lire la liste par `POST /api/decode`, que rien ne redacte. Le motif est l'exposition, pas le secret : une réponse d'erreur part dans les journaux de build et les traces de l'appelant, souvent chez des tiers, là où `/api/decode` est un acte délibéré de qui détient déjà la clé. On réduit la surface d'une donnée qui n'est pas un secret, on n'en garde pas un.

L'adresse du pair n'est jointe au message **que si elle est publique**. Derrière le routeur d'un hébergeur elle est privée, et la livrer apprendrait à un appelant anonyme l'adressage interne de l'infrastructure, précisément dans le cas que la feature cible. `classifyLiteralHost` de `src/net/egress.ts` tranche cette question sans DNS.

La route proxy n'est pas documentée dans l'OpenAPI, donc son code d'erreur vit dans `docs/specs.md` et dans `/llms.txt`. `/logs/stream` **déclare** une route OpenAPI dont le `StreamErrorSchema` est une énumération fermée, et l'extension du contrôle au stream décidée en D10 crée l'obligation d'y ajouter `ip_forbidden` : sans cela la route rendrait un corps que son propre schéma déclare invalide, et rien ne le signalerait.

Cette déclaration n'est pourtant lue par aucun consommateur. `registerPath` alimente le registre de `logsRoutes`, alors que la spec servie est celle de `uiRoutes`, le seul registre que `doc()` publie : aucune route `/logs*` ne figure dans `/api/openapi.json`. L'obligation ci-dessus tient quand même, puisqu'elle porte sur la justesse du schéma et non sur sa diffusion. Le défaut est antérieur à cet axe, et le corriger publierait aussi `/logs/health`, donc élargirait le contrat public : cela se décide pour soi-même et pas ici.

### D8. Plafond à 16 préfixes, vérifié en double

Seize préfixes au maximum par blob, refusés à la génération pour un message actionnable et au déchiffrement pour refuser un blob forgé. Le salt étant public, seul le second protège. Le coût de comparaison de seize préfixes est de plusieurs ordres de grandeur sous la dérivation PBKDF2 obligatoire, et respecte donc le critère de calibrage de l'ADR-0010.

### D9. L'interface affiche l'IP que le serveur voit

Sans cela la feature est inutilisable : derrière un NAT, un opérateur ne connaît pas l'adresse sous laquelle il se présente, et remplirait sa liste au hasard. La page de configuration affiche l'adresse résolue pour le visiteur courant, et dit explicitement quand l'instance ne peut pas la résoudre de façon digne de confiance.

### D10. Le contrôle couvre `/logs/stream`, avec une dispense nommée par ce qu'elle ouvre

Le blob a deux consommateurs, la route proxy et le stream de journaux. Un filtre qui n'en couvre qu'un n'est pas un filtre, c'est une porte dérobée documentée : un porteur du blob et de la clé situé hors de la liste lirait les journaux, corps `detailed` compris, puisque c'est précisément cette clé qui les déchiffre. Le contrôle s'applique donc aussi à `/logs/stream`, et le refus y passe par `jsonStreamError`.

Son placement dans cette route porte une propriété et n'est pas libre : après le déchiffrement et le contrôle de `logs.enabled`, mais **avant** la détection du conflit de stream et avant le flush du ring buffer. Un seul stream est autorisé par blob. Un contrôle placé après cette détection laisserait un appelant hors liste occuper l'emplacement unique et priver de ses journaux l'opérateur légitime, sans avoir jamais été autorisé à les lire.

Une dispense existe, parce que le besoin est réel : un opérateur restreint son token à ses runners et veut lire ses journaux depuis son poste, qui n'est pas dans la liste. Elle est portée par `allowAnyOrigin?: boolean` dans l'objet `logs`.

**Le nom porte la décision.** Un champ appelé `ipFiltered` aurait eu `true` pour valeur sûre, et un générateur qui l'omet aurait ouvert le stream en silence. Nommé par ce qu'il ouvre, son absence retombe du côté fermé. C'est la règle que `FGP_EGRESS_ALLOW_PRIVATE` applique déjà aux destinations.

À `true`, la dispense ne saute pas seulement la comparaison, elle saute la résolution de l'origine entière, le refus de D4 cas 3 compris. Refuser une consultation déclarée ouverte à toute origine au motif qu'on ignore de quelle origine elle vient n'aurait aucun sens. L'authentification du stream est inchangée, le blob et la clé restent exigés : la dispense ne retire que l'axe de l'origine, elle n'ouvre pas les journaux à un inconnu.

Pas de plancher de version propre pour ce champ. L'objet `logs` est décorrélé de la version du blob depuis l'ADR-0007, et le drapeau n'a aucun effet sans `ipFilters`, qui porte déjà le plancher `v6`. Le générateur ne l'émet pas quand la liste est vide, même doctrine que la suppression du `token` orphelin : un champ sans effet n'a pas à voyager dans un blob dont la taille est plafonnée.

### D11. Le refus est journalisé, et l'entrée porte la cause

Le refus d'origine est **journalisé** quand la feature logs est active sur le blob. Placé après le TTL, il tomberait sinon avant le calcul d'activation des journaux et serait le seul refus du produit invisible à l'opérateur, alors que c'est celui qu'il a le plus besoin de voir : une requête refusée pour origine est le signal qu'un blob circule hors de son périmètre. Le calcul d'activation remonte donc avant le contrôle d'origine sur la route proxy. Cette garantie porte sur la route proxy, et sur elle seule : le refus d'origine de `/logs/stream` sort directement de la route sans produire d'entrée, la capture vivant dans le middleware proxy dont `/logs/*` est exclu par le carve-out qui laisse la feature consommer elle-même `X-FGP-Blob`. Une tentative d'accès aux journaux par une origine non autorisée est donc perdue pour l'opérateur. Le refus porte sur l'accès au journal et non sur une requête proxyfiée, ce qui en limite la portée, mais la capturer demanderait de sortir la capture du middleware et cet axe ne le fait pas.

Journaliser ce refus n'a de valeur que si l'entrée le distingue d'un refus de l'API cible. Une entrée qui ne porte que son statut est ambiguë : un `403` produit par le filtre et un `403` renvoyé par l'amont y sont identiques, et un libellé posé sur le seul statut accuserait l'appelant d'un refus qui ne vient pas de lui. C'est la distinction que la réponse HTTP porte depuis l'ADR-0006 avec `X-FGP-Source`, et que l'entrée de journal n'a jamais portée. Elle reçoit donc le code d'erreur FGP, et seulement quand la réponse vient du proxy. Le défaut préexiste à cet axe, qui le rend simplement visible en faisant du journal le lieu où ce refus se lit.

L'entrée porte la **cause** de l'absence d'origine, et pas seulement son absence. Les deux causes de D4 appellent des corrections opposées : un en-tête de provenance reçu sur une instance à zéro saut déclaré se corrige en déclarant les sauts, une liste `X-Forwarded-For` plus courte que les sauts déclarés se corrige en les baissant. Une interface qui les confondrait prescrirait à un opérateur qui a sur-déclaré d'augmenter encore, et l'outil censé diagnostiquer deviendrait la source de l'erreur.

Les deux causes ne peuvent pas coexister dans un même tampon : la variable est fixée pour la vie du processus et le tampon est local à ce processus, un `Map` de module. Les voir ensemble suppose un client qui a cumulé les entrées de deux instances configurées différemment, après une reconnexion que la répartition de charge a servie ailleurs. L'interface tranche alors par la cause de l'entrée la plus récente, qui reflète la configuration en vigueur, et se contente de dénombrer les autres. Le cas ne mérite pas un texte à lui.

## Options envisagées

### Filtrage sur un en-tête fourni par l'appelant (rejetée)

Un `headerFilters` générique aurait couvert l'IP par `X-Forwarded-For` et davantage. Il a été rejeté parce qu'un en-tête est écrit par l'appelant : faire reposer un contrôle d'accès sur un champ que le sujet du contrôle remplit lui-même ne contrôle rien. L'adresse du pair est le seul élément non déclaratif dont le proxy dispose, et c'est toute la différence. Le seul cas qui tiendrait, un en-tête porteur d'un secret partagé, n'est pas du filtrage mais de l'authentification, et FGP l'a déjà sous une forme plus solide avec la clé client, dérivée par PBKDF2 et salée.

### Allowlist des en-têtes transmis à l'amont (reportée, axe séparé)

Contraindre ce que FGP transmet à la cible, au lieu de la denylist par classe de l'ADR-0009 §5, est un axe de scoping légitime et cohérent avec le produit. Ce n'est pas un contrôle d'accès et rien ne l'oblige à voyager avec le filtrage IP. Hors périmètre de cet ADR.

### Liste d'origines hors du blob (rejetée)

Une liste tenue côté serveur permettrait de refuser une origine avant la dérivation de clé, donc de faire du filtrage IP une protection contre le coût d'une sonde. Elle est incompatible avec le zero storage, qui est une propriété fondatrice du produit et pas une commodité.

## Conséquences

### Ce que la décision apporte

- Un blob exfiltré n'est plus utilisable depuis n'importe où, à condition que l'instance sache d'où viennent ses appels.
- L'axe est rétrocompatible dans les deux sens, et c'est l'énumération fermée des versions acceptées qui le garantit, pas une vigilance d'opérateur : un blob sans `ipFilters` se comporte comme avant, et un blob `v6` est refusé par une instance qui ne connaît que 2 à 5, au lieu d'y être accepté sans sa contrainte. Le fail-open d'une montée de version progressive est donc fermé par construction.

### Ce que la décision ne garantit pas

- **Le filtre ne protège pas du coût de la dérivation.** Il vit dans le blob, donc il n'est connu qu'après PBKDF2. Un porteur de blob dont l'origine est refusée fait quand même payer au serveur ses 11,6 ms. Le filtrage IP est un contrôle d'accès, pas un pare-feu, et il ne doit pas être présenté comme une défense contre l'épuisement de ressources. La limitation de débit reste hors de l'application, comme l'a tranché l'ADR-0010 D9.
- **Le refus d'un blob `v6` par une instance en retard se présente comme une erreur de clé.** L'énumération fermée protège bien la contrainte, mais une version inconnue sort par le chemin `malformed BlobConfig`, donc en `401 invalid_credentials`. Pendant une montée de version progressive, l'opérateur voit un refus d'authentification sur un blob et une clé parfaitement valides, et va vérifier la clé. C'est exactement le défaut que `BlobPolicyError` et son `400 unsupported_regex` ont corrigé pour les regex hors dialecte, et il reste entier pour les versions. Ce lot ne le traite pas, il le rend seulement plus probable en ajoutant une version de plus.
- **L'usurpation d'adresse au niveau réseau n'est pas couverte**, et n'a pas à l'être : un attaquant qui usurpe une adresse source sur un établissement TCP ne reçoit pas les réponses.
- **Un en-tête de provenance posé par un hop intermédiaire non déclaré reste cru dès que `FGP_TRUSTED_PROXY_HOPS` est supérieur à zéro.** La variable dit combien de sauts sont dignes de confiance, elle ne vérifie pas qu'ils le sont. Une valeur trop haute fait croire à l'instance la partie gauche de la liste, celle que l'appelant écrit.
- **Le filtre ne dit rien de la destination.** Les garanties de l'ADR-0009 sur l'hôte, le chemin et le point de sortie unique sont inchangées, et l'IP de l'appelant n'est jamais relayée à l'amont : la classe provenance de la denylist §5 reste strippée.

## Liens

- ADR-0009, politique de sortie du proxy, §5 pour les en-têtes de provenance et `FGP_TRUSTED_PROXY_HOPS`
- ADR-0010, politique de limites de ressources, D9 pour la limitation de débit et le critère de calibrage
- ADR-0005, dual mode blob, pour la contrainte de taille du blob que ce champ consomme
