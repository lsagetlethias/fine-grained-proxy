// Le diagnostic des lignes du formulaire de filtrage IP, sorti du DOM pour la meme raison
// que build-scopes.ts, restore-filters.ts et origin-banner.ts : tsconfig.json type-checke les
// tests sous la configuration serveur, donc ce qui touche au DOM n'est pas testable.
//
// La decision porte sur la liste entiere et pas sur une ligne : un doublon n'existe que par
// rapport a ses voisines, et sa position change des qu'une ligne disparait. Une ligne relue
// seule garderait le message que ses voisines lui avaient donne.

import {
  canonicalIpFilter,
  checkIpFilterEntry,
  type IpFilterIssue,
  MAX_IP_FILTERS,
} from "../../middleware/ip-filter.ts";

export function ipFilterIssueMessage(issue: IpFilterIssue): string {
  switch (issue.code) {
    case "empty":
      return "Saisissez un préfixe CIDR ou supprimez cette ligne.";
    case "too-long":
      return "Préfixe limité à 64 caractères.";
    case "hostname":
      return "Les noms d'hôte ne sont pas acceptés. Saisissez un préfixe CIDR, par exemple 203.0.113.0/24.";
    case "missing-length":
      return `Précisez la longueur du préfixe : /32 pour une adresse IPv4 seule, /128 pour IPv6 (${issue.suggestion}).`;
    case "invalid-address":
      return "Adresse invalide.";
    case "invalid-length":
      return "Longueur de préfixe invalide : 1 à 32 en IPv4, 1 à 128 en IPv6.";
    case "zero-length":
      return "Un préfixe /0 autorise toutes les adresses de sa famille : il ne restreint rien, FGP le refuse.";
    case "host-bits":
      return `Les bits au-delà de la longueur du préfixe doivent être nuls. Utilisez ${issue.suggestion}.`;
    case "mapped-v4":
      return "Préfixe IPv6 mappé IPv4 : l'adresse source est normalisée, saisissez directement le préfixe IPv4.";
  }
}

// Le message de chaque ligne, null quand elle est utilisable. Seule la seconde occurrence d'un
// doublon porte le message : la premiere est celle qui reste quand l'auteur corrige.
// La phrase que la spec UI (section 7.6) exige a la transition « page degradee, et la liste
// passe de zero a au moins un prefixe ».
export const IP_DEGRADED_WARNING =
  "Attention : cette instance refusera les requêtes de ce blob. Le refus vient de la " +
  "configuration de l'instance, pas de votre blob. Voir l'avertissement en haut de la section.";

// #ip-filters-status est aria-atomic : une seconde ecriture dans le meme traitement d'evenement
// efface la premiere avant qu'elle soit restituee. Les deux phrases ne peuvent donc pas partir
// en deux ecritures, et c'est l'avertissement ci-dessus qui disparaissait, celui-la meme que la
// spec exige. L'action d'abord, l'avertissement ensuite : il est la consequence de l'action.
export function composeIpStatus(message: string | null, warning: string | null): string | null {
  if (message === null) return warning;
  if (warning === null) return message;
  return `${message} ${warning}`;
}

// Le badge passe de « Aucune restriction » a « 1 prefixe » sans qu'aucune annonce ne
// l'accompagne : syncSeverity() ne parle que de l'etat degrade. La transition et non le
// decompte, sinon la meme phrase part a chaque caractere frappe.
export function firstPrefixAnnouncement(before: number, after: number): string | null {
  if (before !== 0 || after !== 1) return null;
  return "Ce blob est maintenant restreint à 1 préfixe.";
}

export type IpPresetPlan =
  | { kind: "add"; cidrs: string[]; announcement: string }
  | { kind: "blocked"; announcement: string };

// Tout ou rien : une region ajoutee a moitie ferait refuser une partie des appels de la meme
// app, selon l'adresse de sortie qu'elle emprunte.
export function planIpPreset(
  values: readonly string[],
  cidrs: readonly string[],
  region: string,
): IpPresetPlan {
  const present = new Set(values.map((value) => canonicalIpFilter(value.trim())));
  const missing = cidrs.filter((cidr) => !present.has(canonicalIpFilter(cidr)));
  if (missing.length === 0) {
    return {
      kind: "blocked",
      announcement: `Les adresses de ${region} sont déjà dans la liste.`,
    };
  }

  const total = values.length + missing.length;
  if (total > MAX_IP_FILTERS) {
    const free = MAX_IP_FILTERS - values.length;
    return {
      kind: "blocked",
      announcement:
        `Pas assez de place pour ${region} : ${missing.length} à ajouter, ${free} ` +
        `${free > 1 ? "libres" : "libre"} sur ${MAX_IP_FILTERS}. Rien n'a été ajouté.`,
    };
  }

  const added = missing.length > 1
    ? `${missing.length} adresses de ${region} ajoutées.`
    : `1 adresse de ${region} ajoutée.`;
  const outcome = values.length === 0
    ? `Ce blob est maintenant restreint à ${total} ${total > 1 ? "préfixes" : "préfixe"}.`
    : `${total} préfixes sur ${MAX_IP_FILTERS}.`;
  return { kind: "add", cidrs: missing, announcement: `${added} ${outcome}` };
}

export function ipFilterRowMessages(values: readonly string[]): (string | null)[] {
  const canonicals = values.map((value) => canonicalIpFilter(value.trim()));

  return values.map((value, index) => {
    const issue = checkIpFilterEntry(value.trim());
    if (issue) return ipFilterIssueMessage(issue);

    const canonical = canonicals[index];
    const first = canonicals.findIndex((other, i) => i !== index && other === canonical);
    if (first !== -1 && first < index) {
      return `Ce préfixe est déjà dans la liste (ligne ${first + 1}).`;
    }
    return null;
  });
}
