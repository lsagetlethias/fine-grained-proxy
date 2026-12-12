import { test } from "node:test";

import { assertEquals, assertExists, assertStringIncludes } from "../../_assert.ts";
import {
  canonicalIpFilter,
  checkIpFilterEntry,
  type ClientIpResolution,
  enclosingPrefix,
  ipAccessDenial,
  isValidIpFilters,
  MAX_IP_FILTERS,
  MAX_IP_FILTER_LENGTH,
  matchesIpFilters,
  parseSourceIp,
  singlePrefix,
  validateIpFilters,
} from "../../../src/middleware/ip-filter.ts";
import { resolveClientIp } from "../../../src/net/client-ip.ts";

// Series AC-62 (formes d'adresses et comparaison) et AC-63 (validation de la liste).
// La comparaison porte sur les bits de l'adresse, jamais sur sa forme textuelle.

function source(raw: string): ClientIpResolution {
  const address = parseSourceIp(raw);
  assertExists(address, `parseSourceIp a refuse ${raw}`);
  return { kind: "established", ip: raw, address };
}

function allows(filters: string[], raw: string): boolean {
  const address = parseSourceIp(raw);
  assertExists(address, `parseSourceIp a refuse ${raw}`);
  return matchesIpFilters(address, filters);
}

// --- AC-62 : formes d'adresses et comparaison ---

test("AC-62.1: une IPv4 mappee en IPv6 est comparee au prefixe IPv4", () => {
  // Le meme pair se presente sous l'une ou l'autre forme selon la pile d'ecoute : comparer
  // des chaines refuserait la moitie des cas sans raison lisible.
  assertEquals(allows(["203.0.113.0/24"], "::ffff:203.0.113.7"), true);
  assertEquals(allows(["203.0.113.0/24"], "::FFFF:203.0.113.7"), true);
  assertEquals(allows(["203.0.113.0/24"], "::ffff:198.51.100.7"), false);
});

test("AC-62.3: les ecritures IPv6 equivalentes designent la meme adresse", () => {
  for (const written of [
    "2001:db8:abcd:0:0:0:0:1",
    "2001:0db8:abcd::1",
    "2001:db8:abcd::1",
    "2001:0db8:abcd:0000:0000:0000:0000:0001",
  ]) {
    assertEquals(allows(["2001:db8:abcd::/48"], written), true, written);
  }
});

test("AC-62.4: les majuscules d'une adresse IPv6 ne changent rien", () => {
  assertEquals(allows(["2001:db8::/32"], "2001:DB8::1"), true);
  assertEquals(allows(["2001:DB8::/32"], "2001:db8::1"), true);
});

test("AC-62.5: l'identifiant de zone est refuse des deux cotes", () => {
  // Retirer la zone confondrait deux hotes distincts sur deux liens distincts. Aucun proxy
  // n'en ecrit, et la liste ne peut pas en exprimer une : refus de chaque cote.
  assertEquals(parseSourceIp("fe80::1%eth0"), null);
  assertEquals(parseSourceIp("fe80::1%1"), null);
  assertExists(checkIpFilterEntry("fe80::1%eth0/64"));
  assertExists(checkIpFilterEntry("fe80::%eth0/10"));
});

test("AC-62.6: les crochets sont acceptes cote source et refuses cote liste", () => {
  assertEquals(allows(["2001:db8::/32"], "[2001:db8::1]"), true);
  // Cote liste, c'est une saisie humaine : la forme n'a pas de raison d'exister.
  assertExists(checkIpFilterEntry("[2001:db8::]/32"));
  assertExists(checkIpFilterEntry("[2001:db8::/32]"));
});

test("AC-62.7: un appelant IPv4 face a une liste uniquement IPv6 est refuse", () => {
  assertEquals(allows(["2001:db8::/32", "2001:db9::/32"], "203.0.113.7"), false);
});

test("AC-62.8: un appelant IPv6 face a une liste uniquement IPv4 est refuse", () => {
  // Un operateur qui liste ses plages v4 ferme de fait son blob aux appels v6.
  assertEquals(allows(["203.0.113.0/24", "198.51.100.0/24"], "2001:db8::1"), false);
});

test("AC-62.9: plusieurs prefixes, un seul suffit", () => {
  const filters = ["198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32"];
  assertEquals(allows(filters, "203.0.113.7"), true);
  assertEquals(allows(filters, "198.51.100.1"), true);
  assertEquals(allows(filters, "2001:db8::dead"), true);
  assertEquals(allows(filters, "192.0.2.1"), false);
});

