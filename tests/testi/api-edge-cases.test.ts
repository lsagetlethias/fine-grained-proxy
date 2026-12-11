import { test } from "node:test";

import { assertEquals, assertNotEquals, assertStringIncludes } from "../_assert.ts";
import { networkFailure } from "../_net.ts";
import { app } from "../../src/main.ts";

const SERVER_SALT = "test-api-edge-salt";
const originalFetch = globalThis.fetch;

function setup() {
  process.env.FGP_SALT = SERVER_SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  process.env.SCALINGO_AUTH_URL = "https://auth.mock.local";
  process.env.SCALINGO_API_URL = "https://api.mock.local";
}

function teardown() {
  globalThis.fetch = originalFetch;
  delete process.env.FGP_SALT;
  delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
  delete process.env.SCALINGO_AUTH_URL;
  delete process.env.SCALINGO_API_URL;
}

// --- /api/generate URL construction ---

test("POST /api/generate without X-Forwarded-Host uses request origin", async () => {
  setup();

  const res = await app.request("http://localhost:8000/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.example.com",
      auth: "bearer",
      scopes: ["*:*"],
      ttl: 3600,
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(body.url.startsWith("http://localhost"), true);

  teardown();
});

// --- /api/generate with all auth modes ---

test("POST /api/generate with scalingo-exchange auth mode works", async () => {
  setup();

  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.osc-fr1.scalingo.com",
      auth: "scalingo-exchange",
      scopes: ["GET:/v1/apps/*", "POST:/v1/apps/my-app/scale"],
      ttl: 7200,
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(typeof body.url, "string");
  assertEquals(typeof body.key, "string");

  teardown();
});

test("POST /api/generate with header:X-API-Key auth mode works", async () => {
  setup();

  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "my-secret-api-key",
      target: "https://api.custom.com",
      auth: "header:X-API-Key",
      scopes: ["*:*"],
      ttl: 0,
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(typeof body.url, "string");

  teardown();
});

// --- /api/list-apps upstream failure ---

test("AC-17.33: POST /api/list-apps upstream non-ok returns 502 upstream_list_apps_failed + X-FGP-Source: proxy", async () => {
  setup();
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("auth.mock.local")) {
      return Promise.resolve(
        new Response(JSON.stringify({ token: "mock-bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("api.mock.local")) {
      return Promise.resolve(new Response("Internal Error", { status: 500 }));
    }
    return Promise.resolve(new Response("Not found", { status: 404 }));
  }) as typeof globalThis.fetch;

  const res = await app.request("/api/list-apps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "tk-us-test" }),
  });
  const body = await res.json();

  assertEquals(res.status, 502);
  assertEquals(body.error, "upstream_list_apps_failed");
  assertEquals(body.message.includes("500"), true);
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");

  teardown();
});

test("AC-17.34: POST /api/list-apps fetch throw returns 502 upstream_unreachable + X-FGP-Source: proxy", async () => {
  setup();
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("auth.mock.local")) {
      return Promise.resolve(
        new Response(JSON.stringify({ token: "mock-bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.reject(networkFailure());
  }) as typeof globalThis.fetch;

  const res = await app.request("/api/list-apps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "tk-us-test" }),
  });
  const body = await res.json();

  assertEquals(res.status, 502);
  assertEquals(body.error, "upstream_unreachable");
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");

  teardown();
});

test("AC-17.35: POST /api/list-apps exchange fail returns 401 token_exchange_failed + X-FGP-Source: proxy", async () => {
  setup();
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("auth.mock.local")) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 }),
      );
    }
    return Promise.resolve(new Response("Not found", { status: 404 }));
  }) as typeof globalThis.fetch;

  const res = await app.request("/api/list-apps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "tk-us-invalid" }),
  });
  const body = await res.json();

  assertEquals(res.status, 401);
  assertEquals(body.error, "token_exchange_failed");
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");

  teardown();
});

// --- /api/generate Zod edge cases ---

test("POST /api/generate with empty scopes array is valid", async () => {
  setup();

  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.example.com",
      auth: "bearer",
      scopes: [],
      ttl: 3600,
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(typeof body.url, "string");

  teardown();
});

test("POST /api/generate with ttl 0 is valid (no expiration)", async () => {
  setup();

  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.example.com",
      auth: "bearer",
      scopes: ["*:*"],
      ttl: 0,
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 200);
  assertEquals(typeof body.url, "string");

  teardown();
});

test("AC-63.19: POST /api/generate with an unknown field in body is refused with 400 unknown_field", async () => {
  setup();
  // Le stripping ne protege pas, il masque : un champ mal orthographie serait jete et le blob
  // partirait sans la restriction que son auteur croit avoir posee.

  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.example.com",
      auth: "bearer",
      scopes: ["*:*"],
      ttl: 3600,
      extra_field: "must_be_refused",
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 400);
  assertEquals(body.error, "unknown_field");
  assertStringIncludes(body.message, "extra_field");
  assertEquals(res.headers.get("X-FGP-Source"), "proxy");

  teardown();
});

// --- Catch-all /api/* returns 404 ---

test("AC-12.6: GET /api/nonexistent returns 404 with structured error", async () => {
  const res = await app.request("/api/nonexistent");
  const body = await res.json();

  assertEquals(res.status, 404);
  assertEquals(body.error, "not_found");
});

