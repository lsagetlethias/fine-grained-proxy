// La correction proposee sur une adresse nue doit etre acceptable telle quelle. Un /32
// propose sur une adresse v6 est refuse au coup suivant pour bits hote non nuls, et ne
// designe de toute facon pas un hote unique : l'auteur suit le message et retombe sur une
// erreur. AC-63.11 demande /32 en v4 et /128 en v6.
import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import {
  checkIpFilterEntry,
  isValidIpFilters,
  validateIpFilters,
} from "../../../src/middleware/ip-filter.ts";

const CASES: [string, string][] = [
  ["203.0.113.7", "203.0.113.7/32"],
  ["2001:db8::1", "2001:db8::1/128"],
  ["::1", "::1/128"],
  ["10.0.0.0", "10.0.0.0/32"],
  // Un hote v4 ecrit en v6 mappe : la suggestion se derive de la forme normalisee, sinon elle
  // propose un /128 que le controle refuse ensuite en mapped-v4.
  ["::ffff:203.0.113.7", "203.0.113.7/32"],
  ["::ffff:10.0.0.1", "10.0.0.1/32"],
];

test("AC-63.11: la longueur proposee est celle de l'hote unique de la famille saisie", () => {
  for (const [entry, suggestion] of CASES) {
    const issue = checkIpFilterEntry(entry);
    assertEquals(issue?.code, "missing-length", entry);
    assertEquals(issue?.code === "missing-length" ? issue.suggestion : null, suggestion, entry);
    assertStringIncludes(validateIpFilters([entry]) ?? "", suggestion);
  }
});

// Le test qui compte vraiment : la correction proposee est derivee du comportement reel et
// non recopiee d'une liste, donc suivre le message mene a une liste acceptee.
test("AC-63.11: la correction proposee est acceptee par la validation", () => {
  for (const [entry] of CASES) {
    const message = validateIpFilters([entry]) ?? "";
    const suggestion = message.slice(message.lastIndexOf(" ") + 1);
    assertEquals(isValidIpFilters([suggestion]), true, `${entry} -> ${suggestion}`);
  }
});

// Une saisie qui n'est pas une adresse n'a aucune correction a proposer : lui suffixer une
// longueur fabriquerait une suggestion refusee au coup suivant, et le diagnostic designerait
// la longueur manquante alors que c'est l'adresse qui est fausse.
test("AC-63.11: une saisie qui n'est pas une adresse ne propose pas de longueur", () => {
  for (const entry of ["203.0.113", "999.1.1.1", "203.0.113.7.8", "1:2:3", "010.0.0.1"]) {
    assertEquals(checkIpFilterEntry(entry)?.code, "invalid-address", entry);
  }
});
