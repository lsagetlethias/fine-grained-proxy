# Recette manuelle : filtrage IP du blob, lien de partage et refus de liste

**Auteur** : testeur / QA
**Ref AC** : serie AC-63 a AC-68 de `docs/acceptance-criteria.md`
**Duree totale** : environ 20 minutes, sequences A, B et C.

## A quoi sert ce document

Il couvre **ce que les tests automatises ne peuvent pas atteindre**, et rien d'autre. Chaque etape s'execute dans l'ordre, sans connaissance prealable, avec un resultat attendu binaire.

Raison de la non-automatisation : la sequence A verifie du cablage d'ecouteurs DOM. Les boutons d'ajout et de retrait de prefixe ecrivent la valeur par script, sans emettre `input` ni `change`. Il n'y a rien de pur a extraire dans un module testable, et `tsconfig.json` type-checke les tests sous la configuration serveur, donc le code qui touche le DOM ne s'y teste pas. La regression ne se voit qu'au navigateur.

Defaut que la sequence A garde : l'utilisateur voyait ses filtres a l'ecran et copiait un lien qui ne les portait pas. Le correctif est un abonnement a `ipFilters.onChange` dans `src/ui/client/share-config.ts`, branche sur `renumber()`, seul point de passage de toute mutation de la liste.

## Prerequis

```
FGP_SALT=test FGP_LOGS_ENABLED=1 pnpm run dev
```

Sans `FGP_LOGS_ENABLED=1`, `/logs/health` annonce les journaux desactives et les deux cases de l'onglet Logs sont inactives : la sequence C ne peut pas commencer.

Ouvrir `http://localhost:8000/` dans un navigateur, console ouverte. Le lien de partage est le parametre `c` de l'URL de la page, mis a jour par `history.replaceState` : le lire dans la barre d'adresse, ou taper `new URL(location.href).searchParams.get("c")` dans la console pour comparer deux valeurs.

Pour les boutons « Ajouter <adresse> » de la sequence A, la page doit avoir detecte l'adresse du visiteur (section « Origines autorisees », etat `ok`). En local, l'adresse vue est celle de la machine ; si les deux boutons n'apparaissent pas, le signaler et passer a A.6 sans conclure sur A.2 a A.5.

---

## Sequence A : le lien de partage suit la liste (6 minutes)

Couvre le defaut de synchronisation du lien avec la liste d'origines.

**A.1** Remplir une configuration minimale : cible `https://api.example.com`, un scope `GET:/v1/*`. Ouvrir la section des origines autorisees, liste vide. **Attendre 1 seconde** (le lien est debounce a 500 ms) puis relever la valeur du parametre `c`. La noter comme `c0`.

