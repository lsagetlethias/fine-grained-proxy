// La file d'annonce de la banniere d'origine, sortie du DOM pour la meme raison que
// decideOriginBanner. L'annonce part avec la prochaine annonce de requete, deux secondes plus
// tard au plus : entre sa mise en file et son emission, deux cents entrees resolues peuvent
// evincer la derniere entree sans origine et faire disparaitre la banniere. Le lecteur
// d'ecran etait alors renvoye vers une explication absente.
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import {
  NO_ORIGIN_ANNOUNCE,
  originAnnounceOnEmit,
  originAnnounceOnSync,
} from "../../../src/ui/client/origin-banner.ts";

test("une banniere qui apparait met l'annonce en file sans la marquer emise", () => {
  for (const variant of ["some", "all"] as const) {
    assertEquals(originAnnounceOnSync(NO_ORIGIN_ANNOUNCE, variant), {
      announced: false,
      pending: true,
    });
  }
});

test("l'emission marque l'annonce faite et vide la file", () => {
  const queued = originAnnounceOnSync(NO_ORIGIN_ANNOUNCE, "some");
  assertEquals(originAnnounceOnEmit(queued), { announced: true, pending: false });
});

test("une seule annonce par connexion de flux", () => {
  const emitted = originAnnounceOnEmit(originAnnounceOnSync(NO_ORIGIN_ANNOUNCE, "some"));
  const resynced = originAnnounceOnSync(emitted, "all");
  assertEquals(resynced, { announced: true, pending: false });
  assertEquals(originAnnounceOnEmit(resynced), { announced: true, pending: false });
});

test("la banniere qui disparait avant l'emission annule l'annonce", () => {
  const queued = originAnnounceOnSync(NO_ORIGIN_ANNOUNCE, "some");
  const gone = originAnnounceOnSync(queued, "none");
  assertEquals(gone, { announced: false, pending: false });
  // Le texte de l'annonce est lu a l'emission : rien en file, rien d'annonce.
  assertEquals(originAnnounceOnEmit(gone), { announced: false, pending: false });
});

test("une cause qui reapparait est annoncee une premiere fois", () => {
  const gone = originAnnounceOnSync(originAnnounceOnSync(NO_ORIGIN_ANNOUNCE, "some"), "none");
  const again = originAnnounceOnSync(gone, "some");
  assertEquals(again, { announced: false, pending: true });
  assertEquals(originAnnounceOnEmit(again), { announced: true, pending: false });
});

// Apres une annonce effective, la disparition de la banniere ne rouvre pas le droit a une
// seconde : le plafond d'une annonce par connexion est tenu par « announced », que « none »
// ne touche pas.
test("la disparition apres emission ne rearme pas l'annonce", () => {
  const emitted = originAnnounceOnEmit(originAnnounceOnSync(NO_ORIGIN_ANNOUNCE, "some"));
  const gone = originAnnounceOnSync(emitted, "none");
  assertEquals(gone, { announced: true, pending: false });
  assertEquals(originAnnounceOnSync(gone, "some"), { announced: true, pending: false });
});
