import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import {
  decideOriginBanner,
  ORIGIN_BANNER_ALL_THRESHOLD,
  type OriginBannerCause,
} from "../../../src/ui/client/origin-banner.ts";

// AC-61.9, AC-61.15 et AC-61.16 : la banniere d'origine de la page /logs. La decision est
// sortie du DOM, donc ce qui etait une recette est devenu testable.
//
// Rappel de la signature, qui porte un piege : unresolvedCauses ne contient que les entrees
// SANS origine, la plus recente en tete, tandis que total est le nombre d'entrees de la
// liste entiere. Les inverser rendrait tous les tests ci-dessous verts et la regle fausse.

const PROVENANCE: OriginBannerCause = "untrusted_provenance";
const HOPS: OriginBannerCause = "forwarded_insufficient";

/** Toutes les listes de longueur <= max sur l'alphabet donne, valeurs hors domaine incluses. */
function allLists(
  alphabet: readonly (string | undefined)[],
  max: number,
): (string | undefined)[][] {
  const out: (string | undefined)[][] = [[]];
  let frontier: (string | undefined)[][] = [[]];
  for (let length = 1; length <= max; length++) {
    const next: (string | undefined)[][] = [];
    for (const prefix of frontier) {
      for (const value of alphabet) next.push([...prefix, value]);
    }
    out.push(...next);
    frontier = next;
  }
  return out;
}

// --- AC-61.15 : le choix du designer, une entree sans cause laisse la banniere en info ---

test("AC-61.15: une entree sans cause laisse la variante « quelques entrees »", () => {
  // Trois entrees d'une meme cause, plus une quatrieme entree sans cause : le seuil de la
  // variante « toutes les entrees » est franchi, et pourtant elle ne doit pas apparaitre.
  // L'entree sans cause n'est pas dans unresolvedCauses, mais elle compte dans total.
  const decision = decideOriginBanner([PROVENANCE, PROVENANCE, PROVENANCE], 4);
  assertEquals(decision.variant, "some");
  assertEquals(decision.variant !== "none" && decision.unresolved, 3);
  assertEquals(decision.variant !== "none" && decision.total, 4);

  // Temoin : la meme liste sans l'entree sans cause rend bien « toutes les entrees ». La
  // bascule vient donc de cette entree et de rien d'autre.
  const witness = decideOriginBanner([PROVENANCE, PROVENANCE, PROVENANCE], 3);
  assertEquals(witness.variant, "all");
});

test("AC-61.15: le comportement sous-alerte, et c'est le choix retenu", () => {
  // Quinze entrees d'une meme cause et une seule sans cause : la configuration est
  // manifestement cassee, et la banniere reste en « quelques entrees ».
  const causes = Array.from({ length: 15 }, () => HOPS);
  assertEquals(decideOriginBanner(causes, 16).variant, "some");

  // Ce n'est pas un defaut a reparer. L'alternative, exclure ces entrees du total, ferait
  // mentir le titre de la variante « toutes les entrees », qui affirmerait couvrir un total
  // dont on a retire des lignes. Entre sous-alerter et affirmer faux, le designer a choisi
  // de sous-alerter. Ce test echoue si quelqu'un « repare » le decompte un jour.
  const repaired = decideOriginBanner(causes, 15);
  assertEquals(repaired.variant, "all", "temoin : sans l'entree sans cause, c'est bien all");
});

