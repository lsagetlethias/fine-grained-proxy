import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";

import { assertEquals } from "../_assert.ts";
import { networkFailure } from "../_net.ts";
import { _resetStoreForTests } from "../../src/auth/cache.ts";
import { type BlobConfig, encryptBlob } from "../../src/crypto/blob.ts";
import { computeBlobId } from "../../src/logs/blob-id.ts";
import {
  _getDetailedBufferForTests,
  _getNetworkBufferForTests,
  _resetStoreForTests as _resetLogsForTests,
} from "../../src/logs/store.ts";
import { app } from "../../src/main.ts";

const KEY = "terraform-test-key-padding-24";
const SALT = "terraform-test-salt";
const TARGET = "https://api.osc-fr1.scalingo.com";
const AUTH = "https://auth.scalingo.com";
const APP_ID = "6123456789abcdef01234567";
const FOREIGN_ID = "7123456789abcdef01234567";

const originalFetch = globalThis.fetch;
const ENV = [
  "FGP_SALT",
  "FGP_EGRESS_ALLOW_PRIVATE",
  "FGP_LOGS_ENABLED",
  "FGP_PUBLIC_URL",
  "SCALINGO_API_URL",
  "SCALINGO_AUTH_URL",
];

interface Call {
  method: string;
  url: string;
  headers: Headers;
}

let calls: Call[] = [];
let names: Map<string, string>;
let lookupStatus = 200;
let location: string | null = null;
let bearer = "vrai-bearer";
let rejectedBearer: string | null = null;

beforeEach(() => {
  _resetStoreForTests();
  for (const name of ENV) delete process.env[name];
  process.env.FGP_SALT = SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  calls = [];
  lookupStatus = 200;
  location = null;
  bearer = "vrai-bearer";
  rejectedBearer = null;
  names = new Map([
    [APP_ID, "mon-app"],
    [FOREIGN_ID, "autre-app"],
  ]);
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, headers: new Headers(init?.headers) });

    if (url === `${AUTH}/v1/tokens/exchange`) {
      return Promise.resolve(Response.json({ token: bearer }));
    }
    if (
      rejectedBearer &&
      calls.at(-1)?.headers.get("Authorization") === `Bearer ${rejectedBearer}`
    ) {
      return Promise.resolve(new Response("", { status: 401 }));
    }
    const lookup = /\/v1\/apps\/([^/?]+)$/.exec(url);
    if (lookup && method === "GET") {
      if (lookupStatus !== 200) return Promise.resolve(new Response("", { status: lookupStatus }));
      const id = lookup[1];
      const name = names.get(id) ?? ([...names.values()].includes(id) ? id : undefined);
      return Promise.resolve(
        name ? Response.json({ app: { name } }) : new Response("{}", { status: 404 }),
      );
    }
    return Promise.resolve(
      Response.json({ ok: true }, { status: 202, headers: location ? { Location: location } : {} }),
    );
  }) as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of ENV) delete process.env[name];
});

function makeBlob(overrides: Partial<BlobConfig> = {}): Promise<string> {
  return encryptBlob(
    {
      v: 3,
      token: "tk-us-reel",
      target: TARGET,
      auth: "terraform-scalingo",
      scopes: ["*:/v1/apps/mon-app", "*:/v1/apps/mon-app/*", "GET:/v1/regions", "GET:/v1/users/*"],
      ttl: 0,
      createdAt: Math.floor(Date.now() / 1000),
      ...overrides,
    },
    KEY,
    SALT,
  );
}

function basic(key: string): string {
  return `Basic ${Buffer.from(`:${key}`).toString("base64")}`;
}

async function exchange(blob: string, key = KEY): Promise<Response> {
  return await app.request(`/${blob}/v1/tokens/exchange`, {
    method: "POST",
    headers: { Authorization: basic(key) },
  });
}

async function jwtFor(blob: string): Promise<string> {
  return ((await (await exchange(blob)).json()) as { token: string }).token;
}

async function send(blob: string, path: string, method = "GET"): Promise<Response> {
  const jwt = await jwtFor(blob);
  return await app.request(`/${blob}${path}`, {
    method,
    headers: { Authorization: `Bearer ${jwt}` },
  });
}

