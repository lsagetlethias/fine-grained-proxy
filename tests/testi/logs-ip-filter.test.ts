import { test } from "node:test";

import { assertEquals, assertExists, assertNotEquals } from "../_assert.ts";
import { app } from "../../src/main.ts";
import { logsRoutes } from "../../src/routes/logs.tsx";
import { type BlobConfig, encryptBlob } from "../../src/crypto/blob.ts";
import { _resetStoreForTests, subscribe } from "../../src/logs/store.ts";
import { computeBlobId } from "../../src/logs/blob-id.ts";

// Serie AC-66 : extension du controle a /logs/stream et dispense allowAnyOrigin. La route
// n'est pas documentee dans l'OpenAPI, comme la route proxy : ses codes d'erreur se verifient
// donc sur le corps reellement servi, jamais sur un schema declare.

type RegistryDefinition = { route?: { path?: string } };

const SALT = "test-logs-ip-salt";
const CLIENT_KEY = "client-key-test-padding-0123";
const ALLOWED = "203.0.113.7";
const REFUSED = "198.51.100.9";

function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

async function makeBlob(overrides: Partial<BlobConfig> = {}): Promise<string> {
  const config: BlobConfig = {
    v: 6,
    token: "tk-test",
    target: "https://api.mock.local",
    auth: "bearer",
    scopes: ["GET:/v1/apps/*"],
    ttl: 3600,
    createdAt: nowUnix(),
    logs: { enabled: true, detailed: false },
    ipFilters: ["203.0.113.0/24"],
    ...overrides,
  };
  return await encryptBlob(config, CLIENT_KEY, SALT);
}

function setEnv(): void {
  process.env.FGP_SALT = SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  process.env.FGP_LOGS_ENABLED = "1";
  // app.request n'ouvre pas de socket : une origine ne s'etablit qu'en declarant un saut.
  process.env.FGP_TRUSTED_PROXY_HOPS = "1";
}

// body.cancel() ne propage aucun abandon a la requete : sans signal, chaque flux garde son
// abonnement et son intervalle jusqu'au ping suivant, 15 s plus tard.
const openControllers: AbortController[] = [];

function clearEnv(): void {
  for (const controller of openControllers.splice(0)) controller.abort();
  delete process.env.FGP_SALT;
  delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
  delete process.env.FGP_LOGS_ENABLED;
  delete process.env.FGP_TRUSTED_PROXY_HOPS;
}

function streamHeaders(blob: string, from: string): Record<string, string> {
  return { "X-FGP-Blob": blob, "X-FGP-Key": CLIENT_KEY, "X-Forwarded-For": from };
}

async function openStreamWith(headers: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  openControllers.push(controller);
  return await app.request("/logs/stream", { headers, signal: controller.signal });
}

async function openStream(blob: string, from: string): Promise<Response> {
  return await openStreamWith(streamHeaders(blob, from));
}

// Un flux ouvert ne se termine jamais : on verifie l'en-tete puis on abandonne la lecture.
async function assertStreamOpen(res: Response): Promise<void> {
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Content-Type"), "text/event-stream");
  assertExists(res.body);
  try {
    await res.body.cancel();
  } catch {
    // ignore
  }
}

test("AC-66.1: le stream refuse une origine hors liste", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const res = await openStream(await makeBlob(), REFUSED);
    assertEquals(res.status, 403);
    assertEquals(res.headers.get("X-FGP-Source"), "proxy");
    const body = await res.json();
    assertEquals(body.error, "ip_forbidden");
    assertEquals(body.message, `Request from ${REFUSED} is not allowed`);
  } finally {
    clearEnv();
  }
});

test("AC-66.2: le stream accepte une origine dans la liste", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    await assertStreamOpen(await openStream(await makeBlob(), ALLOWED));
  } finally {
    clearEnv();
  }
});

test("AC-66.3: la dispense ouvre le stream a une origine hors liste", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const blob = await makeBlob({
      logs: { enabled: true, detailed: false, allowAnyOrigin: true },
    });
    await assertStreamOpen(await openStream(blob, REFUSED));
  } finally {
    clearEnv();
  }
});

