# Recette manuelle : filtrage IP du blob, lien de partage et refus de liste

**Auteur** : testeur / QA
**Ref AC** : serie AC-63 a AC-68 de `docs/acceptance-criteria.md`
**Duree totale** : environ 10 minutes, sequences A et B.

## A quoi sert ce document

Il couvre **ce que les tests automatises ne peuvent pas atteindre**, et rien d'autre. Chaque etape s'execute dans l'ordre, sans connaissance prealable, avec un resultat attendu binaire.

Raison de la non-automatisation : la sequence A verifie du cablage d'ecouteurs DOM. Les boutons d'ajout et de retrait de prefixe ecrivent la valeur par script, sans emettre `input` ni `change`. Il n'y a rien de pur a extraire dans un module testable, et `tsconfig.json` type-checke les tests sous la configuration serveur, donc le code qui touche le DOM ne s'y teste pas. La regression ne se voit qu'au navigateur.

Defaut que la sequence A garde : l'utilisateur voyait ses filtres a l'ecran et copiait un lien qui ne les portait pas. Le correctif est un abonnement a `ipFilters.onChange` dans `src/ui/client/share-config.ts`, branche sur `renumber()`, seul point de passage de toute mutation de la liste.

## Prerequis

```
FGP_SALT=<valeur quelconque> pnpm run dev
```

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

---

## Sequence B : liste partagee de plus de seize prefixes (4 minutes)

Une configuration partagee ou importee portant plus de `MAX_IP_FILTERS` (16) prefixes est **refusee** : la liste reste vide, elle n'est jamais tronquee. Le message donne le nombre recu et le maximum.

**B.1 (lien de partage)** Fabriquer un lien portant 17 prefixes. Le plus simple : generer un lien avec 16 prefixes distincts (`10.0.0.0/24` a `10.0.15.0/24`), puis, dans la console, encoder une configuration a 17 entrees avec la meme fonction que la page (`encodePublicConfig`), ou demander au dev un lien de test. Ouvrir ce lien dans un nouvel onglet.

**Attendu** :
- une erreur est affichee **en ligne** (zone d'erreur du formulaire), qui commence par « Configuration partagee : liste d'origines non restauree » et contient « 17 prefixes pour un maximum de 16 » ;
- la liste d'origines est **vide**, pas tronquee a 16 ;
- le message precise que regenerer depuis cet ecran produirait un token ouvert a toute adresse.

**Echec caracteristique** : 16 lignes affichees et aucun message. C'est la troncature silencieuse, bloquante : le porteur du lien regenererait un token plus large que celui partage.

**B.2 (import)** Obtenir un blob dont la configuration decodee porte 17 prefixes (le serveur refuse deja de dechiffrer un tel blob, donc cette etape est atteignable surtout par un serveur de test ou un dev). Si aucun tel blob n'est disponible, **le noter comme non execute** plutot que de l'omettre. Sinon, le coller dans la section d'import et cliquer sur « Decoder ».

**Attendu** : un **bandeau rouge** commencant par « Import partiel, liste d'origines non restauree » avec « 17 prefixes pour un maximum de 16 ». Jamais un bandeau vert. La liste d'origines reste vide.

**B.3 (limite exacte)** Ouvrir un lien portant exactement 16 prefixes.

**Attendu** : les 16 lignes sont restaurees, aucun message, et le bouton « + Ajouter un prefixe » est desactive.

---

## Rapport

Pour chaque sequence, noter : executee ou non, resultat, et l'etape en cas d'echec. Signaler explicitement les etapes non executees, en particulier B.2 si aucun blob a 17 prefixes n'etait disponible et A.2 a A.5 si les boutons d'adresse vue n'apparaissaient pas.