test("AC-61.15: PROPRIETE, toute variante « toutes les entrees » a other a zero", () => {
  // Forme observable de la regle, verifiee par balayage plutot que sur des cas choisis. Si
  // une entree d'une autre cause ou sans cause existe, unresolved ne peut plus egaler total,
  // donc la variante basse est la seule atteignable.
  //
  // Le balayage respecte l'invariant de l'appelant, total >= nombre de sans-origine : les
  // entrees sans origine sont un sous-ensemble de la liste reseau. La propriete ne tient que
  // sous cet invariant, et le test suivant en fixe la frontiere.
  const alphabet = [PROVENANCE, HOPS, undefined, "bogus"] as const;
  let allCount = 0;
  for (const causes of allLists(alphabet, 4)) {
    for (let total = causes.length; total <= causes.length + 3; total++) {
      const decision = decideOriginBanner(causes, total);
      if (decision.variant !== "all") continue;
      allCount++;
      const label = `${JSON.stringify(causes)} total=${total}`;
      assertEquals(decision.other, 0, label);
      assertEquals(decision.unresolved, decision.total, label);
      assertEquals(decision.unresolved, causes.length, label);
      assertEquals(decision.total >= ORIGIN_BANNER_ALL_THRESHOLD, true, label);
    }
  }
  // Le balayage doit reellement atteindre la variante haute, sinon il ne prouve rien.
  assertEquals(allCount > 0, true);
});

test("AC-61.15: FRONTIERE, la propriete repose sur un invariant de l'appelant", () => {
  // Trouve en elargissant le balayage sous l'invariant : avec plus d'entrees sans origine
  // que d'entrees dans la liste, la variante haute redevient atteignable avec other non nul,
  // et le titre affirmerait alors couvrir toutes les entrees en en excluant une.
  const decision = decideOriginBanner([PROVENANCE, PROVENANCE, PROVENANCE, HOPS], 3);
  assertEquals(decision.variant, "all");
  assertEquals(decision.variant !== "none" && decision.other, 1);

  // Ce n'est pas un defaut a corriger : l'entree est impossible, les sans-origine etant un
  // sous-ensemble de la liste comptee par total. La fonction ne s'en defend pas, et ce test
  // dit ou est la limite pour qu'un futur appelant ne la franchisse pas sans le savoir.
});

// --- AC-61.9 et AC-61.16 : une absence d'origine n'est jamais muette ---

test("AC-61.9: une seule entree sans origine produit deja une explication", () => {
  // Le trou de design etait qu'une adresse absente ne se distinguait pas d'un defaut de la
  // feature. Des la premiere entree sans origine, la banniere parle : l'operateur apprend
  // que l'absence vient de la configuration et non d'une panne.
  const decision = decideOriginBanner([PROVENANCE], 10);
  assertEquals(decision.variant, "some");
  assertEquals(decision.variant !== "none" && decision.cause, PROVENANCE);
});

test("AC-61.9: aucune entree sans origine n'affirme rien", () => {
  // Pendant du precedent : la banniere ne prescrit que ce qu'elle sait. Sans entree sans
  // origine, elle se tait, quel que soit le nombre d'entrees de la liste.
  for (const total of [0, 1, 3, 50]) {
    assertEquals(decideOriginBanner([], total).variant, "none", String(total));
  }
});

test("AC-61.16: l'explication est quantifiee, pas seulement presente", () => {
  // Une cellule vide se lisait comme un defaut ; un decompte se lit comme un constat. La
  // decision porte les trois nombres dont le rendu a besoin pour le dire.
  const decision = decideOriginBanner([HOPS, HOPS, PROVENANCE], 7);
  assertEquals(decision.variant, "some");
  if (decision.variant === "none") throw new Error("variante inattendue");
  assertEquals(decision.cause, HOPS);
  assertEquals(decision.unresolved, 2);
  assertEquals(decision.total, 7);
  // Les entrees de l'autre cause sont denombrees a part plutot que fondues dans un total
  // qui ne voudrait rien dire.
  assertEquals(decision.other, 1);
  assertEquals(decision.unresolved + decision.other <= decision.total, true);
});

// --- Regles de choix de la cause et du seuil ---

