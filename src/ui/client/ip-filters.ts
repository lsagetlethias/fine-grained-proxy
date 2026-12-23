import {
  canonicalIpFilter,
  checkIpFilterListShape,
  MAX_IP_FILTERS,
} from "../../middleware/ip-filter.ts";
import { type IpPreset, SCALINGO_IP_PRESETS } from "../ip-presets.ts";
import { assertElement } from "./elements.ts";
import {
  composeIpStatus,
  firstPrefixAnnouncement,
  IP_DEGRADED_WARNING,
  ipFilterRowMessages,
  type IpPresetPlan,
  planIpPreset,
} from "./ip-filter-rows.ts";

const ERROR_ICON =
  '<svg class="h-4 w-4 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clip-rule="evenodd" /></svg>';

// La liste restauree vient du parametre de partage ou de l'import, donc d'une source que le
// formulaire n'a pas ecrite. Chaque ligne ajoutee relit toutes les autres, le cout est donc
// quadratique et doit etre borne avant d'etre paye (ADR-0010). Refus et non troncature : une
// liste tronquee s'afficherait plus large que celle qui a ete partagee, et le porteur du lien
// regenererait un token qui n'est pas celui qu'il croit lire.
function listRefusal(entries: unknown): string | null {
  const issue = checkIpFilterListShape(entries);
  if (issue === null) return null;
  const detail = issue.code === "too-many"
    ? `${issue.count} préfixes pour un maximum de ${MAX_IP_FILTERS}`
    : issue.code === "not-text"
      ? `l'entrée ${issue.index + 1} n'est pas du texte`
      : "la liste n'est pas un tableau de préfixes";
  return `liste d'origines non restaurée (${detail}). Le formulaire ne porte aucune ` +
    "restriction d'origine, regénérer depuis cet écran produirait un token ouvert à toute adresse.";
}

export interface IpFiltersApi {
  // Les lignes utilisables seules, pour la generation : une ligne vide n'est pas un prefixe.
  readEntries(): string[];
  // Toutes les lignes affichees, vides comprises, pour le partage. Le lien doit reproduire
  // l'etat du formulaire et pas seulement sa partie valide : une ligne vide fait echouer la
  // generation ici, et la laisser tomber en route ferait de cette erreur visible un blob sans
  // restriction chez le destinataire, qui n'aurait rien a corriger puisqu'il ne verrait rien.
  readDraftEntries(): string[];
  // null quand la liste a ete restauree, sinon le message du refus, a afficher par
  // l'appelant : lui seul sait de quelle source venait la liste.
  setEntries(entries: unknown): string | null;
  validate(): boolean;
  reset(): void;
  degraded: boolean;
  onCountChange(listener: (count: number) => void): void;
  onChange(listener: () => void): void;
}

