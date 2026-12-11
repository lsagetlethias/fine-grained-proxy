# Challenge des specs : filtrage IP du blob et blob v6

- **Date** : 2026-12-09
- **Branche** : `feat/ip-filtering`, commit `2573a83`
- **Auteur** : testeur QA
- **Sources normatives lues** : `docs/adr/0012-filtrage-ip-du-blob.md` (normatif), `docs/specs.md` §20, `docs/limits.md` §13, `docs/design/ip-filtering-ui.md`
- **Decisions du lead qui l'emportent sur ces documents** : pas de route `GET /api/client-ip`, adresse rendue cote serveur avec `Cache-Control: private, no-store` ; extension du controle a `/logs/stream` avec dispense par `logs.allowAnyOrigin?: boolean`, dont l'absence retombe du cote ferme
- **Code lu** : `src/logs/ip.ts`, `src/middleware/proxy.ts`, `src/crypto/blob.ts`, `src/crypto/share.ts`, `src/routes/logs.tsx`, `src/routes/ui.tsx`, `src/constants.ts`, `src/logs/capture.ts`, `src/ui/logs-client.ts`, `tests/testu/logs-ip.test.ts`
- **AC produits** : `docs/acceptance-criteria.md`, series AC-60 a AC-68, 123 criteres
- **Matrice de couverture** : `docs/review/ac-coverage-v6.md`

---

## Verdict d'ensemble

L'ADR est le meilleur des quatre documents. Sa clause centrale, D4, est correctement arbitree et son prix est assume explicitement, y compris le deni de service qu'un appelant s'infligerait a lui-meme. La doctrine « un filtre doit se tromper en refusant » est tenue de bout en bout, et le refus du hostname, de la regex et de la denylist est argumente sur le modele et pas sur la commodite. Les trois documents de spec qui en decoulent sont fideles.

Ce qui ne va pas est ailleurs, et c'est le meme defaut que sur le lot v5 : la spec decrit correctement un mecanisme et beaucoup moins correctement son insertion dans un produit qui existe deja. Trois points bloquent. Deux sont des contradictions entre documents du meme lot, dont une ou l'ADR promet une propriete de confidentialite que la spec annule trois sections plus loin. Le troisieme est une obligation technique creee par la decision d'etendre le controle a `/logs/stream`, que personne n'a vue parce que l'ADR ne raisonne que sur la route proxy.

**Compte : 3 bloquants, 6 a trancher, 2 trous de design, 4 observations.**

Trois des six points a trancher le sont deja de fait par le code que le dev a commence a livrer : voir la section « Constats sur le code en cours de livraison », qui releve aussi une rupture de contrat SSE entree sans arbitrage et une erreur de ma part sur deux criteres, corrigee et signalee.

Le point que l'ADR reconnait deja (le filtre est connu apres PBKDF2, donc n'est pas une defense contre le cout d'une sonde) n'est pas repris ici. Une seule consequence de ce fait ne figure pas dans l'ADR et elle est en observation O3.

---

## Bloquants

### B1. La non-divulgation de la liste promise par D7 ne protege contre rien

**L'ADR D7** : « la liste, en revanche, est une partie de la configuration du blob et ne se divulgue pas ».
**La spec §20.7** : « `/api/decode` et le partage de configuration (`?c=`) ne redactent pas `ipFilters` : des plages d'adresses ne sont pas un secret d'authentification ».
**La spec §20.5** : le controle ne porte pas sur `/api/*`.

Les trois enonces ne peuvent pas tenir ensemble. Pour recevoir un `403 ip_forbidden` il faut avoir franchi le dechiffrement, donc detenir la bonne cle client. Le porteur qui recoit ce refus dispose donc exactement de ce qu'il faut pour appeler `POST /api/decode` avec le meme blob et la meme cle, depuis la meme adresse hors liste, et lire la liste complete. La precaution du message d'erreur ne coute rien et ne protege personne.

