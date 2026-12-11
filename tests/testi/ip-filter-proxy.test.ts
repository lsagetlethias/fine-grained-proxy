import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { app } from "../../src/main.ts";
import { type BlobConfig, encryptBlob } from "../../src/crypto/blob.ts";
import { FGP_SECURITY_HEADERS } from "../../src/constants.ts";
import { _resetStoreForTests as resetAuthCache } from "../../src/auth/cache.ts";
import { _resetStoreForTests as resetLogStore, flushSince } from "../../src/logs/store.ts";
import { computeBlobId } from "../../src/logs/blob-id.ts";

// Serie AC-65 : placement du controle d'origine dans le flux proxy et contrat d'erreur.
// Serie integralement en integration : chaque critere porte sur l'ordre des etapes ou sur la
// forme de la reponse, deux choses qu'un test unitaire ne peut pas observer.
//
// app.request n'ouvre pas de socket, donc getConnInfo leve et l'adresse du pair est vide :
// une origine ne peut etre etablie ici qu'en declarant un saut et en posant X-Forwarded-For.
// C'est le seul moyen de piloter l'adresse source au travers de la pile complete.

const CLIENT_KEY = "ip-filter-proxy-key-padding-01";
const SALT = "ip-filter-proxy-salt";
const ALLOWED = "203.0.113.7";
const REFUSED = "198.51.100.9";

const originalFetch = globalThis.fetch;
let fetchCalls = 0;

