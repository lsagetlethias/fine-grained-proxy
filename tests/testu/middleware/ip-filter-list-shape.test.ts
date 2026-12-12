// Le controle de forme et de plafond seul, celui que l'interface de configuration applique
// avant de construire une ligne de formulaire par entree. Le partage compresse tres bien une
// liste repetitive : cinq mille entrees identiques passent sous le plafond de decompression
// et imposaient autant de reparcours de la liste entiere (ADR-0010).
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import {
  checkIpFilterList,
  checkIpFilterListShape,
  MAX_IP_FILTERS,
} from "../../../src/middleware/ip-filter.ts";

function repeat(count: number): string[] {
  return new Array(count).fill("1.1.1.1/32");
}

test("une liste au plafond passe la forme", () => {
  assertEquals(checkIpFilterListShape([]), null);
  assertEquals(checkIpFilterListShape(repeat(MAX_IP_FILTERS)), null);
});

test("une liste au-dela du plafond est refusee et porte son decompte", () => {
  assertEquals(checkIpFilterListShape(repeat(MAX_IP_FILTERS + 1)), {
    code: "too-many",
    count: MAX_IP_FILTERS + 1,
  });
  assertEquals(checkIpFilterListShape(repeat(5000)), { code: "too-many", count: 5000 });
});

test("ce qui n'est pas un tableau est refuse avant tout parcours", () => {
  for (const raw of [undefined, null, "1.1.1.1/32", 42, {}, { length: 5000 }]) {
    assertEquals(checkIpFilterListShape(raw), { code: "not-a-list" });
  }
});

// Le partage d'une entree hors dialecte doit rester restaurable : le formulaire l'affiche
// pour porter son message de ligne, ce qu'un refus de liste entiere empecherait.
test("la forme ignore le dialecte des entrees", () => {
  assertEquals(checkIpFilterListShape(["pas un prefixe"]), null);
  assertEquals(checkIpFilterListShape([42, null]), null);
  assertEquals(checkIpFilterListShape(["1.1.1.1/32", "1.1.1.1/32"]), null);
});

// La validation complete garde le meme verdict sur la forme : les deux controles doivent
// refuser la meme liste, sinon la generation accepterait ce que l'interface a refuse.
test("la validation complete reprend les verdicts de forme", () => {
  assertEquals(checkIpFilterList("1.1.1.1/32"), { code: "not-a-list" });
  assertEquals(checkIpFilterList(repeat(MAX_IP_FILTERS + 1)), {
    code: "too-many",
    count: MAX_IP_FILTERS + 1,
  });
  assertEquals(checkIpFilterList(["203.0.113.0/24"]), null);
  assertEquals(checkIpFilterList(["pas un prefixe"]), {
    code: "entry",
    index: 0,
    entry: "pas un prefixe",
    issue: { code: "hostname" },
  });
});
