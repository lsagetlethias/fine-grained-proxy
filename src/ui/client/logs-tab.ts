import { logsOriginChecked } from "../../middleware/ip-filter.ts";
import { assertElement } from "./elements.ts";
import type { IpFiltersApi } from "./ip-filters.ts";

type OriginNoteState =
  | "no-list"
  | "follows-list"
  | "open"
  | "follows-list-degraded"
  | "open-degraded";

const ORIGIN_NOTE_TEXTS: Record<OriginNoteState, string> = {
  "no-list": "Sans liste d'origines, cette option n'a aucun effet.",
  "follows-list":
    "Les journaux de ce blob ne se consultent que depuis les adresses de la liste d'origines.",
  open: "Ouvert : toute origine qui détient le blob et la clé peut lire ces journaux.",
  "follows-list-degraded":
    "Cette instance refusera aussi la consultation des journaux, pour la même raison que les " +
    "requêtes (voir l'avertissement du filtrage IP). Cocher cette case permet de les lire malgré tout.",
  "open-degraded":
    "Ouvert : les journaux sont lisibles de n'importe où. Les requêtes du blob restent refusées " +
    "tant que l'opérateur n'a pas positionné FGP_TRUSTED_PROXY_HOPS.",
};

export interface LogsFormConfig {
  enabled: boolean;
  detailed: boolean;
  allowAnyOrigin?: boolean;
}

export interface LogsTabApi {
  read(): LogsFormConfig | null;
  // Le defaut de allowAnyOrigin est son absence, qui ferme : un retour au defaut doit donc
  // fermer. Laisser la case cochee sur un formulaire remis a zero fait partir le blob suivant
  // avec une consultation de journaux ouverte a toute origine, sans que rien ne l'affiche.
  reset(): void;
  // Ferme la consultation des journaux, et dit si elle etait ouverte. Un appelant qui ecrase
  // le formulaire sans connaitre la politique de journaux de sa source n'a que ce choix, et
  // doit l'afficher : sans quoi l'auteur croit lire la configuration qu'il vient de charger.
  closeOrigin(): boolean;
}

export function setupLogsTab(ipFilters: IpFiltersApi): LogsTabApi {
  const enabledBox = assertElement("logs-enabled", HTMLInputElement);
  const detailedBox = assertElement("logs-detailed", HTMLInputElement);
  const detailedLabel = assertElement("logs-detailed-label", HTMLLabelElement);
  const anyOriginBox = assertElement("logs-any-origin", HTMLInputElement);
  const anyOriginLabel = assertElement("logs-any-origin-label", HTMLLabelElement);
  const warning = assertElement("logs-detailed-warning", HTMLElement);
  const featureOff = assertElement("logs-feature-off", HTMLElement);
  const note = assertElement("logs-any-origin-note", HTMLElement);
  const noteText = note.querySelector<HTMLElement>("[data-note-text]");
  const noteIcon = note.querySelector<HTMLElement>("[data-note-icon]");
  const anyOriginStatus = assertElement("logs-any-origin-status", HTMLElement);
  const degradedLogsLine = document.getElementById("ip-degraded-logs");

  let featureEnabled = true;
  let filterCount = 0;

  fetch("/logs/health")
    .then((r) => r.json())
    .then((data: { enabled?: boolean }) => {
      featureEnabled = data.enabled === true;
      if (!featureEnabled) {
        featureOff.hidden = false;
        enabledBox.disabled = true;
        detailedBox.disabled = true;
        anyOriginBox.disabled = true;
        detailedLabel.classList.add("opacity-50");
        anyOriginLabel.classList.add("opacity-50");
      }
    })
    .catch(() => {
      // keep default: assume enabled
    });

  function originNoteState(): OriginNoteState {
    if (filterCount === 0) return "no-list";
    if (ipFilters.degraded) {
      return anyOriginBox.checked ? "open-degraded" : "follows-list-degraded";
    }
    return anyOriginBox.checked ? "open" : "follows-list";
  }

  function syncOriginNote(): void {
    const state = originNoteState();
    note.dataset.state = state;
    if (noteText) noteText.textContent = ORIGIN_NOTE_TEXTS[state];
    // Le cran « ouvert » est porte par le texte, l'icone et la couleur ensemble, jamais par
    // la couleur seule.
    if (noteIcon) noteIcon.hidden = state !== "open" && state !== "open-degraded";
    if (degradedLogsLine) {
      // Le refus porte sur ce que le serveur controle vraiment : sans liste d'origines il ne
      // regarde pas d'ou vient la consultation, annoncer son refus serait faux. Le reste du
      // bloc degrade, lui, reste affiche : l'instance ignore toujours qui appelle.
      degradedLogsLine.hidden = !enabledBox.checked ||
        !logsOriginChecked(filterCount, anyOriginBox.checked);
    }
  }

  function refreshDetailedAvailability(): void {
    const on = enabledBox.checked && featureEnabled;
    detailedBox.disabled = !on;
    anyOriginBox.disabled = !on;
    if (!on) {
      detailedBox.checked = false;
      anyOriginBox.checked = false;
      detailedLabel.classList.add("opacity-50");
      anyOriginLabel.classList.add("opacity-50");
    } else {
      detailedLabel.classList.remove("opacity-50");
      anyOriginLabel.classList.remove("opacity-50");
    }
    warning.hidden = !detailedBox.checked;
    syncOriginNote();
  }

  enabledBox.addEventListener("change", refreshDetailedAvailability);
  detailedBox.addEventListener("change", refreshDetailedAvailability);
  anyOriginBox.addEventListener("change", refreshDetailedAvailability);
  // Seulement quand l'utilisateur agit sur la case : une note qui change parce que la liste
  // d'origines a bouge ne doit pas interrompre, l'utilisateur est alors ailleurs sur la page.
  anyOriginBox.addEventListener("change", () => {
    const prefix = anyOriginBox.checked ? "Coché. " : "Décoché. ";
    anyOriginStatus.textContent = prefix + ORIGIN_NOTE_TEXTS[originNoteState()];
  });
  ipFilters.onCountChange((count) => {
    filterCount = count;
    syncOriginNote();
  });
  refreshDetailedAvailability();

  function closeOrigin(): boolean {
    const wasOpen = anyOriginBox.checked;
    anyOriginBox.checked = false;
    // Decocher par script n'emet ni « change » ni « input » : la note et la ligne de refus
    // du bloc degrade resteraient sur l'etat precedent sans cette resynchronisation.
    refreshDetailedAvailability();
    return wasOpen;
  }

  return {
    read() {
      if (!enabledBox.checked) return null;
      const config: LogsFormConfig = { enabled: true, detailed: detailedBox.checked };
      // Le serveur le laisse tomber quand la liste d'origines est vide : un champ sans effet
      // n'a pas a voyager dans le blob.
      if (anyOriginBox.checked) config.allowAnyOrigin = true;
      return config;
    },
    reset() {
      closeOrigin();
    },
    closeOrigin,
  };
}
