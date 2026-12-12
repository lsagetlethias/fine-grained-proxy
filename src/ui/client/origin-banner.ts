// La decision est separee de son rendu pour la meme raison que build-scopes.ts et
// restore-filters.ts : tsconfig.json type-checke les tests sous la configuration serveur,
// donc ce qui touche au DOM n'est pas testable. Une regle de severite qu'aucun test ne
// tient finit par etre « corrigee » de bonne foi.
export type OriginBannerCause = "untrusted_provenance" | "forwarded_insufficient";

// Une seule entree sans origine ne dit pas si c'est la configuration ou une requete isolee,
// et ne merite pas le ton d'un defaut de configuration.
export const ORIGIN_BANNER_ALL_THRESHOLD = 3;

export type OriginBannerDecision =
  | { variant: "none" }
  | {
    variant: "some" | "all";
    cause: OriginBannerCause;
    unresolved: number;
    total: number;
    other: number;
  };

// L'annonce de l'origine est differee : elle part avec la prochaine annonce de requete, pour
// ne pas etre recouverte par elle. Entre sa mise en file et son emission, la banniere peut
// disparaitre, et l'etat vit donc en deux temps.
export interface OriginAnnounceState {
  // Pose a l'emission et non a la mise en file : une annonce annulee avant d'etre lue n'a
  // jamais ete faite, et une cause qui reapparait doit pouvoir etre annoncee une fois.
  announced: boolean;
  pending: boolean;
}

export const NO_ORIGIN_ANNOUNCE: OriginAnnounceState = { announced: false, pending: false };

export function originAnnounceOnSync(
  state: OriginAnnounceState,
  variant: OriginBannerDecision["variant"],
): OriginAnnounceState {
  // Plus de banniere, plus rien a annoncer : renvoyer vers une explication absente est pire
  // que de se taire, le lecteur d'ecran est seul a l'entendre et ne trouvera rien.
  if (variant === "none") return { announced: state.announced, pending: false };
  if (state.announced || state.pending) return state;
  return { announced: false, pending: true };
}

export function originAnnounceOnEmit(state: OriginAnnounceState): OriginAnnounceState {
  return state.pending ? { announced: true, pending: false } : state;
}

export function decideOriginBanner(
  unresolvedCauses: readonly (string | undefined)[],
  total: number,
): OriginBannerDecision {
  if (unresolvedCauses.length === 0) return { variant: "none" };

  // La cause de l'entree sans origine la plus recente, jamais une cause dominante : elle
  // reflete la configuration en vigueur. Un tampon ne melange les deux causes qu'apres une
  // reconnexion servie par une autre instance, et les autres entrees sont alors denombrees
  // a part plutot que comptees dans un total qui ne voudrait rien dire.
  const cause: OriginBannerCause = unresolvedCauses[0] === "forwarded_insufficient"
    ? "forwarded_insufficient"
    : "untrusted_provenance";

  let unresolved = 0;
  for (const value of unresolvedCauses) {
    if (value === cause) unresolved++;
  }
  const other = unresolvedCauses.length - unresolved;

  const variant = unresolved === total && total >= ORIGIN_BANNER_ALL_THRESHOLD ? "all" : "some";
  return { variant, cause, unresolved, total, other };
}
