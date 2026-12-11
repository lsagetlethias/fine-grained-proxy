# Matrice de couverture : filtrage IP du blob (lot v6)

Etat reel apres implementation, et non couverture prevue. Mesure du 9 decembre 2026.

## Compte

| | |
|---|---|
| Criteres declares, series AC-60 a AC-68 | 143 |
| Criteres couverts par un test nomme | 139 |
| Criteres sans test, motifs ci-dessous | 4 |
| Tests ajoutes par ce lot | 161 |
| Suite complete | 1054 tests, 0 echec, 1 `todo` |

Avant le lot la suite comptait 893 tests. Les 161 tests ajoutes se repartissent en 128 tests
unitaires et 33 tests d'integration. Aucun test e2e : aucun critere de ce lot ne demande un
vrai socket, et la couverture e2e existante reste a 6 tests.

Le compte des criteres couverts est derive des noms de tests et non d'une liste tenue a la
main : chaque numero cite en titre de test existe au registre, et chaque critere du registre
est cite par au moins un titre, hors les sept ci-dessous.

## Fichiers

| Fichier | Tests | Series couvertes |
|---|---|---|
| `tests/testu/net/client-ip.test.ts` | 25 | AC-60, AC-62.2, AC-65.5 |
| `tests/testu/middleware/ip-filter.test.ts` | 38 | AC-62, AC-63, AC-65.1 a AC-65.5, AC-67.7 |
| `tests/testu/crypto/blob-v6.test.ts` | 15 | AC-64, AC-63 au dechiffrement, AC-66.11 |
| `tests/testu/logs-origin.test.ts` | 12 | AC-61 |
| `tests/testu/ui/config-page-ip.test.ts` | 11 | AC-67 |
| `tests/testu/ui/origin-banner.test.ts` | 13 | AC-61.9, AC-61.15, AC-61.16, AC-61.12 |
| `tests/testi/ip-filter-proxy.test.ts` | 21 | AC-65, AC-61.14, AC-62.16 |
| `tests/testi/logs-ip-filter.test.ts` | 14 | AC-66 |
| `tests/testi/ip-filters-api.test.ts` | 16 | AC-68, AC-63 a la generation |
| `tests/testi/proxy-headers-policy.test.ts` | +4 | AC-45.7, plus un realignement |

`tests/testu/logs-ip.test.ts` est revenu a son perimetre, la troncature. La resolution de
l'origine ayant quitte `src/logs/ip.ts`, ses tests ont suivi vers les deux premiers fichiers
ci-dessus, et les deux cas a couverture unique qu'il portait y ont ete repris sous leurs vrais
numeros.

## Repartition par niveau

Le niveau suit l'objet du critere et non sa serie.

Un critere va en **unitaire** quand il porte sur une decision pure : resolution d'une origine,
dialecte d'adresse, comparaison de prefixes, validation d'une liste, plancher de version,
forme d'un message de refus. C'est le gros du lot, et c'est voulu : un test d'integration
paierait une derivation PBKDF2 par cas pour la meme assertion.

Un critere va en **integration** quand il porte sur l'ordre des etapes du flux, sur un code de
reponse, sur un en-tete, ou sur ce qu'une route divulgue. Ces proprietes ne sont pas
observables sur une fonction prise seule : AC-65.8 n'a de sens que parce qu'un corps de 600 Ko
traverse la pile reelle sans etre bufferise.

Aucun critere n'est alle en **e2e**. Le seul axe qui le justifierait serait l'adresse du pair
lue sur un vrai socket, et elle n'est pas pilotable depuis un test : ce que `getConnInfo` rend
sur une connexion locale est toujours une adresse de boucle locale, donc le test ne verifierait
que lui-meme.

## Contrainte de montage des tests d'integration