test("AC-66.4: la dispense ne s'etend jamais a la route proxy", async () => {
  setEnv();
  _resetStoreForTests();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response("{}", { status: 200 }))) as typeof fetch;
  try {
    // La dispense porte sur la consultation des journaux, pas sur l'acces a l'API cible :
    // l'etendre au proxy annulerait la feature par un champ de l'objet logs.
    const blob = await makeBlob({
      logs: { enabled: true, detailed: false, allowAnyOrigin: true },
    });
    const res = await app.request(`/${blob}/v1/apps`, {
      headers: { "X-FGP-Key": CLIENT_KEY, "X-Forwarded-For": REFUSED },
    });
    assertEquals(res.status, 403);
    assertEquals((await res.json()).error, "ip_forbidden");
  } finally {
    globalThis.fetch = originalFetch;
    clearEnv();
  }
});

test("AC-66.5: la dispense a false se comporte comme son absence", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    for (const allowAnyOrigin of [false, undefined]) {
      const blob = await makeBlob({
        logs: { enabled: true, detailed: false, allowAnyOrigin },
      });
      const res = await openStream(blob, REFUSED);
      assertEquals(res.status, 403, String(allowAnyOrigin));
      assertEquals((await res.json()).error, "ip_forbidden", String(allowAnyOrigin));
    }
  } finally {
    clearEnv();
  }
});

test("AC-66.6: la dispense sans liste n'a aucun effet observable", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const blob = await makeBlob({
      v: 5,
      ipFilters: undefined,
      logs: { enabled: true, detailed: false, allowAnyOrigin: true },
    });
    await assertStreamOpen(await openStream(blob, REFUSED));
  } finally {
    clearEnv();
  }
});

test("AC-66.7: un blob anterieur sans liste n'est pas affecte", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    // Regression : le durcissement de la resolution ne doit pas fermer un flux qui
    // fonctionnait avant le lot, sous aucune configuration de sauts.
    for (const hops of ["0", "1", "3"]) {
      process.env.FGP_TRUSTED_PROXY_HOPS = hops;
      const blob = await makeBlob({ v: 3, ipFilters: undefined });
      const res = await openStream(blob, REFUSED);
      await assertStreamOpen(res);
    }
  } finally {
    clearEnv();
  }
});

test("AC-66.9: le controle est apres logs_not_enabled", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const blob = await makeBlob({ logs: { enabled: false, detailed: false } });
    const res = await openStream(blob, REFUSED);
    assertEquals(res.status, 403);
    // L'information divulguee se limite a « ce blob n'a pas active les journaux », qui ne
    // dit rien de la liste ni de son contenu.
    assertEquals((await res.json()).error, "logs_not_enabled");
  } finally {
    clearEnv();
  }
});

test("AC-66.9: le controle est avant logs_stream_conflict", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const blob = await makeBlob();
    const blobId = await computeBlobId(blob);
    const unsub = subscribe(blobId, () => {});
    try {
      // La clause qui compte : un seul flux est autorise par blob, donc un refus place
      // apres laisserait un appelant hors liste occuper l'emplacement unique et priver
      // l'operateur legitime de ses journaux.
      const res = await openStream(blob, REFUSED);
      assertEquals(res.status, 403);
      assertEquals((await res.json()).error, "ip_forbidden");
    } finally {
      unsub();
    }
  } finally {
    clearEnv();
  }
});

test("AC-66.10: le controle est apres le dechiffrement et le TTL", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    // Une mauvaise cle reste un 401 : le filtre ne peut pas s'appliquer avant de connaitre
    // la liste, qui vit dans le blob.
    const blob = await makeBlob();
    const wrongKey = await app.request("/logs/stream", {
      headers: {
        "X-FGP-Blob": blob,
        "X-FGP-Key": "another-key-padding-01234567",
        "X-Forwarded-For": ALLOWED,
      },
    });
    assertEquals(wrongKey.status, 401);
    assertEquals((await wrongKey.json()).error, "invalid_credentials");

    const expired = await makeBlob({ ttl: 1, createdAt: nowUnix() - 3600 });
    const res = await openStream(expired, REFUSED);
    assertEquals(res.status, 410);
    assertEquals((await res.json()).error, "token_expired");
  } finally {
    clearEnv();
  }
});