async function errorOf(res: Response): Promise<string> {
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");
  return ((await res.json()) as { error: string }).error;
}

const forwarded = () => calls.filter((c) => !c.url.endsWith("/tokens/exchange"));

test("terraform: l'echange est repondu par FGP sans aucun appel amont", async () => {
  const res = await exchange(await makeBlob());

  assertEquals(res.status, 200);
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");
  assertEquals(res.headers.get("Cache-Control"), "no-store");
  assertEquals(calls.length, 0);

  const { token } = (await res.json()) as { token: string };
  const parts = token.split(".");
  assertEquals(parts.length, 3);
  for (const part of parts) assert(/^[A-Za-z0-9_-]+$/.test(part), "segment hors base64url");
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  assert(Math.abs(claims.exp - (Date.now() / 1000 + 3600)) < 5);
});

test("terraform: l'exp du JWT ne depasse pas l'expiration du blob", async () => {
  const createdAt = Math.floor(Date.now() / 1000);
  const jwt = await jwtFor(await makeBlob({ ttl: 600, createdAt }));
  const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
  assertEquals(claims.exp, createdAt + 600);
});

test("terraform: l'echange refuse mauvaise cle, blob expire et IP non autorisee", async () => {
  const wrong = await exchange(await makeBlob(), "une-autre-cle-de-24-caracteres");
  assertEquals([wrong.status, await errorOf(wrong)], [401, "invalid_credentials"]);

  const expired = await exchange(await makeBlob({ ttl: 1, createdAt: 1 }));
  assertEquals([expired.status, await errorOf(expired)], [410, "token_expired"]);

  const filtered = await exchange(await makeBlob({ v: 6, ipFilters: ["203.0.113.0/24"] }));
  assertEquals([filtered.status, await errorOf(filtered)], [403, "ip_forbidden"]);
});

test("terraform: une app appelee par ID passe sur le scope de son nom", async () => {
  const res = await send(await makeBlob(), `/v1/apps/${APP_ID}/variables`);

  assertEquals(res.headers.get("X-FGP-Source"), "upstream");
  assertEquals(
    forwarded().map((c) => c.url),
    [`${TARGET}/v1/apps/${APP_ID}`, `${TARGET}/v1/apps/${APP_ID}/variables`],
  );
  for (const call of forwarded()) {
    assertEquals(call.headers.get("Authorization"), "Bearer vrai-bearer");
  }
});

test("terraform: app hors scope, inconnue ou interdite, meme refus et rien n'est relaye", async () => {
  const blob = await makeBlob();
  const bodies: string[] = [];
  for (const id of [FOREIGN_ID, "inconnue"]) {
    const res = await send(blob, `/v1/apps/${id}`, "DELETE");
    assertEquals(res.status, 403);
    bodies.push(await res.text());
  }
  lookupStatus = 403;
  const forbidden = await send(blob, "/v1/apps/interdite", "DELETE");
  assertEquals(forbidden.status, 403);
  bodies.push(await forbidden.text());

  assertEquals(new Set(bodies).size, 1);
  assertEquals(
    calls.some((c) => c.method === "DELETE"),
    false,
  );
});

test("terraform: une resolution en panne sort en 502 app_resolution_failed", async () => {
  lookupStatus = 500;
  const res = await send(await makeBlob(), `/v1/apps/${APP_ID}`);
  assertEquals([res.status, await errorOf(res)], [502, "app_resolution_failed"]);

  const stub = globalThis.fetch;
  globalThis.fetch = ((input: string, init?: RequestInit) =>
    String(input).includes("/v1/apps/")
      ? Promise.reject(networkFailure())
      : stub(input, init)) as typeof globalThis.fetch;
  const down = await send(await makeBlob(), `/v1/apps/${APP_ID}`);
  assertEquals([down.status, await errorOf(down)], [502, "app_resolution_failed"]);
});