test("POST /api/nonexistent returns 404", async () => {
  const res = await app.request("/api/nonexistent", { method: "POST" });
  assertEquals(res.status, 404);
});

// --- DOCTYPE in HTML rendering ---

test("GET / returns HTML with DOCTYPE", async () => {
  const res = await app.request("/");
  const html = await res.text();
  assertEquals(html.startsWith("<!DOCTYPE html>"), true);
});

// --- /api/generate blob size validation ---

test("AC-13.3: POST /api/generate with massive scopes returns 400 blob_too_large", async () => {
  setup();

  // Sous les 64 Ko du bodyLimit, donc c'est bien blob_too_large qui doit repondre :
  // au-dela, le 413 arrive avant et masquerait le palier fonctionnel qu'on teste ici.
  const massiveScopes = Array.from(
    { length: 300 },
    (_, i) =>
      `GET:/v1/apps/${crypto.randomUUID()}-${crypto.randomUUID()}-${i}/containers/${crypto.randomUUID()}/restart`,
  );

  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.example.com",
      auth: "bearer",
      scopes: massiveScopes,
      ttl: 3600,
    }),
  });
  const body = await res.json();

  assertEquals(res.status, 400);
  assertEquals(body.error, "blob_too_large");

  teardown();
});

// --- ADR-0010 D6 : bodyLimit sur /api/*, jamais sur * ---

test("AC-47.1: /api/generate refuse un corps au-dela de 64 Ko en 413", async () => {
  setup();
  const res = await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: "tk-us-test",
      target: "https://api.example.com",
      auth: "bearer",
      scopes: ["GET:/" + "a".repeat(70 * 1024)],
      ttl: 3600,
    }),
  });
  assertEquals(res.status, 413);
  assertEquals((await res.json()).error, "payload_too_large");
  teardown();
});

test("AC-47.2: /api/share/decode refuse au-dela de son propre palier de 16 Ko", async () => {
  setup();
  const res = await app.request("/api/share/decode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ encoded: "a".repeat(20 * 1024) }),
  });
  assertEquals(res.status, 413);
  teardown();
});

test("AC-47.3: /api/share/decode refuse un encoded de plus de 8192 caracteres en 400", async () => {
  setup();
  const res = await app.request("/api/share/decode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ encoded: "a".repeat(8193) }),
  });
  assertEquals(res.status, 400);
  assertEquals((await res.json()).error, "invalid_body");
  teardown();
});

async function statutSurCorpsDe(path: string, octets: number): Promise<number> {
  // Le remplissage est pose dans un champ inconnu de la route : le corps est du JSON valide
  // et sa taille est la seule chose qui puisse le faire echouer en 413.
  const body = JSON.stringify({ padding: "a".repeat(octets) });
  const res = await app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  await res.body?.cancel();
  return res.status;
}

test("AC-47.2 (registre v5): les paliers resserres par route sont ceux annonces", async () => {
  setup();
  try {
    // Chaque palier est dimensionne sur ce que la route transporte reellement. Les deux
    // bornes comptent : sans la valeur qui passe, un plafond global plus bas rendrait le
    // test vert tout en cassant les routes que le palier de 64 Ko doit laisser vivre.
    const paliers: [string, number][] = [
      ["/api/decode", 8 * 1024],
      ["/api/list-apps", 4 * 1024],
      ["/api/list-addons", 4 * 1024],
    ];

    for (const [path, palier] of paliers) {
      assertEquals(
        await statutSurCorpsDe(path, palier + 512),
        413,
        `${path} accepte un corps au-dela de son palier de ${palier} octets`,
      );
      assertNotEquals(
        await statutSurCorpsDe(path, Math.floor(palier / 2)),
        413,
        `${path} refuse un corps sous son palier de ${palier} octets`,
      );
    }

    // Le palier par defaut reste plus haut que les trois precedents : une valeur qui
    // depasse leur plafond doit passer le sien.
    assertNotEquals(await statutSurCorpsDe("/api/generate", 16 * 1024), 413);
  } finally {
    teardown();
  }
});

test("AC-47.10: les 413 de plafond sont des reponses FGP, pas des reponses upstream", async () => {
  setup();
  try {
    // Le proxy transparent n'est pas entame par ces plafonds : ils sont produits par FGP
    // et se declarent comme tels, en-tete de provenance compris. Le code d'erreur seul ne
    // le dit pas, et c'est lui que les tests voisins asserent.
    //
    // Ce test ne couvre que les 413. Le 400 « encoded trop long » du meme critere ne
    // porte pas X-FGP-Source aujourd'hui : c'est un ecart entre le critere ecrit et
    // l'implementation, remonte au lead plutot que ferme ici par un test rouge ou par une
    // retouche de src/.
    const cas: [string, string, string][] = [
      ["/api/generate", JSON.stringify({ padding: "a".repeat(70 * 1024) }), "palier par defaut"],
      ["/api/decode", JSON.stringify({ padding: "a".repeat(9 * 1024) }), "palier resserre"],
    ];

    for (const [path, body, titre] of cas) {
      const res = await app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      const payload = (await res.json()) as { error?: unknown; message?: unknown };
      assertEquals(res.status, 413, titre);
      assertEquals(res.headers.get("X-FGP-Source"), "proxy", `${titre} : provenance`);
      assertEquals(payload.error, "payload_too_large", `${titre} : code`);
      assertEquals(typeof payload.message, "string", `${titre} : champ message`);
    }
  } finally {
    teardown();
  }
});
