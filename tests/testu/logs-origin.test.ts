import { test } from "node:test";

import { assertEquals } from "../_assert.ts";
import { logIpPrefix, logOriginReason, truncateIp } from "../../src/logs/ip.ts";
import { resolveClientIp } from "../../src/net/client-ip.ts";
import type { ClientIpResolution } from "../../src/middleware/ip-filter.ts";
import { captureNetwork, type NetworkContext } from "../../src/logs/capture.ts";
import { _resetStoreForTests, flushSince } from "../../src/logs/store.ts";
import type { NetworkEntry } from "../../src/logs/events.ts";

// Serie AC-61 : ce que les journaux perdent au durcissement de la resolution (ADR-0012 D6),
// et les deux champs que le lot ajoute au format de fil. Criteres de regression sur une
// feature livree, pas de feature neuve.

const PEER = "198.51.100.7";
const BLOB_ID = "blob-origin-test";

function hdrs(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

function withHops<T>(hops: string | null, body: () => T): T {
  const previous = process.env.FGP_TRUSTED_PROXY_HOPS;
  if (hops === null) delete process.env.FGP_TRUSTED_PROXY_HOPS;
  else process.env.FGP_TRUSTED_PROXY_HOPS = hops;
  try {
    return body();
  } finally {
    if (previous === undefined) delete process.env.FGP_TRUSTED_PROXY_HOPS;
    else process.env.FGP_TRUSTED_PROXY_HOPS = previous;
  }
}

// originReason et proxyError sont des champs requis du contexte : chaque appelant doit se
// poser la question plutot que de les oublier en silence.
function context(overrides: Partial<NetworkContext> = {}): NetworkContext {
  return {
    blobId: BLOB_ID,
    method: "GET",
    path: "/v1/apps",
    status: 200,
    durationMs: 12,
    ipPrefix: "203.0.113.0/24",
    originReason: null,
    proxyError: null,
    ts: 1_700_000_000_000,
    queryParamNames: null,
    ...overrides,
  };
}

function captureOne(overrides: Partial<NetworkContext> = {}): NetworkEntry {
  _resetStoreForTests();
  captureNetwork(context(overrides));
  const entries = flushSince(BLOB_ID, undefined);
  assertEquals(entries.length, 1);
  return entries[0] as NetworkEntry;
}

test("AC-61.1: derriere un proxy non declare, le prefixe d'origine disparait", () => {
  withHops(null, () => {
    // Avant le durcissement, ce cas rendait le /24 du routeur, identique pour tous les
    // appelants. Une IP absente vaut mieux qu'une IP fausse lue comme une preuve.
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.7" }), "10.0.3.14");
    assertEquals(logIpPrefix(resolution), null);
    assertEquals(logOriginReason(resolution), "untrusted_provenance");
  });
});

test("AC-61.4: sauts declares et liste assez longue, le prefixe est inchange", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(
      hdrs({ "x-forwarded-for": "1.2.3.4, 203.0.113.42" }),
      "10.0.0.1",
    );
    assertEquals(logIpPrefix(resolution), "203.0.113.0/24");
    assertEquals(logOriginReason(resolution), null);
  });
});

test("AC-61.5: sauts declares et liste trop courte, plus de repli sur le pair", () => {
  withHops("2", () => {
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.42" }), PEER);
    assertEquals(logIpPrefix(resolution), null);
    assertEquals(logOriginReason(resolution), "forwarded_insufficient");
  });
});

test("AC-61.6: sauts declares et X-Real-IP seul, plus de prefixe", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(hdrs({ "x-real-ip": "203.0.113.42" }), PEER);
    assertEquals(logIpPrefix(resolution), null);
    assertEquals(logOriginReason(resolution), "forwarded_insufficient");
  });
});

test("AC-61.7: zero saut et aucun en-tete, le prefixe est inchange", () => {
  withHops(null, () => {
    const resolution = resolveClientIp(hdrs({}), "203.0.113.42");
    assertEquals(logIpPrefix(resolution), "203.0.113.0/24");
    assertEquals(logOriginReason(resolution), null);
  });
});

test("AC-61.10: le filtre compare l'adresse complete, la troncature reste au journal", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.42" }), PEER);
    assertEquals(resolution.kind, "established");
    // L'adresse resolue est complete, et c'est elle que le filtre compare. Le /24 n'apparait
    // que dans la derivation du journal.
    assertEquals(resolution.kind === "established" && resolution.ip, "203.0.113.42");
    assertEquals(logIpPrefix(resolution), "203.0.113.0/24");
  });
});

test("AC-61.12: la cause remontee au fil a deux valeurs, et seulement deux", () => {
  const reasons = [
    "untrusted_provenance",
    "forwarded_insufficient",
    "invalid_address",
    "no_peer",
  ] as const;
  const emitted = reasons.map((reason) =>
    logOriginReason({ kind: "unresolved", reason, publicPeer: null }),
  );
  // « invalid_address » se replie sur la cause « illisible », « no_peer » n'emet rien.
  assertEquals(emitted, [
    "untrusted_provenance",
    "forwarded_insufficient",
    "forwarded_insufficient",
    null,
  ]);
  // Une origine etablie n'a pas de cause.
  const established: ClientIpResolution = {
    kind: "established",
    ip: "203.0.113.7",
    address: { family: 4, bytes: new Uint8Array([203, 0, 113, 7]) },
  };
  assertEquals(logOriginReason(established), null);
});

