# Spec UI : filtrage IP du blob (section « Origine des appels »)

Source décidante : `docs/adr/0012-filtrage-ip-du-blob.md` (lu, présent dans l'arbre). Le copy est indicatif, le PO tranche les formulations. Les classes sont celles du thème Tailwind 4 du projet (`src/ui/tailwind.css`), plus des classes déjà utilisées ailleurs dans `src/ui/`.

## 1. Décisions de design

1. **Pattern de liste : celui des headers d'auth, pas celui des blocs de filtres.** `CustomHeadersSection` / `auth-headers.ts` est la seule liste plate avec plafond du projet (compteur `n / 8`, `ADD_BTN_CLASS`, `REMOVE_BTN_CLASS`, `role="status"` sr-only, renumérotation, gestion du focus). Les blocs de `form-scopes` et `query-filters.ts` sont des cartes composites faites pour des filtres imbriqués : trop lourds pour une chaîne par ligne. Pas de troisième pattern, c'est un deuxième usage du pattern headers.
2. **Écart assumé avec les headers : la liste peut être vide.** Les headers gardent une ligne minimum. Ici zéro ligne est l'état par défaut et l'état correct, c'est ce qui porte l'opt-in. Le bouton de suppression n'est donc jamais désactivé.
3. **Section repliable `<details>` fermée par défaut**, comme `ByokSection`. Un badge d'état dans le `<summary>` reste visible fermé : c'est lui qui répond au besoin n°4.
4. **L'état dégradé est un bloc à part entière, en haut du panneau, avant la saisie**, et il remonte à deux autres endroits : badge du `<summary>` et récapitulatif juste au-dessus du bouton Générer. Il ne bloque pas la génération (le blob est valide et fonctionnera dès que l'opérateur aura corrigé), mais il ne peut pas passer inaperçu.
5. **Granularité de l'ajout : deux boutons, pas un bouton plus un sélecteur.** Chaque bouton porte la valeur exacte qu'il ajoute. Pas d'état caché à lire avant de cliquer.

## 2. Wireframes

### 2.1 Fermé, état par défaut (opt-in lisible sans ouvrir)

```
> Restreindre l'origine des appels   [ Aucune restriction ]
```

### 2.2 Ouvert, liste vide, IP résolue

```
v Restreindre l'origine des appels   [ Aucune restriction ]
+--------------------------------------------------------+
| Optionnel. Sans préfixe, ce blob est utilisable depuis |
| n'importe quelle adresse.                              |
|                                                        |
| Adresse vue par le serveur pour ce navigateur          |
| 203.0.113.7                                            |
| [Ajouter 203.0.113.7/32] [Ajouter 203.0.113.0/24]      |
| /32 : cette adresse seule. /24 : le réseau, 256 adr... |
| C'est l'adresse de ce navigateur. Pour un CI, ...      |
|                                                        |
| Préfixes autorisés                              0 / 16 |
| +- - - - - - - - - - - - - - - - - - - - - - - - - -+ |
| (i) Aucune restriction d'origine.                    | |
| +- - - - - - - - - - - - - - - - - - - - - - - - - -+ |
| + Ajouter un préfixe                                   |
| Un préfixe CIDR par ligne ...                          |
+--------------------------------------------------------+
```

### 2.3 Ouvert, état dégradé avec au moins un préfixe (niveau danger)

```
v Restreindre l'origine des appels  [ 2 préfixes ] [ Refusé par l'instance ]
+--------------------------------------------------------+
|##(!) Un blob avec ce filtre sera refusé par cette     #|
|##    instance                                         #|
|##  Cette instance reçoit X-Forwarded-For ou X-Real-IP  #|
|##  sans être configurée pour leur faire confiance ...  #|
|##  Le refus vient de la configuration de l'instance,   #|
|##  pas de votre blob.                                  #|
|##  Correction côté opérateur : FGP_TRUSTED_PROXY_HOPS. #|
|##  [Copier ce message pour l'opérateur]                #|
|                                                        |
| Adresse vue par le serveur pour ce navigateur          |
| Non déterminée                                         |
|   (pas de bouton d'ajout, pas d'adresse du pair)       |
|                                                        |
| Préfixes autorisés                              2 / 16 |
| [ 198.51.100.0/24      ] [poubelle]                    |
| [ 192.0.2.0/24         ] [poubelle]                    |
| + Ajouter un préfixe                                   |
+--------------------------------------------------------+
...
(!) Ce blob portera un filtre IP et cette instance le refusera   <- au-dessus de [Générer]
    pour l'instant. Le refus vient de l'instance, ...
[ Générer ]
```

Le même bloc en niveau caution quand la liste est vide : même contenu, titre « Cette instance ne sait pas d'où viennent vos appels », rampe ambre au lieu de rouge. L'utilisateur est prévenu avant d'avoir saisi quoi que ce soit.

## 3. États

### 3.1 Bloc « adresse vue » (`#ip-seen`)

L'adresse est résolue par le serveur **au rendu de la page** et écrite dans le HTML. Il n'y a ni appel client, ni état de chargement, ni état d'erreur réseau : l'état est connu dès le premier octet et ne change plus jusqu'au rechargement. Trois états de rendu :

| État (`data-state`, posé par le serveur) | Affichage | Boutons d'ajout |
|---|---|---|
| `ok` | adresse en mono, `select-all`, note « Relevée au chargement de la page. Rechargez-la si vous changez de réseau. » | rendus, labellisés avec la valeur |
| `ok` + adresse privée ou loopback | idem, plus HINT : « Adresse privée : vous êtes probablement en local ou derrière un réseau interne non déclaré. » | rendus |
| `untrusted` (dégradé : résolution non digne de confiance, ADR D4 cas 3), avec une `cause` : `provenance` ou `hops` (§3.2) | « Non déterminée » et une phrase renvoyant au bloc d'alerte au-dessus | **non rendus** |
| `unknown` (aucune adresse de pair lisible, ne devrait pas arriver sur un vrai serveur) | « Non déterminée », « Le serveur n'a pas pu lire l'adresse de la connexion. » | **non rendus** |

`unknown` n'est **pas** un état dégradé au sens du §3.2 : sa cause n'est pas un réglage de `FGP_TRUSTED_PROXY_HOPS`, il n'y a donc ni bloc `#ip-degraded`, ni avertissement sous le bouton Générer, ni badge « Refusé par l'instance », ni consigne sur les sauts de proxy. Son seul rendu est la ligne de `#ip-seen` du tableau ci-dessus. Aucun message d'opérateur à copier non plus : on n'a aucune correction à prescrire.

Quand la résolution n'aboutit pas (`untrusted` ou `unknown`), ce n'est pas un chargement qui échoue : c'est un rendu différent. Le serveur n'émet alors **ni adresse, ni bouton d'ajout dans le HTML**, pas des éléments cachés par `hidden`. Une adresse absente du DOM ne peut ni fuiter, ni être ajoutée par erreur.

Règle dure : **en état `untrusted`, on n'affiche jamais l'adresse du pair.** Derrière un proxy non déclaré c'est celle du proxy, la même pour tout le monde (ADR D4). L'afficher inviterait à la mettre dans la liste, ce que l'ADR cherche précisément à empêcher. La saisie manuelle reste possible dans tous les états.

Les boutons d'ajout sont en `aria-disabled="true"` (pas `disabled`) quand l'entrée est déjà dans la liste ou que le plafond est atteint, voir §7.3 pour la raison.

### 3.2 Bloc dégradé (`#ip-degraded`)

