// Filtrage IP du blob (ADR-0012). Ce module ne connait ni Hono ni l'environnement : il
// porte les primitives d'adresse, le dialecte de la liste et la decision d'acces. Il est
// importe par le code navigateur, qui valide la saisie avec exactement le meme controle
// que la generation et le dechiffrement.

export const MAX_IP_FILTERS = 16;
export const MAX_IP_FILTER_LENGTH = 64;

// Granularite de la plage proposee par l'interface a cote de l'adresse vue. Le /48 de la
// troncature des journaux n'a rien a voir : il anonymise, celle-ci autorise (ADR-0012 D6).
const ENCLOSING_PREFIX_V4 = 24;
const ENCLOSING_PREFIX_V6 = 64;

export interface ParsedIp {
  family: 4 | 6;
  bytes: Uint8Array;
}

interface ParsedPrefix {
  family: 4 | 6;
  bytes: Uint8Array;
  length: number;
}

export type ClientIpResolution =
  | { kind: "established"; ip: string; address: ParsedIp }
  | {
      kind: "unresolved";
      reason: UnresolvedReason;
      // L'adresse du pair, et seulement quand elle est publique. Derriere le routeur d'un
      // hebergeur elle decrit l'adressage interne de l'infrastructure, et le message de
      // refus part vers un appelant anonyme : c'est exactement le deploiement que l'axe
      // cible. Le type ne porte donc jamais un pair prive, au lieu de compter sur chaque
      // appelant pour le filtrer.
      publicPeer: string | null;
    };

// Pourquoi l'origine n'a pas pu etre etablie. Le refus du proxy est le meme dans les quatre
// cas, l'interface de configuration en a besoin pour dire a l'operateur quoi corriger.
export type UnresolvedReason =
  // Zero saut declare et la requete porte un en-tete de provenance : un proxy non declare
  // est devant l'instance, ou l'appelant se maquille, et rien ne les distingue (D4 cas 3).
  | "untrusted_provenance"
  // Des sauts sont declares mais X-Forwarded-For est absent ou plus court qu'eux.
  | "forwarded_insufficient"
  // L'adresse retenue n'est pas une adresse IP : valeur forgee, port accole, texte libre.
  | "invalid_address"
  // Zero saut, aucun en-tete de provenance, et pas d'adresse de pair lisible.
  | "no_peer";

export type IpFilterIssue =
  | { code: "empty" }
  | { code: "too-long" }
  | { code: "hostname" }
  // La suggestion porte la longueur de l'hote unique de la famille normalisee. Un /32
  // propose sur une adresse v6 serait refuse au coup suivant pour bits hote non nuls, et ne
  // designerait de toute facon pas un hote unique : la correction proposee doit etre
  // acceptable telle quelle (AC-63.11).
  | { code: "missing-length"; suggestion: string }
  | { code: "invalid-address" }
  | { code: "invalid-length" }
  | { code: "zero-length" }
  | { code: "host-bits"; suggestion: string }
  | { code: "mapped-v4" };

export type IpFilterListIssue =
  | { code: "not-a-list" }
  | { code: "too-many"; count: number }
  // Le type de la valeur, jamais la valeur : la convertir pour l'afficher appelle son
  // « toString », et une liste forgee en porte un qui n'en est pas un.
  | { code: "not-text"; index: number; valueType: string }
  | { code: "entry"; index: number; entry: string; issue: IpFilterIssue }
  | { code: "duplicate"; index: number; entry: string; first: number };

function parseIpv4(text: string): Uint8Array | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const bytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const part = parts[i];
    if (!/^\d{1,3}$/.test(part)) return null;
    // Un zero de tete rend l'ecriture ambigue : 010.0.0.1 est octal pour certaines piles et
    // decimal pour d'autres. Une adresse a une seule ecriture acceptee ici.
    if (part.length > 1 && part[0] === "0") return null;
    const value = Number(part);
    if (value > 255) return null;
    bytes[i] = value;
  }
  return bytes;
}