export function setupIpFilters(): IpFiltersApi {
  const details = assertElement("ip-filters-details", HTMLDetailsElement);
  const list = assertElement("ip-filters-list", HTMLElement);
  const template = assertElement("ip-filter-row-template", HTMLTemplateElement);
  const btnAdd = assertElement("btn-add-ip-filter", HTMLButtonElement);
  const counter = assertElement("ip-filters-count", HTMLElement);
  const empty = assertElement("ip-filters-empty", HTMLElement);
  const activeNote = assertElement("ip-filters-active-note", HTMLElement);
  const hint = assertElement("ip-filters-hint", HTMLElement);
  const status = assertElement("ip-filters-status", HTMLElement);
  const badge = assertElement("ip-filters-badge", HTMLElement);
  const refusedBadge = assertElement("ip-filters-refused-badge", HTMLElement);
  const seen = assertElement("ip-seen", HTMLElement);
  const generateWarning = assertElement("ip-generate-warning", HTMLElement);
  const btnGenerate = assertElement("btn-generate", HTMLButtonElement);

  // L'etat degrade est connu au rendu : la page est servie par le serveur, qui a deja
  // resolu l'origine du visiteur. Il n'y a rien a aller chercher ensuite.
  const degraded = seen.dataset.state === "untrusted";
  const degradedBlock = document.getElementById("ip-degraded");
  const degradedTitle = document.getElementById("ip-degraded-title");

  // Le serveur ne connait pas l'adresse par laquelle la page a ete atteinte, le navigateur
  // si. Seul ce fragment du message operateur vient donc du client, le reste est rendu.
  const operatorOrigin = document.getElementById("ip-operator-origin");
  if (operatorOrigin) operatorOrigin.textContent = location.origin;

  const baseHint = hint.textContent ?? "";
  let nextUid = 1;
  let lastStatus = "";
  let filledCount = 0;
  let pendingWarning: string | null = null;
  let degradedAnnounced = false;
  const countListeners: ((count: number) => void)[] = [];
  const changeListeners: (() => void)[] = [];

  function rows(): HTMLElement[] {
    return Array.from(list.querySelectorAll<HTMLElement>("[data-ip-row]"));
  }

  function input(row: HTMLElement): HTMLInputElement {
    return row.querySelector<HTMLInputElement>("[data-ip-input]")!;
  }

  function removeButton(row: HTMLElement): HTMLButtonElement {
    return row.querySelector<HTMLButtonElement>("[data-ip-remove]")!;
  }

  // Une seule ecriture par evenement, d'ou la composition avec l'avertissement de degradation
  // mis en attente par syncSeverity() : deux ecritures dans cette region aria-atomic et la
  // premiere n'est jamais restituee. Passer null ne fait que poser cet avertissement, pour les
  // chemins qui modifient la liste sans avoir de phrase a eux.
  function announce(message: string | null): void {
    const text = composeIpStatus(message, pendingWarning);
    pendingWarning = null;
    if (text === null) return;
    status.textContent = text === lastStatus ? text + "​" : text;
    lastStatus = status.textContent;
  }

  function filled(): HTMLElement[] {
    return rows().filter((row) => input(row).value.trim().length > 0);
  }

  function syncSeverity(): void {
    const count = filled().length;
    filledCount = count;
    const danger = degraded && count > 0;

    badge.textContent = count === 0
      ? "Aucune restriction"
      : count === 1
        ? "1 préfixe"
        : `${count} préfixes`;
    badge.dataset.active = count > 0 ? "true" : "false";
    refusedBadge.hidden = !danger;

    if (degradedBlock) {
      degradedBlock.dataset.severity = danger ? "danger" : "caution";
      if (degradedTitle) {
        degradedTitle.textContent = danger
          ? "Un blob avec ce filtre sera refusé par cette instance"
          : "Cette instance ne sait pas d'où viennent vos appels";
      }
    }

    generateWarning.hidden = !danger;
    if (danger) {
      btnGenerate.setAttribute("aria-describedby", "ip-generate-warning");
    } else {
      btnGenerate.removeAttribute("aria-describedby");
    }

    // Une seule annonce, a la transition qui compte : le bloc n'a ni role alert ni
    // aria-live, sinon il se repeterait a chaque bascule de severite. Mise en attente et non
    // ecrite : l'action qui provoque cette transition a presque toujours sa propre phrase a
    // dire sur le meme evenement, et c'est announce() qui compose les deux.
    if (danger && !degradedAnnounced) {
      degradedAnnounced = true;
      pendingWarning = IP_DEGRADED_WARNING;
    }
    if (!danger) degradedAnnounced = false;

    for (const listener of countListeners) listener(count);
  }

  function renumber(): void {
    const all = rows();
    all.forEach((row, index) => {
      const position = index + 1;
      const uid = row.dataset.ipUid ?? `p${position}`;
      const field = input(row);
      const label = row.querySelector<HTMLLabelElement>("[data-ip-label]");
      field.id = `ip-filter-${uid}`;
      if (label) {
        label.htmlFor = field.id;
        label.textContent = `Préfixe ${position}`;
      }
      const suffix = field.value.trim() ? `, ${field.value.trim()}` : "";
      removeButton(row).setAttribute("aria-label", `Supprimer le préfixe ${position}${suffix}`);
    });

    counter.textContent = `${all.length} / ${MAX_IP_FILTERS}`;
    counter.className = all.length >= MAX_IP_FILTERS
      ? "text-xs tabular-nums font-medium text-amber-700 dark:text-amber-300"
      : "text-xs tabular-nums text-gray-500 dark:text-gray-400";
    btnAdd.disabled = all.length >= MAX_IP_FILTERS;
    hint.textContent = all.length >= MAX_IP_FILTERS
      ? `Maximum de ${MAX_IP_FILTERS} préfixes atteint. Supprimez une ligne pour en ajouter une autre.`
      : baseHint;
    empty.hidden = all.length !== 0;
    activeNote.hidden = all.length === 0;
    syncAddButtons();
    syncSeverity();
    // Seul point de passage de toute mutation de la liste, ajout et suppression par bouton
    // compris. Ces deux-la ecrivent la valeur d'un champ par script et n'emettent donc ni
    // « input » ni « change » : un observateur d'evenements de saisie les rate.
    for (const listener of changeListeners) listener();
  }

  function clearRowMessage(row: HTMLElement): void {
    const existing = row.querySelector<HTMLElement>("[data-ip-message]");
    if (existing) existing.remove();
    const field = input(row);
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
  }

  function setRowMessage(row: HTMLElement, message: string): void {
    clearRowMessage(row);
    const uid = row.dataset.ipUid ?? "p";
    const paragraph = document.createElement("p");
    paragraph.id = `ip-message-${uid}`;
    paragraph.setAttribute("data-ip-message", "");
    paragraph.className = "w-full flex items-start gap-1.5 text-xs text-red-700 dark:text-red-300";
    paragraph.innerHTML = `${ERROR_ICON}<span></span>`;
    paragraph.querySelector("span")!.textContent = message;
    row.appendChild(paragraph);
    const field = input(row);
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", paragraph.id);
  }

  // Toutes les lignes d'un coup, et jamais une seule : le message d'un doublon nomme une
  // voisine, donc il devient faux des que la liste bouge. Relire la seule ligne touchee
  // laisserait sur les autres un message qui ne decrit plus la liste affichee.
  function applyMessages(): HTMLElement | null {
    const all = rows();
    const messages = ipFilterRowMessages(all.map((row) => input(row).value.trim()));
    let firstInvalid: HTMLElement | null = null;
    for (let i = 0; i < all.length; i++) {
      const row = all[i];
      const message = messages[i];
      if (message === null) {
        clearRowMessage(row);
        continue;
      }
      setRowMessage(row, message);
      if (firstInvalid === null) firstInvalid = row;
    }
    return firstInvalid;
  }

  function validateAll(): boolean {
    const firstInvalid = applyMessages();
    if (firstInvalid === null) return true;
    // Un focus() dans un <details> ferme est sans effet : ouvrir d'abord.
    details.open = true;
    input(firstInvalid).focus();
    return false;
  }

  function syncAddButtons(): void {
    const values = new Set(
      rows()
        .map((row) => canonicalIpFilter(input(row).value.trim()))
        .filter((value): value is string => value !== null),
    );
    const full = rows().length >= MAX_IP_FILTERS;
    for (const id of ["btn-ip-add-single", "btn-ip-add-enclosing"]) {
      const button = document.getElementById(id);
      if (!button) continue;
      const cidr = button.dataset.cidr ?? "";
      const already = values.has(canonicalIpFilter(cidr) ?? cidr);
      // aria-disabled et non disabled : apres le clic le bouton devient un doublon, et un
      // bouton desactive perd le focus au profit de <body> pour un utilisateur clavier.
      if (already || full) {
        button.setAttribute("aria-disabled", "true");
      } else {
        button.removeAttribute("aria-disabled");
      }
    }
    for (const preset of SCALINGO_IP_PRESETS) {
      const button = document.getElementById(preset.buttonId);
      if (!button) continue;
      if (presetPlan(preset).kind === "blocked") {
        button.setAttribute("aria-disabled", "true");
      } else {
        button.removeAttribute("aria-disabled");
      }
    }
  }

  function presetPlan(preset: IpPreset): IpPresetPlan {
    return planIpPreset(rows().map((row) => input(row).value), preset.cidrs, preset.region);
  }

  function wireRow(row: HTMLElement): void {
    const field = input(row);
    // Au blur, comme les headers d'auth : valider a chaque frappe ferait clignoter une
    // erreur sur chaque prefixe en cours de saisie.
    field.addEventListener("blur", () => {
      applyMessages();
      renumber();
      announce(null);
    });
    field.addEventListener("input", () => {
      const before = filledCount;
      syncAddButtons();
      syncSeverity();
      // Seulement sur le chemin de la frappe : les boutons d'ajout et la restauration posent
      // des lignes deja remplies et portent leur propre annonce. L'appel est inconditionnel,
      // c'est lui qui pose l'avertissement de degradation quand il n'y a rien d'autre a dire.
      announce(firstPrefixAnnouncement(before, filledCount));
    });
    removeButton(row).addEventListener("click", () => removeRow(row));
  }

  function addRow(value: string, focusNew: boolean): HTMLElement {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    const row = fragment.querySelector<HTMLElement>("[data-ip-row]")!;
    row.dataset.ipUid = `p${nextUid++}`;
    input(row).value = value;
    list.appendChild(row);
    wireRow(row);
    renumber();
    if (focusNew) input(row).focus();
    return row;
  }

  function removeRow(row: HTMLElement): void {
    const all = rows();
    const index = all.indexOf(row);
    const fallback = all[index + 1] ?? all[index - 1];
    row.remove();
    // La suppression deplace les lignes et peut lever un doublon : sans cette relecture, la
    // ligne restante d'une paire garde l'erreur qui designait la ligne supprimee, et la
    // designe donc elle-meme apres renumerotation.
    applyMessages();
    renumber();
    const remaining = rows();
    if (fallback && fallback.isConnected) {
      removeButton(fallback).focus();
    } else {
      btnAdd.focus();
    }
    announce(
      remaining.length === 0
        ? `Préfixe ${index + 1} supprimé. Plus aucun préfixe : le blob n'est plus restreint.`
        : `Préfixe ${index + 1} supprimé. ${remaining.length} préfixes sur ${MAX_IP_FILTERS}.`,
    );
  }

  btnAdd.addEventListener("click", () => {
    if (rows().length >= MAX_IP_FILTERS) {
      announce(`Maximum de ${MAX_IP_FILTERS} préfixes atteint.`);
      return;
    }
    addRow("", true);
    announce(
      `Préfixe ${rows().length} ajouté. ${rows().length} préfixes sur ${MAX_IP_FILTERS}.`,
    );
  });

  for (const id of ["btn-ip-add-single", "btn-ip-add-enclosing"]) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") === "true") {
        announce(
          rows().length >= MAX_IP_FILTERS
            ? `Maximum de ${MAX_IP_FILTERS} préfixes atteint.`
            : "Ce préfixe est déjà dans la liste.",
        );
        return;
      }
      const cidr = button.dataset.cidr ?? "";
      // Le focus reste sur le bouton clique : l'ajout est confirme par l'annonce, et la
      // ligne apparait juste dessous.
      addRow(cidr, false);
      const count = rows().length;
      announce(
        count === 1
          ? `${cidr} ajouté. Ce blob est maintenant restreint à 1 préfixe.`
          : `${cidr} ajouté. ${count} préfixes sur ${MAX_IP_FILTERS}.`,
      );
    });
  }

  for (const preset of SCALINGO_IP_PRESETS) {
    const button = document.getElementById(preset.buttonId);
    if (!button) continue;
    button.addEventListener("click", () => {
      const plan = presetPlan(preset);
      if (plan.kind === "add") {
        for (const cidr of plan.cidrs) addRow(cidr, false);
      }
      announce(plan.announcement);
    });
  }

  renumber();

  return {
    degraded,
    onCountChange(listener: (count: number) => void): void {
      countListeners.push(listener);
      listener(filled().length);
    },
    onChange(listener: () => void): void {
      changeListeners.push(listener);
    },
    readEntries(): string[] {
      return rows()
        .map((row) => input(row).value.trim())
        .filter((value) => value.length > 0);
    },
    readDraftEntries(): string[] {
      return rows().map((row) => input(row).value.trim());
    },
    setEntries(entries: unknown): string | null {
      const refusal = listRefusal(entries);
      // Vider dans les deux cas : refuser en laissant les lignes precedentes melangerait deux
      // configurations, et la liste affichee ne serait alors celle d'aucune des deux.
      for (const row of rows()) row.remove();
      if (refusal !== null) {
        renumber();
        return refusal;
      }
      // Les entrees sont du texte, le controle de forme l'a verifie : une valeur non
      // textuelle a refuse la liste entiere, avant que la moindre ligne ne soit construite.
      const list = entries as string[];
      // Ouvrir avant d'ajouter : la region de statut vit dans le <details>, et le contenu
      // d'un <details> ferme n'est pas dans l'arbre d'accessibilite. L'annonce de passage en
      // etat degrade, emise pendant l'ajout, serait perdue sans etre rejouee ensuite.
      if (list.length > 0) details.open = true;
      for (const entry of list) addRow(entry, false);
      // Apres la boucle et non dans addRow : la liste vient d'une source que le formulaire
      // n'a pas ecrite, ses entrees invalides doivent se voir sans attendre un blur ou une
      // generation (AC-68.5), et la detection de doublon a besoin des voisines deja posees.
      applyMessages();
      renumber();
      // Une restauration n'a pas de phrase a elle, mais elle doit porter l'avertissement de
      // degradation quand elle apporte la premiere ligne d'une page degradee (spec 7.6).
      announce(null);
      return null;
    },
    validate: validateAll,
    reset(): void {
      for (const row of rows()) row.remove();
      details.open = false;
      renumber();
    },
  };
}
