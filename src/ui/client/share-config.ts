import {
  decodePublicConfig,
  encodePublicConfig,
  type PublicConfig,
} from "../../crypto/share.ts";
import { SCALINGO_IP_PRESETS } from "../ip-presets.ts";
import { buildScopes } from "./build-scopes.ts";
import { restoreScopeFilters } from "./restore-filters.ts";
import type { ScopeFiltersData } from "./types.ts";
import { applyAuthToForm, buildShareAuth } from "./auth-mode.ts";
import type { AuthModeDeps } from "./auth-mode.ts";
import type { IpFiltersApi } from "./ip-filters.ts";
import {
  SHARE_INIT_IDLE,
  shareInitBegin,
  shareInitEnd,
  shareInitLossy,
  shareInitReplace,
  shareInitTouch,
} from "./share-init.ts";

function readCurrentConfig(
  filtersData: ScopeFiltersData,
  authDeps: AuthModeDeps,
  ipFilters: IpFiltersApi,
): PublicConfig | null {
  const target = (document.getElementById("target") as HTMLInputElement | null)?.value ?? "";
  const auth = buildShareAuth(authDeps);

  const scopesTextarea = document.getElementById("scopes") as HTMLTextAreaElement | null;
  const rawLines = scopesTextarea?.value.split("\n").filter((l) => l.trim() !== "") ?? [];
  const scopes = scopesTextarea ? buildScopes(scopesTextarea.value, filtersData).scopes : [];

  const ttlRadio = document.querySelector<HTMLInputElement>("input[name=ttl]:checked");
  let ttl = 86400;
  if (ttlRadio) {
    if (ttlRadio.value === "custom") {
      const customInput = document.getElementById("custom-ttl") as HTMLInputElement | null;
      ttl = customInput ? parseInt(customInput.value, 10) || 0 : 0;
    } else {
      ttl = parseInt(ttlRadio.value, 10) || 0;
    }
  }

  if (!target && rawLines.length === 0) return null;

  const name = (document.getElementById("config-name") as HTMLInputElement | null)?.value || undefined;
  const testMethod = (document.getElementById("test-method") as HTMLSelectElement | null)?.value;
  const testPath = (document.getElementById("test-path") as HTMLInputElement | null)?.value;
  const testBody = (document.getElementById("test-body") as HTMLTextAreaElement | null)?.value;

  const test = testPath
    ? { method: testMethod ?? "GET", path: testPath, body: testBody || undefined }
    : undefined;

  // Le brouillon et non la liste utilisable : une ligne vide ou blanche refuse la generation
  // ici, elle doit la refuser aussi chez le destinataire du lien.
  const ipEntries = ipFilters.readDraftEntries();
  return {
    name,
    target,
    auth,
    scopes,
    ipFilters: ipEntries.length > 0 ? ipEntries : undefined,
    ttl,
    test,
  };
}

function scopeToLine(scope: unknown): string {
  if (typeof scope === "string") return scope;
  const entry = scope as { methods?: string[]; pattern?: string };
  if (entry.methods && entry.pattern) {
    return `${entry.methods.join("|")}:${entry.pattern}`;
  }
  return String(scope);
}

const DEFAULT_TITLE = "FGP (Fine-Grained Proxy)";

// Les deux controles du <details> qui modifient reellement la liste d'origines. Le bouton de
// suppression d'une ligne n'existe pas au chargement, d'ou l'attribut plutot qu'un identifiant.
const IP_LIST_MUTATION_CONTROLS = "#btn-add-ip-filter, [data-ip-remove]";

function updateTitle(name?: string): void {
  document.title = name ? `${name} : ${DEFAULT_TITLE}` : DEFAULT_TITLE;
}