test("terraform: le nom est mis en cache puis oublie apres un renommage", async () => {
  const blob = await makeBlob();
  const lookups = () => calls.filter((c) => c.url === `${TARGET}/v1/apps/${APP_ID}`).length;

  await send(blob, `/v1/apps/${APP_ID}/variables`);
  await send(blob, `/v1/apps/${APP_ID}/variables`);
  assertEquals(lookups(), 1);

  await send(blob, "/v1/apps/mon-app/rename", "POST");
  names.set(APP_ID, "renommee");
  const res = await send(blob, `/v1/apps/${APP_ID}/variables`);
  assertEquals([res.status, await errorOf(res)], [403, "scope_denied"]);
  assertEquals(lookups(), 2);
});

test("terraform: le chemin choisit entre l'API d'auth et la cible", async () => {
  const blob = await makeBlob({ scopes: ["GET:*"] });
  for (const segment of [
    "regions",
    "scm_integrations",
    "keys",
    "users",
    "tokens",
    "organizations",
  ]) {
    await send(blob, `/v1/${segment}`);
    assertEquals(calls.at(-1)?.url, `${AUTH}/v1/${segment}`);
  }
  await send(blob, "/v1/projects");
  assertEquals(calls.at(-1)?.url, `${TARGET}/v1/projects`);
});

test("terraform: aucune variante de l'echange n'atteint l'amont", async () => {
  const blob = await makeBlob({ scopes: ["*:*"] });
  const jwt = await jwtFor(blob);
  for (const path of [
    "/v1/tokens/exchange/",
    "/v1//tokens/exchange",
    "/v1/tokens/%65xchange",
    "/v1/TOKENS/exchange",
    "/v1/tokens/exchange/x",
  ]) {
    const res = await app.request(`/${blob}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assertEquals([path, res.status], [path, 403]);
  }
  assertEquals(calls.length, 0);
});

test("terraform: un echappement invalide ne masque pas le reste du chemin", async () => {
  const blob = await makeBlob({ scopes: ["*:*"] });
  for (const path of [
    "/v1/tokens/%65xchange%FF",
    "/v1/%FF/..%2Ftokens/exchange",
    "/v1/apps/mon-app/%FF/..%2F..%2Fautre-app",
    "/v1/regions/%",
  ]) {
    const res = await send(blob, path, "POST");
    assertEquals([path, res.status, await errorOf(res)], [path, 403, "scope_denied"]);
  }
  assertEquals(calls.length, 0);
});

test("terraform: Authorization ne porte la cle que pour ce mode", async () => {
  const jwt = await jwtFor(await makeBlob());
  const other = await makeBlob({ auth: "scalingo-exchange", scopes: ["*:*"] });
  const res = await app.request(`/${other}/v1/regions`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  assertEquals([res.status, await errorOf(res)], [401, "missing_key"]);

  const viaBasic = await exchange(other);
  assertEquals([viaBasic.status, await errorOf(viaBasic)], [401, "missing_key"]);
  assertEquals(calls.length, 0);
});

test("terraform: X-FGP-Key reste accepte et la cle ne part jamais en amont", async () => {
  const blob = await makeBlob();
  const res = await app.request(`/${blob}/v1/regions`, { headers: { "X-FGP-Key": KEY } });
  assertEquals(res.headers.get("X-FGP-Source"), "upstream");
  await send(blob, "/v1/regions");

  const keyClaim = Buffer.from(KEY).toString("base64").slice(0, 12);
  for (const call of calls) {
    const dump = JSON.stringify([...call.headers]) + call.url;
    assertEquals(dump.includes(KEY) || dump.includes(keyClaim) || dump.includes("eyJ"), false);
  }
});

test("terraform: une cible hors Scalingo est refusee au proxy et a la generation", async () => {
  const refusedTargets = ["https://example.com", TARGET.replace("https:", "http:")];
  for (const target of refusedTargets) {
    const res = await send(await makeBlob({ target }), "/v1/projects");
    assertEquals([res.status, await errorOf(res)], [403, "target_forbidden"]);
  }
  assertEquals(calls.length, 0);

  const generate = (target: string) =>
    app.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: "tk-us-reel",
        target,
        auth: "terraform-scalingo",
        scopes: ["GET:*"],
        ttl: 3600,
      }),
    });
  for (const target of refusedTargets) {
    const refused = await generate(target);
    assertEquals(refused.status, 400);
    assertEquals(((await refused.json()) as { error: string }).error, "invalid_target");
  }
  assertEquals((await generate(TARGET)).status, 200);
});

test("terraform: Location est ramenee sur FGP ou retiree", async () => {
  const blob = await makeBlob();
  const operation = `/v1/apps/${APP_ID}/operations/op1`;
  const restart = () => send(blob, `/v1/apps/${APP_ID}/restart`, "POST");

  location = `${TARGET}${operation}`;
  assertEquals((await restart()).headers.get("Location"), null);

  process.env.FGP_PUBLIC_URL = "https://fgp.example.org/";
  assertEquals(
    (await restart()).headers.get("Location"),
    `https://fgp.example.org/${blob}${operation}`,
  );

  location = "https://ailleurs.example.com/x";
  assertEquals((await restart()).headers.get("Location"), null);
});

test("terraform: /api/test-proxy rend le meme verdict que le proxy", async () => {
  const verdict = async (method: string, path: string) => {
    const res = await app.request("/api/test-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: "tk-us-reel",
        target: TARGET,
        auth: "terraform-scalingo",
        scopes: ["GET:/v1/apps/mon-app", "GET:/v1/regions"],
        method,
        path,
      }),
    });
    assertEquals(res.status, 200);
    return (await res.json()) as { allowed: boolean; reason?: string };
  };

  assertEquals((await verdict("GET", `/v1/apps/${APP_ID}`)).allowed, true);
  assertEquals((await verdict("GET", `/v1/apps/${FOREIGN_ID}`)).reason, "scope_denied");
  assertEquals((await verdict("GET", "/v1/regions")).allowed, true);
  assertEquals(calls.at(-1)?.url, `${AUTH}/v1/regions`);
  assertEquals((await verdict("POST", "/v1/tokens/exchange")).reason, "answered_by_proxy");
  lookupStatus = 500;
  _resetStoreForTests();
  assertEquals((await verdict("GET", `/v1/apps/${APP_ID}`)).reason, "app_resolution_failed");
});