test("AC-61.12: la cause retenue est celle de l'entree la plus recente", () => {
  // Et non une cause dominante : la plus recente reflete la configuration en vigueur.
  const recentHops = decideOriginBanner([HOPS, PROVENANCE, PROVENANCE, PROVENANCE], 4);
  assertEquals(recentHops.variant !== "none" && recentHops.cause, HOPS);
  assertEquals(recentHops.variant !== "none" && recentHops.unresolved, 1);
  assertEquals(recentHops.variant !== "none" && recentHops.other, 3);

  const recentProvenance = decideOriginBanner([PROVENANCE, HOPS, HOPS, HOPS], 4);
  assertEquals(recentProvenance.variant !== "none" && recentProvenance.cause, PROVENANCE);
  assertEquals(recentProvenance.variant !== "none" && recentProvenance.unresolved, 1);
});

test("AC-61.12: deux causes melangees n'atteignent jamais la variante haute", () => {
  // Un tampon ne melange les deux causes qu'apres une reconnexion servie par une autre
  // instance. Dans ce cas, prescrire une correction pour tout le lot serait faux.
  const decision = decideOriginBanner([HOPS, PROVENANCE, HOPS, PROVENANCE], 4);
  assertEquals(decision.variant, "some");
});

test("AC-61.15: le seuil de la variante haute est de trois entrees", () => {
  // Une ou deux entrees sans origine ne disent pas si c'est la configuration ou une requete
  // isolee, et ne meritent pas le ton d'un defaut de configuration.
  assertEquals(ORIGIN_BANNER_ALL_THRESHOLD, 3);
  for (let n = 1; n < ORIGIN_BANNER_ALL_THRESHOLD; n++) {
    const causes = Array.from({ length: n }, () => PROVENANCE);
    assertEquals(decideOriginBanner(causes, n).variant, "some", `${n} entrees`);
  }
  const atThreshold = Array.from({ length: ORIGIN_BANNER_ALL_THRESHOLD }, () => PROVENANCE);
  assertEquals(decideOriginBanner(atThreshold, ORIGIN_BANNER_ALL_THRESHOLD).variant, "all");
});

test("AC-61.12: une valeur hors domaine ne devient pas une cause", () => {
  // data-origin-reason vient du serveur et ne porte que les deux valeurs du domaine. Si une
  // troisieme apparaissait, elle ne doit pas se propager en prescription : la cause retombe
  // sur « en-tete de provenance », et la valeur inconnue est denombree a part.
  for (const value of [undefined, "bogus", "", "no_peer", "invalid_address"]) {
    const decision = decideOriginBanner([value, PROVENANCE], 2);
    const label = JSON.stringify(value);
    assertEquals(decision.variant !== "none" && decision.cause, PROVENANCE, label);
    assertEquals(decision.variant !== "none" && decision.unresolved, 1, label);
    assertEquals(decision.variant !== "none" && decision.other, 1, label);
  }
});

test("AC-61.12: RELEVE, une cause hors domaine seule rend un decompte nul", () => {
  // Cas limite du releve precedent, documente et non approuve : la cause normalisee ne
  // correspond a aucune entree, donc unresolved vaut zero et le rendu annoncerait
  // « 0 entrees sur 1 ». Inatteignable en production, data-origin-reason n'etant pose
  // qu'avec une valeur du domaine, et c'est la seule raison de ne pas le traiter.
  const decision = decideOriginBanner(["bogus"], 1);
  assertEquals(decision.variant, "some");
  assertEquals(decision.variant !== "none" && decision.unresolved, 0);
  assertEquals(decision.variant !== "none" && decision.other, 1);
});

test("AC-61.15: PIEGE DE SIGNATURE, total est la liste entiere et non les sans-origine", () => {
  // Si un appelant passait la longueur des sans-origine comme total, la variante haute
  // apparaitrait des trois entrees sans origine quelle que soit la taille de la liste, et
  // le titre affirmerait couvrir toutes les entrees d'une liste bien plus grande.
  const causes = [PROVENANCE, PROVENANCE, PROVENANCE];
  assertEquals(decideOriginBanner(causes, causes.length).variant, "all");
  for (const total of [4, 10, 50]) {
    assertEquals(decideOriginBanner(causes, total).variant, "some", `total=${total}`);
  }
});
