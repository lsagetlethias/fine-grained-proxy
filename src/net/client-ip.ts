import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

import {
  type ClientIpResolution,
  formatIp,
  parseSourceIp,
  type UnresolvedReason,
} from "../middleware/ip-filter.ts";
import { isBlockedAddress } from "./egress.ts";
import { readEnvInt } from "../env.ts";

// Symetrie d'egress.ts : celui-ci dit ou le processus a le droit d'aller, celui-la dit qui
// FGP tient pour l'origine d'une requete entrante. Ce n'est pas une primitive de
// journalisation, c'est le socle d'un controle d'acces (ADR-0012 D4), d'ou ce voisinage.

// Seul plafond de readEnvInt qui ne protege aucune ressource : le nombre de sauts ne fait
// qu'indexer X-Forwarded-For en partant de la droite, sans boucle ni allocation qui en
// dependent. Il est la pour qu'aucun appelant n'herite d'une borne absente, et parce qu'une
// valeur a deux chiffres ne decrit plus une infrastructure mais une faute de frappe : la plus
// longue chaine reelle qu'on puisse nommer en compte cinq (CDN, WAF, routeur de plateforme,
// ingress, sidecar). Le plafond ne rattrape pas la vraie faute, qui est de sur-declarer d'un
// saut a l'interieur de la plage plausible, et aucune borne ne le pourrait : l'index tombe
// alors dans la partie gauche de l'en-tete, celle que l'appelant ecrit, donc l'appelant
// choisit son adresse et franchit le filtre. Seule la declaration exacte ferme cette porte.
// Sous-declarer, lui, echoue du cote ferme : une liste trop courte comme un en-tete recu a
// zero saut declare laissent l'origine non etablie, donc hors de tout ipFilters.
const MAX_TRUSTED_PROXY_HOPS = 16;

// Ne jamais faire confiance a un en-tete de provenance sans savoir combien de sauts amont
// sont dignes de confiance. Depuis l'ADR-0012 D5 cette variable ne regle plus la precision
// d'un journal : mal positionnee, elle refuse des requetes.
export function trustedProxyHops(): number {
  return readEnvInt("FGP_TRUSTED_PROXY_HOPS", 0, 0, MAX_TRUSTED_PROXY_HOPS);
}

const PROVENANCE_HEADERS = ["x-forwarded-for", "x-real-ip"] as const;

type EstablishedIp = Extract<ClientIpResolution, { kind: "established" }>;

function established(raw: string): EstablishedIp | null {
  const address = parseSourceIp(raw);
  if (address === null) return null;
  return { kind: "established", ip: formatIp(address), address };
}

// Calcule a l'echec seulement : le chemin qui aboutit n'a pas besoin du pair, et la
// classification n'a donc pas a etre payee par une requete autorisee.
function unresolved(reason: UnresolvedReason, peerRaw: string): ClientIpResolution {
  const address = parseSourceIp(peerRaw);
  if (address === null) return { kind: "unresolved", reason, publicPeer: null };
  const ip = formatIp(address);
  // isBlockedAddress et non classifyLiteralHost : celle-la rend « public » des que
  // FGP_EGRESS_ALLOW_PRIVATE est pose, et ce commutateur dit ou le processus a le droit
  // d'aller, pas ce que le proxy a le droit de reveler de son reseau. Un pair prive reste
  // donc masque meme quand la classification des destinations est coupee (AC-65.5).
  return {
    kind: "unresolved",
    reason,
    publicPeer: isBlockedAddress(ip) ? null : ip,
  };
}

// Resolution unique de l'origine, partagee par le filtrage IP et par le journal (ADR-0012
// D4 et D6). Deux resolutions divergentes designeraient deux adresses differentes pour une
// meme requete, donc un refus impossible a diagnostiquer.
//
// Le repli que l'ADR-0009 §5 decrivait pour le journal a disparu : X-Real-IP n'est plus
// jamais consulte des que des sauts sont declares, et l'adresse du pair ne rattrape plus un
// X-Forwarded-For absent ou trop court. Le journal perd l'adresse la ou il affichait ce
// repli, ce qui prolonge la doctrine d'origine : une IP absente vaut mieux qu'une IP fausse,
// qui sera lue comme une preuve.
export function resolveClientIp(
  headers: { get(name: string): string | null },
  remoteAddr: string,
): ClientIpResolution {
  const hops = trustedProxyHops();

  if (hops <= 0) {
    for (const name of PROVENANCE_HEADERS) {
      // Present meme vide : soit un proxy non declare est devant l'instance et l'adresse du
      // pair est la sienne, soit l'appelant se maquille. L'instance ne sait pas laquelle des
      // deux, donc elle ne sait pas qui appelle (D4 cas 3).
      if (headers.get(name) !== null) {
        return unresolved("untrusted_provenance", remoteAddr);
      }
    }
    return established(remoteAddr) ?? unresolved("no_peer", remoteAddr);
  }

  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return unresolved("forwarded_insufficient", remoteAddr);

  const list = forwarded
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  // La n-ieme en partant de la droite : la partie gauche est ecrite par l'appelant, la
  // partie droite par l'infrastructure. Une liste plus courte que les sauts declares ne
  // porte aucune adresse ecrite par une infrastructure de confiance.
  const index = list.length - hops;
  if (index < 0) return unresolved("forwarded_insufficient", remoteAddr);

  return established(list[index]) ?? unresolved("invalid_address", remoteAddr);
}

// getConnInfo lit c.env.incoming.socket : hors d'un serveur Node, app.fetch est appele sans
// cet env et l'acces leve.
export function peerAddress(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? "";
  } catch {
    return "";
  }
}

export function resolveRequestIp(c: Context): ClientIpResolution {
  return resolveClientIp(c.req.raw.headers, peerAddress(c));
}