test("AC-62.10: les bornes de la plage sont incluses", () => {
  assertEquals(allows(["203.0.113.0/24"], "203.0.113.0"), true);
  assertEquals(allows(["203.0.113.0/24"], "203.0.113.255"), true);
  assertEquals(allows(["2001:db8::/32"], "2001:db8::"), true);
  assertEquals(allows(["2001:db8::/32"], "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff"), true);
});

test("AC-62.11: une adresse immediatement hors plage est refusee", () => {
  assertEquals(allows(["203.0.113.0/24"], "203.0.112.255"), false);
  assertEquals(allows(["203.0.113.0/24"], "203.0.114.0"), false);
  assertEquals(allows(["2001:db8::/32"], "2001:db7:ffff::1"), false);
  assertEquals(allows(["2001:db8::/32"], "2001:db9::"), false);
});

test("AC-62.12: un prefixe de longueur non multiple de huit masque au bit", () => {
  // Discrimine une comparaison par octets entiers : /22 coupe au milieu du troisieme octet.
  assertEquals(allows(["203.0.112.0/22"], "203.0.112.0"), true);
  assertEquals(allows(["203.0.112.0/22"], "203.0.115.200"), true);
  assertEquals(allows(["203.0.112.0/22"], "203.0.116.1"), false);
  assertEquals(allows(["203.0.112.0/22"], "203.0.111.255"), false);
  // Meme controle en IPv6, sur /33.
  assertEquals(allows(["2001:db8:8000::/33"], "2001:db8:8000::1"), true);
  assertEquals(allows(["2001:db8:8000::/33"], "2001:db8:7fff::1"), false);
});

test("AC-62.13: un prefixe de chaine n'est pas un prefixe d'adresse", () => {
  assertEquals(allows(["1.2.3.0/24"], "1.2.30.1"), false);
  assertEquals(allows(["10.0.0.0/8"], "110.0.0.1"), false);
  assertEquals(allows(["2001:db8::/32"], "2001:db80::1"), false);
});

test("AC-62.14: les adresses de traduction ne sont pas depliees", () => {
  // NAT64 : l'adresse est comparee telle quelle, comme une IPv6. Seule la forme IPv4
  // mappee est normalisee. Un operateur dont les appels arrivent par la doit lister le v6.
  assertEquals(allows(["203.0.113.0/24"], "64:ff9b::203.0.113.7"), false);
  assertEquals(allows(["64:ff9b::/96"], "64:ff9b::203.0.113.7"), true);
  // 6to4 et Teredo, meme regle.
  assertEquals(allows(["203.0.113.0/24"], "2002:cb00:7107::1"), false);
});

test("AC-62.15: un hote unique en /32 et en /128", () => {
  const filters = ["203.0.113.7/32", "2001:db8::1/128"];
  assertEquals(allows(filters, "203.0.113.7"), true);
  assertEquals(allows(filters, "203.0.113.8"), false);
  assertEquals(allows(filters, "2001:db8::1"), true);
  assertEquals(allows(filters, "2001:db8::2"), false);
});

test("AC-62.17: une entree invalide dans la liste n'autorise jamais", () => {
  // La liste est validee au dechiffrement, mais la comparaison ne doit pas pour autant
  // faire confiance a son contenu : une entree hors dialecte est sautee, pas interpretee.
  assertEquals(allows(["not-a-prefix", "203.0.113.0/24"], "203.0.113.7"), true);
  assertEquals(allows(["not-a-prefix"], "203.0.113.7"), false);
  assertEquals(allows(["0.0.0.0/0"], "203.0.113.7"), false);
});

// --- AC-63 : validation de la liste ---

test("AC-63.1: seize entrees valides et distinctes sont acceptees", () => {
  const filters = Array.from({ length: MAX_IP_FILTERS }, (_, i) => `203.0.${i}.0/24`);
  assertEquals(validateIpFilters(filters), null);
  assertEquals(isValidIpFilters(filters), true);
});

test("AC-63.2 + AC-63.3: la dix-septieme entree est refusee des deux cotes", () => {
  const filters = Array.from({ length: MAX_IP_FILTERS + 1 }, (_, i) => `203.0.${i}.0/24`);
  const message = validateIpFilters(filters);
  assertEquals(message, `Maximum ${MAX_IP_FILTERS} IP filters, got ${MAX_IP_FILTERS + 1}`);
  assertEquals(isValidIpFilters(filters), false);
});