test("terraform: une target avec un chemin de base est refusee partout", async () => {
  for (const target of [`${AUTH}/v1`, `${TARGET}/v1`]) {
    const blob = await makeBlob({ target, scopes: ["*:*"] });
    for (const [path, method] of [
      ["/tokens/exchange", "POST"],
      [`/apps/${FOREIGN_ID}`, "GET"],
    ]) {
      const res = await send(blob, path, method);
      assertEquals([res.status, await errorOf(res)], [403, "target_forbidden"]);
    }

    const generated = await app.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: "tk-us-reel",
        target,
        auth: "terraform-scalingo",
        scopes: ["*:*"],
        ttl: 3600,
      }),
    });
    assertEquals(generated.status, 400);
    assertEquals(((await generated.json()) as { error: string }).error, "invalid_target");
  }
  assertEquals(calls.length, 0);
});

test("terraform: SCALINGO_API_URL avec un slash final designe la meme target", async () => {
  process.env.SCALINGO_API_URL = "https://scalingo.example.org/";
  for (const target of ["https://scalingo.example.org", "https://scalingo.example.org/"]) {
    const res = await send(await makeBlob({ target }), "/v1/apps/mon-app/variables");
    assertEquals(res.headers.get("X-FGP-Source"), "upstream");
  }
});

test("terraform: Location reste valide et ne part jamais en clair", async () => {
  const blob = await makeBlob();
  location = `${TARGET}/v1/apps/mon-app/operations/1?x=1`;
  const cases: [string, string | null][] = [
    ["http://fgp.example.org", null],
    ["http://localhost.example.org", null],
    ["http://127.0.0.1:8000", "http://127.0.0.1:8000"],
    ["http://localhost:8000/", "http://localhost:8000"],
    ["https://fgp.example.org/?a=1#b", "https://fgp.example.org"],
    ["https://example.org/fgp/", "https://example.org/fgp"],
  ];
  for (const [publicUrl, base] of cases) {
    process.env.FGP_PUBLIC_URL = publicUrl;
    const res = await send(blob, "/v1/apps/mon-app/scale", "POST");
    assertEquals(
      res.headers.get("Location"),
      base && `${base}/${blob}/v1/apps/mon-app/operations/1?x=1`,
      publicUrl,
    );
  }
});