function applyConfig(
  config: PublicConfig,
  authDeps: AuthModeDeps,
  ipFilters: IpFiltersApi,
): string | null {
  const nameInput = document.getElementById("config-name") as HTMLInputElement | null;
  if (nameInput && config.name) nameInput.value = config.name;
  updateTitle(config.name);

  const targetInput = document.getElementById("target") as HTMLInputElement | null;
  if (targetInput) targetInput.value = config.target;

  applyAuthToForm(config.auth, authDeps, true);
  const ipRefusal = ipFilters.setEntries(config.ipFilters ?? []);

  const scopesTextarea = document.getElementById("scopes") as HTMLTextAreaElement | null;
  if (scopesTextarea) {
    scopesTextarea.value = config.scopes.map(scopeToLine).join("\n");
    scopesTextarea.dispatchEvent(new Event("input"));
  }

  const ttlValue = String(config.ttl);
  const ttlRadios = document.querySelectorAll<HTMLInputElement>("input[name=ttl]");
  let matched = false;
  ttlRadios.forEach((radio) => {
    if (radio.value === ttlValue) {
      radio.checked = true;
      radio.dispatchEvent(new Event("change"));
      matched = true;
    }
  });
  if (!matched) {
    const customRadio = document.querySelector<HTMLInputElement>("input[name=ttl][value=custom]");
    if (customRadio) {
      customRadio.checked = true;
      customRadio.dispatchEvent(new Event("change"));
      const customInput = document.getElementById("custom-ttl") as HTMLInputElement | null;
      if (customInput) customInput.value = ttlValue;
    }
  }

  if (config.test) {
    const testMethod = document.getElementById("test-method") as HTMLSelectElement | null;
    const testPath = document.getElementById("test-path") as HTMLInputElement | null;
    const testBody = document.getElementById("test-body") as HTMLTextAreaElement | null;
    if (testMethod) testMethod.value = config.test.method;
    if (testPath) testPath.value = config.test.path;
    if (testBody && config.test.body) testBody.value = config.test.body;
  }

  return ipRefusal;
}

async function updateShareUrl(
  filtersData: ScopeFiltersData,
  authDeps: AuthModeDeps,
  ipFilters: IpFiltersApi,
): Promise<void> {
  const config = readCurrentConfig(filtersData, authDeps, ipFilters);
  if (!config) {
    const url = new URL(window.location.href);
    url.searchParams.delete("c");
    history.replaceState(null, "", url.toString());
    return;
  }

  const encoded = await encodePublicConfig(config);
  const url = new URL(window.location.href);
  url.searchParams.set("c", encoded);
  history.replaceState(null, "", url.toString());
}

