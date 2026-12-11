import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { assertEquals } from "../_assert.ts";

// Trois listes nomment les methodes porteuses d'un corps, et aucune n'est exportee : le
// proxy decide d'y lire le corps, le testeur de scope du navigateur decide d'y passer un
// body au meme checkRequestAccess, et le formulaire decide d'y offrir des body filters. Une
// divergence ne casse rien a la compilation, elle produit une interface qui affirme un
// verdict que la production n'applique pas (ADR-0009 §4), ou un filtre que le proxy saurait
// appliquer mais que le formulaire ne sait pas produire. Les fichiers sont donc lus pour
// eux-memes, comme le test de parite du registre d'environnement.
function readList(relPath: string, constName: string): string[] {
  const source = readFileSync(resolve(import.meta.dirname, "../..", relPath), "utf8");
  const match = source.match(new RegExp(`${constName}\\s*=\\s*\\[([^\\]]*)\\]`));
  if (!match) throw new Error(`${relPath}: ${constName} introuvable (renommee ?)`);
  const methods = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (methods.length === 0) throw new Error(`${relPath}: ${constName} est vide`);
  return methods;
}

function sorted(methods: readonly string[]): string[] {
  return [...new Set(methods)].sort();
}

const EXPECTED = sorted(["POST", "PUT", "PATCH", "DELETE"]);

test("parite methodes a corps: le proxy lit le corps des quatre methodes attendues", () => {
  assertEquals(sorted(readList("src/middleware/proxy.ts", "methodsWithBody")), EXPECTED);
});

test("parite methodes a corps: le testeur de scope passe un body sur les memes methodes", () => {
  assertEquals(sorted(readList("src/ui/client/test-scope.ts", "METHODS_WITH_BODY")), EXPECTED);
});

// Le joker est propre a l'eligibilite : un scope `*:/x` peut porter un corps selon la
// methode reellement appelee, le proxy n'a pas d'equivalent a declarer.
test("parite methodes a corps: le formulaire offre des body filters sur les memes methodes", () => {
  const eligible = readList("src/ui/client/scopes.ts", "ELIGIBLE_METHODS");
  assertEquals(eligible.includes("*"), true, "le joker doit rester eligible");
  assertEquals(sorted(eligible.filter((m) => m !== "*")), EXPECTED);
});