Ce n'est pas une faille : je suis d'accord avec §20.7 sur le fond, une plage d'adresses n'est pas un secret. Le probleme est qu'un document normatif affirme une garantie que le produit n'offre pas, et qu'un lecteur qui concoit sur cette base se trompera. C'est exactement le defaut que le CLAUDE.md nomme pour l'outillage de query : « dire lequel des deux s'applique au lieu d'affirmer une contrainte que le proxy n'applique pas ».

**Trois issues, par ordre de preference du testeur.**

1. **Accepter la divulgation et corriger D7.** La liste n'est pas un secret, le dire une seule fois, et faire du message d'erreur une mesure d'hygiene et non une garantie. Cout : une phrase de l'ADR a reecrire. AC-65.4 reste comme critere d'hygiene, AC-68.4 est leve.
2. Soumettre `/api/decode` au controle. Casse l'interface de decodage pour tout operateur qui travaille depuis une adresse hors liste, et §20.5 affirme l'inverse.
3. Redacter `ipFilters` dans la reponse de `/api/decode`. Rend le decodage menteur sur la configuration reelle, defaut que le produit a deja paye ailleurs.

**Critere** : AC-68.4.

### B2. `ip_forbidden` doit entrer dans l'enum OpenAPI de `/logs/stream`

L'ADR D7 conclut : « La route proxy n'etant pas documentee dans l'OpenAPI, ce code vit dans `docs/specs.md` et dans `/llms.txt` ». Vrai pour la route proxy. Faux des que le controle s'etend a `/logs/stream`, qui **est** documentee : `src/routes/logs.tsx` enregistre `streamRoute` et son `StreamErrorSchema` porte une union fermee `z.enum([...])` de neuf codes.

La convention du projet est explicite dans `CLAUDE.md` : ajouter un code d'erreur sur une route documentee impose de l'ajouter a l'enum de cette route. Le 403 de `/logs/stream` ne declare aujourd'hui que `logs_not_enabled` et devra declarer les deux. Ni l'ADR, ni la spec §20.5 (qui exclut encore le stream du controle), ni le design ne le mentionnent, parce que la decision d'etendre est posterieure a leur redaction et que personne n'a rejoue le contrat OpenAPI apres.

Consequence pratique pour le dev : sans cet ajout, la route rendra un corps que son propre schema declare invalide, et le lot passera la verification sans que rien ne le signale, l'enum n'etant pas confrontee au comportement reel pour cette route.

**Critere** : AC-66.8.

### B3. Le suffixe `(peer {ip})` divulgue une adresse d'infrastructure interne

La spec §20.5 ecrit le message du cas « adresse non etablie » comme `Request source address could not be established` suivi, quand le pair est connu, de ` (peer {ip})`.

Le cas ou ce message sort le plus souvent est precisement celui d'une instance derriere un proxy non declare. L'adresse du pair y est celle du reverse proxy ou du routeur de l'hebergeur, donc une adresse de reseau prive : `10.0.3.14`, `172.17.0.1`, une adresse de maillage interne. Le message l'apprend a un appelant anonyme, sur une instance exposee a l'Internet, et il suffit d'un blob valide et de sa cle pour le declencher. Un porteur de blob legitime n'a aucun usage de cette information, et un attaquant qui a exfiltre un blob y lit le plan d'adressage interne de l'hebergeur.

Le produit tient par ailleurs la doctrine inverse sur la meme donnee, et pour une raison voisine : `docs/design/ip-filtering-ui.md` §3.1 pose en regle dure que « en etat `untrusted`, on n'affiche jamais l'adresse du pair », parce que derriere un proxy non declare c'est celle du proxy. Deux documents du meme lot prennent deux decisions opposees sur une adresse identique, sans se citer.

**Recommandation** : n'emettre le suffixe que lorsque l'adresse du pair est publique, ce que la classification de `src/net/egress.ts` sait deja faire sur la moitie synchrone (`classifyLiteralHost`), ou retirer le suffixe. Le diagnostic que le suffixe cherche a servir, « l'instance voit un en-tete de provenance et n'a pas de sauts declares », est deja porte par la classe du message.

**Critere** : AC-65.5.

---

## A trancher

### T1. Adresse retenue portant un port