function parseIpv6(text: string): Uint8Array | null {
  if (text.length === 0) return null;

  let addr = text;
  if (addr.includes(".")) {
    // Forme a queue IPv4 : elle se ramene a deux groupes hexa, le reste du parsing est commun.
    const lastColon = addr.lastIndexOf(":");
    if (lastColon === -1) return null;
    const tail = parseIpv4(addr.slice(lastColon + 1));
    if (!tail) return null;
    const hi = ((tail[0] << 8) | tail[1]).toString(16);
    const lo = ((tail[2] << 8) | tail[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleIdx = addr.indexOf("::");
  let groups: string[];
  if (doubleIdx === -1) {
    groups = addr.split(":");
    if (groups.length !== 8) return null;
  } else {
    if (addr.indexOf("::", doubleIdx + 1) !== -1) return null;
    const left = addr.slice(0, doubleIdx);
    const right = addr.slice(doubleIdx + 2);
    const leftGroups = left === "" ? [] : left.split(":");
    const rightGroups = right === "" ? [] : right.split(":");
    const missing = 8 - leftGroups.length - rightGroups.length;
    // « :: » represente au moins un groupe nul : a zero l'ecriture est deja complete et le
    // raccourci devient une seconde ecriture de la meme valeur.
    if (missing < 1) return null;
    groups = [...leftGroups, ...new Array<string>(missing).fill("0"), ...rightGroups];
  }

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const group = groups[i];
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    const value = parseInt(group, 16);
    bytes[i * 2] = value >> 8;
    bytes[i * 2 + 1] = value & 0xff;
  }
  return bytes;
}

function isMappedIpv4(bytes: Uint8Array): boolean {
  for (let i = 0; i < 10; i++) {
    if (bytes[i] !== 0) return false;
  }
  return bytes[10] === 0xff && bytes[11] === 0xff;
}

function formatIpv4(bytes: Uint8Array): string {
  return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
}

function formatIpv6(bytes: Uint8Array): string {
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) groups.push((bytes[i] << 8) | bytes[i + 1]);

  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] !== 0) {
      runStart = -1;
      runLength = 0;
      continue;
    }
    if (runStart === -1) {
      runStart = i;
      runLength = 1;
    } else {
      runLength++;
    }
    if (runLength > bestLength) {
      bestLength = runLength;
      bestStart = runStart;
    }
  }

  const parts = groups.map((group) => group.toString(16));
  if (bestLength < 2) return parts.join(":");
  const head = parts.slice(0, bestStart).join(":");
  const tail = parts.slice(bestStart + bestLength).join(":");
  return `${head}::${tail}`;
}

export function formatIp(address: ParsedIp): string {
  return address.family === 4 ? formatIpv4(address.bytes) : formatIpv6(address.bytes);
}

// Dialecte strict, celui de la liste du blob : une entree est ecrite par un humain dans un
// formulaire, elle n'a ni port, ni crochets, ni identifiant de zone.
export function parseIpAddress(raw: string): ParsedIp | null {
  const text = raw.trim();
  if (text.length === 0) return null;

  if (text.includes(":")) {
    const bytes = parseIpv6(text);
    if (!bytes) return null;
    // La meme machine se presente en « ::ffff:a.b.c.d » ou en « a.b.c.d » selon la pile
    // d'ecoute. Comparer les deux ecritures a la meme liste demande de n'en garder qu'une.
    if (isMappedIpv4(bytes)) {
      return { family: 4, bytes: bytes.slice(12) };
    }
    return { family: 6, bytes };
  }

  const bytes = parseIpv4(text);
  return bytes ? { family: 4, bytes } : null;
}

