import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";

import { assertEquals } from "../_assert.ts";
import { networkFailure } from "../_net.ts";
import { _resetStoreForTests } from "../../src/auth/cache.ts";
import { type BlobConfig, encryptBlob } from "../../src/crypto/blob.ts";
import { app } from "../../src/main.ts";

const KEY = "terraform-test-key-padding-24";
const SALT = "terraform-test-salt";
const TARGET = "https://api.osc-fr1.scalingo.com";
const AUTH = "https://auth.scalingo.com";
const APP_ID = "6123456789abcdef01234567";
const FOREIGN_ID = "7123456789abcdef01234567";

const originalFetch = globalThis.fetch;
const ENV = ["FGP_SALT", "FGP_EGRESS_ALLOW_PRIVATE", "FGP_PUBLIC_URL", "SCALINGO_AUTH_URL"];

interface Call {
  method: string;
  url: string;
  headers: Headers;
}

let calls: Call[] = [];
let names: Map<string, string>;
let lookupStatus = 200;
let location: string | null = null;

beforeEach(() => {
  _resetStoreForTests();
  for (const name of ENV) delete process.env[name];
  process.env.FGP_SALT = SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  calls = [];
  lookupStatus = 200;
  location = null;
  names = new Map([
    [APP_ID, "mon-app"],
    [FOREIGN_ID, "autre-app"],
  ]);
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, headers: new Headers(init?.headers) });

    if (url === `${AUTH}/v1/tokens/exchange`) {
      return Promise.resolve(Response.json({ token: "vrai-bearer" }));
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
  const res = await send(await makeBlob({ target: "https://example.com" }), "/v1/projects");
  assertEquals([res.status, await errorOf(res)], [403, "target_forbidden"]);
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
  const refused = await generate("https://example.com");
  assertEquals(refused.status, 400);
  assertEquals(((await refused.json()) as { error: string }).error, "invalid_target");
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