La spec §20.3 classe « port accole » dans « aucune adresse : refus ». C'est coherent avec la doctrine, et ca refuse une forme que des reverse proxys reels ecrivent dans `X-Forwarded-For` : `[2001:db8::1]:51234` est une forme attestee, et la RFC 7239 la normalise pour `Forwarded`. Un operateur dont le proxy ecrit le port verra tous ses blobs filtres refuses, avec un message qui dit « adresse non etablie » et ne lui dira jamais que la cause est un port.

Les deux branches se defendent. Refuser est sur et coute un deploiement legitime. Retirer le port est sans ambiguite sur la forme `[v6]:port` et sur `v4:port`, et ouvre une surface de parsing supplementaire dans le chemin chaud. Recommandation du testeur : retirer le port, et le dire dans §20.3, parce que l'echec actuel est opaque et que le port n'a aucune valeur pour la decision.

**Critere** : AC-60.17, test non ecrit.

### T2. Identifiant de zone sur l'adresse source

La spec §20.2 interdit la zone dans une **entree de liste** et ne dit rien de l'adresse **source**. `truncateIp` la retire deja pour les journaux. Si la resolution est partagee, le comportement doit etre decide une fois.

Retirer la zone confond deux hotes distincts sur deux liens distincts : `fe80::1%eth0` et `fe80::1%eth1`. C'est un fail-open, sur un prefixe link-local qu'aucun operateur ne met en allowlist et qui n'arrive jamais par un appel distant. Recommandation : retirer, par coherence avec la resolution partagee, et le dire dans §20.4 pour que le choix soit visible.

**Critere** : AC-62.5, test non ecrit.

### T3. Doublon semantique sous deux ecritures

La spec dit « pas de doublon **exact** ». `2001:db8::/32` et `2001:0db8:0000::/32` sont le meme prefixe et passent. Aucun verdict d'autorisation ne change, mais l'auteur consomme deux places sur seize et son interface lui compte double. Recommandation : detecter sur la forme normalisee, ce que l'implementation produit de toute facon pour comparer.

**Critere** : AC-63.10.

### T4. Le refus d'origine n'apparait pas dans les journaux

Le placement impose par D7, juste apres le TTL, tombe **avant** le calcul de l'activation des journaux dans `src/middleware/proxy.ts` et avant le premier point de capture. Un refus `ip_forbidden` sera donc le seul refus du produit invisible dans `/logs`, et c'est celui que l'operateur a besoin de voir pendant qu'il met sa liste au point. Les autres refus du flux, `scope_denied` et `target_forbidden` compris, passent tous par `finishWithCapture`.

Journaliser ne coute rien : l'activation des journaux se lit dans la configuration deja dechiffree, sans lecture de corps ni appel reseau, et peut remonter de deux lignes sans toucher au placement du filtre. L'entree porterait le statut `403` et un `ipPrefix` vide dans le cas « non etablie », ce qui reste informatif puisque l'operateur apprend qu'une requete a ete refusee et que l'instance n'a pas su l'identifier.

**Recommandation** : journaliser. **Critere** : AC-65.14.

### T5. Ordre du controle sur `/logs/stream`

Le stream verifie aujourd'hui, dans l'ordre : kill switch, presence des en-tetes, taille du blob, curseur, salt, dechiffrement, TTL, `logs.enabled`, conflit de flux. Le controle d'origine doit s'inserer quelque part.

La coherence avec la route proxy le place juste apres le TTL, donc avant `logs_not_enabled` et avant `logs_stream_conflict`. Avantage : une origine non autorisee n'apprend ni si le blob a opte pour les journaux, ni si quelqu'un les lit deja. Inconvenient : `allowAnyOrigin` vit dans le meme objet `logs` dont la lecture decide de `logs_not_enabled`, donc l'ordre inverse est plus naturel a ecrire et c'est celui qui s'ecrira par defaut.

Recommandation : avant `logs_not_enabled`. L'etat du flux d'un blob est une information de configuration, et le lot entier est construit sur l'idee qu'une origine non autorisee n'apprend rien.

**Critere** : AC-66.9.

### T6. Adresse source entre crochets, sans port

