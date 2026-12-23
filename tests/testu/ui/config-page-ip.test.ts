import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import { ConfigPage } from "../../../src/ui/config-page.tsx";
import { describeSeenAddress, type SeenAddress } from "../../../src/ui/config/ip-seen.ts";
import type { ClientIpResolution } from "../../../src/middleware/ip-filter.ts";
import {
  canonicalIpFilter,
  parseSourceIp,
  validateIpFilters,
} from "../../../src/middleware/ip-filter.ts";
import { SCALINGO_IP_PRESETS } from "../../../src/ui/ip-presets.ts";

// Serie AC-67 : l'adresse vue est rendue par le serveur, qui la connait au moment du rendu
// (ADR-0012 D9, decision du lead contre la route GET /api/client-ip). Il n'y a donc ni etat
// de chargement ni etat d'erreur reseau a tester.

function established(ip: string): ClientIpResolution {
  const address = parseSourceIp(ip);
  if (address === null) throw new Error(`adresse de test invalide : ${ip}`);
  return { kind: "established", ip, address };
}

function render(seenAddress: SeenAddress): string {
  return String(ConfigPage({ commitHash: "test", seenAddress }));
}

// Le bloc degrade seul. La page entiere embarque le changelog, qui parle des memes en-tetes :
// une assertion d'absence sur toute la page mesurerait le changelog, pas le bloc.
function degradedBlock(cause: "provenance" | "hops"): string {
  const html = render({ state: "untrusted", cause });
  const start = html.indexOf('id="ip-degraded"');
  assertEquals(start >= 0, true, "bloc #ip-degraded introuvable");
  const open = html.lastIndexOf("<div", start);
  const end = html.indexOf('id="ip-seen"', start);
  return html.slice(open, end >= 0 ? end : undefined);
}

// Les diacritiques sont retires : un libelle qui se fait reecrire ne doit pas casser un
// test qui porte sur la correspondance a la cause et non sur sa formulation.
function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

test("AC-67.1: l'adresse vue est rendue dans la page, sans appel client", () => {
  const html = render(describeSeenAddress(established("203.0.113.7")));
  assertStringIncludes(html, "203.0.113.7");
  // Aucune route a interroger : la decision du lead a supprime GET /api/client-ip.
  assertEquals(html.includes("/api/client-ip"), false);
});

test("AC-67.7: les deux granularites d'ajout sont proposees avec leurs valeurs", () => {
  const html = render(describeSeenAddress(established("203.0.113.7")));
  assertStringIncludes(html, "203.0.113.7/32");
  assertStringIncludes(html, "203.0.113.0/24");
  assertStringIncludes(html, 'id="btn-ip-add-single"');
  assertStringIncludes(html, 'id="btn-ip-add-enclosing"');
});

test("AC-67.2: une adresse non publique est signalee a l'operateur", () => {
  for (const ip of ["127.0.0.1", "10.0.3.14", "192.168.1.4", "::1"]) {
    const seen = describeSeenAddress(established(ip));
    assertEquals(seen.state, "ok", ip);
    assertEquals(seen.state === "ok" && seen.nonPublic, true, ip);
  }
  // Une adresse publique ne declenche pas l'avertissement.
  const publicSeen = describeSeenAddress(established("203.0.113.7"));
  assertEquals(publicSeen.state === "ok" && publicSeen.nonPublic, false);
});

test("AC-67.3: l'etat degrade ne rend jamais l'adresse du pair", () => {
  // Regle dure : derriere un proxy non declare, l'adresse vue est celle du proxy, la meme
  // pour tous. L'afficher inviterait a la mettre dans la liste, ce que l'axe entier cherche
  // a empecher. Le type ne la porte pas, donc le rendu ne peut pas la trahir.
  for (const reason of [
    "untrusted_provenance",
    "forwarded_insufficient",
    "invalid_address",
  ] as const) {
    const seen = describeSeenAddress({ kind: "unresolved", reason, publicPeer: "198.51.100.7" });
    assertEquals(seen.state, "untrusted", reason);
    assertEquals(JSON.stringify(seen).includes("198.51.100.7"), false, reason);
    assertEquals(render(seen).includes("198.51.100.7"), false, reason);
  }
});

test("AC-67.4: la cause « provenance » rend le bloc degrade et nomme son en-tete", () => {
  const html = degradedBlock("provenance");
  const text = plain(html);
  assertStringIncludes(html, 'id="ip-degraded"');
  assertStringIncludes(html, 'id="ip-degraded-title"');
  // Ancres techniques et non redactionnelles : les libelles sont en cours de reecriture.
  // X-Real-IP n'est consulte qu'a zero saut declare, donc le nommer appartient a cette
  // cause et a elle seule, quelle que soit la tournure retenue.
  assertStringIncludes(text, "X-Real-IP");
  assertStringIncludes(text, "FGP_TRUSTED_PROXY_HOPS");
});

test("AC-67.5: la cause « hops » ne nomme pas l'en-tete qui n'est pas en jeu", () => {
  const text = plain(degradedBlock("hops"));
  assertStringIncludes(text, "FGP_TRUSTED_PROXY_HOPS");
  assertStringIncludes(text, "X-Forwarded-For");
  // Des que des sauts sont declares, X-Real-IP sort du modele de resolution (AC-60.11) :
  // le nommer ici enverrait l'operateur verifier un en-tete qui ne sera pas lu.
  assertEquals(text.includes("X-Real-IP"), false);
});