// Dialecte tolerant, celui d'une adresse lue sur la requete. Il lit ce que l'infrastructure
// ecrit et non ce qu'un humain saisit : un proxy reel accole regulierement le port, en
// « a.b.c.d:port » en v4 et en « [adresse]:port » en v6. Le port ne fait pas partie de
// l'identite de l'origine, il est ignore. Refuser ces formes casserait en silence un
// deploiement derriere un tel proxy, avec pour symptome un refus inexplicable.
//
// La tolerance s'arrete la : l'identifiant de zone reste refuse, aucun proxy n'en ecrit, et
// la liste du blob ne peut de toute facon pas en exprimer un.
export function parseSourceIp(raw: string): ParsedIp | null {
  const text = raw.trim();

  if (text.startsWith("[")) {
    const close = text.indexOf("]");
    if (close === -1) return null;
    const rest = text.slice(close + 1);
    if (rest !== "" && !isPortSuffix(rest)) return null;
    return parseIpAddress(text.slice(1, close));
  }

  const firstColon = text.indexOf(":");
  // Un seul « : » avec des points : la forme v4 a port. « ::ffff:1.2.3.4 » en porte
  // plusieurs et part donc intacte vers le parseur strict.
  if (firstColon !== -1 && firstColon === text.lastIndexOf(":") && text.includes(".")) {
    if (!isPortSuffix(text.slice(firstColon))) return null;
    return parseIpAddress(text.slice(0, firstColon));
  }

  return parseIpAddress(text);
}

function isPortSuffix(rest: string): boolean {
  return /^:\d{1,5}$/.test(rest);
}