La spec §20.3 nomme la « valeur forgee, port accole, texte libre » du cote « aucune adresse », et ne nomme pas les crochets nus.

J'avais d'abord ecrit ce critere en affirmant l'autorisation, par analogie avec `truncateIp` qui retire les crochets. L'analogie etait fausse : apres le lot v6, `truncateIp` ne recoit plus de valeur brute mais une adresse deja normalisee par la resolution, donc il n'est plus un precedent. Le critere aurait du etre marque ARBITRAGE des le depart, et je l'ai requalifie.

Recommandation : refuser, ce que le code livre fait deja, et nommer les crochets dans §20.3 pour que le choix soit visible plutot que porte par un parseur.

**Critere** : AC-62.6.

---

## Trous de design

### D1. L'interface `/logs` ne distingue pas une adresse absente d'une cellule vide

`src/ui/logs-client.ts` affecte `entry.ipPrefix` directement au contenu textuel de la cellule. Avec le durcissement, le cas le plus courant de deploiement (instance derriere un routeur non declare, `FGP_TRUSTED_PROXY_HOPS` au defaut) produit une chaine vide, donc une colonne vide sans explication, sur **toutes** les lignes.

L'ADR D6 assume la perte de l'adresse et a raison sur le fond. Il ne dit rien du fait que la perte doit etre lisible. Un operateur qui voit une colonne vide conclura a un bug de la feature journaux, pas a une variable d'environnement manquante. Le copy revient au PO, la forme au designer, et aucun des deux n'a ete saisi : la spec de design ne couvre que la section `ipFilters` de la page de configuration.

**Critere** : AC-61.9.

### D2. La decision « rendu serveur » invalide quatre des six etats du design

`docs/design/ip-filtering-ui.md` §3.1 et §6 definissent cinq valeurs de `data-state` (`loading`, `ok`, `untrusted`, `unknown`, `error`), un bouton « Actualiser » qui rappelle le endpoint, et un contrat §4 fonde sur `GET /api/client-ip`. La decision du lead supprime le endpoint.