function holdFirstLookup(): { started: Promise<void>; release: () => void } {
  const inner = globalThis.fetch;
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let held = false;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const response = await inner(input, init);
    if (!held && String(input).endsWith(`/v1/apps/${APP_ID}`)) {
      held = true;
      started.resolve();
      await gate.promise;
    }
    return response;
  }) as typeof globalThis.fetch;
  return { started: started.promise, release: () => gate.resolve() };
}

test("terraform: un hote Scalingo en http est refuse meme declare par l'operateur", async () => {
  const target = TARGET.replace("https:", "http:");
  for (const variant of [target, `${target}.`]) {
    process.env.SCALINGO_API_URL = variant;
    const blob = await makeBlob({ target: variant });
    const refused = await send(blob, "/v1/apps/mon-app/variables");
    assertEquals([refused.status, await errorOf(refused)], [403, "target_forbidden"], variant);
  }
  assertEquals(calls.length, 0);

  process.env.SCALINGO_API_URL = "http://localhost:4101";
  const mock = await makeBlob({ target: "http://localhost:4101" });
  const accepted = await send(mock, "/v1/apps/mon-app/variables");
  assertEquals(accepted.headers.get("X-FGP-Source"), "upstream");
});

test("terraform: une recherche partie avant un renommage ne sert plus l'ancien nom", async () => {
  const blob = await makeBlob();
  const lookup = holdFirstLookup();
  const slow = send(blob, `/v1/apps/${APP_ID}/variables`);
  await lookup.started;

  assertEquals((await send(blob, "/v1/apps/mon-app/rename", "POST")).status, 202);
  names.set(APP_ID, "renommee");
  lookup.release();
  const waiting = await slow;
  assertEquals([waiting.status, await errorOf(waiting)], [403, "scope_denied"]);

  const res = await send(blob, `/v1/apps/${APP_ID}/variables`);
  assertEquals([res.status, await errorOf(res)], [403, "scope_denied"]);
});

test("terraform: attendre une recherche refaite ne depasse pas le delai de la requete", async () => {
  const inner = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const deadlines: AbortController[] = [];
  AbortSignal.timeout = () => {
    const controller = new AbortController();
    deadlines.push(controller);
    return controller.signal;
  };
  const gates = [0, 1].map(() => ({
    started: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>(),
  }));
  let lookups = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const response = await inner(input, init);
    if (!String(input).endsWith(`/v1/apps/${APP_ID}`)) return response;
    const gate = gates[lookups++];
    gate?.started.resolve();
    await gate?.release.promise;
    return response;
  }) as typeof globalThis.fetch;

  let safety: ReturnType<typeof setTimeout> | undefined;
  try {
    const blob = await makeBlob();
    const first = send(blob, `/v1/apps/${APP_ID}/variables`);
    await gates[0].started.promise;
    await send(blob, "/v1/apps/mon-app/rename", "POST");
    const second = send(blob, `/v1/apps/${APP_ID}/variables`);
    await gates[1].started.promise;

    gates[0].release.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    deadlines[0].abort();
    safety = setTimeout(() => gates[1].release.resolve(), 500);

    const late = await first;
    assertEquals([late.status, await errorOf(late)], [502, "app_resolution_failed"]);
    gates[1].release.resolve();
    assertEquals((await second).status, 202);
  } finally {
    clearTimeout(safety);
    AbortSignal.timeout = originalTimeout;
  }
});

test("terraform: un bearer revoque est renouvele pendant la resolution", async () => {
  const blob = await makeBlob();
  await send(blob, "/v1/regions");
  rejectedBearer = "vrai-bearer";
  bearer = "nouveau-bearer";

  const res = await send(blob, `/v1/apps/${APP_ID}/variables`);
  assertEquals([res.status, res.headers.get("X-FGP-Source")], [202, "upstream"]);
  assertEquals(calls.at(-1)?.headers.get("Authorization"), "Bearer nouveau-bearer");
});

