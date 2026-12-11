import {
  type ClientIpResolution,
  enclosingPrefix,
  singlePrefix,
} from "../../middleware/ip-filter.ts";
import { isBlockedAddress } from "../../net/egress.ts";

// Ce que la page de configuration affiche de l'adresse vue pour le visiteur. La page est
// rendue par le serveur, qui connait deja l'adresse au moment du rendu : il n'y a pas de
// route a interroger, donc pas d'etat « chargement » ni « erreur reseau » (ADR-0012 D9).
export type SeenAddress =
  | {
      state: "ok";
      ip: string;
      single: string;
      enclosing: string;
      // Loopback, plage privee, lien-local, CGNAT : l'operateur est en local ou derriere un
      // reseau interne, et l'adresse qu'il voit ne sera pas celle de ses appels reels.
      nonPublic: boolean;
    }
  // L'instance a une adresse de pair mais ne peut pas en faire une origine digne de
  // confiance. La cause distingue les deux reglages opposes de FGP_TRUSTED_PROXY_HOPS :
  // trop bas face a un proxy reel, ou trop haut face a une requete qui ne le porte pas.
  | { state: "untrusted"; cause: "provenance" | "hops" }
  | { state: "unknown" };

// Regle dure (ADR-0012 D4, spec UI §3.1) : en etat « untrusted » l'adresse du pair n'est
// jamais rendue. Derriere un proxy non declare c'est celle du proxy, la meme pour tout le
// monde, et l'afficher inviterait a la mettre dans la liste, ce que l'axe entier cherche a
// empecher. Le type ne la porte donc pas.
export function describeSeenAddress(resolution: ClientIpResolution): SeenAddress {
  if (resolution.kind === "established") {
    return {
      state: "ok",
      ip: resolution.ip,
      single: singlePrefix(resolution.address),
      enclosing: enclosingPrefix(resolution.address),
      nonPublic: isBlockedAddress(resolution.ip),
    };
  }
  switch (resolution.reason) {
    case "untrusted_provenance":
      return { state: "untrusted", cause: "provenance" };
    case "forwarded_insufficient":
    case "invalid_address":
      return { state: "untrusted", cause: "hops" };
    case "no_peer":
      return { state: "unknown" };
  }
}
