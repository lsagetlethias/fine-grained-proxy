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