test("AC-63.4: une entree plus longue que le plafond est refusee", () => {
  const longest = "2001:0db8:0000:0000:0000:0000:0000:0001/128";
  assertEquals(longest.length <= MAX_IP_FILTER_LENGTH, true);
  assertEquals(checkIpFilterEntry(longest), null);

  const tooLong = `203.0.113.0/24${" ".repeat(0)}`.padEnd(MAX_IP_FILTER_LENGTH + 1, "0");
  assertEquals(checkIpFilterEntry(tooLong)?.code, "too-long");
  assertEquals(isValidIpFilters([tooLong]), false);
});

test("AC-63.5 + AC-63.6: des bits d'hote non nuls sont refuses avec la forme corrigee", () => {
  const issue = checkIpFilterEntry("203.0.113.7/24");
  assertEquals(issue?.code, "host-bits");
  assertEquals(issue !== null && "suggestion" in issue && issue.suggestion, "203.0.113.0/24");
  assertStringIncludes(validateIpFilters(["203.0.113.7/24"]) ?? "", "203.0.113.0/24");
  // Meme refus au dechiffrement, sans message.
  assertEquals(isValidIpFilters(["203.0.113.7/24"]), false);
  assertEquals(checkIpFilterEntry("2001:db8::1/32")?.code, "host-bits");
});

test("AC-63.7: un prefixe /0 est refuse dans les deux familles", () => {
  for (const entry of ["0.0.0.0/0", "::/0", "203.0.113.0/0"]) {
    assertEquals(checkIpFilterEntry(entry)?.code, "zero-length", entry);
    assertEquals(isValidIpFilters([entry]), false, entry);
  }
});

test("AC-63.8: un prefixe IPv6 mappe IPv4 est refuse", () => {
  assertEquals(checkIpFilterEntry("::ffff:203.0.113.0/120")?.code, "mapped-v4");
  assertEquals(isValidIpFilters(["::ffff:203.0.113.0/120"]), false);
  assertStringIncludes(
    validateIpFilters(["::ffff:203.0.113.0/120"]) ?? "",
    "write the IPv4 prefix instead",
  );
});

test("AC-63.9: un doublon exact est refuse", () => {
  const issue = validateIpFilters(["203.0.113.0/24", "203.0.113.0/24"]);
  assertStringIncludes(issue ?? "", "Duplicate IP filter");
  assertEquals(isValidIpFilters(["203.0.113.0/24", "203.0.113.0/24"]), false);
});

test("AC-63.10: le doublon se detecte sur la forme canonique", () => {
  // Deux ecritures du meme prefixe ne restreignent pas davantage : les laisser passer
  // consommerait deux places sur seize et compterait double pour l'auteur.
  for (const pair of [
    ["2001:db8::/32", "2001:0db8:0000::/32"],
    ["2001:DB8::/32", "2001:db8::/32"],
    ["2001:db8:0:0:0:0:0:0/32", "2001:db8::/32"],
  ]) {
    assertEquals(isValidIpFilters(pair), false, pair.join(" vs "));
    assertStringIncludes(validateIpFilters(pair) ?? "", "already declared at position 1");
  }
  assertEquals(canonicalIpFilter("2001:DB8::/32"), canonicalIpFilter("2001:0db8:0000::/32"));
});

test("AC-63.21: aucun recouvrement n'est detecte, et c'est voulu", () => {
  // Le recouvrement n'est pas un doublon : il consomme une place pour rien, mais aucune des
  // deux entrees ne change le verdict. La canonisation porte sur l'egalite, pas l'inclusion.
  assertEquals(validateIpFilters(["203.0.113.0/24", "203.0.113.0/25"]), null);
  assertEquals(validateIpFilters(["203.0.113.0/25", "203.0.113.0/24"]), null);
  assertEquals(validateIpFilters(["2001:db8::/32", "2001:db8:1::/48"]), null);
});

test("AC-63.11: une adresse nue est refusee, et le message indique la longueur a ajouter", () => {
  for (const entry of ["203.0.113.7", "2001:db8::1"]) {
    assertEquals(checkIpFilterEntry(entry)?.code, "missing-length", entry);
    assertEquals(isValidIpFilters([entry]), false, entry);
  }
  assertStringIncludes(validateIpFilters(["203.0.113.7"]) ?? "", "203.0.113.7/32");
});

