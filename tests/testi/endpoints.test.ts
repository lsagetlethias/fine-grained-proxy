import { test } from "node:test";

import { assertEquals, assertExists } from "../_assert.ts";
import { app } from "../../src/main.ts";

test("AC-12.1: GET /healthz returns 200 ok", async () => {
  const res = await app.request("/healthz");
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(body.status, "ok");
});

test("AC-12.2: GET /api/salt returns salt from env", async () => {
  process.env.FGP_SALT = "test-salt-value";
  const res = await app.request("/api/salt");
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(body.salt, "test-salt-value");

  delete process.env.FGP_SALT;
});

test("AC-58.16: FGP_SALT absente fait repondre 500 a /api/salt, jamais un salt vide", async () => {
  delete process.env.FGP_SALT;
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const res = await app.request("/api/salt");
    const body = await res.json();

    assertEquals(res.status, 500);
    assertEquals(body.error, "server_error");
    assertEquals(body.salt, undefined, "un salt vide a ete servi comme si tout allait bien");
    assertEquals(res.headers.get("cache-control"), "no-store");

    // L'endpoint de diagnostic et le flux proxy doivent dire la meme chose de l'instance.
    const proxy = await app.request(`/${"b".repeat(96)}/v1/items`, {
      headers: { "X-FGP-Key": "endpoints-key-0123456789abcdef" },
    });
    assertEquals(proxy.status, 500);
    assertEquals((await proxy.json()).error, "internal_error");
  } finally {
    console.error = originalConsoleError;
  }
});

test("AC-12.3: GET / returns HTML page", async () => {
  const res = await app.request("/");

  assertEquals(res.status, 200);
  const ct = res.headers.get("Content-Type");
  assertEquals(ct?.includes("text/html"), true);
});

test('AC-10.3.1: GET / contains <script defer src="/static/client.js" versionne', async () => {
  const res = await app.request("/");
  const body = await res.text();

  assertEquals(res.status, 200);
  // defer et defer="" sont la meme chose en HTML, et le rendu JSX emet la seconde forme :
  // le motif porte sur ce que le test garde, un script differe vers un client.js versionne,
  // et non sur la serialisation d'un attribut booleen que rien ne specifie.
  const match = body.match(/<script defer(?:="")? src="(\/static\/client\.js\?v=[^"]+)"/);
  assertExists(match);

  // L'URL versionnee doit etre servie : sans cette requete, un service statique qui
  // rejetterait la query casserait tous les assets d'un coup sans faire echouer le test.
  const asset = await app.request(match[1]);
  assertEquals(asset.status, 200);
  await asset.body?.cancel();
});

test("AC-10.5: GET /static/client.js returns 200 with JS content", async () => {
  const res = await app.request("/static/client.js");

  assertEquals(res.status, 200);
  const ct = res.headers.get("Content-Type") ?? "";
  assertEquals(ct.includes("javascript"), true);
  const body = await res.text();
  assertEquals(body.length > 0, true);
});

test("AC-10.6: GET /static/nonexistent.js returns 404", async () => {
  const res = await app.request("/static/nonexistent.js");

  assertEquals(res.status, 404);
  const body = await res.json();
  assertEquals(body.error, "not_found");
});

test("AC-13.2: POST /api/generate with no body returns 400", async () => {
  const res = await app.request("/api/generate", { method: "POST" });
  assertEquals(res.status, 400);
});

test("AC-13.2: POST /api/list-apps with no body returns 400", async () => {
  const res = await app.request("/api/list-apps", { method: "POST" });
  assertEquals(res.status, 400);
});

test("AC-12.6: GET /api/unknown returns 404", async () => {
  const res = await app.request("/api/anything");
  assertEquals(res.status, 404);
});

// --- OpenAPI spec & Swagger UI ---

test("AC-12.4: GET /api/openapi.json returns valid OpenAPI spec", async () => {
  const res = await app.request("/api/openapi.json");
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(body.openapi, "3.0.0");
  assertEquals(typeof body.info, "object");
  assertEquals(body.info.title, "Fine-Grained Proxy (FGP) API");
  assertEquals(typeof body.paths, "object");
  assertEquals(typeof body.paths["/api/salt"], "object");
  assertEquals(typeof body.paths["/api/generate"], "object");
  assertEquals(typeof body.paths["/api/list-apps"], "object");
});

test("AC-12.5: GET /api/docs returns HTML (Swagger UI)", async () => {
  const res = await app.request("/api/docs");

  assertEquals(res.status, 200);
  const ct = res.headers.get("Content-Type");
  assertEquals(ct?.includes("text/html"), true);
});

// --- ADR-0010 D1 : /api/test-scope est supprime ---

test("AC-49.1: POST /api/test-scope repond 404, la route n'existe plus", async () => {
  const res = await app.request("/api/test-scope", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method: "GET", path: "/v1/items", scopes: ["GET:/v1/items"] }),
  });
  assertEquals(res.status, 404);
  assertEquals((await res.json()).error, "not_found");
});

test("AC-49.2: /api/test-scope a disparu de la spec OpenAPI", async () => {
  const res = await app.request("/api/openapi.json");
  const spec = (await res.json()) as { paths: Record<string, unknown> };
  assertEquals("/api/test-scope" in spec.paths, false);
  // les autres endpoints restent en place
  assertEquals("/api/test-proxy" in spec.paths, true);
  assertEquals("/api/generate" in spec.paths, true);
});
