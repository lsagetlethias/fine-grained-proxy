import {
  ADD_BTN_CLASS,
  ALERT_BLOCK_CLASS,
  FIELD_CLASS,
  HINT_CLASS,
  REMOVE_BTN_CLASS,
  SECONDARY_BTN_CLASS,
} from "./constants.ts";
import { AlertInfoIcon, AlertTriangleIcon, TrashIcon } from "./icons.tsx";
import { MAX_IP_FILTERS, MAX_IP_FILTER_LENGTH } from "../../middleware/ip-filter.ts";
import { SCALINGO_IP_PRESETS } from "../ip-presets.ts";
import type { SeenAddress } from "./ip-seen.ts";

// Message destine a un operateur qui n'a pas vu l'ecran : il se tient debout seul, et
// porte la consigne de sa cause en entier, sinon il recoit la moitie de la correction et la
// moitie d'une autre. Sans balisage, il part dans un courriel ou un ticket.
const OPERATOR_NOTE_HEAD = "Message pour l'opérateur de l'instance FGP ";

// L'origine est posee par le client (voir setupIpFilters) : c'est l'adresse par laquelle la
// personne a reellement atteint la page, que l'operateur reconnaitra. FGP_PUBLIC_URL est ce
// qu'il a declare, optionnel et possiblement perime, et une instance qui ne la pose pas est
// justement celle qui produit ce cas degrade.
function operatorNoteTail(cause: "provenance" | "hops"): string {
  const opening =
    ". Un utilisateur prépare un blob avec un filtre IP. Cette instance ne peut pas " +
    "déterminer de façon fiable l'adresse source de ses requêtes : tout blob portant un " +
    "filtre IP y est donc refusé en 403 ip_forbidden, quelle que soit sa liste. Son blob " +
    "est correct, la correction se fait sur l'instance.";
  const body =
    cause === "provenance"
      ? "Constat : l'instance reçoit des en-têtes X-Forwarded-For ou X-Real-IP alors que " +
        "FGP_TRUSTED_PROXY_HOPS vaut 0 ou n'est pas positionnée. Action : positionner " +
        "FGP_TRUSTED_PROXY_HOPS au nombre de proxys de confiance placés devant l'instance " +
        "(par exemple 1 derrière un seul reverse proxy, 1 sur Scalingo), puis redémarrer."
      : "Constat : FGP_TRUSTED_PROXY_HOPS déclare des proxys de confiance, mais le " +
        "X-Forwarded-For des requêtes reçues est absent, illisible ou plus court que ce " +
        "nombre de sauts. Action : vérifier que la variable ne dépasse pas le nombre réel " +
        "de proxys de confiance, et que le proxy pose bien X-Forwarded-For sans y écrire " +
        "de valeur invalide. Si la variable est déjà juste, la baisser ne change rien. " +
        "Redémarrer après un changement.";
  const closing =
    "Vérification : une fois l'instance corrigée, la page de configuration affiche " +
    "l'adresse qu'elle voit pour le visiteur au lieu d'un avertissement. Référence : " +
    "ADR-0012 et docs/scalingo-deploy.md du dépôt fine-grained-proxy.";
  return `${opening}\n\n${body}\n\n${closing}`;
}