test("AC-63.12: un nom d'hote est refuse, avec son propre diagnostic", () => {
  for (const entry of ["runner.example.com", "runner.example.com/32", "*.example.com"]) {
    assertEquals(checkIpFilterEntry(entry)?.code, "hostname", entry);
    assertEquals(isValidIpFilters([entry]), false, entry);
  }
  // Le diagnostic doit nommer le probleme reel : « precisez la longueur du prefixe » sur un
  // nom d'hote enverrait l'auteur ajouter un /32 a une saisie qui n'en prendra jamais.
  assertStringIncludes(
    validateIpFilters(["runner.example.com"]) ?? "",
    "hostnames are not accepted",
  );
});

test("AC-63.14: une longueur de prefixe hors bornes est refusee", () => {
  for (const entry of [
    "203.0.113.0/33",
    "203.0.113.0/-1",
    "2001:db8::/129",
    "203.0.113.0/abc",
    "203.0.113.0/",
    "203.0.113.0/24/24",
    "203.0.113.0/999",
  ]) {
    assertExists(checkIpFilterEntry(entry), entry);
    assertEquals(isValidIpFilters([entry]), false, entry);
  }
  assertEquals(checkIpFilterEntry("203.0.113.0/32"), null);
  assertEquals(checkIpFilterEntry("2001:db8::1/128"), null);
});

test("AC-63.15: un ipFilters qui n'est pas un tableau est refuse", () => {
  // Lire une longueur sans verifier le type trouve une longueur sur une chaine, puis refuse
  // tout le trafic ou leve : deux faux diagnostics.
  for (const value of ["203.0.113.0/24", 42, null, {}, { 0: "203.0.113.0/24", length: 1 }]) {
    assertEquals(isValidIpFilters(value), false, JSON.stringify(value));
  }
  assertEquals(isValidIpFilters([]), true);
});

test("AC-63.16: une entree qui n'est pas une chaine est refusee", () => {
  for (const value of [[42], [null], [{ cidr: "203.0.113.0/24" }], [["203.0.113.0/24"]]]) {
    assertEquals(isValidIpFilters(value), false, JSON.stringify(value));
  }
});

test("AC-63.22: une entree vide est une erreur, pas un silence", () => {
  // L'ignorer ferait partir un blob avec une ligne de moins que ce que l'auteur a ecrit.
  assertEquals(checkIpFilterEntry("")?.code, "empty");
  assertEquals(checkIpFilterEntry("   ")?.code, "empty");
  assertEquals(isValidIpFilters(["203.0.113.0/24", ""]), false);
});

test("AC-63.23: les zeros de tete d'une adresse IPv4 sont refuses", () => {
  // 010.0.0.1 est octal pour certaines piles et decimal pour d'autres : une adresse n'a
  // qu'une ecriture acceptee, de chaque cote.
  assertExists(checkIpFilterEntry("010.0.0.1/32"));
  assertEquals(parseSourceIp("010.0.0.1"), null);
  assertEquals(checkIpFilterEntry("10.0.0.1/32"), null);
});

// --- Granularites proposees par l'interface ---

test("AC-67.7: les deux granularites d'ajout sont calculees sur l'adresse", () => {
  const v4 = parseSourceIp("203.0.113.7");
  assertExists(v4);
  assertEquals(singlePrefix(v4), "203.0.113.7/32");
  assertEquals(enclosingPrefix(v4), "203.0.113.0/24");

  const v6 = parseSourceIp("2001:db8:abcd:1234::1");
  assertExists(v6);
  assertEquals(singlePrefix(v6), "2001:db8:abcd:1234::1/128");
  // /64 et non le /48 de la troncature des journaux : celui-ci anonymise, celui-la autorise.
  assertEquals(enclosingPrefix(v6), "2001:db8:abcd:1234::/64");

  // Les deux valeurs proposees doivent etre acceptees par le dialecte de la liste.
  for (const entry of [
    singlePrefix(v4),
    enclosingPrefix(v4),
    singlePrefix(v6),
    enclosingPrefix(v6),
  ]) {
    assertEquals(checkIpFilterEntry(entry), null, entry);
  }
});

// --- AC-65 : contrat du verdict ---

test("AC-65.2: le message du refus hors liste donne l'adresse vue", () => {
  const denial = ipAccessDenial(["198.51.100.0/24"], source("203.0.113.7"));
  assertEquals(denial, "Request from 203.0.113.7 is not allowed");
});