`app.request` n'ouvre pas de socket, donc `getConnInfo` leve et l'adresse du pair est vide.
Avec zero saut declare et aucun en-tete, l'origine est donc toujours « aucun pair lisible ».
Tout test d'integration qui a besoin d'une origine etablie declare un saut et pose un
`X-Forwarded-For`. C'est le seul moyen de piloter l'adresse source a travers la pile complete,
et c'est aussi la raison pour laquelle le cas « pair prive jamais joint au message » est
verifie unitairement.

## Les quatre criteres sans test, et pourquoi

Trois criteres de cette liste en sont sortis apres l'extraction de la decision de banniere en
fonction pure, `src/ui/client/origin-banner.ts`. AC-61.9, AC-61.15 et AC-61.16 sont desormais
couverts par 13 tests unitaires, et AC-60.20 l'est par un test structurel. Il reste quatre
criteres sans test.

**AC-61.8** : methodologique. Il enonce que l'ancien AC-45.10 a ete reecrit et non assoupli.
Rien a executer, c'est a la revue de le constater sur le diff du registre. La revue a ete
faite, elle a confirme le critere, et elle a trouve au passage le trou sur AC-45.7 decrit plus
bas.

**AC-66.16** : le nom du champ `allowAnyOrigin` a sa valeur sure par omission. C'est un critere
sur un choix de nom, pas sur un comportement : son contenu observable est celui d'AC-66.5, qui
etablit que `false` et l'absence se comportent a l'identique. Un test ne peut pas verifier
qu'un autre nom aurait ete pire.

**AC-68.4** et **AC-68.9** : la clause D7 de l'ADR et l'enonce d'origine du bloquant, conserve
pour la tracabilite. Le comportement derriere AC-68.4 est couvert par AC-66.13, qui etablit que
`/api/decode` rend la liste au meme porteur qui vient d'etre refuse. Ce qui reste sans test est
la redaction de l'ADR, et cela se verifie en la lisant.

## Ce que l'extraction de la banniere a permis de fixer

Le critere du designer, AC-61.15, est celui qui motivait l'extraction. Il fixe un choix et non
un defaut a corriger : une entree sans cause rend la variante « toutes les entrees »
inatteignable, puisque le decompte des entrees sans origine ne peut plus egaler le total. Le
comportement sous-alerte, et c'est l'option retenue, parce que l'alternative, exclure ces
entrees du total, ferait mentir le titre de cette variante.

La forme observable de la regle est que toute variante haute a `other` a zero, et elle est
verifiee par balayage de toutes les listes de causes jusqu'a quatre entrees, valeurs hors
domaine comprises, et non sur des cas choisis. Un temoin accompagne chaque cas : la meme liste
sans l'entree sans cause rend bien la variante haute, donc la bascule vient de cette entree et
de rien d'autre. Quelqu'un qui « reparerait » le decompte casserait ces tests.

Deux releves sont sortis du balayage, tous deux sans consequence en production et documentes
pour qu'un futur appelant ne les franchisse pas sans le savoir. La propriete ci-dessus repose
sur un invariant de l'appelant, `total` au moins egal au nombre d'entrees sans origine : hors
de cet invariant la variante haute redevient atteignable avec `other` non nul. Et une cause
hors domaine seule rend un decompte nul, le rendu annoncant alors « 0 entrees sur 1 », ce qui
est inatteignable puisque `data-origin-reason` n'est pose qu'avec une valeur du domaine.

Ce qui reste hors de portee d'un test est le rendu lui-meme : la cellule d'origine et le
libelle de refus vivent toujours dans `src/ui/logs-client.ts`, qui construit son DOM. Les
criteres portent donc sur la decision, qui est la part ou une regression serait silencieuse.

## Trou trouve sur l'existant en verifiant AC-61.8

**AC-45.7 du registre, « `Host` est retire », n'avait aucun test.** Le code est correct, la
denylist de `src/middleware/proxy.ts` porte `"host"` et `stripTransportHeaders` fait un `delete`
explicite, mais la garantie ne tenait a rien : si elle disparaissait, la suite restait verte.
Quatre tests l'ont fermee, dont un qui verifie que l'hote joint est celui du blob et non celui
que l'appelant a ecrit, et un qui forge un blob dont l'AuthSpec nomme un en-tete `Host`, refuse
au dechiffrement et non seulement a la generation.