test("AC-66.12: le stream refuse une origine non etablie", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    const res = await openStream(await makeBlob(), ALLOWED);
    assertEquals(res.status, 403);
    const body = await res.json();
    assertEquals(body.error, "ip_forbidden");
    assertEquals(body.message, "Request source address could not be established");
  } finally {
    clearEnv();
  }
});

test("AC-66.14: la dispense saute la resolution, origine non etablie comprise", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    // Refuser une consultation declaree ouverte a toute origine au motif qu'on ignore de
    // quelle origine elle vient n'aurait aucun sens : c'est le seul endroit du lot ou une
    // origine non etablie ne refuse pas.
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    const blob = await makeBlob({
      logs: { enabled: true, detailed: false, allowAnyOrigin: true },
    });
    await assertStreamOpen(await openStream(blob, ALLOWED));
  } finally {
    clearEnv();
  }
});

test("AC-66.13: /api/decode n'est pas soumis au controle d'origine", async () => {
  setEnv();
  try {
    // Volontaire : la liste n'est pas un secret, et la clause D7 ne pretend plus l'inverse.
    // Le porteur de la cle peut la lire, et c'est ce qui permet a l'auteur du blob de
    // verifier ce qu'il a genere depuis une machine qui n'est pas dans la liste.
    const blob = await makeBlob();
    const res = await app.request("/api/decode", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": REFUSED },
      body: JSON.stringify({ blob, key: CLIENT_KEY }),
    });
    assertEquals(res.status, 200);
    const body = await res.json();
    assertEquals(body.ipFilters, ["203.0.113.0/24"]);
  } finally {
    clearEnv();
  }
});

test("AC-66.8: aucune route /logs n'est documentee, ni publiee ni declaree a vide", async () => {
  // Le defaut d'origine : streamRoute etait defini par createRoute et enregistre par
  // logsRoutes.openAPIRegistry.registerPath, quand /api/openapi.json est servi par
  // uiRoutes.doc(), qui ne publie que le registre de uiRoutes. La declaration n'etait donc
  // lue par personne.
  //
  // Tranche en retirant la declaration et non en la publiant : la section 14 de
  // docs/specs.md pose en non-goal v1 l'absence d'API JSON publique pour les logs, et sa
  // table des codes d'erreur tient le role que ce createRoute pretendait tenir. Publier
  // aurait de plus revele la feature sur une instance qui l'a coupee, /logs/health repondant
  // 200 meme sous kill switch off.
  //
  // Ce que ce critere garde donc : la spec ne documente aucune route /logs, et rien ne reste
  // declare dans logs.tsx en attente d'une publication. healthRoute fait exception et doit
  // rester : il passe par logsRoutes.openapi(), qui type la reponse de son handler, la ou
  // registerPath n'avait aucun effet.
  //
  // ip_forbidden n'est pas verifie ici : sans schema, il se verifie sur le corps servi, ce
  // que fait AC-66.1.
  setEnv();
  try {
    const res = await app.request("/api/openapi.json");
    const spec = (await res.json()) as { paths?: Record<string, unknown> };
    const paths = Object.keys(spec.paths ?? {});

    assertNotEquals(paths.length, 0, "spec vide, le critere ne verifie rien");
    assertEquals(
      paths.filter((path) => path.startsWith("/logs")),
      [],
      "une route /logs est entree dans le contrat public",
    );

    const declared = (logsRoutes.openAPIRegistry.definitions as RegistryDefinition[])
      .map((definition) => definition.route?.path)
      .filter((path): path is string => path !== undefined);

    assertEquals(
      declared.filter((path) => path !== "/logs/health"),
      [],
      `declaration OpenAPI sans consommateur dans logs.tsx : ${declared.join(", ")}`,
    );
    assertEquals(
      declared.includes("/logs/health"),
      true,
      "healthRoute a disparu, son handler n'est plus type par HealthResponseSchema",
    );
  } finally {
    clearEnv();
  }
});