function DegradedBlock({ cause }: { cause: "provenance" | "hops" }) {
  return (
    <div
      id="ip-degraded"
      // Un div generique n'accepte pas de nom accessible : sans role, aria-labelledby est
      // ignore (ARIA 1.2). « group » suffit, le nom sert a la navigation, pas de landmark.
      role="group"
      tabindex={-1}
      data-severity="caution"
      aria-labelledby="ip-degraded-title"
      class={ALERT_BLOCK_CLASS}
    >
      <span class="mt-0.5 shrink-0">
        <AlertTriangleIcon />
      </span>
      <div class="min-w-0 flex-1 space-y-2">
        {/* Rendu rempli, pas vide : sans JS le titre resterait muet. Le texte bascule
            cote client quand la liste passe de zero a au moins une ligne. */}
        <p id="ip-degraded-title" class="font-semibold">
          Cette instance ne sait pas d&apos;o&ugrave; viennent vos appels
        </p>
        {cause === "provenance" ? (
          <p>
            Cette instance re&ccedil;oit des en-t&ecirc;tes de proxy (
            <code class="font-mono">X-Forwarded-For</code> ou{" "}
            <code class="font-mono">X-Real-IP</code>) sans &ecirc;tre configur&eacute;e pour leur
            faire confiance.
          </p>
        ) : (
          <p>
            <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code> d&eacute;clare des proxys de
            confiance, mais le <code class="font-mono">X-Forwarded-For</code> de votre requ&ecirc;te
            est absent, illisible ou plus court que ce nombre de sauts.
          </p>
        )}
        <p>
          Elle ne peut donc pas savoir qui appelle : tout blob qui porte un filtre IP est
          refus&eacute; en 403 <code class="font-mono">ip_forbidden</code>, quelle que soit la
          liste.
        </p>
        <p id="ip-degraded-logs" hidden>
          La consultation des journaux de ce blob sera refus&eacute;e pour la m&ecirc;me raison.
        </p>
        <p class="font-medium">
          Le refus vient de la configuration de l&apos;instance, pas de votre blob. Votre liste peut
          &ecirc;tre juste.
        </p>
        {/* Les deux causes appellent des corrections opposees : prescrire la meme ici alors
            que la page /logs les distingue enverrait l'operateur qui a sur-declare declarer
            davantage. */}
        {cause === "provenance" ? (
          <p>
            Seul l&apos;op&eacute;rateur qui d&eacute;ploie FGP peut corriger : il doit positionner{" "}
            <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code> au nombre de proxys de confiance
            plac&eacute;s devant l&apos;instance (par exemple <code class="font-mono">1</code>{" "}
            derri&egrave;re un seul reverse proxy).
          </p>
        ) : (
          <p>
            Seul l&apos;op&eacute;rateur qui d&eacute;ploie FGP peut corriger. Il doit
            v&eacute;rifier deux choses : que <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code>{" "}
            ne d&eacute;passe pas le nombre r&eacute;el de proxys de confiance, et que son proxy
            pose bien <code class="font-mono">X-Forwarded-For</code> sans y &eacute;crire de valeur
            invalide. Si la variable est d&eacute;j&agrave; juste, la baisser ne change rien.
          </p>
        )}
        <p>
          Si ce n&apos;est pas vous, transmettez-lui ce message. Vous pouvez g&eacute;n&eacute;rer
          le blob d&egrave;s maintenant : il fonctionnera sans changement une fois l&apos;instance
          corrig&eacute;e.
        </p>
        <p class="text-xs opacity-90">
          Constat fait sur la requ&ecirc;te de ce navigateur. Un appel direct, sans proxy, peut
          &ecirc;tre r&eacute;solu normalement.
        </p>
        <span id="ip-operator-note" hidden>
          {OPERATOR_NOTE_HEAD}
          <span id="ip-operator-origin" />
          {operatorNoteTail(cause)}
        </span>
        <button
          type="button"
          id="btn-copy-operator-note"
          data-copy="ip-operator-note"
          class={`copy-btn ${SECONDARY_BTN_CLASS}`}
        >
          Copier ce message pour l&apos;op&eacute;rateur
        </button>
      </div>
    </div>
  );
}

function SeenBlock({ seen }: { seen: SeenAddress }) {
  return (
    <div
      id="ip-seen"
      data-state={seen.state}
      class="rounded-md border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/50"
    >
      <p id="ip-seen-label" class="text-xs font-medium text-gray-700 dark:text-gray-300">
        Adresse vue par le serveur pour ce navigateur
      </p>
      {/* Pas d'aria-labelledby : un paragraphe n'accepte pas de nom accessible, et le
          libelle le precede dans l'ordre de lecture. */}
      <p
        id="ip-seen-value"
        class="mt-1 font-mono text-sm break-all text-gray-900 select-all dark:text-gray-100"
      >
        {seen.state === "ok" ? seen.ip : "Non déterminée"}
      </p>

      {seen.state === "untrusted" && (
        <p class={HINT_CLASS}>
          L&apos;instance ne peut pas la d&eacute;terminer de fa&ccedil;on fiable, voir
          l&apos;avertissement ci-dessus.
        </p>
      )}
      {seen.state === "unknown" && (
        <p class={HINT_CLASS}>Le serveur n&apos;a pas pu lire l&apos;adresse de la connexion.</p>
      )}
      {seen.state === "ok" && seen.nonPublic && (
        <p class={HINT_CLASS}>
          Adresse priv&eacute;e : vous &ecirc;tes probablement en local ou derri&egrave;re un
          r&eacute;seau interne non d&eacute;clar&eacute;.
        </p>
      )}

      {seen.state === "ok" && (
        <>
          <div class="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              id="btn-ip-add-single"
              data-cidr={seen.single}
              aria-describedby="ip-seen-granularity"
              class={SECONDARY_BTN_CLASS}
            >
              Ajouter <code class="font-mono">{seen.single}</code>
            </button>
            <button
              type="button"
              id="btn-ip-add-enclosing"
              data-cidr={seen.enclosing}
              aria-describedby="ip-seen-granularity"
              class={SECONDARY_BTN_CLASS}
            >
              Ajouter <code class="font-mono">{seen.enclosing}</code>
            </button>
          </div>
          <p id="ip-seen-granularity" class={HINT_CLASS}>
            La premi&egrave;re valeur autorise cette adresse seule. La seconde autorise tout le
            r&eacute;seau, donc aussi d&apos;autres machines, &eacute;ventuellement d&apos;autres
            clients de votre fournisseur.
          </p>
          <p class={HINT_CLASS}>
            C&apos;est l&apos;adresse de ce navigateur. Un CI sort en g&eacute;n&eacute;ral par une
            autre adresse : utilisez alors la plage publi&eacute;e par son fournisseur.
          </p>
        </>
      )}
    </div>
  );
}