| `data-severity` | Condition | Titre |
|---|---|---|
| absent (`hidden`) | pas dégradé | n/a |
| `caution` | dégradé et 0 ligne non vide | « Cette instance ne sait pas d'où viennent vos appels » |
| `danger` | dégradé et au moins 1 ligne non vide | « Un blob avec ce filtre sera refusé par cette instance » |

« Dégradé » veut dire `seen.state === "untrusted"`, et rien d'autre. `unknown` n'est pas dégradé : le bloc n'est pas rendu.

Le bloc existe en deux variantes selon `seen.cause`, car les deux causes se corrigent dans des sens opposés :

| `cause` | Constat affiché | Consigne à l'opérateur |
|---|---|---|
| `provenance` | l'instance reçoit `X-Forwarded-For` ou `X-Real-IP` sans être configurée pour s'y fier | positionner `FGP_TRUSTED_PROXY_HOPS` au nombre de proxys de confiance (par exemple `1`) |
| `hops` | `FGP_TRUSTED_PROXY_HOPS` déclare des proxys, mais le `X-Forwarded-For` de la requête est absent, illisible ou plus court que ce nombre | vérifier que la variable ne dépasse pas le nombre réel de proxys et que le proxy pose bien l'en-tête ; si la variable est déjà juste, la baisser ne change rien |

La phrase « positionner `FGP_TRUSTED_PROXY_HOPS` » est réservée à `provenance`. Elle enverrait un opérateur qui a sur-déclaré en déclarer davantage. Le message copiable pour l'opérateur suit la même variante.

La sévérité se pilote par l'état du formulaire, pas par un événement (même doctrine que l'alerte deny-by-default de `query-filters.ts`).

### 3.3 Badges du `<summary>`

| Condition | Badge | Classes |
|---|---|---|
| 0 ligne non vide | « Aucune restriction » | gris, voir §5 |
| n ≥ 1 | « 1 préfixe » / « n préfixes » | fgp |
| n ≥ 1 et dégradé | badge ci-dessus plus « Refusé par l'instance » | ambre |

### 3.4 Ligne de liste

Deux états : normale, erreur (`aria-invalid="true"` plus message rouge sous la ligne). Il n'y a pas d'avertissement non bloquant par ligne : un préfixe `/0` est une erreur (code `zero-length`, §7.1), il bloque la génération.

### 3.5 Plafond

À 16 : `#btn-add-ip-filter` en `disabled`, compteur `16 / 16` en `font-medium text-amber-700 dark:text-amber-300`, hint remplacé par « Maximum de 16 préfixes atteint. Supprimez une ligne pour en ajouter une autre. ».

## 4. Contrat de données : rendu serveur, aucune route

Pas de `GET /api/client-ip`. La page de configuration est rendue côté serveur et connaît l'adresse au moment du rendu. `ConfigPage` reçoit une valeur déjà résolue et la passe à `IpFiltersSection` :

```ts
type IpSeen =
  | { state: "ok"; ip: string; single: string; enclosing: string; isPrivate: boolean }
  | { state: "untrusted"; cause: "provenance" | "hops" }
  | { state: "unknown" };

IpFiltersSection({ seen }: { seen: IpSeen })
```

Le JSX rend directement le texte et les boutons d'ajout selon `seen.state` (voir §5). Le client ne fait que lire des attributs du DOM : `#ip-seen` porte `data-state`, et chaque bouton d'ajout porte `data-cidr` avec sa valeur.

Points qui comptent :

- **Une seule lecture de la résolution.** `state` doit sortir de la même fonction que celle du proxy (ADR D4), pas d'une réimplémentation. Sinon l'UI affirme un refus que la production n'applique pas, ou l'inverse. C'est le même principe que `checkRequestAccess`.
- **Les préfixes sont calculés côté serveur**, au rendu. Pas de parsing IPv6 dans le navigateur. Granularité englobante : `/24` en IPv4, `/64` en IPv6 (validé). Une adresse IPv4 mappée en IPv6 ressort déjà normalisée en v4.
- **En-tête de réponse de la page : `Cache-Control: private, no-store`.** Sinon un cache intermédiaire servirait à un visiteur l'adresse d'un autre. `no-store` évite aussi le bfcache du navigateur, qui afficherait une adresse périmée au retour arrière.
- **Conséquence UI : l'adresse est figée au chargement.** D'où la note « Relevée au chargement de la page ». Pas de bouton Actualiser, un rechargement suffit.
- **Limite à assumer dans le copy.** Le constat porte sur la requête de ce navigateur. Un CI qui appelle en direct peut être résolu normalement, et inversement un navigateur résolu ne prouve rien sur le chemin du CI. D'où les deux phrases de contexte du §6.

## 5. Structure JSX et classes