Une limite de couverture a connaitre : pour le `Host` de l'appelant, les deux passes du code
sont redondantes, la denylist et le `delete` final. Aucun test ne peut donc isoler l'une des
deux sans modifier le code. Les tests tiennent le comportement observable, et le test du blob
forge tient le rempart qui compte.

**Ce qui a masque ce trou est le mecanisme meme que ce registre decrit.** Les tests de
`tests/testi/proxy-headers-policy.test.ts` etaient decales d'un a deux rangs par rapport au
registre : l'enonce « en-tetes de provenance » portait `AC-45.4` pour un registre a `AC-45.5`,
« `X-FGP-*` » portait `AC-45.5` pour `AC-45.6`, « en-tete applicatif transmis » portait
`AC-45.6` pour `AC-45.8`, et « l'auth du blob ecrase » portait `AC-45.7` pour `AC-45.9`. Le
numero `AC-45.7` figurait donc bien dans le fichier, sur un autre enonce, ce qui faisait croire
le critere couvert a qui lit la liste des numeros presents. Un test mal numerote dont
l'intitule ment, et aucun des deux ne peut reveler l'autre : c'est le meme defaut que celui qui
avait laisse survivre AC-45.13 faux pendant deux lots. Les numeros ont ete realignes sans
qu'une seule assertion soit touchee, et les annotations « registre v5 » devenues inutiles ont
ete retirees.

## Le critere en `todo`

**AC-66.8** est monte en `todo` et non en echec, sur decision du lead. Le schema d'erreur du
stream declare bien `ip_forbidden`, ce que la convention du projet exige, mais aucun registre
publie ne porte la route : `registerPath(streamRoute)` alimente le registre de `logsRoutes`
tandis que `/api/openapi.json` ne publie que celui de `uiRoutes`. Aucune route `/logs*` n'y
figure, `/logs/health` comprise. Le defaut precede ce lot et le corriger elargirait le contrat
public de l'instance, ce qui se decide pour soi-meme. Le `todo` est prefere a un `skip` parce
qu'il execute : le jour ou le registre est publie, la suite signale un `todo` reussi, donc le
critere se reclame tout seul.

La moitie qui tient malgre tout est couverte par AC-66.1, qui lit le corps reellement servi :
un schema qui declare invalide le corps que sa route rend est faux, publie ou non.

## Deux criteres que le code a tranches contre moi

**AC-60.18** affirmait qu'une valeur illisible de `FGP_TRUSTED_PROXY_HOPS` retombe a zero
saut, et listait `0x1` parmi les illisibles. `readEnvInt` accepte tout ce dont `Number()` tire
un entier, donc `0x1` vaut 1 et `1e1` vaut 10. Le critere affirmait plus que la spec, qui ne
parle que de valeur non entiere ou negative. Le test couvre desormais ce que la spec enonce, et
un second releve la coercition reelle sans l'approuver. `readEnvInt` est partage par toutes les
variables entieres du projet : le durcir sort de cet axe.

Regle depuis : `readEnvInt` ne retient plus que des chiffres decimaux (AC-58.18), y compris pour
les variables de journalisation. Le critere d'origine tient donc, `0x1` et `1e1` rejoignent les
valeurs illisibles, et le test qui relevait la coercition est remplace par celui de la
sur-declaration : `1e1` face a onze entrees ecrites par l'appelant ne fait plus rien lire.

**AC-63.19** affirmait que le schema de `POST /api/generate` refuse une cle inconnue, ce qui etait faux a l'epoque. Corrige depuis `5e835ec` : le schema est strict, et une faute comme `ipFilterz` sort en `400 invalid_body` au lieu de produire un blob sans filtre, en `200`. Le test verifie ce refus et non plus le comportement constate.