export function setupShareConfig(
  filtersData: ScopeFiltersData,
  authDeps: AuthModeDeps,
  ipFilters: IpFiltersApi,
  showError: (msg: string) => void,
): void {
  let init = SHARE_INIT_IDLE;

  const params = new URLSearchParams(window.location.search);
  const encoded = params.get("c");
  if (encoded) {
    init = shareInitBegin();
    decodePublicConfig(encoded).then((config) => {
      const ipRefusal = applyConfig(config, authDeps, ipFilters);
      if (ipRefusal !== null) {
        showError("Configuration partagée : " + ipRefusal);
        init = shareInitLossy(init);
      }
      const report = restoreScopeFilters(config.scopes, filtersData);
      // Un filtre que le formulaire ne sait pas reafficher ne doit pas disparaitre en
      // silence : regenerer depuis cet ecran produirait un token plus large que celui qui
      // a ete partage, sans que rien ne l'ait signale.
      if (report.unsupported.length > 0) {
        showError(
          "Configuration partagée : filtre non restaurable dans le formulaire, " +
            report.unsupported[0] +
            ". Regénérer depuis cet écran produirait un token plus large.",
        );
        init = shareInitLossy(init);
      }
      const scopesTa = document.getElementById("scopes");
      if (scopesTa) scopesTa.dispatchEvent(new Event("input"));
      const testMethod = document.getElementById("test-method");
      if (testMethod) testMethod.dispatchEvent(new Event("change"));
      if (config.test?.path) {
        const details = document.querySelector("details:has(#test-scope-results)") as HTMLDetailsElement | null;
        if (details) details.open = true;
      }
      setTimeout(() => {
        const ended = shareInitEnd(init);
        init = ended.state;
        // Depuis l'etat final du formulaire, et seulement si l'utilisateur y a touche pendant
        // la fenetre : sans cette condition, les evenements de la restauration elle-meme
        // declenchaient le rejeu, et un lien dont un filtre n'avait pas pu etre reaffiche
        // etait reecrit sans ce filtre. Ouvrir le lien suffisait a le vider.
        if (ended.replay) scheduleUpdate();
      }, 600);
    }).catch(() => {
      init = shareInitEnd(init).state;
    });
  }

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleUpdate(): void {
    if (init.initializing) return;
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      updateShareUrl(filtersData, authDeps, ipFilters);
    }, 500);
  }

  // Liste blanche stricte : #byok-key et les valeurs de headers d'auth sont des secrets,
  // ils ne doivent jamais atteindre l'URL de partage (historique, logs de proxy, Referer).
  const fields = [
    "config-name", "target", "auth", "scopes", "custom-ttl",
    "test-method", "test-path", "test-body",
  ];

  // La restauration pose ses valeurs par script puis emet « new Event » pour reveiller les
  // modules qui en dependent. Ces evenements arrivent par les memes ecouteurs qu'une saisie et
  // n'en different que par « isTrusted » : c'est la seule facon de savoir si le formulaire a
  // ete modifie par l'utilisateur ou par la restauration.
  function markIfTrusted(event: Event): void {
    if (event.isTrusted) init = shareInitTouch(init);
  }

  function onFormEvent(event: Event): void {
    markIfTrusted(event);
    scheduleUpdate();
  }

  const nameInput = document.getElementById("config-name") as HTMLInputElement | null;
  if (nameInput) {
    nameInput.addEventListener("input", () => updateTitle(nameInput.value || undefined));
  }
  for (const id of fields) {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("input", onFormEvent);
      el.addEventListener("change", onFormEvent);
    }
  }

  document.querySelectorAll<HTMLInputElement>("input[name=ttl]").forEach((radio) => {
    radio.addEventListener("change", onFormEvent);
  });

  const headersList = document.getElementById("custom-headers-list");
  if (headersList) {
    headersList.addEventListener("input", onFormEvent);
    headersList.addEventListener("change", onFormEvent);
  }

  const bodyFiltersPanel = document.getElementById("body-filters-list");
  if (bodyFiltersPanel) {
    bodyFiltersPanel.addEventListener("input", onFormEvent);
    bodyFiltersPanel.addEventListener("change", onFormEvent);
  }

  // Des plages d'adresses ne sont pas un secret : elles voyagent dans le lien de partage,
  // contrairement aux valeurs de headers et a la cle personnalisee.
  const ipList = document.getElementById("ip-filters-list");
  if (ipList) {
    ipList.addEventListener("input", onFormEvent);
    ipList.addEventListener("change", onFormEvent);
  }

  // Les boutons de la liste d'origines ecrivent la valeur des lignes par script : leur mutation
  // arrive par ipFilters.onChange, qui ne porte aucun evenement a trier. Le clic, lui, est bien
  // un geste de l'utilisateur, et c'est a ce titre qu'il autorise le rejeu. Ces boutons
  // sont eux-memes le controle qui modifie, et ne font pas partie des lignes de la liste.
  const ipAddButtons = [
    "btn-ip-add-single",
    "btn-ip-add-enclosing",
    ...SCALINGO_IP_PRESETS.map((preset) => preset.buttonId),
  ];
  for (const id of ipAddButtons) {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", markIfTrusted);
  }

  // Dans le <details>, le clic est trie sur sa cible : ajouter une ligne et en supprimer une
  // sont des modifications, deplier le panneau n'en est pas une. L'ecoute du conteneur entier
  // captait aussi le <summary>, et le lien se reencodait alors pour rien.
  const ipDetails = document.getElementById("ip-filters-details");
  if (ipDetails) {
    ipDetails.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      const target = event.target as Element | null;
      if (target?.closest(IP_LIST_MUTATION_CONTROLS)) init = shareInitTouch(init);
    });
  }

  // Les trois presets remplacent la configuration entiere au lieu de la modifier, et leur clic
  // est un geste au meme titre que les precedents. Ecoute ici plutot qu'un parametre de plus a
  // setupPresets : presets.ts n'a pas a connaitre le lien de partage, et cette liste d'ids est
  // celle que ce fichier tient deja pour tout le formulaire.
  for (const id of ["btn-preset-scalingo", "btn-preset-scalingo-db", "btn-preset-clear"]) {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("click", (event) => {
        if (event.isTrusted) init = shareInitReplace(init);
      });
    }
  }
  // Les evenements de saisie ne couvrent que la frappe : l'ajout et la suppression par
  // bouton ecrivent la valeur par script, sans les emettre. Sans cet abonnement le lien
  // ignore la restriction affichee, et son destinataire genere un token plus large.
  ipFilters.onChange(scheduleUpdate);
}