test("AC-61.13: le cas sans pair lisible n'emet ni prefixe ni cause", () => {
  withHops(null, () => {
    const resolution = resolveClientIp(hdrs({}), "");
    assertEquals(logIpPrefix(resolution), null);
    // Ranger ce cas du cote « sauts non declares » prescrirait de declarer des sauts qui ne
    // changeraient rien, aucun en-tete n'ayant ete recu.
    assertEquals(logOriginReason(resolution), null);
  });

  const entry = captureOne({ ipPrefix: null, originReason: null });
  assertEquals("ipPrefix" in entry, false);
  assertEquals("originReason" in entry, false);
});

test("AC-61.2: une origine non resolue degrade l'entree sans faire perdre la capture", () => {
  const entry = captureOne({ ipPrefix: null, originReason: "untrusted_provenance", status: 403 });
  assertEquals(entry.type, "network");
  assertEquals(entry.status, 403);
  assertEquals(entry.method, "GET");
  assertEquals(entry.path, "/v1/apps");
  assertEquals(entry.durationMs, 12);
  assertEquals(entry.originReason, "untrusted_provenance");
  assertEquals("ipPrefix" in entry, false);
});

test("AC-61.3: ipPrefix est omis quand l'origine n'est pas etablie, jamais vide", () => {
  const absent = captureOne({ ipPrefix: null });
  assertEquals("ipPrefix" in absent, false);
  // Une chaine vide se confondrait avec le retour de truncateIp sur une adresse invalide.
  assertEquals(truncateIp("not-an-ip"), "");
  const present = captureOne({ ipPrefix: "203.0.113.0/24" });
  assertEquals(present.ipPrefix, "203.0.113.0/24");
});

test("AC-61.14: proxyError n'est present que sur une reponse du proxy", () => {
  const refused = captureOne({ status: 403, proxyError: "ip_forbidden", ipPrefix: null });
  assertEquals(refused.proxyError, "ip_forbidden");
  // Une reponse de l'amont ne porte pas le champ : sans lui, les deux 403 etaient
  // indistinguables et le journal accusait l'amont d'une decision qui n'est pas la notre.
  const upstream = captureOne({ status: 403, proxyError: null });
  assertEquals("proxyError" in upstream, false);
});

test("AC-61.11: la liste des champs possibles de l'entree network est fermee", () => {
  const possible = new Set<string>([
    "type",
    "ts",
    "method",
    "path",
    "status",
    "durationMs",
    "ipPrefix",
    "originReason",
    "proxyError",
    "queryParamNames",
    "queryParamRepeats",
    "queryParamNamesTruncated",
  ]);
  const required = ["type", "ts", "method", "path", "status", "durationMs"];

  // L'union sur les combinaisons, et non les cles d'un seul cas : c'est ce que l'ancien
  // AC-19.1 ne faisait pas, et c'est pourquoi il est reste vert pendant que trois champs
  // entraient dans le schema de fil.
  const combinations: Partial<NetworkContext>[] = [
    {},
    { ipPrefix: null, originReason: "untrusted_provenance" },
    { ipPrefix: null, originReason: "forwarded_insufficient" },
    { ipPrefix: null, originReason: null },
    { proxyError: "ip_forbidden" },
    { proxyError: "scope_denied", ipPrefix: null, originReason: "untrusted_provenance" },
    { queryParamNames: { names: ["page"], repeats: [], truncated: false } },
    { queryParamNames: { names: ["page"], repeats: [["page", 2]], truncated: true } },
  ];

  const union = new Set<string>();
  for (const overrides of combinations) {
    const entry = captureOne(overrides);
    for (const key of Object.keys(entry)) union.add(key);
    for (const key of required) {
      assertEquals(key in entry, true, `${key} manquant pour ${JSON.stringify(overrides)}`);
    }
  }

  for (const key of union) {
    assertEquals(possible.has(key), true, `champ inattendu dans l'entree network : ${key}`);
  }
  // Les douze champs doivent etre atteignables : un champ jamais produit signalerait un
  // critere qui decrit un schema que le code n'emet pas.
  assertEquals(union.size, possible.size);
});

// AC-61.15 n'est pas implementable ici, et c'est un manque a connaitre plutot qu'un oubli.
// Le critere fixe un choix du designer : une entree sans cause laisse la banniere en niveau
// info et non caution, parce que le decompte des entrees sans origine ne peut plus egaler le
// total. Le comportement sous-alerte, et c'est assume : exclure ces entrees du total ferait
// mentir le titre de la variante « toutes les entrees ».
//
// La decision vit dans syncOriginBanner de src/ui/logs-client.ts, qui compte et decide en
// interrogeant le DOM. tsconfig.json type-checke les tests sous la config serveur, donc ce
// qui doit etre teste ne peut pas toucher au DOM : le projet a deja le precedent de
// l'extraction, build-scopes.ts et restore-filters.ts portant la logique pure pour cette
// raison exacte. Tant que la decision n'est pas extraite, AC-61.15 est une recette manuelle,
// et une recette ne protege pas contre la correction bien intentionnee qu'il doit empecher.
//
// Ce que ce fichier verrouille en attendant est la cause racine, pas la consequence :
// AC-61.13 etablit qu'une entree sans pair lisible n'emet aucune cause, ce qui est
// precisement ce qui rend la variante « toutes les entrees » inatteignable.
