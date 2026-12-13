// La garde de restauration d'un lien de partage. Elle tient deux regressions successives, et
// la seconde etait la plus grave des deux parce qu'elle ne demandait aucun geste.
//
// 1. Un prefixe ajoute pendant les 600 ms de la restauration n'entrait pas dans le lien
//    recopie : la garde ecartait chaque mise a jour et la fin de la fenetre ne reprogrammait
//    rien.
// 2. Le rejeu ajoute pour fermer la premiere partait sur les evenements que la restauration
//    emet elle-meme, indiscernables d'une saisie pour les ecouteurs de formulaire. Ouvrir un
//    lien dont le formulaire ne savait pas reafficher un filtre suffisait alors a reecrire ce
//    lien sans ce filtre, et son porteur generait un token plus large.
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import {
  SHARE_INIT_IDLE,
  shareInitBegin,
  shareInitEnd,
  shareInitLossy,
  shareInitReplace,
  shareInitTouch,
} from "../../../src/ui/client/share-init.ts";

test("hors restauration, la garde ne retient rien et ne rejoue rien", () => {
  assertEquals(SHARE_INIT_IDLE.initializing, false);
  assertEquals(shareInitTouch(SHARE_INIT_IDLE), SHARE_INIT_IDLE);
  assertEquals(shareInitLossy(SHARE_INIT_IDLE), SHARE_INIT_IDLE);
  assertEquals(shareInitReplace(SHARE_INIT_IDLE), SHARE_INIT_IDLE);
  assertEquals(shareInitEnd(SHARE_INIT_IDLE), { state: SHARE_INIT_IDLE, replay: false });
});

// Le defaut 2 : la restauration emet ses propres evenements, et eux seuls.
test("une restauration que personne n'a touchee ne rejoue pas", () => {
  assertEquals(shareInitEnd(shareInitBegin()), { state: SHARE_INIT_IDLE, replay: false });
});

// Le defaut 1, qui reste ferme : un prefixe ajoute a la main pendant la fenetre entre dans le
// lien.
test("une modification de l'utilisateur pendant la fenetre est rejouee", () => {
  const touched = shareInitTouch(shareInitBegin());
  assertEquals(touched, { initializing: true, touched: true, lossy: false });
  assertEquals(shareInitEnd(touched), { state: SHARE_INIT_IDLE, replay: true });
});

// Le garde-fou : meme touche, un formulaire qui n'affirme plus ce que le lien portait ne
// reecrit pas ce lien. Le porteur garde le lien complet et le bandeau qui dit ce qui manque.
test("une restauration incomplete ne rejoue jamais, meme touchee", () => {
  assertEquals(shareInitEnd(shareInitLossy(shareInitBegin())).replay, false);
  assertEquals(shareInitEnd(shareInitLossy(shareInitTouch(shareInitBegin()))).replay, false);
  assertEquals(shareInitEnd(shareInitTouch(shareInitLossy(shareInitBegin()))).replay, false);
});

test("plusieurs modifications ne donnent qu'une relance, et la garde retombe", () => {
  let state = shareInitBegin();
  for (let i = 0; i < 5; i++) state = shareInitTouch(state);
  const ended = shareInitEnd(state);
  assertEquals(ended.replay, true);
  assertEquals(ended.state, SHARE_INIT_IDLE);
  assertEquals(shareInitEnd(ended.state).replay, false);
});

// « Reinitialiser » pendant la fenetre : sans cette transition, l'ecran se vidait pendant que
// l'URL gardait le « c » du lien restaure, et le lien recopie portait l'ancienne config
// complete. C'est le meme defaut que le rejeu ferme, repris par la porte d'a cote, et c'est
// precisement ce qu'on clique apres avoir ouvert un lien qui ne convient pas.
test("un geste qui remplace la configuration est rejoue", () => {
  const replaced = shareInitReplace(shareInitBegin());
  assertEquals(replaced, { initializing: true, touched: true, lossy: false });
  assertEquals(shareInitEnd(replaced).replay, true);
});

// La difference d'avec une frappe : apres un remplacement il n'y a plus de contrainte invisible
// a proteger, le formulaire ne porte plus rien de la config restauree, donc le lien suit
// l'ecran. Une frappe, elle, laisse la contrainte en place et le lien la garde.
test("un remplacement leve la protection, une frappe la laisse", () => {
  const lossy = shareInitLossy(shareInitBegin());
  assertEquals(shareInitEnd(shareInitReplace(lossy)).replay, true);
  assertEquals(shareInitEnd(shareInitTouch(lossy)).replay, false);
});

// L'ordre est le bon : une restauration qui atterrit apres le geste repose sa config dans le
// formulaire, et la protection qu'elle leve alors decrit bien l'ecran.
test("une restauration qui atterrit apres le remplacement rearme la protection", () => {
  const replacedThenRestored = shareInitLossy(shareInitReplace(shareInitBegin()));
  assertEquals(replacedThenRestored.lossy, true);
  assertEquals(shareInitEnd(replacedThenRestored).replay, false);
});