function ScalingoPresetsBlock() {
  return (
    <div
      id="ip-presets"
      class="rounded-md border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/50"
    >
      <p class="text-xs font-medium text-gray-700 dark:text-gray-300">
        Token utilis&eacute; par une app h&eacute;berg&eacute;e chez Scalingo
      </p>
      <div class="mt-3 flex flex-wrap gap-2">
        {SCALINGO_IP_PRESETS.map((preset) => (
          <button
            type="button"
            id={preset.buttonId}
            aria-describedby="ip-presets-hint"
            class={SECONDARY_BTN_CLASS}
          >
            Ajouter <code class="font-mono">{preset.region}</code>
          </button>
        ))}
      </div>
      <p id="ip-presets-hint" class={HINT_CLASS}>
        Ajoute les adresses de sortie de la r&eacute;gion. Elles sont communes &agrave; toutes les
        apps de la r&eacute;gion, y compris celles d&apos;autres clients.
      </p>
      <p class={HINT_CLASS}>
        Les adresses sont fig&eacute;es dans le blob. Si{" "}
        <a
          href="https://doc.scalingo.com/platform/networking/public/egress"
          target="_blank"
          rel="noopener noreferrer"
          class="underline"
        >
          Scalingo les change
        </a>
        , il faudra le r&eacute;g&eacute;n&eacute;rer.
      </p>
    </div>
  );
}

