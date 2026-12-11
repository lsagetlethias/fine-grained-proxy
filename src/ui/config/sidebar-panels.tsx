import { renderChangelog } from "../changelog-renderer.tsx";
import { CHANGELOG_MARKDOWN } from "../changelog-data.ts";
import { ALERT_CAUTION_CLASS, ALERT_INFO_CLASS } from "./constants.ts";
import { AlertInfoIcon, AlertTriangleIcon } from "./icons.tsx";

export function ExamplesPanel() {
  return (
    <div
      id="panel-examples"
      role="tabpanel"
      aria-labelledby="tab-examples"
      aria-hidden="true"
      class="hidden text-sm text-gray-600 dark:text-gray-400"
    >
      <div class="space-y-6">
        <section>
          <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 mb-3">
            Configs pr&ecirc;tes &agrave; l'emploi
          </h3>
          <p class="mb-3">
            Cliquez sur un exemple pour pr&eacute;-remplir le formulaire. Ajoutez votre token pour
            g&eacute;n&eacute;rer l'URL.
          </p>
          <ul class="space-y-2">
            <li>
              <a
                href="/?c=H4sIAAAAAAAA_zSMwQqDMBAF_-UdiyZKoYe9l_5Ab6WHZUkTwZrgriKI_24uXmeG2WE8x2AgJLOi5D2XwWWV9jf3ToXHYYrZSf6jAS-WannRNmySeIqhKpVcgoI-eD3f5Ne-for6G74NzEbQ_dF1xwkAAP__AwDqbEqgbwAAAA"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                Scalingo : lecture seule
              </a>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                <code class="font-mono bg-gray-100 dark:bg-gray-800 px-1 rounded-sm">
                  GET:/v1/apps/*
                </code>{" "}
                (scalingo-exchange, 1h)
              </p>
            </li>
            <li>
              <a
                href="/?c=H4sIAAAAAAAA_4TMvQoCMRAE4HfZ8rhc7kBE0oulgnZiEWJMDvKzZFfxUN_dbaytBmY-5gVsW_AMBiIzktHa4jxUcurWpoGcTXMJdXA1Qw_2zlHkr1X-6aItwctErqInMGfYbU9GPyb5QdJ5UZIKW6evHlNdsi9M4kW9D_vjX6o7uPTAnMBs1qtx_HwBAAD__wMA_H5GBrIAAAA"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                Scalingo : deploy PR
              </a>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                <code class="font-mono bg-gray-100 dark:bg-gray-800 px-1 rounded-sm">
                  GET:/v1/apps/my-app-pr*/deployments
                </code>{" "}
                +{" "}
                <code class="font-mono bg-gray-100 dark:bg-gray-800 px-1 rounded-sm">
                  GET|POST:/v1/apps/my-app-pr*/deployments/*
                </code>{" "}
                (24h)
              </p>
            </li>
            <li>
              <a
                href="/?c=H4sIAAAAAAAA_wBSAK3_eyJ0YXJnZXQiOiJodHRwczovL2FwaS5leGFtcGxlLmNvbSIsImF1dGgiOiJiZWFyZXIiLCJzY29wZXMiOlsiR0VUOioiXSwidHRsIjozNjAwfQAAAP__AwDMbCW8UgAAAA"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                API g&eacute;n&eacute;rique : lecture seule
              </a>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                <code class="font-mono bg-gray-100 dark:bg-gray-800 px-1 rounded-sm">GET:*</code>{" "}
                (bearer, 1h)
              </p>
            </li>
          </ul>
        </section>

        <hr class="border-gray-200 dark:border-gray-700" />

        <section>
          <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 mb-3">
            R&eacute;f&eacute;rences
          </h3>
          <ul class="space-y-2">
            <li>
              <a
                href="/api/docs"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                Swagger UI
              </a>
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {" "}
                : documentation interactive de l'API
              </span>
            </li>
            <li>
              <a
                href="/api/openapi.json"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                OpenAPI JSON
              </a>
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {" "}
                : sp&eacute;cification OpenAPI 3.0
              </span>
            </li>
            <li>
              <a
                href="/llms.txt"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                llms.txt
              </a>
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {" "}
                : documentation destin&eacute;e aux agents LLM, au format markdown de la convention
                llmstxt.org. Elle d&eacute;crit la syntaxe des scopes, les modes d'auth et les codes
                d'erreur, pour qu'un agent produise une URL FGP correcte sans lire cette interface.
                Les pages de FGP la signalent par une balise{" "}
                <code class="font-mono">link rel="describedby"</code> et par l'en-t&ecirc;te HTTP{" "}
                <code class="font-mono">Link</code>.
              </span>
            </li>
            <li>
              <a
                href="https://github.com/lsagetlethias/fine-grained-proxy"
                target="_blank"
                rel="noopener"
                class="font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 underline underline-offset-2"
              >
                GitHub
              </a>
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {" "}
                : code source, issues, ADR
              </span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}

export function ChangelogPanel() {
  return (
    <div
      id="panel-changelog"
      role="tabpanel"
      aria-labelledby="tab-changelog"
      aria-hidden="true"
      class="hidden text-sm text-gray-600 dark:text-gray-400"
    >
      {renderChangelog(CHANGELOG_MARKDOWN)}
    </div>
  );
}

export function LogsPanel() {
  return (
    <div
      id="panel-logs"
      role="tabpanel"
      aria-labelledby="tab-logs"
      aria-hidden="true"
      class="hidden space-y-6 text-sm text-gray-600 dark:text-gray-400"
    >
      <section>
        <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 mb-2">Logs</h3>
        <p>
          Activez la capture in-memory des requ&ecirc;tes passant par ce blob. Les logs sont
          visibles uniquement via <code class="font-mono">/logs</code> et ne sont jamais
          persist&eacute;s.
        </p>
      </section>

      <div id="logs-feature-off" hidden class={ALERT_INFO_CLASS}>
        <AlertInfoIcon />
        <span>
          Les logs sont d&eacute;sactiv&eacute;s sur cette instance FGP. Contactez l'administrateur
          pour activer <code class="font-mono">FGP_LOGS_ENABLED</code>.
        </span>
      </div>

      <fieldset id="logs-toggles" class="space-y-4">
        <legend class="sr-only">Configuration des logs pour ce blob</legend>

        <label class="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" id="logs-enabled" class="peer sr-only" />
          <span
            class="relative inline-block h-5 w-9 shrink-0 rounded-full bg-gray-300 transition-colors peer-checked:bg-fgp-600 peer-focus-visible:ring-2 peer-focus-visible:ring-fgp-500 peer-focus-visible:ring-offset-2 dark:bg-gray-600 dark:peer-checked:bg-fgp-500 dark:peer-focus-visible:ring-offset-gray-900 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
            aria-hidden="true"
          ></span>
          <div class="flex-1">
            <span class="font-medium text-gray-900 dark:text-gray-100">
              Activer les logs pour ce blob
            </span>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Chaque requ&ecirc;te est journalis&eacute;e en m&eacute;moire (m&eacute;thode, chemin,
              status, dur&eacute;e, IP tronqu&eacute;e) pendant quelques minutes.
            </p>
          </div>
        </label>

        <label id="logs-detailed-label" class="flex items-start gap-3 cursor-pointer opacity-50">
          <input
            type="checkbox"
            id="logs-detailed"
            class="peer sr-only"
            disabled
            aria-describedby="logs-detailed-help"
          />
          <span
            class="relative inline-block h-5 w-9 shrink-0 rounded-full bg-gray-300 transition-colors peer-checked:bg-fgp-600 peer-focus-visible:ring-2 peer-focus-visible:ring-fgp-500 peer-focus-visible:ring-offset-2 dark:bg-gray-600 dark:peer-checked:bg-fgp-500 dark:peer-focus-visible:ring-offset-gray-900 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
            aria-hidden="true"
          ></span>
          <div class="flex-1">
            <span class="font-medium text-gray-900 dark:text-gray-100">
              Capturer aussi les bodies d&eacute;taill&eacute;s (POST/PUT/PATCH/DELETE JSON)
            </span>
            <p id="logs-detailed-help" class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Le body request est compress&eacute; puis chiffr&eacute; avec votre cl&eacute; client
              avant d'&ecirc;tre stock&eacute;. Le serveur ne peut pas le lire. Multipart exclu.
            </p>
          </div>
        </label>
      </fieldset>

      <div id="logs-detailed-warning" hidden class={ALERT_CAUTION_CLASS}>
        <AlertTriangleIcon />
        <span>
          Activez uniquement si vous avez besoin d'inspecter les payloads. Le body peut contenir des
          informations sensibles, n'ouvrez <code class="font-mono">/logs</code> que sur un poste de
          confiance.
        </span>
      </div>

      <fieldset
        id="logs-origin"
        class="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700"
      >
        <legend class="sr-only">Origine autoris&eacute;e pour consulter les journaux</legend>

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
              D&eacute;coch&eacute;e, la consultation des journaux suit la liste d'origines du blob.
              Coch&eacute;e, elle est ouverte &agrave; toute origine qui d&eacute;tient le blob et
              la cl&eacute;. Utile pour lire vos journaux depuis votre poste alors que le token ne
              vaut que depuis vos runners.
            </p>
          </div>
        </label>

        <p
          id="logs-any-origin-note"
          data-state="no-list"
          class="ml-12 flex items-start gap-1.5 text-xs text-gray-600 data-[state=open]:text-amber-800 data-[state=open-degraded]:text-amber-800 dark:text-gray-300 dark:data-[state=open]:text-amber-300 dark:data-[state=open-degraded]:text-amber-300"
        >
          <span data-note-icon hidden class="mt-0.5 shrink-0">
            <AlertTriangleIcon />
          </span>
          <span data-note-text>Sans liste d'origines, cette option n'a aucun effet.</span>
        </p>

        <span id="logs-any-origin-status" class="sr-only" role="status" aria-live="polite"></span>
      </fieldset>

      <hr class="border-gray-200 dark:border-gray-700" />

      <section>
        <a
          href="/logs"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-1.5 text-sm font-medium text-fgp-600 hover:text-fgp-800 dark:text-fgp-400 dark:hover:text-fgp-200 focus:outline-hidden focus:underline"
        >
          <span>
            Ouvrir la console <code class="font-mono">/logs</code>
          </span>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        </a>
      </section>
    </div>
  );
}
