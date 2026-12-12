// La phrase de la region live de /logs. Les lignes de la liste sont en aria-hidden, donc un
// refus d'origine dont l'origine avait ete etablie ne produisait que « Nouvelle requete » a
// l'oreille : son libelle n'etait lu par personne.
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import { logsAnnouncement } from "../../../src/ui/client/logs-announce.ts";

test("le decompte des requetes garde ses deux formes", () => {
  assertEquals(
    logsAnnouncement({ entries: 1, originDenials: 0, unresolvedOrigin: false }),
    "Nouvelle requête.",
  );
  assertEquals(
    logsAnnouncement({ entries: 4, originDenials: 0, unresolvedOrigin: false }),
    "4 nouvelles requêtes.",
  );
});

test("les refus d'origine entrent dans la phrase de la salve", () => {
  assertEquals(
    logsAnnouncement({ entries: 1, originDenials: 1, unresolvedOrigin: false }),
    "Nouvelle requête, dont 1 refusée pour origine.",
  );
  assertEquals(
    logsAnnouncement({ entries: 5, originDenials: 2, unresolvedOrigin: false }),
    "5 nouvelles requêtes, dont 2 refusées pour origine.",
  );
});

// La note d'origine non resolue reste une phrase a part, et elle part seule quand la banniere
// apparait sans nouvelle entree.
test("la note d'origine non resolue se compose avec le reste", () => {
  assertEquals(
    logsAnnouncement({ entries: 2, originDenials: 1, unresolvedOrigin: true }),
    "2 nouvelles requêtes, dont 1 refusée pour origine. Certaines entrées n'ont pas d'origine. " +
      "Voir l'explication au-dessus de la liste.",
  );
  assertEquals(
    logsAnnouncement({ entries: 0, originDenials: 0, unresolvedOrigin: true }),
    "Certaines entrées n'ont pas d'origine. Voir l'explication au-dessus de la liste.",
  );
});

// Une salve vide n'ecrit rien : reecrire la region avec un texte inchangeant la ferait relire.
test("un refus sans son entree garde son decompte", () => {
  assertEquals(
    logsAnnouncement({ entries: 0, originDenials: 1, unresolvedOrigin: false }),
    "1 refusée pour origine.",
  );
});

test("rien a dire ne produit aucune phrase", () => {
  assertEquals(logsAnnouncement({ entries: 0, originDenials: 0, unresolvedOrigin: false }), null);
});