export function IpFiltersSection({ seen }: { seen: SeenAddress }) {
  const degraded = seen.state === "untrusted";
  return (
    <details
      id="ip-filters-details"
      class="group rounded-md border border-gray-200 dark:border-gray-700"
    >
      <summary class="flex flex-wrap cursor-pointer list-none items-center gap-2 rounded-md px-4 py-3 text-sm font-medium text-fgp-700 hover:text-fgp-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-fgp-500 focus-visible:ring-offset-2 dark:text-fgp-300 dark:focus-visible:ring-offset-gray-900 [&::-webkit-details-marker]:hidden">
        <svg
          class="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fill-rule="evenodd"
            d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
            clip-rule="evenodd"
          />
        </svg>
        <span class="min-w-0 flex-1">Restreindre l&apos;origine des appels</span>
        <span
          id="ip-filters-badge"
          data-active="false"
          class="shrink-0 whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 data-[active=true]:bg-fgp-100 data-[active=true]:text-fgp-800 dark:bg-gray-700 dark:text-gray-200 dark:data-[active=true]:bg-fgp-900/60 dark:data-[active=true]:text-fgp-200"
        >
          Aucune restriction
        </span>
        <span
          id="ip-filters-refused-badge"
          hidden
          class="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
        >
          Refus&eacute; par l&apos;instance
        </span>
      </summary>

      <div class="px-4 pt-1 pb-4 [&>*+*]:mt-4">
        <p class="text-sm text-gray-600 dark:text-gray-300">
          Optionnel. Sans pr&eacute;fixe, ce blob est utilisable depuis n&apos;importe quelle
          adresse.
        </p>

        {degraded && <DegradedBlock cause={seen.cause} />}

        <SeenBlock seen={seen} />

        <ScalingoPresetsBlock />

        <fieldset>
          <legend class="sr-only">Pr&eacute;fixes CIDR autoris&eacute;s</legend>
          <div class="mb-2 flex items-baseline justify-between gap-3">
            <span aria-hidden="true" class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Pr&eacute;fixes autoris&eacute;s
            </span>
            <span
              id="ip-filters-count"
              class="text-xs tabular-nums text-gray-500 dark:text-gray-400"
            >
              0 / {MAX_IP_FILTERS}
            </span>
          </div>

          <div
            id="ip-filters-empty"
            class="flex items-start gap-2 rounded-md border border-dashed border-gray-300 p-3 text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300"
          >
            <AlertInfoIcon />
            <span>
              Aucune restriction d&apos;origine. N&apos;importe quelle adresse pourra utiliser ce
              blob.
            </span>
          </div>

          <div id="ip-filters-list" class="space-y-3"></div>

          {/* Gabarit de ligne : la liste demarre vide, il n'y a donc aucune ligne a cloner
              dans le DOM comme le fait la liste des headers d'auth. */}
          <template id="ip-filter-row-template">
            <div data-ip-row class="flex flex-wrap items-start gap-2">
              <div class="min-w-[12rem] flex-1">
                <label data-ip-label class="sr-only">
                  Pr&eacute;fixe
                </label>
                <input
                  type="text"
                  data-ip-input
                  maxlength={MAX_IP_FILTER_LENGTH}
                  placeholder="203.0.113.0/24"
                  autocomplete="off"
                  autocapitalize="none"
                  spellcheck={false}
                  class={FIELD_CLASS}
                />
              </div>
              <button type="button" data-ip-remove class={REMOVE_BTN_CLASS}>
                <TrashIcon />
              </button>
            </div>
          </template>

          <button type="button" id="btn-add-ip-filter" class={ADD_BTN_CLASS}>
            + Ajouter un pr&eacute;fixe
          </button>

          <p id="ip-filters-active-note" hidden class={HINT_CLASS}>
            Ce blob ne sera utilisable que depuis ces adresses. Toute autre origine re&ccedil;oit un
            403.
          </p>
          <p id="ip-filters-hint" class={HINT_CLASS}>
            Un pr&eacute;fixe CIDR par ligne, IPv4 ou IPv6 :{" "}
            <code class="font-mono">203.0.113.0/24</code>,{" "}
            <code class="font-mono">2001:db8::/32</code>. Pas de nom d&apos;h&ocirc;te, pas de
            motif. Maximum {MAX_IP_FILTERS} pr&eacute;fixes.
          </p>

          <span id="ip-filters-status" class="sr-only" role="status" aria-live="polite"></span>
        </fieldset>
      </div>
    </details>
  );
}

// Hors du <details>, juste au-dessus du bouton Generer : il doit rester visible section
// fermee. Visible seulement quand l'instance est degradee et que la liste porte au moins
// une ligne, c'est le seul cas ou le blob genere sera refuse.
export function IpGenerateWarning({ seen }: { seen: SeenAddress }) {
  const cause = seen.state === "untrusted" ? seen.cause : "provenance";
  return (
    <div id="ip-generate-warning" hidden data-severity="danger" class={ALERT_BLOCK_CLASS}>
      <span class="mt-0.5 shrink-0">
        <AlertTriangleIcon />
      </span>
      <p>
        Ce blob porte un filtre IP et cette instance le refusera pour l&apos;instant. Le refus vient
        de l&apos;instance, pas de votre blob :{" "}
        {cause === "provenance" ? (
          <>
            l&apos;op&eacute;rateur doit positionner{" "}
            <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code>.
          </>
        ) : (
          <>
            l&apos;op&eacute;rateur doit v&eacute;rifier{" "}
            <code class="font-mono">FGP_TRUSTED_PROXY_HOPS</code> (jamais plus de sauts que de
            proxys r&eacute;els) et le <code class="font-mono">X-Forwarded-For</code> que pose son
            proxy.
          </>
        )}{" "}
        {/* Le href reste la cible du repli sans script, le renvoi vise le bloc d'explication
            lui-meme : setupDocLinks ouvre le <details> qui le contient avant de lui donner
            le focus, ce que la navigation par fragment ne fait pas dans tous les moteurs. */}
        <a
          href="#ip-filters-details"
          id="ip-generate-warning-link"
          data-goto-doc="ip-degraded"
          class="rounded-sm font-medium underline focus:outline-hidden focus:ring-2 focus:ring-fgp-500"
        >
          Voir le d&eacute;tail
        </a>
      </p>
    </div>
  );
}