// AC-66.17 a AC-66.21 : le champ originReason du corps du 403. Le message de refus est le
// meme dans les quatre cas d'origine non etablie, et les corrections sont opposees : c'est
// ce champ, et lui seul, qui permet a la page /logs de prescrire la bonne.
async function denialBody(
  headers: Record<string, string>,
): Promise<{ error: string; message: string; originReason?: string; keys: string[] }> {
  const res = await openStreamWith(headers);
  assertEquals(res.status, 403);
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");
  const body = await res.json();
  assertEquals(body.error, "ip_forbidden");
  return { ...body, keys: Object.keys(body).sort() };
}

function baseHeaders(blob: string): Record<string, string> {
  return { "X-FGP-Blob": blob, "X-FGP-Key": CLIENT_KEY };
}

test("AC-66.17: une origine etablie hors liste ne porte pas originReason", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const body = await denialBody({ ...baseHeaders(await makeBlob()), "X-Forwarded-For": REFUSED });
    assertEquals(body.message, `Request from ${REFUSED} is not allowed`);
    // Exactement {error, message} : le champ est un diagnostic de resolution, pas de refus.
    // Pose ici, il ferait prescrire un reglage d'en-tete la ou la liste du blob est la seule
    // correction possible.
    assertEquals(body.keys, ["error", "message"]);
    assertEquals(body.originReason, undefined);
  } finally {
    clearEnv();
  }
});

test("AC-66.18: zero saut et en-tete de provenance donnent untrusted_provenance", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    const blob = await makeBlob();
    for (const header of ["X-Forwarded-For", "X-Real-IP"]) {
      const body = await denialBody({ ...baseHeaders(blob), [header]: ALLOWED });
      assertEquals(body.message, "Request source address could not be established", header);
      assertEquals(body.originReason, "untrusted_provenance", header);
    }
  } finally {
    clearEnv();
  }
});

test("AC-66.19: des sauts declares sans en-tete assez long donnent forwarded_insufficient", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const blob = await makeBlob();

    process.env.FGP_TRUSTED_PROXY_HOPS = "1";
    const absent = await denialBody(baseHeaders(blob));
    assertEquals(absent.originReason, "forwarded_insufficient");

    // Trois sauts declares pour deux entrees : aucune des deux n'a ete ecrite par une
    // infrastructure de confiance, donc aucune n'est retenue.
    process.env.FGP_TRUSTED_PROXY_HOPS = "3";
    const tooShort = await denialBody({
      ...baseHeaders(blob),
      "X-Forwarded-For": `${REFUSED}, ${ALLOWED}`,
    });
    assertEquals(tooShort.originReason, "forwarded_insufficient");
  } finally {
    clearEnv();
  }
});

test("AC-66.20: une valeur retenue illisible donne invalid_address", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    const blob = await makeBlob();
    // L'en-tete est present et assez long : la distinction avec forwarded_insufficient
    // porte sur ce que l'infrastructure y a ecrit, pas sur le reglage des sauts.
    for (const value of ["not-an-ip", `${ALLOWED}:notaport`]) {
      const body = await denialBody({ ...baseHeaders(blob), "X-Forwarded-For": value });
      assertEquals(body.originReason, "invalid_address", value);
    }
  } finally {
    clearEnv();
  }
});

test("AC-66.21: aucune provenance et aucun pair lisible donnent no_peer", async () => {
  setEnv();
  _resetStoreForTests();
  try {
    // Etat atteignable uniquement sans socket : app.request n'en ouvre pas, donc
    // getConnInfo leve et l'adresse du pair est vide. Derriere un serveur Node reel le pair
    // existe toujours, et ce cas ne decrit donc aucun deploiement.
    process.env.FGP_TRUSTED_PROXY_HOPS = "0";
    const body = await denialBody(baseHeaders(await makeBlob()));
    assertEquals(body.message, "Request source address could not be established");
    assertEquals(body.originReason, "no_peer");
  } finally {
    clearEnv();
  }
});