function maskBytes(bytes: Uint8Array, length: number): Uint8Array {
  const masked = new Uint8Array(bytes);
  const fullBytes = length >> 3;
  const rest = length & 7;
  if (rest !== 0) {
    masked[fullBytes] = masked[fullBytes] & ((0xff << (8 - rest)) & 0xff);
  }
  for (let i = rest === 0 ? fullBytes : fullBytes + 1; i < masked.length; i++) {
    masked[i] = 0;
  }
  return masked;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function parsePrefix(entry: string): ParsedPrefix | IpFilterIssue {
  if (entry.length === 0) return { code: "empty" };
  if (entry.length > MAX_IP_FILTER_LENGTH) return { code: "too-long" };
  if (entry.includes("%")) return { code: "invalid-address" };
  // Avant tout le reste : un nom d'hote merite son propre diagnostic, sinon l'auteur lit
  // « precisez la longueur du prefixe » sur une saisie qui n'en prendra jamais.
  if (/[^0-9a-fA-F:./]/.test(entry)) return { code: "hostname" };

  const slash = entry.indexOf("/");
  if (slash === -1) {
    // Depuis la forme normalisee et non depuis la saisie : « ::ffff:203.0.113.7 » est un hote
    // v4, et le suffixer de /128 proposerait un prefixe v6 mappe que le controle refuse au
    // coup suivant. Une saisie qui n'est pas une adresse n'a pas de correction a proposer.
    const address = parseIpAddress(entry);
    if (!address) return { code: "invalid-address" };
    return { code: "missing-length", suggestion: singlePrefix(address) };
  }
  if (entry.indexOf("/", slash + 1) !== -1) return { code: "invalid-length" };

  const lengthText = entry.slice(slash + 1);
  if (!/^(0|[1-9]\d{0,2})$/.test(lengthText)) return { code: "invalid-length" };
  const length = Number(lengthText);

  const addressText = entry.slice(0, slash);
  const family: 4 | 6 = addressText.includes(":") ? 6 : 4;
  const bytes = family === 6 ? parseIpv6(addressText) : parseIpv4(addressText);
  if (!bytes) return { code: "invalid-address" };

  const maxLength = family === 4 ? 32 : 128;
  if (length > maxLength) return { code: "invalid-length" };
  // Un /0 n'exprime aucune contrainte sur sa famille : c'est un filtre qui a l'air de
  // restreindre et n'en fait rien, le cas que l'allowlist existe pour fermer.
  if (length === 0) return { code: "zero-length" };

  if (family === 6 && length >= 96 && isMappedIpv4(bytes)) {
    return { code: "mapped-v4" };
  }

  const masked = maskBytes(bytes, length);
  if (!sameBytes(masked, bytes)) {
    const suggestion = `${formatIp({ family, bytes: masked })}/${length}`;
    return { code: "host-bits", suggestion };
  }

  return { family, bytes, length };
}

function isIssue(value: ParsedPrefix | IpFilterIssue): value is IpFilterIssue {
  return "code" in value;
}

export function checkIpFilterEntry(entry: string): IpFilterIssue | null {
  const parsed = parsePrefix(entry.trim());
  return isIssue(parsed) ? parsed : null;
}

// Forme canonique d'une entree valide, pour la detection de doublon. Comparer les chaines
// brutes laisserait passer « 2001:DB8::/32 » a cote de « 2001:db8::/32 », qui est le meme
// prefixe ecrit deux fois : deux entrees identiques ne restreignent pas davantage.
export function canonicalIpFilter(entry: string): string | null {
  const parsed = parsePrefix(entry.trim());
  if (isIssue(parsed)) return null;
  return `${formatIp(parsed)}/${parsed.length}`;
}

// Forme et plafond seuls, sans le dialecte des entrees. Un appelant qui va payer un cout
// proportionnel au nombre d'entrees le borne avec ceci avant de le payer (ADR-0010), et
// garde la validation entree par entree pour apres : une entree hors dialecte doit rester
// affichable pour porter son message, une liste hors plafond non.
//
// Une entree qui n'est pas du texte releve de la forme et non du dialecte : elle n'a pas
// d'ecriture a afficher, et aller en chercher une revient a appeler une conversion que la
// source controle. Apres le plafond, donc borne.
export function checkIpFilterListShape(raw: unknown): IpFilterListIssue | null {
  if (!Array.isArray(raw)) return { code: "not-a-list" };
  if (raw.length > MAX_IP_FILTERS) return { code: "too-many", count: raw.length };
  for (let i = 0; i < raw.length; i++) {
    const value: unknown = raw[i];
    if (typeof value !== "string") {
      return { code: "not-text", index: i, valueType: typeof value };
    }
  }
  return null;
}

export function checkIpFilterList(raw: unknown): IpFilterListIssue | null {
  const shape = checkIpFilterListShape(raw);
  if (shape) return shape;
  const list = raw as string[];

  const seen = new Map<string, number>();
  for (let i = 0; i < list.length; i++) {
    const entry = list[i].trim();
    const parsed = parsePrefix(entry);
    if (isIssue(parsed)) {
      return { code: "entry", index: i, entry, issue: parsed };
    }
    const canonical = `${formatIp(parsed)}/${parsed.length}`;
    const first = seen.get(canonical);
    if (first !== undefined) {
      return { code: "duplicate", index: i, entry, first };
    }
    seen.set(canonical, i);
  }
  return null;
}

// Rempart au dechiffrement : le salt est public, donc un blob se forge hors ligne et la
// liste qu'il porte n'a jamais vu le formulaire. Meme controle que la generation, sans
// message : un blob hors dialecte est refuse, pas explique (ADR-0012 D8).
export function isValidIpFilters(raw: unknown): boolean {
  return checkIpFilterList(raw) === null;
}

export function carriesIpFilters(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function issueMessage(entry: string, issue: IpFilterIssue): string {
  switch (issue.code) {
    case "empty":
      return "An IP filter cannot be empty";
    case "too-long":
      return `IP filter '${entry}' exceeds the maximum length of ${MAX_IP_FILTER_LENGTH} characters`;
    case "hostname":
      return `IP filter '${entry}' is not a CIDR prefix: hostnames are not accepted, write for example 203.0.113.0/24`;
    case "missing-length":
      return `IP filter '${entry}' is missing its prefix length, write for example ${issue.suggestion}`;
    case "invalid-address":
      return `IP filter '${entry}' is not a valid IP address`;
    case "invalid-length":
      return `IP filter '${entry}' has an invalid prefix length: 1 to 32 for IPv4, 1 to 128 for IPv6`;
    case "zero-length":
      return `IP filter '${entry}' with prefix length 0 allows every address of its family, which constrains nothing`;
    case "host-bits":
      return `IP filter '${entry}' has bits set past its prefix length, use ${issue.suggestion}`;
    case "mapped-v4":
      return `IP filter '${entry}' is an IPv4-mapped IPv6 prefix: source addresses are normalized, write the IPv4 prefix instead`;
  }
}

export function ipFilterListIssueMessage(issue: IpFilterListIssue): string {
  switch (issue.code) {
    case "not-a-list":
      return "ipFilters must be an array of CIDR prefixes";
    case "too-many":
      return `Maximum ${MAX_IP_FILTERS} IP filters, got ${issue.count}`;
    case "not-text":
      return `IP filter at position ${issue.index + 1} is not a string, got ${issue.valueType}`;
    case "entry":
      return issueMessage(issue.entry, issue.issue);
    case "duplicate":
      return `Duplicate IP filter '${issue.entry}', already declared at position ${issue.first + 1}`;
  }
}

// Message actionnable a la generation. null quand la liste est utilisable (ADR-0012 D8).
export function validateIpFilters(filters: readonly string[]): string | null {
  const issue = checkIpFilterList(filters);
  return issue === null ? null : ipFilterListIssueMessage(issue);
}

function prefixContains(prefix: ParsedPrefix, address: ParsedIp): boolean {
  // Une famille absente de la liste n'autorise rien : une liste IPv4 refuse tout appelant
  // IPv6, elle ne le laisse pas passer faute de prefixe a lui opposer (specs §20.4).
  if (prefix.family !== address.family) return false;
  const fullBytes = prefix.length >> 3;
  for (let i = 0; i < fullBytes; i++) {
    if (prefix.bytes[i] !== address.bytes[i]) return false;
  }
  const rest = prefix.length & 7;
  if (rest === 0) return true;
  const mask = (0xff << (8 - rest)) & 0xff;
  return (prefix.bytes[fullBytes] & mask) === (address.bytes[fullBytes] & mask);
}

export function matchesIpFilters(address: ParsedIp, filters: readonly string[]): boolean {
  for (const entry of filters) {
    const parsed = parsePrefix(entry.trim());
    if (isIssue(parsed)) continue;
    if (prefixContains(parsed, address)) return true;
  }
  return false;
}

// Verdict du filtre : null autorise, une chaine est le message du 403 ip_forbidden. Le
// message donne l'adresse vue par le proxy, jamais le contenu de la liste : l'appelant
// derriere un NAT a besoin de la premiere pour diagnostiquer, la seconde appartient a la
// configuration du blob (ADR-0012 D7).
export function ipAccessDenial(
  filters: readonly string[],
  resolution: ClientIpResolution,
): string | null {
  if (resolution.kind === "unresolved") {
    const base = "Request source address could not be established";
    return resolution.publicPeer === null ? base : `${base} (peer ${resolution.publicPeer})`;
  }
  if (matchesIpFilters(resolution.address, filters)) return null;
  return `Request from ${resolution.ip} is not allowed`;
}

// Porte d'entree unique du controle d'origine des journaux (ADR-0012 D10) : la route
// /logs/stream et la case du formulaire la lisent toutes les deux, sinon l'interface finit
// par annoncer un refus que le serveur n'applique pas. C'est le defaut que checkRequestAccess
// ferme pour le proxy.
export function logsOriginChecked(filterCount: number, allowAnyOrigin: boolean): boolean {
  return !allowAnyOrigin && filterCount > 0;
}

export function singlePrefix(address: ParsedIp): string {
  return `${formatIp(address)}/${address.family === 4 ? 32 : 128}`;
}

export function enclosingPrefix(address: ParsedIp): string {
  const length = address.family === 4 ? ENCLOSING_PREFIX_V4 : ENCLOSING_PREFIX_V6;
  const masked = maskBytes(address.bytes, length);
  return `${formatIp({ family: address.family, bytes: masked })}/${length}`;
}