test("terraform: un 401 relaye renouvelle le bearer sans rejouer la requete", async () => {
  const blob = await makeBlob();
  await send(blob, "/v1/apps/mon-app/variables");
  rejectedBearer = "vrai-bearer";
  bearer = "nouveau-bearer";
  calls = [];

  const refused = await send(blob, "/v1/apps/mon-app/variables", "POST");
  assertEquals([refused.status, refused.headers.get("X-FGP-Source")], [401, "upstream"]);
  assertEquals(calls.filter((c) => c.method === "POST").length, 1);
  assertEquals((await send(blob, "/v1/apps/mon-app/variables", "POST")).status, 202);
});

test("terraform: un bearer toujours refuse sort en 502 apres un seul renouvellement", async () => {
  rejectedBearer = "vrai-bearer";
  const res = await send(await makeBlob(), `/v1/apps/${APP_ID}`);
  assertEquals([res.status, await errorOf(res)], [502, "app_resolution_failed"]);
  assertEquals(forwarded().length, 2);
});

test("terraform: la resolution porte un delai et borne la reponse lue", async () => {
  const inner = globalThis.fetch;
  const signals: (AbortSignal | null | undefined)[] = [];
  let body = "";
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith(`/v1/apps/${APP_ID}`)) return inner(input, init);
    signals.push(init?.signal);
    return Promise.resolve(new Response(body));
  }) as typeof globalThis.fetch;

  const blob = await makeBlob();
  const padding = "x".repeat(200 * 1024);
  for (body of [JSON.stringify({ app: { name: "mon-app" }, padding }), "pas du JSON", ""]) {
    const res = await send(blob, `/v1/apps/${APP_ID}`);
    assertEquals([res.status, await errorOf(res)], [502, "app_resolution_failed"]);
  }
  assertEquals(
    signals.every((signal) => signal instanceof AbortSignal),
    true,
  );
});

test("terraform: un seul delai couvre l'echange, la recherche et le second essai", async () => {
  const inner = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  let budgets = 0;
  AbortSignal.timeout = () => {
    budgets++;
    return originalTimeout.call(AbortSignal, 50);
  };
  // Le minuteur d'AbortSignal.timeout ne retient pas la boucle d'evenements.
  const keepAlive = setTimeout(() => {}, 10_000);

  let exchanges = 0;
  let lookups = 0;
  const hangWhen = (exchange: number, lookup: number) => {
    _resetStoreForTests();
    budgets = exchanges = lookups = 0;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const isExchange = String(input).endsWith("/v1/tokens/exchange");
      const hangs = isExchange ? ++exchanges === exchange : ++lookups === lookup;
      return hangs ? new Promise(() => {}) : inner(input, init);
    }) as typeof globalThis.fetch;
  };

  try {
    const blob = await makeBlob();
    for (const [exchange, lookup, code] of [
      [1, 0, "auth_exchange_failed"],
      [0, 1, "app_resolution_failed"],
      [2, 0, "auth_exchange_failed"],
      [0, 2, "app_resolution_failed"],
    ] as const) {
      hangWhen(exchange, lookup);
      rejectedBearer = exchange === 2 || lookup === 2 ? "vrai-bearer" : null;
      const res = await send(blob, `/v1/apps/${APP_ID}`);
      assertEquals([res.status, await errorOf(res)], [502, code]);
      assertEquals(budgets, 1);
    }
  } finally {
    AbortSignal.timeout = originalTimeout;
    clearTimeout(keepAlive);
  }
});

test("terraform: /api/test-proxy partage le bearer en cache et retire celui refuse en 401", async () => {
  const run = async () => {
    const res = await app.request("/api/test-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: "tk-us-reel",
        target: TARGET,
        auth: "terraform-scalingo",
        scopes: ["GET:/v1/regions"],
        method: "GET",
        path: "/v1/regions",
      }),
    });
    return ((await res.json()) as { upstream: { status: number } }).upstream.status;
  };
  const exchanges = () => calls.length - forwarded().length;

  assertEquals([await run(), await run(), exchanges()], [202, 202, 1]);
  rejectedBearer = "vrai-bearer";
  bearer = "nouveau-bearer";
  assertEquals([await run(), await run(), exchanges()], [401, 202, 2]);
});

