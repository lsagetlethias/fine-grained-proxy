// La garde de restauration d'un lien de partage. La regression qu'elle tient est precise :
// l'abonnement aux changements de la liste d'origines existait, mais la garde faisait sortir
// chaque mise a jour pendant les 600 ms de la restauration, et la fin de cette fenetre ne
// remettait que le drapeau. Un prefixe ajoute pendant la fenetre n'entrait donc pas dans le
// lien recopie, et son destinataire generait un token sans le filtre affiche chez l'expediteur.
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import {
  SHARE_INIT_IDLE,
  shareInitBegin,
  shareInitDefer,
  shareInitEnd,
} from "../../../src/ui/client/share-init.ts";

test("hors restauration, une mise a jour passe et la garde ne retient rien", () => {
  assertEquals(SHARE_INIT_IDLE.initializing, false);
  assertEquals(shareInitDefer(SHARE_INIT_IDLE), SHARE_INIT_IDLE);
  assertEquals(shareInitEnd(SHARE_INIT_IDLE), { state: SHARE_INIT_IDLE, replay: false });
});

test("une mise a jour ecartee pendant la restauration est rejouee a la fin", () => {
  const begun = shareInitBegin();
  assertEquals(begun.initializing, true);
  const deferred = shareInitDefer(begun);
  assertEquals(deferred, { initializing: true, deferred: true });
  assertEquals(shareInitEnd(deferred), { state: SHARE_INIT_IDLE, replay: true });
});

test("plusieurs mises a jour ecartees ne donnent qu'une relance", () => {
  let state = shareInitBegin();
  for (let i = 0; i < 5; i++) state = shareInitDefer(state);
  const ended = shareInitEnd(state);
  assertEquals(ended.replay, true);
  // La garde est tombee : la relance passe, elle n'est pas ecartee a son tour.
  assertEquals(ended.state.initializing, false);
  assertEquals(shareInitEnd(ended.state).replay, false);
});

test("une restauration sans aucune mise a jour ecartee ne relance rien", () => {
  assertEquals(shareInitEnd(shareInitBegin()), { state: SHARE_INIT_IDLE, replay: false });
});
