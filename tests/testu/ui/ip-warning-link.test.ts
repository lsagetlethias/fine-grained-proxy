// Le renvoi « Voir le detail » de l'avertissement de generation. Il etait rendu avec son seul
// href : aucun gestionnaire ne traitait son identifiant, et le gestionnaire global exige
// data-goto-doc. La navigation par fragment seule n'ouvre pas le <details> qui contient le
// bloc d'explication dans tous les moteurs, et ne lui donne pas le focus.
//
// Le cablage est teste sur le HTML rendu par le serveur, le gestionnaire ne pouvant pas
// l'etre : son contrat est l'attribut, et c'est ce que ces cas tiennent.
import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import { ConfigPage } from "../../../src/ui/config-page.tsx";
import type { SeenAddress } from "../../../src/ui/config/ip-seen.ts";

// L'etat degrade : le seul ou l'avertissement s'affiche, donc le seul ou le bloc
// d'explication qu'il vise est rendu.
const DEGRADED: SeenAddress = { state: "untrusted", cause: "provenance" };

function render(seenAddress: SeenAddress): string {
  return String(ConfigPage({ commitHash: "test", seenAddress }));
}

function attributesOf(html: string, id: string): string {
  const marker = `id="${id}"`;
  const at = html.indexOf(marker);
  assertEquals(at >= 0, true, `element #${id} introuvable`);
  const open = html.lastIndexOf("<", at);
  return html.slice(open, html.indexOf(">", at) + 1);
}

test("le renvoi de l'avertissement passe par le gestionnaire de renvois", () => {
  const link = attributesOf(render(DEGRADED), "ip-generate-warning-link");
  assertStringIncludes(link, 'data-goto-doc="ip-degraded"');
  // Le href reste : sans script, le fragment demeure la seule cible atteignable.
  assertStringIncludes(link, 'href="#ip-filters-details"');
});

test("le renvoi vise un bloc rendu, focalisable et replie dans la section", () => {
  const html = render(DEGRADED);
  const block = attributesOf(html, "ip-degraded");
  // getElementById sur la valeur de data-goto-doc : une cible absente ferait un lien mort.
  assertStringIncludes(block, 'id="ip-degraded"');
  // Le gestionnaire pose tabindex lui-meme, mais un div non focalisable des le rendu
  // laisserait le focus derriere jusqu'au premier clic.
  assertStringIncludes(block, 'tabindex="-1"');

  // Dans le <details>, sinon ouvrir la section serait inutile a l'atteindre.
  const details = html.indexOf('id="ip-filters-details"');
  const target = html.indexOf('id="ip-degraded"');
  assertEquals(details >= 0 && details < target, true, "#ip-degraded precede la section");
  assertEquals(
    html.slice(details, target).includes("</details>"),
    false,
    "#ip-degraded est sorti du <details> que le renvoi ouvre",
  );
});
