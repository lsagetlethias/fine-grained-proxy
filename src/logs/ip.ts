import type { ClientIpResolution } from "../middleware/ip-filter.ts";
import type { OriginReason } from "./events.ts";

export function truncateIp(ip: string): string {
  if (!ip) return "";
  const trimmed = ip.trim();
  if (trimmed.length === 0) return "";

  if (trimmed.includes(".") && !trimmed.includes(":")) {
    const parts = trimmed.split(".");
    if (parts.length !== 4) return "";
    if (!parts.every((p) => /^\d+$/.test(p))) return "";
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }

  if (trimmed.includes(":")) {
    const bare = trimmed.replace(/^\[|\]$/g, "").split("%")[0];
    const groups = expandIpv6(bare);
    if (!groups) return "";
    return `${groups[0]}:${groups[1]}:${groups[2]}::/48`;
  }

  return "";
}

function expandIpv6(addr: string): string[] | null {
  if (addr.includes(".")) {
    const lastColon = addr.lastIndexOf(":");
    if (lastColon === -1) return null;
    const head = addr.slice(0, lastColon);
    const ipv4 = addr.slice(lastColon + 1);
    const ipv4Parts = ipv4.split(".");
    if (ipv4Parts.length !== 4) return null;
    const hi = (Number(ipv4Parts[0]) * 256 + Number(ipv4Parts[1])).toString(16);
    const lo = (Number(ipv4Parts[2]) * 256 + Number(ipv4Parts[3])).toString(16);
    return expandIpv6(`${head}:${hi}:${lo}`);
  }

  const doubleIdx = addr.indexOf("::");
  let groups: string[];
  if (doubleIdx === -1) {
    groups = addr.split(":");
    if (groups.length !== 8) return null;
  } else {
    const leftStr = addr.slice(0, doubleIdx);
    const rightStr = addr.slice(doubleIdx + 2);
    const left = leftStr === "" ? [] : leftStr.split(":");
    const right = rightStr === "" ? [] : rightStr.split(":");
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...Array(missing).fill("0"), ...right];
  }

  if (groups.length !== 8) return null;
  return groups.map((g) => {
    const lower = g.toLowerCase();
    return lower.replace(/^0+/, "") || "0";
  });
}

// Prefixe du journal, null quand l'origine n'a pas ete etablie : l'entree part alors sans
// champ d'origine, et la capture n'est jamais refusee pour autant.
export function logIpPrefix(resolution: ClientIpResolution): string | null {
  if (resolution.kind !== "established") return null;
  const prefix = truncateIp(resolution.ip);
  return prefix.length > 0 ? prefix : null;
}

// Les raisons de la resolution se ramenent a deux corrections opposees, et « no_peer » n'en
// appelle aucune : il suppose qu'aucun en-tete de provenance n'a ete recu, donc la cause A
// prescrirait de declarer des sauts qui ne changeraient rien. L'entree part alors sans
// cause, elle garde sa cellule et ne compte dans aucune banniere : quand on ne sait pas quoi
// prescrire, on ne prescrit rien.
export function logOriginReason(resolution: ClientIpResolution): OriginReason | null {
  if (resolution.kind !== "unresolved") return null;
  switch (resolution.reason) {
    case "untrusted_provenance":
      return "untrusted_provenance";
    // Le cas « illisible » de la cause B.
    case "forwarded_insufficient":
    case "invalid_address":
      return "forwarded_insufficient";
    case "no_peer":
      return null;
  }
}
