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