En rendu serveur, `loading` n'existe pas (la valeur est dans le HTML au premier octet), `error` n'existe pas (l'echec de contact du endpoint disparait), et le bouton « Actualiser » n'a plus de cible, son seul equivalent etant un rechargement complet de page. Trois etats restent utiles : resolu, degrade, pair illisible. Le document reste par ailleurs normatif sur tout le reste, qui est bon, et notamment sur sa regle dure de non-affichage de l'adresse du pair, qui est le point de securite du lot cote interface.

Le designer doit etre saisi. En l'etat, un dev qui suit le document implementera une machine a etats dont deux etats sont inatteignables et un bouton sans effet.

**Critere** : AC-67.10.

---

## Observations

### O1. Le rendu serveur de l'adresse introduit la premiere valeur d'en-tete appelant dans le HTML

C'est nouveau dans ce produit. Aujourd'hui aucune valeur fournie par l'appelant n'atteint le HTML rendu par FGP. Avec le rendu serveur de l'adresse vue, une valeur issue de `X-Forwarded-For` y arrive. L'echappement du moteur de rendu suffit dans un contexte de texte, pas dans un contexte d'attribut ni dans un `<script>` inline, et le design prevoit justement des attributs `data-cidr` porteurs de la valeur. La politique `script-src 'self'` du CSP atenue sans garantir.

La defense fiable est d'un autre ordre : n'emettre qu'une adresse ayant passe le parsing, jamais la valeur brute de l'en-tete. La doctrine D4 l'impose deja de fait, une valeur non parsable valant « aucune adresse ». Il suffit que le dev ne court-circuite pas ce chemin pour le cas d'affichage. **Critere** : AC-67.6.

### O2. `GET /` ne porte aujourd'hui aucun en-tete de cache

Verifie dans `src/routes/ui.tsx` : le handler de `/` pose un en-tete `Link` et rien d'autre. La page est donc cachable selon les heuristiques de tout intermediaire. Le `Cache-Control: private, no-store` decide par le lead est la bonne reponse et c'est la premiere fois dans ce produit qu'un en-tete de cache porte une contrainte de securite plutot que de performance. A ce titre il merite un test et pas seulement une ligne de code : un futur ajout de cache sur la page de configuration, parfaitement raisonnable en soi, redeviendrait une fuite croisee d'adresses. **Criteres** : AC-67.1 et AC-67.2.

### O3. Consequence du « filtre connu apres PBKDF2 » qui ne figure pas dans l'ADR

L'ADR assume que le filtre ne protege pas du cout de la derivation. La consequence qu'il ne tire pas : avec l'extension a `/logs/stream`, un porteur de blob hors liste peut desormais faire payer les 11,6 ms **sur deux routes** au lieu d'une, et sur le stream il n'y a pas de plafond de corps ni de scope pour l'arreter avant. Le cout reste de l'ordre de la derivation et la limitation de debit reste hors de l'application (ADR-0010 D9), donc ce n'est pas un bloquant. C'est a connaitre pour ne pas presenter `allowAnyOrigin` absent comme une protection du stream : c'est un controle d'acces, pas un pare-feu, exactement comme sur la route proxy.

### O4. Le plafond de seize sort en `401 invalid_credentials`, comme les autres plafonds

Un blob forge portant dix-sept prefixes est refuse au dechiffrement par le chemin generique, donc rendu en `401 invalid_credentials` par la route proxy. C'est le comportement de tous les plafonds du produit et je ne le conteste pas. Je note simplement que le projet a deja juge ce diagnostic mensonger dans un cas voisin et cree `BlobPolicyError` pour le dialecte regex, avec ce commentaire dans `src/crypto/blob.ts` : le signaler en 401 « enverrait son porteur verifier sa cle, ce qui est un diagnostic mensonger ». La difference qui justifie de ne rien changer : un blob legitimement genere par l'interface ne peut pas franchir le plafond, puisqu'il est verifie a la generation, alors qu'une regex hors dialecte pouvait etre produite par une version anterieure de l'outil. Si le plafond devait un jour baisser, cet argument tombe et le code d'erreur devra suivre.

---

## Ce que la spec affirme sans le garantir

| Enonce | Ou | Ce qui manque |
|--------|-----|---------------|
| « La liste ne se divulgue pas » | ADR D7 | `/api/decode` la rend au meme detenteur (B1) |
| « Ce code vit dans `docs/specs.md` et dans `/llms.txt` » | ADR D7 | Faux pour `/logs/stream`, qui est documentee en OpenAPI (B2) |
| « Le controle ne porte ni sur `/api/*` ni sur `/logs/stream` » | specs §20.5 | Perime par la decision du lead, a corriger par le PO |
| « Le message donne l'adresse vue, jamais le contenu de la liste » | specs §20.5 | Vrai pour la liste, mais le suffixe `(peer)` donne une adresse interne (B3) |
| « Les deux usages partagent la resolution » | ADR D6 | Garanti seulement si une seule fonction est appelee par les deux, ce qu'aucun test ne verifie aujourd'hui (AC-60.20) |
| « 11,6 ms » comme critere de calibrage | specs §20.5, limits §13.4 | Les deux documents disent eux-memes que le chiffre est une estimation a mesurer. Le lot v6 n'ajoute pas de mesure et n'en a pas besoin, seize comparaisons d'entiers etant hors de portee du critere |
| « Un prefixe IPv6 complet non compresse avec sa longueur fait 43 caracteres » | limits §13.2 | Exact, et le plafond de 64 laisse 21 caracteres de marge. Aucune forme valide ne les utilise, donc le plafond refuse bien le texte libre |

---

## Ce que la spec laisse ambigu, hors points tranchables

**La forme de retour de la resolution.** `extractClientIp` rend `string` et ne sait dire l'absence que par la chaine vide, valeur qu'un en-tete present mais vide produit aussi. Le durcissement impose de distinguer « resolu » de « non resolu », donc un changement de signature. Les AC sont ecrits sur le comportement observable pour ne pas contraindre le dev sur la forme ; le testeur n'a pas de preference entre un retour nullable et un objet porteur du pair, mais le cas « non resolu avec pair connu » doit rester exprimable, le message d'erreur en ayant besoin (sous reserve de B3).

**La validation de `config.logs`.** L'objet n'est pas valide au dechiffrement aujourd'hui, et `enabled` est lu en comparaison stricte a `true`, donc toute valeur aberrante retombe du cote ferme. `allowAnyOrigin` doit suivre la meme regle, et c'est le seul endroit du lot ou une lecture par veracite ouvrirait quelque chose : `allowAnyOrigin: "false"` est vrai en JavaScript. **Critere** : AC-66.5.

**`ipFilters` mal type dans un blob forge.** Rien dans la spec ne dit ce qu'il advient d'un `ipFilters` qui n'est pas un tableau. Si le controle lit une longueur sans verifier le type, une chaine en a une, et selon la suite le blob refuse tout le trafic ou leve une exception rendue en `500 internal_error`. Les deux sont de faux diagnostics. **Criteres** : AC-63.15 et AC-63.16.

**`PublicConfig` n'a pas de champ racine pour `ipFilters`.** `src/crypto/share.ts` transporte `name`, `target`, `auth`, `scopes`, `ttl` et `test`. Les `queryFilters` voyageaient gratuitement dans `scopes: unknown[]` ; `ipFilters` etant a la racine, le champ doit etre ajoute explicitement, et `decodePublicConfig` fait un `JSON.parse` sans aucune validation. Tout ce qui vient d'un `?c=` est une entree non fiable, y compris une liste de cinquante entrees que le design ne dit pas comment `setEntries()` traite. **Criteres** : AC-68.1, AC-68.5 et AC-68.6.

**Le comportement de `allowAnyOrigin: true` sans liste.** Accepte et sans effet, c'est le bon choix. C'est aussi presque toujours une erreur d'auteur : il a coche une dispense sur un controle qui n'existe pas, et il croira ses journaux ouverts par decision alors qu'ils le sont par defaut. Un avertissement a la generation serait juste. Hors perimetre du testeur, a arbitrer par le PO. **Critere** : AC-66.6.

---

## Constats sur le code en cours de livraison

**Instantane du 2026-12-09, sur un arbre en mouvement.** Le dev travaille en parallele et `src/middleware/ip-filter.ts`, `src/logs/ip.ts`, `src/logs/events.ts`, `src/logs/capture.ts` et `src/ui/logs-client.ts` portaient deja une implementation au moment de la redaction. Ce n'est pas une review de code, c'est ce qui change le statut de quatre criteres. Je n'ai touche a aucun fichier de `src/`.

**La resolution livree est conforme a la doctrine D4 sur les quatorze cas que j'ai pu lire.** `resolveClientIp` rend une union discriminee avec quatre causes de non-resolution nommees, teste la **presence** de l'en-tete (`headers.get(name) !== null`) et non sa veracite, ce qui est le piege d'AC-60.4, et ne consulte jamais `X-Real-IP` des que des sauts sont declares. Le partage avec les journaux est fait par une seule fonction, ce qu'AC-60.20 demande. `parseIpv4` refuse en plus les zeros de tete, qui donnent une seconde ecriture de la meme valeur, et `parseIpv6` refuse un `::` qui ne representerait aucun groupe. Les deux durcissements vont au-dela de ce que la spec demande et vont dans le bon sens.

**Trois arbitrages ouverts sont tranches de fait par le parseur.** `parseIpAddress` refuse l'identifiant de zone, le port accole et les crochets, et son commentaire l'assume. Cela ferme T1 (AC-60.17) dans le sens de la spec, T2 (AC-62.5) dans le sens **inverse** de ma recommandation, et AC-62.6 que j'avais mal qualifie. Le lead a donc a valider trois choix plutot qu'a les faire. La validation reste necessaire : un comportement tranche par un parseur et non par une spec se represente a chaque revue, et le refus du port casse en silence un deploiement derriere un proxy qui l'ecrit, ce qui est le seul des trois a avoir une consequence operationnelle.

**Une rupture de contrat SSE est entree sans arbitrage.** `NetworkEntry.ipPrefix` devient optionnel et le champ est **omis** quand l'origine n'est pas etablie. Le choix est bon, meilleur que ce que j'avais ecrit, et suit le patron de `queryParamNames`. Mais la meme rupture avait ete explicitement portee a l'arbitrage du PO au lot v5, et celle-ci ne l'a pas ete. Deux consequences a traiter : **AC-19.1 devient faux** en enoncant que l'entree porte « exactement » huit champs, et la suite existante ne detecte pas l'ecart, la fixture de `tests/testu/logs-capture.test.ts` fournissant toujours une adresse. Detail dans AC-61.3, qui porte aussi ma correction et sa raison.

**Le trou de design D1 est confirme par le code.** `src/ui/logs-client.ts` est passe a `entry.ipPrefix ?? ""`, donc la cellule reste vide, sans texte, sur le cas de deploiement le plus courant. Le dev a traite le type, pas le probleme, et ce n'est pas son ressort : il n'a ni le copy ni la forme.

**Non verifie dans ce code** : la decision d'acces elle-meme, la validation de liste, l'insertion dans le flux proxy, l'extension au stream, le rendu de la page et le plancher v6. Je n'ai lu que la moitie de `src/middleware/ip-filter.ts` et les diffs de resolution et de journal. Tout le reste des criteres reste a verifier par les tests du tour suivant.

---

## Trous de couverture que le lot cree sur l'existant

Un seul test existant devient faux, et il faut le reecrire sans l'assouplir.

`tests/testu/logs-ip.test.ts`, test `AC-45.10: a 1 saut avec une liste d'un seul element forge, retombe sur remoteAddr`, porte deux assertions :

- la premiere, `X-Forwarded-For: 1.2.3.4` a un saut rend `1.2.3.4`, **reste vraie**. La liste est juste assez longue pour un saut, et l'intitule du test annonce un repli que son assertion contredit deja aujourd'hui ;
- la seconde, `X-Forwarded-For: ""` a un saut rend l'adresse du pair, **devient fausse**. Un en-tete present mais vide ne donnera plus de resolution.

Le critere est remplace par AC-60.8 (liste juste assez longue) et AC-60.12 (en-tete vide), qui separent les deux cas que l'intitule confondait. **La correction se fait par reecriture, jamais par suppression de l'assertion.**

Aucun autre test de la suite n'assertionne une valeur d'`ipPrefix` issue d'un repli : `tests/testi/logs-endpoints.test.ts` et les tests unitaires de capture posent `ipPrefix` directement dans leurs fixtures. Le durcissement ne les atteint pas.

---

## Ce que je n'ai pas verifie

- **Aucun test lance.** `src/` ne porte pas encore `ipFilters` ; les tests seront implementes au tour suivant, apres la review du code du dev par le lead. La derniere ligne connue de la suite est celle du lot v5, pas remesuree ici.
- **Aucune mesure de cout.** Le critere de calibrage de l'ADR-0010 est tenu par construction pour seize comparaisons d'entiers, et les deux documents de spec disent eux-memes que les 11,6 ms sont une estimation. Je n'ai pas mesure, et je ne pense pas que ce lot le justifie.
- **Aucun rendu reel de l'interface.** Les criteres AC-67 portent sur le contrat observable (en-tetes, presence ou absence d'une chaine dans le HTML), pas sur le rendu visuel, les contrastes ni le comportement des lecteurs d'ecran, que le designer liste deja comme non verifies dans son §10.
- **La resolution reelle de l'adresse du pair sous Node derriere Scalingo.** Je n'ai pas verifie la forme exacte que `getConnInfo().remote.address` rend dans ce deploiement, en particulier si une IPv4 y arrive mappee en IPv6. C'est exactement le cas qu'AC-62.1 couvre, mais le critere est ecrit sur une hypothese de forme, pas sur une observation. A confirmer en recette sur l'instance deployee.
- **Le comportement d'un intermediaire de cache reel face a `private, no-store`.** AC-67.1 et AC-67.2 verifient ce que FGP emet, pas ce qu'un CDN en fait.
