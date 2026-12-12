// Le predicat du controle d'origine des journaux, lu par la route /logs/stream et par la
// case du formulaire. Deux lectures separees avaient diverge : l'interface annoncait « la
// consultation des journaux de ce blob sera refusée » sur une liste d'origines vide, alors
// que la route ne regarde pas d'ou vient la consultation dans ce cas.
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import { logsOriginChecked } from "../../../src/middleware/ip-filter.ts";

test("sans liste d'origines, l'origine n'est pas controlee", () => {
  assertEquals(logsOriginChecked(0, false), false);
  assertEquals(logsOriginChecked(0, true), false);
});

test("avec une liste et sans dispense, l'origine est controlee", () => {
  assertEquals(logsOriginChecked(1, false), true);
  assertEquals(logsOriginChecked(16, false), true);
});

test("la dispense du blob leve le controle quelle que soit la liste", () => {
  assertEquals(logsOriginChecked(1, true), false);
  assertEquals(logsOriginChecked(16, true), false);
});