**A.2** Cliquer sur le bouton « Ajouter <adresse> » (celui de l'adresse seule). **Ne rien saisir au clavier**, ne pas cliquer dans un champ. Une ligne apparait dans la liste avec le prefixe.

**A.3** Attendre 1 seconde, relever `c`. Noter `c1`.

**Attendu** : `c1` differe de `c0`. Decoder `c1` (copier le lien dans un nouvel onglet : le prefixe est restaure dans la liste) : il porte exactement le prefixe ajoute.

**Echec caracteristique** : `c1` egal a `c0`, ou le nouvel onglet affiche une liste vide. Le lien ne suit pas les mutations par bouton.

**A.4** Retirer le prefixe par le bouton de suppression de sa ligne (« Supprimer le prefixe 1 »), sans rien saisir au clavier. Attendre 1 seconde, relever `c`. Noter `c2`.

**Attendu** : `c2` ne porte plus le prefixe. Ouvert dans un nouvel onglet, le lien restaure une liste vide. `c2` est egal a `c0`.

**A.5** Refaire A.2 et A.3 avec le second bouton (le reseau englobant), puis le retirer comme en A.4.

**Attendu** : meme resultat qu'avec le premier bouton.

**A.6 (cas symetrique, saisie manuelle)** Cliquer sur « + Ajouter un prefixe », saisir `203.0.113.0/24` au clavier. Attendre 1 seconde, relever `c`.

**Attendu** : le lien porte `203.0.113.0/24`. Modifier la valeur au clavier en `198.51.100.0/24`, attendre 1 seconde : le lien porte la nouvelle valeur et plus l'ancienne. Cette voie passe par les ecouteurs `input` et `change` et doit continuer de marcher.

**A.7** Retirer la ligne saisie, attendre 1 seconde.

**Attendu** : le lien ne porte plus de prefixe.

**A.8 (lien recopie juste apres l'ouverture d'un autre lien)** Ouvrir dans un nouvel onglet le lien `c1` releve en A.3 (`/?c=` suivi de la valeur : un seul prefixe, donc la liste est loin du plafond et le bouton d'ajout reste actif). Ne pas utiliser le lien de B.3, ses 16 prefixes desactivent le bouton. **Dans la premiere seconde**, cliquer sur « + Ajouter un prefixe » et saisir `203.0.113.0/24`. Attendre 2 secondes, copier l'URL de la barre d'adresse et l'ouvrir dans un autre onglet.

**Attendu** : la liste d'origines du nouvel onglet porte `203.0.113.0/24`.

**Echec caracteristique** : le prefixe manque dans le nouvel onglet. La mise a jour du lien tombee dans la fenetre d'initialisation avait ete ecartee et jamais rejouee.

**A.9 (premier prefixe annonce)** Sur une page non degradee (section des origines autorisees sans bandeau d'avertissement), liste vide, activer un lecteur d'ecran (VoiceOver : Cmd+F5). Cliquer sur « + Ajouter un prefixe » puis taper `203.0.113.0/24` caractere par caractere.

**Attendu** : une seule annonce, « Ce blob est maintenant restreint a 1 prefixe. », au premier caractere saisi. Aucune annonce aux caracteres suivants, ni a la saisie d'un deuxieme prefixe. Ce n'est pas verifiable sans lecteur d'ecran : sans lui, le noter comme non execute. A defaut, inspecter la region `aria-live` de la section et verifier que son texte change une seule fois.

---

## Sequence B : liste partagee de plus de seize prefixes (4 minutes)

Une configuration partagee ou importee portant plus de `MAX_IP_FILTERS` (16) prefixes est **refusee** : la liste reste vide, elle n'est jamais tronquee. Le message donne le nombre recu et le maximum.

**B.1 (lien de partage)** Fabriquer un lien portant 17 prefixes. Coller ceci dans la console de la page `http://localhost:8000/` (meme encodage que `encodePublicConfig` : JSON, gzip, base64url) :

```
(async () => {
  const config = { target: "https://api.example.com", auth: "bearer", scopes: ["GET:/v1/*"], ttl: 86400,
    ipFilters: Array.from({ length: 17 }, (_, i) => `10.0.${i}.0/24`) };
  const gz = new Blob([JSON.stringify(config)]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(gz).arrayBuffer());
  const c = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  console.log(`${location.origin}/?c=${c}`);
})();
```

Copier l'URL affichee et l'ouvrir dans un nouvel onglet.

**Attendu** :
- une erreur est affichee **en ligne** (zone d'erreur du formulaire), qui commence par « Configuration partagee : liste d'origines non restauree » et contient « 17 prefixes pour un maximum de 16 » ;
- la liste d'origines est **vide**, pas tronquee a 16 ;
- le message precise que regenerer depuis cet ecran produirait un token ouvert a toute adresse.

**Echec caracteristique** : 16 lignes affichees et aucun message. C'est la troncature silencieuse, bloquante : le porteur du lien regenererait un token plus large que celui partage.

**B.2 (import)** Obtenir un blob dont la configuration decodee porte 17 prefixes (le serveur refuse deja de dechiffrer un tel blob, donc cette etape est atteignable surtout par un serveur de test ou un dev). Si aucun tel blob n'est disponible, **le noter comme non execute** plutot que de l'omettre. Sinon, le coller dans la section d'import et cliquer sur « Decoder ».

**Attendu** : un **bandeau rouge** commencant par « Import partiel, liste d'origines non restauree » avec « 17 prefixes pour un maximum de 16 ». Jamais un bandeau vert. La liste d'origines reste vide.

**B.3 (limite exacte)** Fabriquer comme en B.1 un lien portant exactement 16 prefixes (`length: 16`), l'ouvrir dans un nouvel onglet. Ce lien sert a B.3 seulement : B.1 utilise le lien a 17 prefixes, A.8 le lien `c1`.

**Attendu** : les 16 lignes sont restaurees, aucun message, et le bouton « + Ajouter un prefixe » est desactive.

**B.4 (liste dont une entree n'est pas du texte)** Fabriquer un lien avec la console, comme en B.1, mais avec `ipFilters: [{ toString: null }]` a la place de la liste de 17 prefixes. Ouvrir l'URL affichee dans un nouvel onglet.

**Attendu** :
- un bandeau d'erreur commencant par « Configuration partagee : liste d'origines non restauree », qui indique que l'entree 1 n'est pas du texte ;
- le reste du formulaire est **complet** : cible `https://api.example.com`, mode d'auth, scope `GET:/v1/*`, TTL ;
- la liste d'origines est vide.

**Echec caracteristique** : aucun message et un formulaire a moitie rempli, ou une erreur dans la console et rien de restaure.

**B.5 (filtre non representable : le lien ne se reecrit pas)** Fabriquer un lien portant un filtre de query que le formulaire ne sait pas afficher : un parametre `status` dont la liste OR melange `any` et `regex`. Le formulaire porte un seul type par liste, il le refuse (« types melanges dans la liste OR »). Coller dans la console de `http://localhost:8000/` :

```
(async () => {
  const config = { target: "https://api.example.com", auth: "bearer", ttl: 86400,
    scopes: [{ methods: ["GET"], pattern: "/v1/*",
      queryFilters: [{ param: "status", values: [{ type: "any", value: "open" }, { type: "regex", value: "clo.*" }] }] }],
    ipFilters: ["198.51.100.0/24"] };
  const gz = new Blob([JSON.stringify(config)]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(gz).arrayBuffer());
  const c = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  console.log(`${location.origin}/?c=${c}`);
})();
```

Noter la valeur de `c` de l'URL affichee comme `c_origine`, puis ouvrir cette URL dans un nouvel onglet. **Ne toucher a rien**, ne cliquer dans aucun champ. Attendre 2 secondes, puis taper `new URL(location.href).searchParams.get("c")` dans la console.

**Attendu** :
- un message d'erreur commencant par « Configuration partagee : filtre non restaurable dans le formulaire, GET:/v1/* », qui nomme le filtre « status » et finit par « produirait un token plus large » ;
- la valeur lue dans la console est **egale a `c_origine`**, caractere pour caractere.

Ce que l'etape surveille : une reecriture automatique de l'URL ferait disparaitre du lien la contrainte que le formulaire n'affiche pas. Son destinataire, croyant lire le token de l'auteur, en genererait un plus large.

**Echec caracteristique** : la valeur lue differe de `c_origine` (lien raccourci, filtre `status` absent apres decodage).

**B.6 (« Reinitialiser » suit l'ecran : le lien perd son parametre)** B.5 verifie que le lien **ne bouge pas** quand personne n'a rien touche. Cette etape verifie l'inverse, qu'il **suit l'ecran** quand l'utilisateur remplace tout. Les deux ne se contredisent pas : la garde n'ecarte que les mises a jour que la restauration declenche d'elle-meme, jamais un geste de l'utilisateur.

Ouvrir dans un nouvel onglet le lien `c1` de A.3 (un prefixe). La fenetre est courte, de l'ordre de la seconde apres l'affichage de la page : **placer le curseur sur « Reinitialiser » avant d'ouvrir le lien** (ou ouvrir le lien, puis cliquer aussitot), sans rien saisir. Cliquer sur « Reinitialiser » dans la seconde qui suit. Attendre 2 secondes, puis taper `new URL(location.href).searchParams.get("c")` dans la console.

**Attendu** : le formulaire est vide et la console rend `null` : l'URL a perdu son parametre `c`.

**Echec caracteristique** : le formulaire est vide mais `c` porte encore la configuration d'avant. Le lien recopie enverrait l'ancienne configuration sous un ecran vide. Les trois boutons de preset, « Reinitialiser » compris, echappaient a la garde.

Si le clic arrive apres la fenetre, l'etape ne prouve rien : la refaire en visant plus vite.

---

## Sequence C : dispense des journaux, reinitialisation, import et annonces (8 minutes)

Defaut couvert : apres « Reinitialiser », la case de dispense restait cochee et le blob suivant portait `allowAnyOrigin` sans que l'utilisateur le voie. Ce comportement touche le DOM et n'a pas de test automatise.

**C.1** Ouvrir l'onglet Logs. Cocher « Activer les logs », puis « Lire ces journaux depuis n'importe quelle adresse ».

**C.2** Dans la section des origines autorisees, ajouter `203.0.113.0/24`.

**C.3** Cliquer sur « Reinitialiser ».

**Attendu** : la case « Lire ces journaux depuis n'importe quelle adresse » est decochee, et la ligne de refus du bloc degrade (celle qui annonce que les journaux restent refuses) a disparu.

**C.4** Rajouter un prefixe `198.51.100.0/24`, remplir une cible (`https://api.example.com`), un scope (`GET:/v1/*`) et une valeur quelconque dans « Token / Cle API » (`test-token`) : « Reinitialiser » a vide le token et retabli le mode `bearer`, et la generation est bloquee tant que le token est vide. Aucun appel a la cible n'est fait. Cocher « Activer les logs » (la case de dispense reste decochee), puis generer le blob. Noter le blob (`#result-blob`) et la cle client affichee comme `BLOB_A` et `KEY_A`.

**C.5 (preuve par le comportement)** `/api/decode` et le lien de partage omettent le champ `logs`, ils ne peuvent donc pas montrer `allowAnyOrigin`. La preuve passe par `/logs/stream`. Arreter l'instance et la relancer avec un saut de proxy declare :

```
FGP_SALT=test FGP_LOGS_ENABLED=1 FGP_TRUSTED_PROXY_HOPS=1 pnpm run dev
```

Le sel est inchange, `BLOB_A` reste dechiffrable. Executer, en remplacant `BLOB_A` et `KEY_A` :

```
curl -sS -i -m 3 http://localhost:8000/logs/stream -H "X-FGP-Blob: BLOB_A" -H "X-FGP-Key: KEY_A" -H "X-Forwarded-For: 203.0.113.9"
```

**Attendu** : `HTTP/1.1 403` avec `"error":"ip_forbidden"`. L'adresse `203.0.113.9` est hors de `198.51.100.0/24` et la dispense est absente du blob. Refaire la meme commande avec `-H "X-Forwarded-For: 198.51.100.7"` : le flux s'ouvre (`HTTP/1.1 200`, `content-type: text/event-stream`), puis `curl` s'arrete seul au bout de 3 secondes (`-m 3`, code de sortie 28, normal).

**C.6 (controle positif de la dispense)** Dans la page, cocher « Activer les logs » puis « Lire ces journaux depuis n'importe quelle adresse », garder le prefixe `198.51.100.0/24`, regenerer. Noter `BLOB_B` et `KEY_B`, relancer la commande de C.5 avec `BLOB_B`, `KEY_B` et `X-Forwarded-For: 203.0.113.9`.

**Attendu** : `HTTP/1.1 200` et `text/event-stream`, alors que l'adresse est hors liste. Ce controle prouve que C.5 distingue bien les deux cas : sans lui, un `403` en C.5 ne dirait rien sur la dispense.

**Echec caracteristique** : case encore cochee apres C.3, `200` en C.5 (le blob portait `allowAnyOrigin` malgre la case decochee), ou `403` en C.6 (la dispense n'est pas ecrite dans le blob).


**C.7 (l'import decoche la dispense)** Relancer sans `FGP_TRUSTED_PROXY_HOPS` (retour a la commande du prerequis). Dans l'onglet Logs, cocher « Activer les logs » puis « Lire ces journaux depuis n'importe quelle adresse ». Dans la section d'import, coller `BLOB_A` avec `KEY_A` (blob porteur de `198.51.100.0/24`) et cliquer sur « Decoder ».

**Attendu** :
- la case « Lire ces journaux depuis n'importe quelle adresse » est **decochee** ;
- la note sous la case est repassee sur « Decochee, la consultation des journaux suit la liste d'origines du blob. » ;
- le message de confirmation se termine par « La lecture des journaux depuis n'importe quelle adresse a ete decochee : le blob decode ne dit pas si elle etait autorisee, et le defaut ferme. » ;
- « Activer les logs » est reste coche.

**Echec caracteristique** : case encore cochee apres l'import, ou note encore sur l'etat « ouverte ». Un blob regenere ensuite porterait `allowAnyOrigin`.

**Attendu aussi** : sans avoir coche la dispense au prealable, le message ne mentionne pas le decochage.

**C.8 (la page des journaux annonce les refus)** Relancer avec `FGP_TRUSTED_PROXY_HOPS=1`. Le navigateur n'envoie aucun `X-Forwarded-For` : sur `BLOB_A` (sans dispense), `/logs/stream` lui repond `403 ip_forbidden` et la page n'a pas de flux, l'annonce ne peut pas s'observer. Utiliser `BLOB_B` et `KEY_B` de C.6 (blob filtre sur `198.51.100.0/24`, logs actifs, dispense `allowAnyOrigin` presente) : la dispense saute la resolution de l'origine pour le flux, le navigateur le lit donc sans origine autorisee. Ouvrir `/logs` avec `BLOB_B` et `KEY_B`, lecteur d'ecran actif, attendre que le flux soit ouvert. Emettre ensuite une requete proxy depuis une origine hors liste, origine etablie (le filtre de la route proxy ne connait pas la dispense) :

```
curl -sS -i http://localhost:8000/v1/test -H "X-FGP-Blob: BLOB_B" -H "X-FGP-Key: KEY_B" -H "X-Forwarded-For: 203.0.113.9"
```

Elle est refusee en `403 ip_forbidden` et journalisee, donc poussee dans le flux ouvert.

**Attendu** : la region live annonce « Nouvelle requete, dont 1 refusee pour origine. ». Avec plusieurs refus dans la meme salve : « N nouvelles requetes, dont N refusees pour origine ». La ligne de la liste reste en `aria-hidden`, c'est la region qui porte l'annonce. Sans lecteur d'ecran, lire le texte de l'element `#logs-announce` dans la console apres la requete.

**Echec caracteristique** : « Nouvelle requete. » seul, le refus passe pour une requete ordinaire.


**C.9 (premiere annonce composee sur une page degradee)** Garder l'instance lancee avec `FGP_TRUSTED_PROXY_HOPS=1` (celle de C.8). Le navigateur n'envoie pas `X-Forwarded-For` : la page se declare degradee, la section des origines autorisees affiche « Cette instance ne sait pas d'ou viennent vos appels ». Recharger `http://localhost:8000/` pour repartir d'une liste vide, lecteur d'ecran actif. Cliquer sur « + Ajouter un prefixe » et taper `203.0.113.0/24`.

**Attendu** : une seule annonce, qui contient les deux phrases dans cet ordre, l'action puis l'avertissement : « Ce blob est maintenant restreint a 1 prefixe. Attention : cette instance refusera les requetes de ce blob. Le refus vient de la configuration de l'instance, pas de votre blob. Voir l'avertissement en haut de la section. » Sans lecteur d'ecran, lire le texte de l'element `#ip-filters-status` (region `aria-live`) apres la saisie : les deux phrases doivent s'y trouver, dans cet ordre.

**Echec caracteristique** : la region ne porte que l'avertissement. La seconde ecriture avait ecrase la premiere et la confirmation de la restriction n'etait jamais entendue.

---

## Rapport

Pour chaque sequence, noter : executee ou non, resultat, et l'etape en cas d'echec. Signaler explicitement les etapes non executees, en particulier B.2 si aucun blob a 17 prefixes n'etait disponible et A.2 a A.5 si les boutons d'adresse vue n'apparaissaient pas.