test("AC-65.4: le message ne porte jamais le contenu de la liste", () => {
  const filters = ["198.51.100.0/24", "2001:db8::/32"];
  const denial = ipAccessDenial(filters, source("203.0.113.7")) ?? "";
  for (const entry of filters) {
    assertEquals(denial.includes(entry), false, entry);
    // Ni l'adresse de base du prefixe, qui le designerait sans sa longueur.
    assertEquals(denial.includes(entry.split("/")[0]), false, entry);
  }

  // Preuve plus forte que l'absence de sous-chaines : le message est identique pour deux
  // listes de tailles et de contenus differents, donc il n'en derive rien, pas meme leur
  // nombre d'entrees.
  const wide = ipAccessDenial(
    Array.from({ length: MAX_IP_FILTERS }, (_, i) => `198.51.${i}.0/24`),
    source("203.0.113.7"),
  );
  assertEquals(ipAccessDenial(["198.51.100.0/24"], source("203.0.113.7")), wide);
  assertEquals(ipAccessDenial(filters, source("203.0.113.7")), wide);
});

// La resolution est construite par resolveClientIp et non fabriquee a la main : un test qui
// ecrit lui-meme le publicPeer ne peut pas voir une resolution qui le calcule mal.
function unresolvedFrom(peer: string): ClientIpResolution {
  delete process.env.FGP_TRUSTED_PROXY_HOPS;
  const headers = {
    get: (name: string) => (name.toLowerCase() === "x-forwarded-for" ? "203.0.113.7" : null),
  };
  return resolveClientIp(headers, peer);
}

function withAllowPrivate<T>(on: boolean, body: () => T): T {
  const previous = process.env.FGP_EGRESS_ALLOW_PRIVATE;
  if (on) process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  else delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
  try {
    return body();
  } finally {
    if (previous === undefined) delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
    else process.env.FGP_EGRESS_ALLOW_PRIVATE = previous;
  }
}

test("AC-65.5: un pair non public n'est jamais joint au message", () => {
  for (const allowPrivate of [false, true]) {
    withAllowPrivate(allowPrivate, () => {
      for (const peer of [
        "10.0.3.14",
        "192.168.1.4",
        "172.16.0.9",
        "127.0.0.1",
        "::1",
        "169.254.1.1",
      ]) {
        const denial = ipAccessDenial(["203.0.113.0/24"], unresolvedFrom(peer)) ?? "";
        const label = `${peer} (FGP_EGRESS_ALLOW_PRIVATE=${allowPrivate})`;
        assertEquals(denial, "Request source address could not be established", label);
        assertEquals(denial.includes(peer), false, label);
        assertEquals(denial.includes("(peer"), false, label);
      }
    });
  }
});

test("AC-65.5 bis: un pair public est joint en suffixe", () => {
  const denial = ipAccessDenial(["203.0.113.0/24"], unresolvedFrom("198.51.100.7"));
  assertEquals(denial, "Request source address could not be established (peer 198.51.100.7)");
});

test("AC-65.3: le message de l'origine non etablie ne nomme pas de liste ni de cause interne", () => {
  const bare = ipAccessDenial(["203.0.113.0/24"], {
    kind: "unresolved",
    reason: "forwarded_insufficient",
    publicPeer: null,
  });
  assertEquals(bare, "Request source address could not be established");

  const withPeer = ipAccessDenial(["203.0.113.0/24"], {
    kind: "unresolved",
    reason: "untrusted_provenance",
    publicPeer: "198.51.100.7",
  });
  assertEquals(withPeer, "Request source address could not be established (peer 198.51.100.7)");
  // La cause interne ne fuit pas : elle sert l'interface de configuration, pas l'appelant.
  assertEquals((withPeer ?? "").includes("forwarded"), false);
  assertEquals((withPeer ?? "").includes("untrusted"), false);
});

test("AC-65.1: une origine dans la liste est autorisee sans message", () => {
  assertEquals(ipAccessDenial(["203.0.113.0/24"], source("203.0.113.7")), null);
  assertEquals(ipAccessDenial(["203.0.113.0/24"], source("::ffff:203.0.113.7")), null);
});

test("AC-65.18: une origine non etablie est refusee quelle que soit la liste", () => {
  // Y compris face a une liste qui autoriserait tout ce qu'elle peut : sans origine, il n'y
  // a rien a comparer, et le doute se tranche par le refus.
  for (const reason of [
    "untrusted_provenance",
    "forwarded_insufficient",
    "invalid_address",
    "no_peer",
  ] as const) {
    const denial = ipAccessDenial(["203.0.113.0/24", "0.0.0.0/1"], {
      kind: "unresolved",
      reason,
      publicPeer: null,
    });
    assertEquals(denial, "Request source address could not be established", reason);
  }
});