test("terraform: app inconnue ou hors scope, une seule recherche chacune", async () => {
  const blob = await makeBlob();
  for (const id of ["inconnue", FOREIGN_ID]) {
    calls = [];
    for (let i = 0; i < 3; i++) assertEquals((await send(blob, `/v1/apps/${id}`)).status, 403);
    assertEquals(forwarded().length, 1, id);
  }
});

test("terraform: une app creee est visible aussitot apres un refus en cache", async () => {
  const blob = await makeBlob({ scopes: ["*:/v1/apps", "*:/v1/apps/nouvelle"] });
  assertEquals((await send(blob, "/v1/apps/nouvelle")).status, 403);
  names.set("9123456789abcdef01234567", "nouvelle");
  assertEquals((await send(blob, "/v1/apps", "POST")).status, 202);
  assertEquals((await send(blob, "/v1/apps/nouvelle")).status, 200);
});

test("terraform: une panne de l'echange sort en 502 auth_exchange_failed", async () => {
  const inner = globalThis.fetch;
  for (const failure of [
    () => Promise.reject(networkFailure()),
    () => Promise.resolve(new Response("", { status: 401 })),
  ]) {
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith("/v1/tokens/exchange")
        ? failure()
        : inner(input, init)) as typeof globalThis.fetch;
    const res = await send(await makeBlob(), `/v1/apps/${APP_ID}`);
    assertEquals([res.status, await errorOf(res)], [502, "auth_exchange_failed"]);
  }
});

test("terraform: le nom resolu pour un token ne sert pas a un autre token", async () => {
  const first = await send(await makeBlob(), `/v1/apps/${APP_ID}/variables`);
  assertEquals(first.headers.get("X-FGP-Source"), "upstream");

  names.set(APP_ID, "autre-app");
  const other = await send(
    await makeBlob({ token: "tk-us-autre-compte" }),
    `/v1/apps/${APP_ID}/variables`,
  );
  assertEquals([other.status, await errorOf(other)], [403, "scope_denied"]);
});

test("terraform: le mode header suit le meme parcours que le blob dans l'URL", async () => {
  const blob = await makeBlob();
  const exchanged = await app.request("/v1/tokens/exchange", {
    method: "POST",
    headers: { "X-FGP-Blob": blob, Authorization: basic(KEY) },
  });
  assertEquals([exchanged.status, calls.length], [200, 0]);
  const { token } = (await exchanged.json()) as { token: string };
  const headers = { "X-FGP-Blob": blob, Authorization: `Bearer ${token}` };

  const allowed = await app.request(`/v1/apps/${APP_ID}/variables`, { headers });
  assertEquals([allowed.status, allowed.headers.get("X-FGP-Source")], [202, "upstream"]);
  assertEquals(calls.at(-1)?.headers.get("X-FGP-Blob"), null);

  const denied = await app.request(`/v1/apps/${FOREIGN_ID}/variables`, { headers });
  assertEquals([denied.status, await errorOf(denied)], [403, "scope_denied"]);
});

test("terraform: ni la cle ni le JWT n'entrent dans les journaux", async (t) => {
  process.env.FGP_LOGS_ENABLED = "1";
  _resetLogsForTests();
  const printed: unknown[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    t.mock.method(console, level, (...args: unknown[]) => printed.push(...args));
  }

  const blob = await makeBlob({ logs: { enabled: true, detailed: true } });
  const jwt = await jwtFor(blob);
  await app.request(`/${blob}/v1/apps/${APP_ID}/variables`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: '{"variable":{"name":"A","value":"b"}}',
  });
  await send(blob, `/v1/apps/${FOREIGN_ID}`, "DELETE");

  const id = await computeBlobId(blob);
  const network = _getNetworkBufferForTests(id);
  const detailed = _getDetailedBufferForTests(id);
  assert(network.length >= 2, `entrees network: ${network.length}`);
  assert(detailed.length >= 1, "aucune entree detailed");
  const written = JSON.stringify([network, detailed, printed.map(String)]);
  for (const secret of [KEY, jwt, jwt.split(".")[1], basic(KEY).slice(6), "vrai-bearer"]) {
    assertEquals(written.includes(secret), false);
  }
  _resetLogsForTests();
});
