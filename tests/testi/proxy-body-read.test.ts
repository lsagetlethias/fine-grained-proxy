import { test } from "node:test";
import { Hono } from "hono";

import { assertEquals } from "../_assert.ts";
import { encryptBlob } from "../../src/crypto/blob.ts";
import { proxyMiddleware } from "../../src/middleware/proxy.ts";
import { _resetStoreForTests } from "../../src/auth/cache.ts";
import { computeBlobId } from "../../src/logs/blob-id.ts";
import {
  _getDetailedBufferForTests,
  _resetStoreForTests as resetLogsStore,
} from "../../src/logs/store.ts";
import type { Scope } from "../../src/middleware/scopes.ts";

const CLIENT_KEY = "body-read-test-key-0123456789abc";
const SERVER_SALT = "body-read-salt";
const DETAILED_MAX_KB = 8;

const originalFetch = globalThis.fetch;
let upstreamBytes: number[] = [];

function setup() {
  _resetStoreForTests();
  resetLogsStore();
  upstreamBytes = [];
  process.env.FGP_SALT = SERVER_SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  process.env.FGP_LOGS_ENABLED = "1";
  process.env.FGP_LOGS_DETAILED_MAX_KB = String(DETAILED_MAX_KB);
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    upstreamBytes.push((await new Response(init?.body ?? null).arrayBuffer()).byteLength);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof globalThis.fetch;
}

function teardown() {
  globalThis.fetch = originalFetch;
  delete process.env.FGP_SALT;
  delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
  delete process.env.FGP_LOGS_ENABLED;
  delete process.env.FGP_LOGS_DETAILED_MAX_KB;
}

function createApp(): Hono {
  const app = new Hono();
  app.use("/:blob{.+}/*", proxyMiddleware());
  return app;
}

function makeBlob(scopes: Scope[]): Promise<string> {
  return encryptBlob(
    {
      v: 3,
      token: "tok",
      target: "https://api.mock.local",
      auth: "bearer",
      scopes,
      ttl: 3600,
      createdAt: Math.floor(Date.now() / 1000),
      logs: { enabled: true, detailed: true },
    },
    CLIENT_KEY,
    SERVER_SALT,
  );
}

async function poste(blob: string, octetsDeBourrage: number): Promise<number> {
  const res = await createApp().request(`/${blob}/v1/items`, {
    method: "POST",
    headers: { "X-FGP-Key": CLIENT_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "x", padding: "a".repeat(octetsDeBourrage) }),
  });
  await res.body?.cancel();
  return res.status;
}

const AVEC_FILTRE: Scope[] = [
  {
    methods: ["POST"],
    pattern: "/v1/items",
    bodyFilters: [{ objectPath: "kind", objectValue: [{ type: "any", value: "x" }] }],
  },
];
const SANS_FILTRE: Scope[] = ["POST:/v1/items"];

test("AC-47.7: quand seule la capture detailed a besoin du corps, la lecture s'arrete plus tot", async () => {
  setup();
  try {
    // Taille intermediaire : au-dessus du plafond de capture de 8 Ko, tres en dessous des
    // 512 Ko de l'inspection. C'est la seule fenetre ou les deux plafonds se distinguent.
    const INTERMEDIAIRE = 32 * 1024;

    const detailedSeul = await makeBlob(SANS_FILTRE);
    const avecFiltre = await makeBlob(AVEC_FILTRE);

    // Le depassement du plafond de capture tronque la capture, il ne refuse jamais la
    // requete : l'amont recoit le corps entier et l'entree detailed est marquee tronquee,
    // sans corps chiffre.
    assertEquals(await poste(detailedSeul, INTERMEDIAIRE), 200);
    assertEquals(
      (upstreamBytes.at(-1) ?? 0) > INTERMEDIAIRE,
      true,
      "l'amont n'a pas recu le corps entier",
    );
    const detailed = _getDetailedBufferForTests(await computeBlobId(detailedSeul));
    assertEquals(detailed.length, 1);
    assertEquals((detailed[0] as { truncated?: boolean }).truncated, true);
    assertEquals("bodyEncrypted" in detailed[0], false);

    // Meme corps, meme capture detailed, mais un body filter en plus : l'inspection a besoin
    // du corps entier et lit jusqu'a son propre plafond.
    assertEquals(
      await poste(avecFiltre, INTERMEDIAIRE),
      200,
      "un body filter doit pouvoir inspecter bien au-dela du plafond de capture",
    );

    // Bornes : sous le plafond de capture le corps est capture et chiffre, et le
    // plafond d'inspection reste celui de l'ADR-0010 D7. Sans body filter, meme 1 Mo passe.
    resetLogsStore();
    assertEquals(await poste(detailedSeul, 1024), 200);
    const petit = _getDetailedBufferForTests(await computeBlobId(detailedSeul));
    assertEquals((petit[0] as { truncated?: boolean }).truncated, false);
    assertEquals(await poste(avecFiltre, 1024 * 1024), 413);
    assertEquals(await poste(detailedSeul, 1024 * 1024), 200);
    assertEquals((upstreamBytes.at(-1) ?? 0) > 1024 * 1024, true);
  } finally {
    teardown();
  }
});
