// AC-68.5 et le diagnostic des lignes du formulaire de filtrage IP. La decision est sortie du
// DOM, donc ce qui etait une recette est devenu testable : les trois regressions que ces cas
// tiennent sont un message de doublon qui survit a la suppression de la ligne qu'il designe,
// une liste restauree sans aucun diagnostic, et un message de doublon qui finit par designer
// sa propre ligne.
import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import {
  composeIpStatus,
  firstPrefixAnnouncement,
  IP_DEGRADED_WARNING,
  ipFilterRowMessages,
} from "../../../src/ui/client/ip-filter-rows.ts";

function lineReferences(messages: readonly (string | null)[]): (number | null)[] {
  return messages.map((message) => {
    if (message === null) return null;
    const match = /\(ligne (\d+)\)/.exec(message);
    return match ? Number(match[1]) : null;
  });
}

test("seule la seconde occurrence d'un doublon porte le message, et elle nomme la premiere", () => {
  const messages = ipFilterRowMessages(["203.0.113.0/24", "203.0.113.0/24"]);
  assertEquals(messages[0], null);
  assertStringIncludes(messages[1] ?? "", "déjà dans la liste (ligne 1)");
});

// La forme canonique et non la chaine brute : deux ecritures de la meme plage sont un doublon,
// et c'est bien la seconde ligne qui le porte.
test("un doublon ecrit autrement est detecte", () => {
  const messages = ipFilterRowMessages(["2001:db8::/32", "2001:0DB8:0000::/32"]);
  assertEquals(messages[0], null);
  assertStringIncludes(messages[1] ?? "", "(ligne 1)");
});

test("la suppression de la premiere ligne d'une paire libere la seconde", () => {
  const before = ipFilterRowMessages(["203.0.113.0/24", "203.0.113.0/24"]);
  assertEquals(before[1] === null, false);
  // Ce que le formulaire relit apres avoir retire la ligne 1 : plus de doublon, donc plus de
  // message. Sans cette relecture la ligne restante gardait « (ligne 1) », qui apres
  // renumerotation la designait elle-meme.
  assertEquals(ipFilterRowMessages(["203.0.113.0/24"]), [null]);
});

test("AC-68.5: une liste restauree signale ses entrees invalides, ligne par ligne", () => {
  const messages = ipFilterRowMessages(["pas-un-cidr", "203.0.113.7/24"]);
  assertEquals(messages.length, 2);
  assertStringIncludes(messages[0] ?? "", "noms d'hôte");
  // La correction proposee est celle du controle, pas une phrase generique.
  assertStringIncludes(messages[1] ?? "", "203.0.113.0/24");
});

// Le formulaire propose la correction du controle et non un exemple fixe : sur un hote v4
// ecrit en v6 mappe, « /128 pour IPv6 » enverrait l'auteur droit sur un second refus.
test("la longueur proposee sur une adresse nue est celle de la forme normalisee", () => {
  const message = ipFilterRowMessages(["::ffff:203.0.113.7"])[0] ?? "";
  assertStringIncludes(message, "203.0.113.7/32");
  assertEquals(message.includes("::ffff:203.0.113.7/128"), false, message);
});

test("une ligne vide porte son propre message, la generation ne peut pas la laisser passer", () => {
  const messages = ipFilterRowMessages(["", "203.0.113.0/24"]);
  assertStringIncludes(messages[0] ?? "", "supprimez cette ligne");
  assertEquals(messages[1], null);
});

test("le numero de ligne cite est une position de la liste relue", () => {
  const messages = ipFilterRowMessages([
    "203.0.113.0/24",
    "198.51.100.0/24",
    "203.0.113.0/24",
    "198.51.100.0/24",
  ]);
  assertEquals(lineReferences(messages), [null, null, 1, 2]);
  // La meme liste privee de sa premiere ligne : les deux doublons restants ne subsistent pas
  // avec leurs anciens numeros.
  assertEquals(
    lineReferences(ipFilterRowMessages(["198.51.100.0/24", "203.0.113.0/24", "198.51.100.0/24"])),
    [null, null, 1],
  );
});

// L'invariant qui tient la regression du tour precedent : un message de doublon ne designe
// jamais la ligne qui le porte, et ne designe jamais une ligne qui la suit.
test("aucun message ne designe sa propre ligne, sur toutes les listes d'un petit alphabet", () => {
  const alphabet = ["203.0.113.0/24", "198.51.100.0/24", "2001:db8::/32", "", "pas-un-cidr"];
  let lists: string[][] = [[]];
  for (let length = 1; length <= 3; length++) {
    const next: string[][] = [];
    for (const prefix of lists) {
      for (const value of alphabet) next.push([...prefix, value]);
    }
    lists = next;
    for (const list of next) {
      const references = lineReferences(ipFilterRowMessages(list));
      references.forEach((reference, index) => {
        if (reference === null) return;
        assertEquals(reference < index + 1, true, `${JSON.stringify(list)} ligne ${index + 1}`);
      });
    }
  }
});

// Sur une page non degradee, saisir le premier prefixe changeait le badge sans rien annoncer :
// syncSeverity() ne parle que de l'etat degrade. L'annonce est celle de la spec UI
// (docs/design/ip-filtering-ui.md, section 7.5).
test("la premiere ligne non vide est annoncee, une seule fois", () => {
  assertEquals(firstPrefixAnnouncement(0, 1), "Ce blob est maintenant restreint à 1 préfixe.");
  // Chaque frappe suivante repasse par le meme chemin : le decompte ne bouge plus, donc la
  // phrase ne se repete pas.
  assertEquals(firstPrefixAnnouncement(1, 1), null);
  assertEquals(firstPrefixAnnouncement(1, 2), null);
  assertEquals(firstPrefixAnnouncement(2, 1), null);
  assertEquals(firstPrefixAnnouncement(1, 0), null);
});

// #ip-filters-status est aria-atomic : la seconde ecriture d'un meme traitement d'evenement
// efface la premiere avant qu'elle soit restituee. Sur une page degradee, la saisie du premier
// prefixe declenche les deux phrases d'un coup, et c'est l'avertissement exige par la spec
// (section 7.6) qui se perdait derriere la confirmation du prefixe.
test("sur une page degradee, l'avertissement survit a la confirmation du prefixe", () => {
  const first = firstPrefixAnnouncement(0, 1);
  const text = composeIpStatus(first, IP_DEGRADED_WARNING);
  assertStringIncludes(text ?? "", "restreint à 1 préfixe");
  assertStringIncludes(text ?? "", "cette instance refusera les requêtes de ce blob");
  // L'action d'abord, l'avertissement ensuite : il est la consequence de l'action.
  assertEquals(text, `${first} ${IP_DEGRADED_WARNING}`);
});

test("une seule des deux phrases part seule, sans espace ni texte en trop", () => {
  assertEquals(composeIpStatus("Préfixe 2 supprimé.", null), "Préfixe 2 supprimé.");
  assertEquals(composeIpStatus(null, IP_DEGRADED_WARNING), IP_DEGRADED_WARNING);
  // Le cas de la frappe qui ne dit rien : ni confirmation, ni avertissement, donc aucune
  // ecriture dans la region. La reecrire a l'identique la ferait relire.
  assertEquals(composeIpStatus(null, null), null);
});