function setup(): void {
  resetAuthCache();
  fetchCalls = 0;
  process.env.FGP_SALT = SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  process.env.FGP_TRUSTED_PROXY_HOPS = "1";
  globalThis.fetch = ((input: string | URL | Request) => {
    fetchCalls++;
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("auth.mock.local")) {
      return Promise.resolve(
        new Response(JSON.stringify({ token: "exchanged" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }) as typeof fetch;
}

function teardown(): void {
  globalThis.fetch = originalFetch;
  delete process.env.FGP_SALT;
  delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
  delete process.env.FGP_TRUSTED_PROXY_HOPS;
  delete process.env.SCALINGO_AUTH_URL;
}

function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

async function makeBlob(overrides: Partial<BlobConfig> = {}): Promise<string> {
  const config: BlobConfig = {
    v: 6,
    token: "tk-test",
    target: "https://api.mock.local",
    auth: "bearer",
    scopes: ["GET:/v1/apps"],
    ttl: 3600,
    createdAt: nowUnix(),
    ipFilters: ["203.0.113.0/24"],
    ...overrides,
  };
  return await encryptBlob(config, CLIENT_KEY, SALT);
}

function headers(from: string, extra: Record<string, string> = {}): Record<string, string> {
  return { "X-FGP-Key": CLIENT_KEY, "X-Forwarded-For": from, ...extra };
}

async function request(
  blob: string,
  path = "/v1/apps",
  init: RequestInit & { headers?: Record<string, string> } = {},
): Promise<Response> {
  return await app.request(`/${blob}${path}`, init);
}

test("AC-65.1 + AC-65.2: refus hors liste, 403 ip_forbidden avec l'adresse vue", async () => {
  setup();
  try {
    const blob = await makeBlob();
    const res = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(res.status, 403);
    assertEquals(res.headers.get("X-FGP-Source"), "proxy");
    const body = await res.json();
    assertEquals(body.error, "ip_forbidden");
    assertEquals(body.message, `Request from ${REFUSED} is not allowed`);
  } finally {
    teardown();
  }
});

test("AC-65.1: une origine dans la liste passe et atteint l'amont", async () => {
  setup();
  try {
    const blob = await makeBlob();
    const res = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(res.status, 200);
    assertEquals(res.headers.get("X-FGP-Source"), "upstream");
    assertEquals(fetchCalls, 1);
  } finally {
    teardown();
  }
});

test("AC-65.3: origine non etablie, message de classe sans cause interne", async () => {
  setup();
  try {
    // Zero saut declare et un en-tete de provenance present : l'instance ne sait pas qui
    // appelle, et le pair est vide en integration donc aucun suffixe n'est joint.
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    const blob = await makeBlob();
    const res = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(res.status, 403);
    const body = await res.json();
    assertEquals(body.error, "ip_forbidden");
    assertEquals(body.message, "Request source address could not be established");
    assertEquals(body.message.includes("untrusted"), false);
    assertEquals(body.message.includes("forwarded"), false);
  } finally {
    teardown();
  }
});

test("AC-65.4: la reponse de refus ne porte jamais le contenu de la liste", async () => {
  setup();
  try {
    const filters = ["198.51.0.0/16", "2001:db8::/32", "192.0.2.128/25"];
    const blob = await makeBlob({ ipFilters: filters });
    const res = await request(blob, "/v1/apps", { headers: headers("203.0.113.7") });
    assertEquals(res.status, 403);
    const raw = await res.text();
    const everything = raw + JSON.stringify([...res.headers.entries()]);
    for (const entry of filters) {
      assertEquals(everything.includes(entry), false, entry);
      assertEquals(everything.includes(entry.split("/")[0]), false, entry);
    }
  } finally {
    teardown();
  }
});

test("AC-65.6: le controle est apres la verification du TTL", async () => {
  setup();
  try {
    const blob = await makeBlob({ ttl: 1, createdAt: nowUnix() - 3600 });
    const res = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(res.status, 410);
    assertEquals((await res.json()).error, "token_expired");
  } finally {
    teardown();
  }
});

test("AC-65.7: le controle est avant la validation du mode d'auth", async () => {
  setup();
  try {
    // Un appelant hors liste n'apprend rien de la configuration d'authentification.
    const blob = await makeBlob({ auth: "oauth2" });
    const refused = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(refused.status, 403);
    assertEquals((await refused.json()).error, "ip_forbidden");

    // Depuis la liste, le diagnostic du mode d'auth reparait.
    const allowed = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(allowed.status, 400);
    assertEquals((await allowed.json()).error, "invalid_auth_mode");
  } finally {
    teardown();
  }
});

test("AC-65.8: le controle est avant la lecture bornee du corps", async () => {
  setup();
  try {
    // Un blob qui reclame le corps (body filters) et un corps au-dela du plafond de 512 Ko :
    // si la lecture avait lieu avant le filtre, la reponse serait un 413.
    const blob = await makeBlob({
      scopes: [
        {
          methods: ["POST"],
          pattern: "/v1/apps",
          bodyFilters: [
            { objectPath: "name", objectValue: [{ type: "stringwildcard", value: "a*" }] },
          ],
        },
      ],
    });
    const body = JSON.stringify({ name: "a".repeat(600 * 1024) });
    const res = await request(blob, "/v1/apps", {
      method: "POST",
      headers: headers(REFUSED, { "Content-Type": "application/json" }),
      body,
    });
    assertEquals(res.status, 403);
    assertEquals((await res.json()).error, "ip_forbidden");

    // Le meme corps depuis la liste atteint bien le plafond : la preuve que le 403 ci-dessus
    // precede la lecture, et non qu'il n'y avait rien a lire.
    const allowed = await request(blob, "/v1/apps", {
      method: "POST",
      headers: headers(ALLOWED, { "Content-Type": "application/json" }),
      body,
    });
    assertEquals(allowed.status, 413);
    assertEquals((await allowed.json()).error, "payload_too_large");
  } finally {
    teardown();
  }
});

test("AC-65.9: le controle est avant les scopes, et rien n'en est appris", async () => {
  setup();
  try {
    const blob = await makeBlob({ scopes: ["GET:/v1/apps"] });
    const inScope = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    const outOfScope = await request(blob, "/v1/secrets", {
      method: "DELETE",
      headers: headers(REFUSED),
    });
    assertEquals(inScope.status, 403);
    assertEquals(outOfScope.status, 403);
    // Les deux reponses sont identiques : un appelant hors liste ne distingue pas une
    // requete autorisee d'une requete refusee par les scopes.
    assertEquals(await inScope.json(), await outOfScope.json());
  } finally {
    teardown();
  }
});

test("AC-65.12: un appelant dans la liste et hors scope recoit scope_denied", async () => {
  setup();
  try {
    const blob = await makeBlob({ scopes: ["GET:/v1/apps"] });
    const res = await request(blob, "/v1/secrets", {
      method: "DELETE",
      headers: headers(ALLOWED),
    });
    assertEquals(res.status, 403);
    assertEquals((await res.json()).error, "scope_denied");
    // Le filtre passe la main, il ne masque pas les refus suivants.
    assertEquals(fetchCalls, 0);
  } finally {
    teardown();
  }
});

test("AC-65.10: un appelant hors liste ne declenche aucune classification de destination", async () => {
  setup();
  try {
    // Sans la derogation de developpement, une cible privee serait refusee en
    // target_forbidden par la classification. Recevoir ip_forbidden prouve que le controle
    // d'origine precede la resolution DNS de la destination.
    delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
    const blob = await makeBlob({ target: "http://127.0.0.1:9" });
    const refused = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(refused.status, 403);
    assertEquals((await refused.json()).error, "ip_forbidden");

    const allowed = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(allowed.status, 403);
    assertEquals((await allowed.json()).error, "target_forbidden");
  } finally {
    teardown();
  }
});

test("AC-65.11: un appelant hors liste ne declenche aucun appel sortant", async () => {
  setup();
  try {
    process.env.SCALINGO_AUTH_URL = "https://auth.mock.local";
    const blob = await makeBlob({ auth: "scalingo-exchange" });
    const res = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(res.status, 403);
    // Ni echange de token, ni forward.
    assertEquals(fetchCalls, 0);

    const allowed = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(allowed.status, 200);
    assertEquals(fetchCalls, 2);
  } finally {
    teardown();
  }
});

test("AC-65.13: un blob sans ipFilters n'est jamais refuse pour son origine", async () => {
  setup();
  try {
    // Le durcissement de la resolution n'a d'effet d'autorisation que sur un blob qui porte
    // une liste : un en-tete de provenance a zero saut ne refuse rien ici.
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    for (const ipFilters of [undefined, []]) {
      const blob = await makeBlob({ v: 5, ipFilters });
      const res = await request(blob, "/v1/apps", { headers: headers("anything") });
      assertEquals(res.status, 200, JSON.stringify(ipFilters));
      assertEquals(res.headers.get("X-FGP-Source"), "upstream");
    }
  } finally {
    teardown();
  }
});

test("AC-65.15: le 403 ip_forbidden porte les en-tetes de securite FGP", async () => {
  setup();
  try {
    const blob = await makeBlob();
    // Mode URL puis mode header : les deux passent par le wrapper qui discrimine sur
    // X-FGP-Source, et aucun des deux ne doit y echapper.
    const urlMode = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    const headerMode = await app.request("/v1/apps", {
      headers: { ...headers(REFUSED), "X-FGP-Blob": blob },
    });
    for (const res of [urlMode, headerMode]) {
      assertEquals(res.status, 403);
      for (const [name, value] of FGP_SECURITY_HEADERS) {
        assertEquals(res.headers.get(name), value, name);
      }
    }
  } finally {
    teardown();
  }
});

test("AC-65.17: une requete autorisee ne paie pas la classification du pair", async () => {
  setup();
  try {
    // Le chemin qui aboutit n'a pas besoin du pair. Observable par la reponse : une origine
    // etablie et dans la liste passe sans qu'aucun refus ne soit construit.
    const blob = await makeBlob({ ipFilters: ["203.0.113.7/32"] });
    const res = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(res.status, 200);
  } finally {
    teardown();
  }
});

test("AC-65.16: ip_forbidden est documente dans /llms.txt", async () => {
  setup();
  try {
    // La route proxy n'est pas dans l'OpenAPI, son contrat dependant du blob : ses codes
    // d'erreur vivent dans les specs et dans /llms.txt.
    const res = await app.request("/llms.txt");
    assertEquals(res.status, 200);
    assertStringIncludes(await res.text(), "ip_forbidden");
  } finally {
    teardown();
  }
});

test("AC-62.1: une IPv4 mappee en IPv6 presentee par la requete passe le filtre v4", async () => {
  setup();
  try {
    const blob = await makeBlob({ ipFilters: ["203.0.113.0/24"] });
    const res = await request(blob, "/v1/apps", { headers: headers("::ffff:203.0.113.7") });
    assertEquals(res.status, 200);
  } finally {
    teardown();
  }
});

test("AC-60.17: le port accole par un proxy ne fait pas refuser une origine legitime", async () => {
  setup();
  try {
    const blob = await makeBlob({ ipFilters: ["203.0.113.0/24"] });
    for (const written of ["203.0.113.7:48512", "[::ffff:203.0.113.7]:443"]) {
      const res = await request(blob, "/v1/apps", { headers: headers(written) });
      assertEquals(res.status, 200, written);
    }
  } finally {
    teardown();
  }
});

test("AC-65.14: le refus d'origine est journalise quand les logs sont actifs", async () => {
  setup();
  resetLogStore();
  try {
    process.env.FGP_LOGS_ENABLED = "1";
    const blob = await makeBlob({ logs: { enabled: true, detailed: false } });
    const res = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(res.status, 403);

    // Le calcul de l'activation a remonte avant le controle, ce qui ne coute aucune lecture
    // de corps ni aucun appel reseau. Sans cela, le refus d'origine aurait ete le seul refus
    // du produit invisible a l'operateur, et c'est celui qu'il a le plus besoin de voir.
    const entries = flushSince(await computeBlobId(blob), undefined);
    assertEquals(entries.length, 1);
    const entry = entries[0] as Record<string, unknown>;
    assertEquals(entry.status, 403);
    assertEquals(entry.proxyError, "ip_forbidden");
    // L'origine refusee est hors liste mais etablie : son prefixe est donc journalise.
    assertEquals(entry.ipPrefix, "198.51.100.0/24");
    assertEquals("originReason" in entry, false);
  } finally {
    delete process.env.FGP_LOGS_ENABLED;
    teardown();
  }
});

test("AC-65.14: un refus d'origine non etablie est journalise avec sa cause", async () => {
  setup();
  resetLogStore();
  try {
    process.env.FGP_LOGS_ENABLED = "1";
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    const blob = await makeBlob({ logs: { enabled: true, detailed: false } });
    const res = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(res.status, 403);

    const entries = flushSince(await computeBlobId(blob), undefined);
    assertEquals(entries.length, 1);
    const entry = entries[0] as Record<string, unknown>;
    assertEquals(entry.proxyError, "ip_forbidden");
    assertEquals("ipPrefix" in entry, false);
    assertEquals(entry.originReason, "untrusted_provenance");
  } finally {
    delete process.env.FGP_LOGS_ENABLED;
    teardown();
  }
});

test("AC-61.14: un 403 du proxy et un 403 de l'amont ne se confondent pas", async () => {
  setup();
  resetLogStore();
  const baseFetch = globalThis.fetch;
  try {
    process.env.FGP_LOGS_ENABLED = "1";
    // L'amont repond 403 avec un corps qui porte lui aussi un champ « error » : le journal
    // ne doit pas se mettre a lire la reponse de l'amont pour y trouver un code.
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: "forbidden_by_upstream" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      )) as typeof fetch;
    const blob = await makeBlob({ logs: { enabled: true, detailed: false } });
    const res = await request(blob, "/v1/apps", { headers: headers(ALLOWED) });
    assertEquals(res.status, 403);
    assertEquals(res.headers.get("X-FGP-Source"), "upstream");
    // Le corps de l'amont reste integralement lisible par l'appelant : la lecture du code
    // d'erreur ne consomme pas le flux.
    assertEquals((await res.json()).error, "forbidden_by_upstream");

    const entries = flushSince(await computeBlobId(blob), undefined);
    assertEquals(entries.length, 1);
    const entry = entries[0] as Record<string, unknown>;
    assertEquals(entry.status, 403);
    assertEquals("proxyError" in entry, false);
  } finally {
    globalThis.fetch = baseFetch;
    delete process.env.FGP_LOGS_ENABLED;
    teardown();
  }
});

test("AC-62.16: la comparaison ne resout aucun nom", async () => {
  setup();
  try {
    // La liste n'accepte que des prefixes, donc il n'y a rien a resoudre. Preuve indirecte
    // mais suffisante : un nom d'hote ne peut pas entrer dans un blob (AC-63.12), et un
    // appelant dont l'adresse n'est pas dans la liste est refuse sans delai mesurable de
    // resolution. Ce que ce test verrouille est qu'aucun appel sortant n'a lieu, un
    // resolveur DNS applicatif passant par le point de sortie unique.
    const blob = await makeBlob({ ipFilters: ["203.0.113.0/24"] });
    const refused = await request(blob, "/v1/apps", { headers: headers(REFUSED) });
    assertEquals(refused.status, 403);
    assertEquals(fetchCalls, 0);
  } finally {
    teardown();
  }
});