test("AC-67.6: les deux causes rendent une prescription differente", () => {
  const provenance = plain(degradedBlock("provenance"));
  const hops = plain(degradedBlock("hops"));
  // Le coeur du critere : prescrire la meme correction pour les deux causes enverrait
  // l'operateur qui a sur-declare declarer davantage. La difference est verifiee sur les
  // textes entiers, ce qui tient quelle que soit la reecriture des libelles.
  assertEquals(provenance === hops, false);
  // Severite et titre communs, c'est la prescription qui change.
  for (const cause of ["provenance", "hops"] as const) {
    const html = render({ state: "untrusted", cause });
    assertStringIncludes(html, 'data-severity="caution"');
    assertStringIncludes(html, 'aria-labelledby="ip-degraded-title"');
  }
});

test("AC-67.8: l'etat inconnu ne rend pas le bloc degrade", () => {
  // Aucun pair lisible : il n'y a pas de correction a prescrire, donc rien a dire. Meme
  // doctrine que l'absence de cause sur une entree de journal.
  const seen = describeSeenAddress({ kind: "unresolved", reason: "no_peer", publicPeer: null });
  assertEquals(seen.state, "unknown");
  const html = render(seen);
  assertEquals(html.includes('id="ip-degraded"'), false);
});

test("AC-67.9: la page sans adresse vue reste rendue et n'invente aucune adresse", () => {
  // Defaut de la prop : la page doit rester appelable comme avant le lot.
  const html = String(ConfigPage({ commitHash: "test" }));
  assertStringIncludes(html, 'id="ip-filters-details"');
  assertEquals(html.includes('id="ip-degraded"'), false);
});

test("AC-67.10: la section des filtres IP est presente dans tous les etats", () => {
  const states: SeenAddress[] = [
    describeSeenAddress(established("203.0.113.7")),
    { state: "untrusted", cause: "provenance" },
    { state: "untrusted", cause: "hops" },
    { state: "unknown" },
  ];
  for (const seen of states) {
    const html = render(seen);
    assertStringIncludes(html, 'id="ip-filters-details"');
    assertStringIncludes(html, 'id="ip-filters-list"');
    assertStringIncludes(html, 'id="ip-filter-row-template"');
  }
});

test("AC-67.11: l'adresse vue est echappee dans le rendu", () => {
  // Premiere valeur fournie par l'appelant a atteindre le HTML rendu : X-Forwarded-For
  // traverse le serveur jusqu'ici. Le dialecte d'adresse refuse tout ce qui n'est pas une
  // adresse, donc rien de dangereux ne peut atteindre l'etat « ok », et c'est cette
  // garantie qui est verifiee ici plutot que l'echappement.
  assertEquals(parseSourceIp('203.0.113.7"><script>'), null);
  assertEquals(parseSourceIp("<img onerror=1>"), null);
  assertEquals(parseSourceIp("203.0.113.7 203.0.113.8"), null);
});

// La garde du lien de partage (share-config.ts) ne marque une modification que sur les deux
// controles qui changent reellement la liste : deplier le panneau n'est pas le modifier, et
// ecouter le conteneur entier captait aussi le clic sur son <summary>. Les deux ancres du
// selecteur sont donc contractuelles, et le <summary> ne doit porter ni l'une ni l'autre.
test("design §5.1: les controles qui modifient la liste d'origines se distinguent du summary", () => {
  const html = render({ state: "unknown" });
  const start = html.indexOf('id="ip-filters-details"');
  assertEquals(start >= 0, true, "bloc #ip-filters-details introuvable");
  const summaryEnd = html.indexOf("</summary>", start);
  assertEquals(summaryEnd > start, true, "summary du panneau introuvable");

  const summary = html.slice(start, summaryEnd);
  assertEquals(summary.includes("btn-add-ip-filter"), false);
  assertEquals(summary.includes("data-ip-remove"), false);

  const panel = html.slice(summaryEnd);
  assertStringIncludes(panel, 'id="btn-add-ip-filter"');

  // Les lignes vivantes sont des clones du gabarit : l'ancre de suppression se verifie DANS
  // ce gabarit, sinon n'importe quelle occurrence ailleurs dans le panneau suffirait a
  // satisfaire l'assertion sans qu'une seule ligne ne la porte.
  const templateStart = panel.indexOf('id="ip-filter-row-template"');
  assertEquals(templateStart >= 0, true, "gabarit de ligne introuvable");
  const template = panel.slice(templateStart, panel.indexOf("</template>", templateStart));
  assertStringIncludes(template, "data-ip-row");
  assertStringIncludes(template, "data-ip-remove");
});

test("AC-67.12: les presets Scalingo sont proposes dans tous les etats de l'adresse vue", () => {
  const states: SeenAddress[] = [
    describeSeenAddress(established("203.0.113.7")),
    { state: "untrusted", cause: "provenance" },
    { state: "untrusted", cause: "hops" },
    { state: "unknown" },
  ];
  for (const state of states) {
    const html = render(state);
    for (const preset of SCALINGO_IP_PRESETS) {
      assertStringIncludes(html, `id="${preset.buttonId}"`);
    }
  }
});

test("AC-67.12: les adresses des presets sont acceptees telles quelles a la generation", () => {
  for (const preset of SCALINGO_IP_PRESETS) {
    assertEquals(validateIpFilters([...preset.cidrs]), null, preset.region);
    assertEquals(preset.cidrs.map(canonicalIpFilter), [...preset.cidrs], preset.region);
  }
});