Constantes à ajouter dans `src/ui/config/constants.ts` (le gabarit d'alerte existant est en `p-2 text-xs`, trop discret pour un état de premier plan, et Tailwind ne fusionne pas deux classes de padding en conflit, donc on ne surcharge pas, on définit un gabarit bloc) :

```ts
export const ALERT_BLOCK_CLASS =
  "flex items-start gap-3 rounded-md border border-l-4 p-3 text-sm " +
  "data-[severity=caution]:border-amber-200 data-[severity=caution]:border-l-amber-500 " +
  "data-[severity=caution]:bg-amber-50 data-[severity=caution]:text-amber-900 " +
  "dark:data-[severity=caution]:border-amber-700 dark:data-[severity=caution]:border-l-amber-500 " +
  "dark:data-[severity=caution]:bg-amber-900/30 dark:data-[severity=caution]:text-amber-200 " +
  "data-[severity=danger]:border-red-300 data-[severity=danger]:border-l-red-500 " +
  "data-[severity=danger]:bg-red-50 data-[severity=danger]:text-red-900 " +
  "dark:data-[severity=danger]:border-red-700 dark:data-[severity=danger]:border-l-red-500 " +
  "dark:data-[severity=danger]:bg-red-900/30 dark:data-[severity=danger]:text-red-200";

export const SECONDARY_BTN_CLASS =
  "inline-flex items-center gap-1.5 rounded-md border border-fgp-500 bg-white px-3 py-1.5 text-sm font-medium text-fgp-700 hover:bg-fgp-50 focus:outline-hidden focus:ring-2 focus:ring-fgp-500 focus:ring-offset-2 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:hover:bg-white dark:bg-gray-800 dark:border-fgp-500 dark:text-fgp-200 dark:hover:bg-gray-700 dark:aria-disabled:hover:bg-gray-800 dark:focus:ring-offset-gray-900";
```

Un seul élément porte les deux sévérités, piloté par `data-severity`. Pas de bascule de classes en JS, donc pas de classe orpheline à oublier de retirer.

Le titre est en `font-semibold`, le texte en `text-sm`. La couleur ne porte jamais seule le niveau : le titre diffère en mots entre `caution` et `danger` (WCAG 1.4.1) et le badge du `<summary>` est textuel.

```tsx
import { AlertInfoIcon, AlertTriangleIcon, TrashIcon } from "./icons.tsx";

export function IpFiltersSection({ seen }: { seen: IpSeen }) {
  return (
    <details
      id="ip-filters-details"
      class="group rounded-md border border-gray-200 dark:border-gray-700"
    >
      <summary
        class="flex flex-wrap cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-fgp-700 hover:text-fgp-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-fgp-500 focus-visible:ring-offset-2 rounded-md dark:text-fgp-300 dark:focus-visible:ring-offset-gray-900 [&::-webkit-details-marker]:hidden"
      >
        <svg
          class="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
          viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"
        >
          {/* même chevron que ByokSection */}
        </svg>
        <span class="min-w-0 flex-1">Restreindre l'origine des appels</span>

        <span
          id="ip-filters-badge"
          class="shrink-0 whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 data-[active=true]:bg-fgp-100 data-[active=true]:text-fgp-800 dark:bg-gray-700 dark:text-gray-200 dark:data-[active=true]:bg-fgp-900/60 dark:data-[active=true]:text-fgp-200"
          data-active="false"
        >
          Aucune restriction
        </span>
        <span
          id="ip-filters-refused-badge"
          hidden
          class="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
        >
          Refusé par l'instance
        </span>
      </summary>

      <div id="ip-filters-panel" class="px-4 pb-4 pt-1 [&>*+*]:mt-4">
        <p id="ip-filters-intro" class="text-sm text-gray-600 dark:text-gray-300">
          Optionnel. Sans préfixe, ce blob est utilisable depuis n'importe quelle adresse.
        </p>

        {/* 1. Etat dégradé, premier élément après l'intro. Rendu SEULEMENT si
            seen.state === "untrusted" (`{seen.state === "untrusted" && <DegradedBlock cause={seen.cause} />}`),
            jamais pour "ok" ni pour "unknown" : décision serveur, au rendu, l'élément est
            absent du HTML et non masqué. Le client ne fait que piloter data-severity selon
            le nombre de lignes. Le paragraphe de constat et le paragraphe de consigne
            ci-dessous existent en deux variantes selon seen.cause, voir §3.2 : le JSX
            montre la variante "provenance". */}
        <div
          id="ip-degraded"
          data-severity="caution"
          aria-labelledby="ip-degraded-title"
          class={ALERT_BLOCK_CLASS}
        >
          <AlertTriangleIcon />  {/* h-4 w-4 shrink-0, mt-0.5 à ajouter au conteneur de l'icône */}
          <div class="min-w-0 flex-1 space-y-2">
            <p id="ip-degraded-title" class="font-semibold"></p>
            <p>
              Cette instance reçoit des en-têtes de proxy (<code class="font-mono">X-Forwarded-For</code>{" "}
              ou <code class="font-mono">X-Real-IP</code>) sans être configurée pour leur faire confiance.
              Elle ne peut donc pas savoir qui appelle : tout blob qui porte un filtre IP est refusé en 403{" "}
              <code class="font-mono">ip_forbidden</code>, quelle que soit la liste.
            </p>
            <p class="font-medium">
              Le refus vient de la configuration de l'instance, pas de votre blob. Votre liste peut être juste.
            </p>
            <p>
              Seul l'opérateur qui déploie FGP peut corriger : il doit positionner{" "}
              <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code> au nombre de proxys de confiance placés
              devant l'instance (par exemple <code class="font-mono">1</code> derrière un seul reverse proxy).
              Si ce n'est pas vous, transmettez-lui ce message. Vous pouvez générer le blob dès maintenant :
              il fonctionnera sans changement une fois l'instance corrigée.
            </p>
            <p class="text-xs opacity-90">
              Constat fait sur la requête de ce navigateur. Un appel direct, sans proxy, peut être résolu
              normalement.
            </p>
            <button type="button" id="btn-copy-operator-note" class={SECONDARY_BTN_CLASS}>
              Copier ce message pour l'opérateur
            </button>
          </div>
        </div>

        {/* 2. Adresse vue */}
        {/* Rendu serveur : le contenu dépend de seen.state, rien n'est masqué par `hidden`. */}
        <div id="ip-seen" data-state={seen.state}
             class="rounded-md border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/50">
          <p id="ip-seen-label" class="text-xs font-medium text-gray-700 dark:text-gray-300">
            Adresse vue par le serveur pour ce navigateur
          </p>

          {seen.state === "ok" ? (
            <>
              <p id="ip-seen-value" aria-labelledby="ip-seen-label"
                 class="mt-1 font-mono text-sm text-gray-900 select-all break-all dark:text-gray-100">
                {seen.ip}
              </p>
              <p class={HINT_CLASS}>
                Relevée au chargement de la page. Rechargez-la si vous changez de réseau.
              </p>
              {seen.isPrivate && (
                <p class={HINT_CLASS}>
                  Adresse privée : vous êtes probablement en local ou derrière un réseau interne non déclaré.
                </p>
              )}
              <div class="mt-3 flex flex-wrap gap-2">
                <button type="button" id="btn-ip-add-single" data-cidr={seen.single}
                        aria-describedby="ip-seen-granularity" class={SECONDARY_BTN_CLASS}>
                  Ajouter <code class="font-mono">{seen.single}</code>
                </button>
                <button type="button" id="btn-ip-add-enclosing" data-cidr={seen.enclosing}
                        aria-describedby="ip-seen-granularity" class={SECONDARY_BTN_CLASS}>
                  Ajouter <code class="font-mono">{seen.enclosing}</code>
                </button>
              </div>
              <p id="ip-seen-granularity" class={HINT_CLASS}>
                La première valeur autorise cette adresse seule. La seconde autorise tout le réseau, donc aussi
                d'autres machines, éventuellement d'autres clients de votre fournisseur.
              </p>
              <p class={HINT_CLASS}>
                C'est l'adresse de ce navigateur. Un CI sort en général par une autre adresse : utilisez alors la
                plage publiée par son fournisseur.
              </p>
            </>
          ) : (
            <>
              <p id="ip-seen-value" aria-labelledby="ip-seen-label"
                 class="mt-1 text-sm font-medium text-gray-900 dark:text-gray-100">
                Non déterminée
              </p>
              <p class={HINT_CLASS}>
                {seen.state === "untrusted"
                  ? "L'instance ne peut pas la déterminer de façon fiable, voir l'avertissement ci-dessus."
                  : "Le serveur n'a pas pu lire l'adresse de la connexion."}
              </p>
            </>
          )}
        </div>

        {/* 3. Liste */}
        <fieldset id="ip-filters-fieldset">
          <legend class="sr-only">Préfixes CIDR autorisés</legend>
          <div class="mb-2 flex items-baseline justify-between gap-3">
            <span aria-hidden="true" class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Préfixes autorisés
            </span>
            <span id="ip-filters-count"
                  class="text-xs tabular-nums text-gray-500 dark:text-gray-400">
              0 / 16
            </span>
          </div>

          <div id="ip-filters-empty"
               class="flex items-start gap-2 rounded-md border border-dashed border-gray-300 p-3 text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300">
            <AlertInfoIcon />
            <span>Aucune restriction d'origine. N'importe quelle adresse pourra utiliser ce blob.</span>
          </div>

          <div id="ip-filters-list" class="space-y-3"></div>

          <button type="button" id="btn-add-ip-filter" class={ADD_BTN_CLASS}>
            + Ajouter un préfixe
          </button>

          <p id="ip-filters-active-note" hidden class={HINT_CLASS}>
            Ce blob ne sera utilisable que depuis ces adresses. Toute autre origine reçoit un 403.
          </p>
          <p id="ip-filters-hint" class={HINT_CLASS}>
            Un préfixe CIDR par ligne, IPv4 ou IPv6 : <code class="font-mono">203.0.113.0/24</code>,{" "}
            <code class="font-mono">2001:db8::/32</code>. Pas de nom d'hôte, pas de motif. Maximum 16 préfixes.
          </p>

          <span id="ip-filters-status" class="sr-only" role="status" aria-live="polite"></span>
        </fieldset>
      </div>
    </details>
  );
}
```

### 5.1 Ligne de liste (template cloné, comme `data-header-row`)

```tsx
<div data-ip-row data-ip-uid="p1" class="flex flex-wrap items-start gap-2">
  <div class="min-w-[12rem] flex-1">
    <label for="ip-filter-p1" class="sr-only">Préfixe 1</label>
    <input
      type="text"
      id="ip-filter-p1"
      data-ip-input
      maxlength={64}
      placeholder="203.0.113.0/24"
      autocomplete="off"
      autocapitalize="none"
      spellcheck={false}
      class={FIELD_CLASS}
    />
  </div>
  <button type="button" data-ip-remove aria-label="Supprimer le préfixe 1" class={REMOVE_BTN_CLASS}>
    <TrashIcon />
  </button>
  {/* message d'erreur injecté ici, voir 5.2 */}
</div>
```

`FIELD_CLASS` porte déjà les styles `aria-[invalid=true]:`. Pas de `inputmode` : `decimal` casserait la saisie IPv6.

### 5.2 Messages sous la ligne

Erreur, mêmes classes que `auth-headers.ts` : `w-full flex items-start gap-1.5 text-xs text-red-700 dark:text-red-300` avec l'icône triangle. Pas de variante ambre : aucun refus de ligne n'est non bloquant. Un `<p data-ip-message>` par ligne, `id="ip-message-{uid}"`, référencé par `aria-describedby` de l'input.

### 5.3 Récapitulatif avant génération (`#ip-generate-warning`)

À placer **immédiatement au-dessus du bouton Générer**, dans `GenerateSection`, hors du `<details>` pour rester visible section fermée. Visible quand dégradé et au moins une ligne non vide.

```tsx
<div id="ip-generate-warning" hidden data-severity="danger" class={ALERT_BLOCK_CLASS}>
  <AlertTriangleIcon />
  <p>
    Ce blob porte un filtre IP et cette instance le refusera pour l'instant. Le refus vient de
    l'instance, pas de votre blob : {/* variante "provenance" ; en "hops" : « l'opérateur doit
    vérifier FGP_TRUSTED_PROXY_HOPS (jamais plus de sauts que de proxys réels) et le
    X-Forwarded-For que pose son proxy » */}l'opérateur doit positionner{" "}
    <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code>.{" "}
    <a href="#ip-filters-details" id="ip-generate-warning-link"
       class="font-medium underline focus:outline-hidden focus:ring-2 focus:ring-fgp-500 rounded-sm">
      Voir le détail
    </a>
  </p>
</div>
```

Le bouton Générer reçoit `aria-describedby="ip-generate-warning"` tant que le bloc est visible, retiré sinon. Le lien ouvre le `<details>` (`details.open = true`) et envoie le focus sur `#ip-degraded` (`tabindex="-1"` à ajouter au bloc pour qu'il soit focalisable par script).

## 6. Textes d'état de l'adresse vue

Voir le JSX du §5 : les textes y sont rendus par le serveur selon `seen.state`. Il n'y a plus de table de bascule côté client, plus d'état de chargement, plus d'état d'erreur réseau.

Une ligne ajoutée au bloc dégradé quand les journaux sont en jeu, voir §11.3.

## 7. Comportement client (pour le dev)

Module suggéré `src/ui/client/ip-filters.ts`, sur le modèle de `auth-headers.ts` (`setupIpFilters()` qui retourne `readEntries`, `setEntries`, `validate`, `reset`).

### 7.1 Validation

Un seul validateur pur, partagé avec le serveur (le client importe déjà `checkHeaderName` depuis `../../auth/spec.ts`, même précédent). Sans cela le client accepte ce que le déchiffrement refusera. Validation au `blur` de la ligne et à `validate()` avant génération, pas à chaque frappe (comme les headers). Codes de refus et messages indicatifs :

| Code | Message |
|---|---|
| `empty` | « Saisissez un préfixe CIDR ou supprimez cette ligne. » |
| `hostname` (contient des lettres hors hexa/`:`) | « Les noms d'hôte ne sont pas acceptés. Saisissez un préfixe CIDR, par exemple 203.0.113.0/24. » |
| `missing-length` | « Précisez la longueur du préfixe : /32 pour une adresse IPv4 seule, /128 pour IPv6 (203.0.113.7/32). » |
| `invalid-address` | « Adresse invalide. » |
| `invalid-length` | « Longueur de préfixe invalide : 1 à 32 en IPv4, 1 à 128 en IPv6. » |
| `zero-length` | « Un préfixe /0 autorise toutes les adresses de sa famille : il ne restreint rien, FGP le refuse. » |
| `host-bits` | « Les bits au-delà de la longueur du préfixe doivent être nuls. Utilisez {forme corrigée}. » |
| `mapped-v4` | « Préfixe IPv6 mappé IPv4 : l'adresse source est normalisée, saisissez directement le préfixe IPv4. » |
| `too-long` | « Préfixe limité à 64 caractères. » |
| `duplicate` | « Ce préfixe est déjà dans la liste (ligne N). » |

Tous ces refus sont bloquants : le validateur de `src/middleware/ip-filter.ts` (`checkIpFilterEntry`) les rend en erreur et la génération est bloquée. Bornes de longueur : de 1 à 32 (IPv4) et de 1 à 128 (IPv6). Zéro est exclu parce qu'un `/0` ne contraint rien, c'est le filtre qui a l'air de restreindre et n'en fait rien. Pas d'avertissement non bloquant. Les messages ci-dessus reprennent ceux du client (`issueMessage` dans `src/ui/client/ip-filters.ts`), qui font foi.

Décisions déjà tenues par le code, qui closent les deux questions que cette spec posait au PO : une adresse nue sans `/n` est refusée (`missing-length`), et les bits d'hôte non nuls (`203.0.113.7/24`) sont refusés avec la forme corrigée (`host-bits`).

### 7.2 Ligne vide à la génération

Une ligne laissée vide est une erreur (`empty`), pas ignorée en silence, sinon le compteur affiche une ligne que le blob ne porte pas. `validate()` ouvre le `<details>` **avant** de focaliser la première ligne invalide : un `focus()` dans un `<details>` fermé est sans effet.

### 7.3 Boutons d'ajout depuis l'adresse vue

- Valeur déjà présente ou plafond atteint : `aria-disabled="true"`, le clic est ignoré et annoncé. On n'utilise **pas** `disabled` : après le clic, le bouton passerait en doublon et le focus tomberait sur `body` pour un utilisateur clavier.
- Le focus **reste sur le bouton cliqué**. L'ajout est confirmé par `#ip-filters-status`, la ligne apparaît juste dessous.
- Libellés : `Ajouter 203.0.113.7/32` et `Ajouter 203.0.113.0/24`. Nom accessible complété par `aria-describedby="ip-seen-granularity"`.

**Presets Scalingo (`#ip-presets`).** Bloc séparé, entre `#ip-seen` et la liste, rendu dans tous les états. Même gabarit et mêmes règles de focus et d'`aria-disabled` que ci-dessus. Un clic ajoute plusieurs lignes et produit une seule annonce. Le bouton passe en `aria-disabled` quand toutes les adresses de la région sont présentes, ou quand la place manque pour celles qui restent.

### 7.4 Ajout, suppression, focus

Même logique que `auth-headers.ts` : ajout focalise l'input de la nouvelle ligne ; suppression focalise le bouton supprimer de la ligne suivante, sinon de la précédente, sinon `#btn-add-ip-filter` ; renumérotation des `aria-label` et des `for`/`id` à chaque changement. `#ip-filters-empty` est visible si et seulement s'il y a 0 ligne ; `#ip-filters-active-note` si et seulement s'il y a au moins 1 ligne.

### 7.5 Annonces (`#ip-filters-status`, `role="status"`, polite)

Utiliser le même `announce()` que les headers (caractère de largeur nulle pour ré-annoncer un message identique).

- Ajout : « Préfixe 3 ajouté. 3 préfixes sur 16. »
- Suppression : « Préfixe 2 supprimé. 2 préfixes sur 16. »
- Dernière ligne supprimée : « Préfixe 1 supprimé. Plus aucun préfixe : le blob n'est plus restreint. »
- Premier préfixe saisi : « Ce blob est maintenant restreint à 1 préfixe. »
- Doublon refusé : « Ce préfixe est déjà dans la liste. »
- Plafond : « Maximum de 16 préfixes atteint. »
- Preset sur liste vide : « 3 adresses de osc-fr1 ajoutées. Ce blob est maintenant restreint à 3 préfixes. »
- Preset sur liste entamée : « 3 adresses de osc-fr1 ajoutées. 5 préfixes sur 16. »
- Preset déjà présent : « Les adresses de osc-fr1 sont déjà dans la liste. »
- Preset sans la place : « Pas assez de place pour osc-fr1 : 3 à ajouter, 2 libres sur 16. Rien n'a été ajouté. »

### 7.6 Annonce de l'état dégradé

Le bloc `#ip-degraded` n'a **pas** de `role="alert"` ni de `aria-live` : sans cela il s'annoncerait à chaque changement de `data-severity` et à chaque (ré)affichage, donc de façon répétitive. L'annonce est confiée à `#ip-filters-status`, une seule fois, à la transition qui compte :

- **dégradé et la liste passe de 0 à au moins 1 ligne non vide** : « Attention : cette instance refusera les requêtes de ce blob. Le refus vient de la configuration de l'instance, pas de votre blob. Voir l'avertissement en haut de la section. »
- **import ou restauration d'une config qui apporte au moins 1 ligne dans une page déjà rendue en état dégradé** (l'état est connu dès le rendu, c'est la liste qui arrive après) : même phrase.
- Pas de ré-annonce tant qu'il reste au moins 1 ligne et que l'état ne change pas.

Au moment de **générer**, le récapitulatif `#ip-generate-warning` est lié au bouton par `aria-describedby`, donc lu quand le bouton prend le focus. La génération elle-même n'est pas bloquée. Si le lead préfère une confirmation explicite avant génération en état dégradé, c'est un choix de produit à trancher, je ne l'ai pas spécifié.

## 8. Notes d'accessibilité

**Structure.** `<details>`/`<summary>` natifs (clavier Entrée et Espace, état exposé par le navigateur). `<fieldset>` + `<legend class="sr-only">` pour la liste, le libellé visible « Préfixes autorisés » est `aria-hidden` pour ne pas être lu deux fois. Le bloc dégradé est un `div` labellisé (`aria-labelledby` vers son titre) mais volontairement sans rôle live, voir §7.6. Un `<p>` d'alerte n'est pas un `<div role="alert">` : tout se passe dans `#ip-filters-status`.

**Saisie en liste.**
- Chaque input a un `<label class="sr-only">` numéroté (`Préfixe 1`, `Préfixe 2`) et un bouton supprimer au nom explicite (`Supprimer le préfixe 2, 198.51.100.0/24` une fois la valeur saisie, comme les headers).
- Erreur : `aria-invalid="true"` plus `aria-describedby` vers le message, focus sur la première ligne invalide à la génération.
- Compteur `0 / 16` dans le DOM visible. Sa mise à jour n'est pas live, c'est `#ip-filters-status` qui annonce.
- Les cibles de suppression sont 38 x 38 px (`REMOVE_BTN_CLASS`), au-dessus du minimum de 24 px de WCAG 2.5.8.

**Clavier.** Ordre de tabulation : summary, bloc dégradé (bouton Copier), Ajouter x2 (absents en état non déterminé), inputs et suppressions de chaque ligne, Ajouter un préfixe. Aucune interaction ne repose sur la souris. Aucun piège de focus : un bouton d'ajout en `aria-disabled` reste atteignable.

**Focus visible.** Tous les contrôles ont `focus:ring-2 focus:ring-fgp-500` (avec `focus:ring-offset-2` sur les boutons secondaires), sauf les boutons texte (`focus:underline`), comme dans le reste de la page. Le fond de l'offset en sombre est `dark:focus:ring-offset-gray-900`.

**Couleur.** Le niveau (caution ou danger) n'est jamais porté par la couleur seule : titres de textes différents, icône, et badge textuel dans le `<summary>`. Les rampes `text-amber-900 / bg-amber-50` et `text-red-900 / bg-red-50` (clair), `text-amber-200` et `text-red-200` sur `bg-*-900/30` (sombre) sont plus foncées que le gabarit `-800` existant pour compenser le `text-sm` à fond coloré. Contrastes estimés au-dessus de 7:1 sur les rampes claires, **non mesurés** faute de rendu.

**Mouvement.** Aucune animation, hors la rotation du chevron déjà utilisée par `ByokSection`.

**Zoom et mobile.** Les lignes passent en `flex-wrap` avec un input `min-w-[12rem] flex-1`, les adresses affichées en `break-all` (une IPv6 complète fait 39 caractères). À contrôler à 320 px et à 200 % de zoom.

## 9. Intégration (rappels pour le dev)

1. `config-page.tsx` : monter `<IpFiltersSection seen={seen} />` **entre `<ScopesSection />` et `<TtlSection />`** (même famille que les scopes : ce que le blob autorise).
2. `GenerateSection` : ajouter `#ip-generate-warning` au-dessus du bouton, plus le `aria-describedby` conditionnel.
3. Le `ipFilters` du blob se lit via `readEntries()` (valeurs trimées, lignes vides refusées en amont). Un blob qui en porte est en v6 minimum, à poser dans `generate`.
4. **Export, import et partage** (`share-config.ts`, `import-config.ts`) : `ipFilters` doit y voyager, et `setEntries()` ouvre le `<details>` quand la liste n'est pas vide. Il n'y a pas de secret ici, donc pas de mode « redacted ».
5. `reset()` : vide la liste, referme le `<details>`, retire le récapitulatif de génération.
6. Le blob a une limite de 4096 caractères (ADR-0005) : 16 préfixes IPv6 n'y sont pas gratuits. Le message d'erreur de génération existant doit rester lisible quand c'est cette liste qui fait déborder, à vérifier.
7. Couverture de tests suggérée pour le testeur : sévérité caution vs danger selon la liste, `untrusted` rendu sans adresse ni bouton d'ajout dans le HTML (pas seulement masqués), consigne propre à chaque `cause`, `unknown` rendu sans bloc `#ip-degraded` ni mention de `FGP_TRUSTED_PROXY_HOPS`, `Cache-Control: private, no-store` sur la page, boutons d'ajout `aria-disabled` sur doublon et au plafond, ouverture du `<details>` sur validation en échec, ligne vide refusée, et la matrice de la case de dispense (§11.4).
8. La route de la page (`src/routes/ui.tsx`) pose `Cache-Control: private, no-store` et résout l'adresse avec la fonction du proxy avant de rendre `ConfigPage`.
9. La case de dispense des journaux (§11) vit dans `sidebar-panels.tsx`, onglet Logs, pas dans `IpFiltersSection`. Elle lit l'état de la liste d'origines : le client expose le nombre de lignes non vides au module logs-tab.

## 10. Ce que je n'ai pas pu vérifier

- Aucun rendu réel : contrastes, wrapping à 320 px, rendu des variantes `data-[severity=...]:` et `aria-disabled:` dans la feuille Tailwind 4 compilée (elles sont absentes du source actuel, le build doit les générer, à contrôler dans `static/styles.css` après `build:css`).
- Le comportement des lecteurs d'écran sur `#ip-filters-status` dans un `<details>` : à tester au moins avec VoiceOver et NVDA.
- Aucune lecture de `GenerateSection` en entier : l'emplacement exact du récapitulatif est à ajuster par le dev.
- Le passage de `IpSeen` de la route de la page vers `ConfigPage` n'existe pas encore dans `src/`.
- Le texte exact de la dispense des journaux (§11) dépend de deux hypothèses sur le comportement serveur à confirmer, voir §11.5.

## 11. Dispense des journaux : `logs.allowAnyOrigin`

Le filtrage IP s'étend à `/logs/stream`. Sans dispense, un porteur du blob et de la clé hors de la liste ne peut plus lire ses journaux. La dispense est une case à cocher dans la section logs existante (onglet Logs de `sidebar-panels.tsx`), **pas** dans la section filtrage IP : elle est un champ de `logs`, pas de `ipFilters`.

### 11.1 Principe de design

- **Décochée par défaut, et la conséquence est dite dans le libellé d'aide, pas dans une alerte.** Pas de bloc d'alerte permanent : l'utilisateur qui ne coche pas ne voit rien de plus qu'une phrase d'aide. Le choix reste conscient parce que (a) la case est dans son propre groupe séparé des deux bascules de capture, (b) l'aide énonce les deux états, (c) la note d'état qui suit dit l'effet réel dès qu'il y en a un, (d) la coche est annoncée avec sa conséquence.
- **Le cas d'usage plutôt que le mécanisme** : lire ses journaux depuis son poste alors que le token ne vaut que depuis des runners.
- **La case n'est jamais désactivée par la liste d'origines**, seulement par l'absence de logs (comme `logs-detailed`). Désactiver sur liste vide ferait perdre la valeur cochée quand on vide puis re-remplit la liste, et rendrait la case inatteignable au clavier au moment où l'on cherche à comprendre pourquoi. Elle reste active, et la note dit qu'elle est sans effet.

### 11.2 JSX (à placer après `#logs-detailed-warning`, avant le `<hr>`)

Un `<fieldset>` à part, pour que l'avertissement de `logs-detailed` reste collé à sa propre bascule.

```tsx
<fieldset id="logs-origin" class="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
  <legend class="sr-only">Origine autorisée pour consulter les journaux</legend>

  <label id="logs-any-origin-label" class="flex items-start gap-3 cursor-pointer opacity-50">
    <input
      type="checkbox"
      id="logs-any-origin"
      class="peer sr-only"
      disabled
      aria-describedby="logs-any-origin-help logs-any-origin-note"
    />
    <span
      class="relative inline-block h-5 w-9 shrink-0 rounded-full bg-gray-300 transition-colors peer-checked:bg-fgp-600 peer-focus-visible:ring-2 peer-focus-visible:ring-fgp-500 peer-focus-visible:ring-offset-2 dark:bg-gray-600 dark:peer-checked:bg-fgp-500 dark:peer-focus-visible:ring-offset-gray-900 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
      aria-hidden="true"
    ></span>
    <div class="flex-1">
      <span class="font-medium text-gray-900 dark:text-gray-100">
        Lire ces journaux depuis n'importe quelle adresse
      </span>
      <p id="logs-any-origin-help" class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        Décochée, la consultation des journaux suit la liste d'origines du blob. Cochée, elle est
        ouverte à toute origine qui détient le blob et la clé. Utile pour lire vos journaux depuis
        votre poste alors que le token ne vaut que depuis vos runners.
      </p>
    </div>
  </label>

  <p
    id="logs-any-origin-note"
    data-state="no-list"
    class="ml-12 flex items-start gap-1.5 text-xs text-gray-600 data-[state=open]:text-amber-800 data-[state=open-degraded]:text-amber-800 dark:text-gray-300 dark:data-[state=open]:text-amber-300 dark:data-[state=open-degraded]:text-amber-300"
  >
    <span data-note-icon hidden class="mt-0.5 shrink-0"><AlertTriangleIcon /></span>
    <span data-note-text>Sans liste d'origines, cette option n'a aucun effet.</span>
  </p>

  <span id="logs-any-origin-status" class="sr-only" role="status" aria-live="polite"></span>
</fieldset>
```

`ml-12` aligne la note sous le texte de la bascule (`h-5 w-9` plus `gap-3`, soit 3rem). `data-note-icon` n'est affiché que pour `open` et `open-degraded`. Le cran « ouvert » est donc porté par le texte, l'icône et la couleur ensemble, pas la couleur seule.

### 11.3 États de la note (`#logs-any-origin-note`)

Entrées : N = nombre de lignes non vides de la liste d'origines, C = case cochée, D = instance dégradée (`seen.state` différent de `ok`). Le client calcule `data-state` à chaque changement de N ou de C.

| `data-state` | Condition | Texte indicatif |
|---|---|---|
| `no-list` | N = 0 (quel que soit C ou D) | « Sans liste d'origines, cette option n'a aucun effet. » |
| `follows-list` | N > 0, non C, non D | « Les journaux de ce blob ne se consultent que depuis les adresses de la liste d'origines. » |
| `open` | N > 0, C, non D | « Ouvert : toute origine qui détient le blob et la clé peut lire ces journaux. » |
| `follows-list-degraded` | N > 0, non C, D | « Cette instance refusera aussi la consultation des journaux, pour la même raison que les requêtes (voir l'avertissement du filtrage IP). Cocher cette case permet de les lire malgré tout. » |
| `open-degraded` | N > 0, C, D | « Ouvert : les journaux sont lisibles de n'importe où. Les requêtes du blob restent refusées tant que l'opérateur n'a pas positionné FGP_TRUSTED_PROXY_HOPS. » |

L'interaction avec l'état dégradé est volontairement explicite sur un point : **cocher la case contourne le refus de la consultation, pas celui des requêtes**. Sans cette phrase, un utilisateur qui voit ses journaux revenir croirait que l'instance est réparée. Le texte `follows-list-degraded` ne pousse pas à cocher : il constate. La correction reste côté opérateur, dite dans le bloc `#ip-degraded`.

Ligne ajoutée au bloc dégradé (`#ip-degraded`), visible seulement quand les logs sont activés et que la case est décochée :

```tsx
<p id="ip-degraded-logs" hidden>
  La consultation des journaux de ce blob sera refusée pour la même raison.
</p>
```

À insérer après le paragraphe sur le refus et avant celui de la correction opérateur.

### 11.4 Matrice de comportement

| Logs activés | N | C | D | Case | Note | Génération |
|---|---|---|---|---|---|---|
| non | tout | tout | tout | `disabled`, décochée, libellé à 50 % | `no-list` ou `follows-list` selon N, sans importance | le champ n'est pas émis |
| oui | 0 | non | tout | active | `no-list` | non émis |
| oui | 0 | oui | tout | active, cochée | `no-list` | **non émis** (recommandé, voir §11.5) |
| oui | >0 | non | non | active | `follows-list` | `allowAnyOrigin` absent |
| oui | >0 | oui | non | active | `open` | `allowAnyOrigin: true` |
| oui | >0 | non | oui | active | `follows-list-degraded` | absent |
| oui | >0 | oui | oui | active | `open-degraded` | `allowAnyOrigin: true` |

Décocher les logs décoche et désactive la case, comme `logs-detailed`.

### 11.5 Annonces et hypothèses à confirmer

- **Annonce à la bascule** : seulement quand l'utilisateur agit sur la case, dans `#logs-any-origin-status`, avec le texte de la note de l'état résultant précédé de « Coché. » ou « Décoché. ». Aucune annonce quand la note change parce que la liste d'origines change : l'utilisateur est alors dans une autre zone de la page, et la note est de toute façon reliée à la case par `aria-describedby` (lue à la prise de focus).
- **Pas de confirmation modale.** Une case réversible sans effet immédiat n'en mérite pas ; la coche ne produit rien tant que le blob n'est pas généré.
- **Hypothèse 1, à confirmer** : la dispense saute tout le contrôle d'origine du stream, y compris la résolution. Donc en D avec C, le stream s'ouvre. C'est ce que suppose `open-degraded`. Si la résolution dégradée refuse même avec la dispense, le texte et la matrice sont faux.
- **Hypothèse 2, à confirmer** : à N = 0 le champ n'est pas émis par la génération, ou le serveur l'ignore. Je recommande de ne pas l'émettre : un blob n'a pas à porter une porte ouverte sur une contrainte qui n'existe pas.
- **Plancher de version** : si `allowAnyOrigin` pose un plancher de `v` (ADR), le dev le pose à la génération. Je ne l'ai pas vu dans l'ADR 0012 tel que lu, à voir avec le PO.

### 11.6 Notes d'accessibilité spécifiques

- Même structure que les bascules existantes : `<input type="checkbox" class="peer sr-only">` dans un `<label>`, état exposé par l'input natif, indicateur visuel `aria-hidden`. Le focus visible est porté par `peer-focus-visible:ring-2`.
- Nom accessible : le texte du `<span>` du libellé. Description : aide plus note, via `aria-describedby` sur deux ids.
- Disabled : `disabled` natif (comme `logs-detailed`), le label à 50 % d'opacité. Le texte d'aide reste lisible à ce niveau, à contrôler au rendu : le contraste de `text-gray-500` sous `opacity-50` tombe sous 4.5:1. C'est le comportement existant de `logs-detailed`, donc je ne le corrige pas ici, mais je le signale au dev comme dette commune.
- La note n'est ni `role="alert"` ni `aria-live` : un changement de note causé par la liste ne doit pas interrompre.

## 12. Page `/logs` : entrées sans origine

Le journal n'enregistre plus d'adresse quand l'origine n'est pas établie (`logIpPrefix` renvoie `null`, l'entrée part sans `ipPrefix`). Aujourd'hui `logs-client.ts` rend alors un `<span>` vide dans la deuxième ligne de l'entrée : la colonne se vide sans un mot. Ce ne sont pas des lignes de `<table>` mais des `<li>` en deux lignes (heure, méthode, chemin / statut, durée, adresse), la spec parle donc de « cellule » au sens de ce `<span>`.

### 12.1 Décision : deux niveaux, jamais d'avertissement par ligne

1. **La cellule dit seulement le fait**, en une expression courte et neutre : « origine non résolue ». Pas d'icône, pas de couleur d'alerte, pas d'explication, pas de lien. Elle remplace le `<span>` vide, au même emplacement et à la même taille que l'adresse.
2. **Une bannière unique à la fois, au-dessus de la liste, donne la cause et le sens de la correction.** Elle existe en deux variantes, car les deux causes se corrigent dans des sens opposés (§12.3). L'information est la même pour toutes les lignes d'une même cause, elle n'a rien à faire dans la cellule.

### 12.2 Cellule

Dans `logs-client.ts`, quand `entry.ipPrefix` est absent, le `<span>` reçoit le texte « origine non résolue » avec ces classes (remplace `text-gray-400 dark:text-gray-500 font-mono` pour ce cas seulement) :

```
text-gray-500 italic dark:text-gray-400
```

- Sans `font-mono` : ce n'est pas une adresse, la police le dit.
- `text-gray-500` plutôt que le `text-gray-400` de l'adresse : le texte porte ici une information, le contraste doit atteindre 4,5:1 (le gris 400 de l'adresse existante n'y arrive pas, c'est une dette déjà là, je ne la reprends pas).
- L'italique distingue visuellement le cas du reste, sans autre signal que le texte (la couleur n'est pas seule à porter l'information).
- Les `<li>` sont `aria-hidden` et le flux est annoncé via `#logs-announce` : le texte de la cellule n'a pas à être lu. L'annonce d'une entrée reste inchangée.

### 12.3 Bannière

**Donnée requise.** L'entrée porte `originReason?` (décidé, le dev l'implémente), absent quand l'origine est établie. Le client en tire la famille de bannière :

| `originReason` | Ce qui s'est passé | Famille | Sens de la correction |
|---|---|---|---|
| `untrusted_provenance` | en-tête de provenance reçu, zéro saut déclaré | `declare` | **déclarer** les sauts (augmenter la valeur) |
| `forwarded_insufficient` | `X-Forwarded-For` absent ou plus court que les sauts déclarés | `verify` | **vérifier** la valeur et la **réduire** si elle dépasse le nombre réel de proxys qui écrivent l'en-tête. L'augmenter aggraverait |
| `invalid_address` | la n-ième entrée de `X-Forwarded-For` n'est pas une adresse | `verify` (hypothèse, à valider par le PO) | vérifier la valeur, sans prescrire de sens |
| `no_peer` | aucune adresse de pair lisible | aucune | cellule seule, pas de bannière (cas exceptionnel, non configurable) |
| absent, avec `ipPrefix` absent aussi | entrée sans raison | aucune | cellule seule |

Une entrée de famille `declare` et une de famille `verify` appellent des corrections **opposées** : la bannière ne doit donc jamais renvoyer vers `FGP_TRUSTED_PROXY_HOPS` sans dire dans quel sens, sous peine de pousser l'opérateur qui a sur-déclaré à relever une valeur déjà trop haute.

**Éléments.** Deux blocs statiques dans `logs-page.tsx`, dans `#logs-stream-state`, entre l'en-tête de statut et `#logs-network-empty` : `#logs-origin-declare` et `#logs-origin-verify`. Au plus un est visible à la fois (`hidden`). La sévérité se pilote par `data-severity="info" | "caution"` sur le bloc, et les deux icônes (info, triangle) sont deux `<span>` basculés par `hidden` (précédent : `test-query-note`). Aucune classe n'est changée en JS.

**Décompte.** Parmi les entrées actuellement dans la liste, n est le total, et pour une famille F, k(F) le nombre d'entrées dont `originReason` appartient à F. Recalculé à chaque ajout et à chaque éviction du ring buffer. Le compteur affiché est k(F) sur n, pour la famille affichée.

**Quelle variante s'affiche.**

| Condition | Résultat |
|---|---|
| k(declare) = 0 et k(verify) = 0 | aucune bannière |
| une seule famille présente | le bloc de cette famille |
| **les deux présentes** | le bloc de la famille de **l'entrée sans origine la plus récente** (`ts` le plus grand) |

Raison de la règle de coexistence : la valeur de la variable est constante dans un processus, et le tampon est par processus. Les deux familles ne peuvent donc coexister que si une reconnexion du flux (avec `?since=`) retombe sur une instance de configuration différente, la liste côté client survivant à la reconnexion. Dans ce cas l'entrée la plus récente reflète la configuration qui s'applique **maintenant**, les plus anciennes celle d'avant. Ce raisonnement repose sur le fait que le ring buffer est en mémoire par processus (CLAUDE.md, ADR-0007) : à confirmer par le dev.

Quand les deux familles sont présentes, le bloc affiché porte une ligne en plus (`[data-other-cause]`, sinon `hidden`) : « {m} autre(s) entrée(s) ont une cause différente et ne sont pas comptées ici. » Les entrées de l'autre famille gardent leur cellule « origine non résolue ». Le compteur ne les mélange jamais.

**Sévérité** (pour la famille affichée) :

| Condition | `data-severity` |
|---|---|
| k(F) = n et n ≥ 3 | `caution` |
| sinon | `info` |

Le seuil de 3 est validé. Une seule entrée sans origine ne dit pas si c'est la configuration ou une requête isolée, et ne mérite pas le ton d'un défaut de configuration.

**Contenu obligatoire de chaque variante** (le copy définitif vient du PO) : (1) le fait et le compteur, (2) la cause en une phrase, (3) **le sens de la correction, explicite**, (4) le fait qu'elle relève de l'opérateur, avec une phrase de renvoi pour qui ne l'est pas, (5) en `verify`, une mention explicite que relever la valeur n'arrange rien.

Gabarit de classes, à ajouter à `constants.ts` (même squelette que `ALERT_BASE_CLASS`, sévérité par attribut comme `ALERT_BLOCK_CLASS` du §5) :

```ts
export const LOGS_ORIGIN_ALERT_CLASS =
  "flex items-start gap-2 rounded-md border border-l-4 p-2 text-xs " +
  "data-[severity=info]:border-blue-200 data-[severity=info]:border-l-blue-500 " +
  "data-[severity=info]:bg-blue-50 data-[severity=info]:text-blue-800 " +
  "dark:data-[severity=info]:border-blue-700 dark:data-[severity=info]:border-l-blue-500 " +
  "dark:data-[severity=info]:bg-blue-900/30 dark:data-[severity=info]:text-blue-300 " +
  "data-[severity=caution]:border-amber-200 data-[severity=caution]:border-l-amber-500 " +
  "data-[severity=caution]:bg-amber-50 data-[severity=caution]:text-amber-800 " +
  "dark:data-[severity=caution]:border-amber-700 dark:data-[severity=caution]:border-l-amber-500 " +
  "dark:data-[severity=caution]:bg-amber-900/30 dark:data-[severity=caution]:text-amber-300";
```

Structure (copy indicatif, le PO écrit le définitif) :

```tsx
<div id="logs-origin-declare" hidden data-severity="info" class={LOGS_ORIGIN_ALERT_CLASS}>
  <span data-icon-info class="contents"><AlertInfoIcon /></span>
  <span data-icon-caution class="contents" hidden><AlertTriangleIcon /></span>
  <div class="space-y-1">
    <p class="font-medium">
      Origine non résolue pour <span data-count-unresolved></span> entrées sur{" "}
      <span data-count-total></span>.
    </p>
    <p>
      Ces requêtes portaient un en-tête <code class="font-mono">X-Forwarded-For</code> ou{" "}
      <code class="font-mono">X-Real-IP</code> alors qu'aucun saut de proxy n'est déclaré : l'instance
      ne sait pas qui appelle et n'enregistre aucune adresse. Si un routeur ou un reverse proxy est
      devant l'instance, l'opérateur doit <strong>déclarer</strong> le nombre de proxys de confiance dans{" "}
      <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code> (par exemple <code class="font-mono">1</code>).
      Si vous n'êtes pas l'opérateur, transmettez-lui ce message.
    </p>
    <p data-other-cause hidden></p>
  </div>
</div>

<div id="logs-origin-verify" hidden data-severity="info" class={LOGS_ORIGIN_ALERT_CLASS}>
  <span data-icon-info class="contents"><AlertInfoIcon /></span>
  <span data-icon-caution class="contents" hidden><AlertTriangleIcon /></span>
  <div class="space-y-1">
    <p class="font-medium">
      Origine non résolue pour <span data-count-unresolved></span> entrées sur{" "}
      <span data-count-total></span>.
    </p>
    <p>
      Ces requêtes n'ont pas de <code class="font-mono">X-Forwarded-For</code> assez long pour le
      nombre de sauts déclaré : l'instance n'y trouve aucune adresse écrite par un proxy de confiance
      et n'en enregistre aucune. L'opérateur doit <strong>vérifier</strong>{" "}
      <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code> et la réduire si elle dépasse le nombre de
      proxys qui écrivent cet en-tête. La relever n'arrangerait rien. Si vous n'êtes pas l'opérateur,
      transmettez-lui ce message.
    </p>
    <p data-other-cause hidden></p>
  </div>
</div>
```

La sévérité `caution` affiche l'icône triangle et masque l'icône info, `info` l'inverse, et le texte du titre reste le même : le niveau est porté par l'icône et par le compteur (« 12 sur 12 » se lit comme un défaut), pas par la couleur seule.

La bannière n'est ni `role="alert"` ni `aria-live` : elle apparaît dans un flux déjà annoncé. L'annonce se fait une seule fois par connexion de flux, dans le `#logs-announce` existant, à la première apparition d'une bannière, quelle que soit la famille : « Certaines entrées n'ont pas d'origine. Voir l'explication au-dessus de la liste. » Elle n'est pas répétée quand la famille ou la sévérité change.

### 12.4 Pourquoi la cellule reste unique alors que la bannière a deux variantes

Ma version précédente de ce paragraphe affirmait que les deux causes étaient un seul mécanisme distingué par la fréquence. C'était faux : elles ont des corrections opposées (déclarer ou relever, contre vérifier ou réduire), et un texte générique aurait poussé l'opérateur qui a sur-déclaré à relever encore sa valeur. La cause est donc portée par `originReason` et la bannière a deux variantes.

La cellule, elle, reste « origine non résolue » pour toutes les causes : elle est répétée à chaque ligne, elle ne peut pas porter une consigne de correction, et la cause est identique pour toutes les lignes d'une même famille. C'est la bannière qui dit la cause et le sens de la correction.

Le cas d'une requête isolée avec un en-tête forgé sur une instance bien configurée reste lisible : famille `declare`, compteur faible (k sur n avec k petit), sévérité `info`, et le texte dit « si un routeur ou un reverse proxy est devant l'instance », conditionnel. Il ne prétend pas que l'instance est mal configurée.

### 12.5 Tests suggérés pour le testeur

Une entrée par valeur de `originReason`, la matrice de décision du §12.3 (une famille, deux familles avec la plus récente de chaque côté, aucune), le seuil n < 3 / n ≥ 3, le compteur qui ne mélange jamais les familles, la ligne `data-other-cause`, l'annonce unique par connexion, et l'absence de bannière pour `no_peer` et pour une entrée sans raison.

### 12.6 Non vérifié

- Le classement de `invalid_address` en famille `verify` est une hypothèse de ma part. Elle a un effet direct sur la correction prescrite, à faire valider par le PO et le dev.
- La non-coexistence normale des deux familles repose sur le fait que le ring buffer est par processus et que la variable est constante dans un processus. Je ne l'ai pas vérifié dans le code de `store` ni dans la logique de reconnexion `?since=`.

Rendu réel de la bannière dans la mise en page de `/logs` (hauteur, saut de contenu à l'apparition, qui déplace la liste). À contrôler que l'apparition tardive de la bannière, quand un flux démarre sans entrée sans origine puis en reçoit une, ne décale pas la liste au moment où l'utilisateur la lit.
