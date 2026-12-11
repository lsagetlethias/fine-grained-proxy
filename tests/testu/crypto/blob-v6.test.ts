import { test } from "node:test";

import { assertEquals, assertRejects } from "../../_assert.ts";
import { type BlobConfig, decryptBlob, encryptBlob } from "../../../src/crypto/blob.ts";

// Serie AC-64 : plancher de version v6 et regle du maximum par axe. La version n'est pas une
// echelle, c'est un plancher par axe dont on retient le maximum, jamais une egalite.

const CLIENT_KEY = "blob-v6-test-key-padding-012345";
const SALT = "blob-v6-test-salt";

function base(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 6,
    token: "tk-test",
    target: "https://api.example.com",
    auth: "bearer",
    scopes: ["GET:/v1/apps"],
    ttl: 3600,
    createdAt: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

// Un blob se forge hors ligne : le salt est public, donc la validation au dechiffrement est
// le seul rempart. encryptBlob serialise ce qu'on lui donne, sans valider.
async function forge(config: Record<string, unknown>): Promise<string> {
  return await encryptBlob(config as unknown as BlobConfig, CLIENT_KEY, SALT);
}

async function open(config: Record<string, unknown>): Promise<BlobConfig> {
  return await decryptBlob(await forge(config), CLIENT_KEY, SALT);
}

async function assertRefused(config: Record<string, unknown>, msg?: string): Promise<void> {
  const blob = await forge(config);
  await assertRejects(() => decryptBlob(blob, CLIENT_KEY, SALT), Error, undefined, msg);
}

test("AC-64.2: un blob v5 portant des ipFilters est refuse", async () => {
  // L'accepter reviendrait a ignorer la contrainte en silence, soit le fail-open exact que
  // le bump de version ferme.
  await assertRefused(base({ v: 5, ipFilters: ["203.0.113.0/24"] }));
});

test("AC-64.3: un blob v2, v3 ou v4 portant des ipFilters est refuse", async () => {
  for (const v of [2, 3, 4]) {
    await assertRefused(base({ v, ipFilters: ["203.0.113.0/24"] }), `v${v}`);
  }
});

test("AC-64.1: un blob v6 portant des ipFilters est accepte et les conserve", async () => {
  const config = await open(base({ ipFilters: ["203.0.113.0/24", "2001:db8::/32"] }));
  assertEquals(config.v, 6);
  assertEquals(config.ipFilters, ["203.0.113.0/24", "2001:db8::/32"]);
});

test("AC-64.4: un blob v6 combinant ipFilters et queryFilters est accepte", async () => {
  // Critere anti-egalite : une regle ecrite « v === 5 » pour l'axe query rendrait ce blob
  // indechiffrable, avec pour symptome un 401 qui envoie verifier une cle innocente.
  const config = await open(
    base({
      ipFilters: ["203.0.113.0/24"],
      scopes: [
        {
          methods: ["GET"],
          pattern: "/v1/apps",
          queryFilters: [{ param: "page", values: [{ type: "any", value: "1" }] }],
        },
      ],
    }),
  );
  assertEquals(config.v, 6);
  assertEquals(config.ipFilters?.length, 1);
  assertEquals(typeof config.scopes[0], "object");
});

test("AC-64.5: un blob v6 combinant ipFilters et une auth structuree est accepte", async () => {
  // La regle de l'axe auth s'exprime en « v < 4 », pas en « v === 4 ».
  const config = await open(
    base({
      ipFilters: ["203.0.113.0/24"],
      token: undefined,
      auth: { type: "headers", headers: [{ name: "X-Api-Key", value: "secret" }] },
    }),
  );
  assertEquals(config.v, 6);
  assertEquals(config.ipFilters?.length, 1);
});

test("AC-64.6: un blob v6 combinant les trois axes v4, v5 et v6 est accepte", async () => {
  const config = await open(
    base({
      ipFilters: ["203.0.113.0/24"],
      token: undefined,
      auth: { type: "headers", headers: [{ name: "X-Api-Key", value: "secret" }] },
      scopes: [
        {
          methods: ["POST"],
          pattern: "/v1/apps",
          queryFilters: [{ param: "page", values: [{ type: "any", value: "1" }] }],
          bodyFilters: [
            { objectPath: "name", objectValue: [{ type: "stringwildcard", value: "a*" }] },
          ],
        },
      ],
    }),
  );
  assertEquals(config.v, 6);
});

test("AC-64.7: un v sur-declare reste accepte", async () => {
  // Le plancher est un minimum : refuser un v superieur reintroduirait l'egalite que la
  // regle interdit.
  const onlyQuery = await open(
    base({
      scopes: [
        {
          methods: ["GET"],
          pattern: "/v1/apps",
          queryFilters: [{ param: "page", values: [{ type: "any", value: "1" }] }],
        },
      ],
    }),
  );
  assertEquals(onlyQuery.v, 6);
  assertEquals(onlyQuery.ipFilters, undefined);

  const bareV6 = await open(base({ scopes: ["GET:/v1/apps"] }));
  assertEquals(bareV6.v, 6);
});

test("AC-64.8: un v inconnu reste refuse", async () => {
  // L'ouverture a la v6 ne doit pas se faire par un « v >= 2 » qui accepterait toute
  // version future et rendrait indetectable un axe que ce code ne connait pas.
  for (const v of [1, 0, 7, 8, 99, -1]) {
    await assertRefused(base({ v }), `v${v}`);
  }
  await assertRefused(base({ v: "6" }), "v en chaine");
});

test("AC-64.9: un blob v5 sans ipFilters se comporte a l'identique", async () => {
  const config = await open(base({ v: 5, ipFilters: undefined }));
  assertEquals(config.v, 5);
  assertEquals(config.ipFilters, undefined);
});

test("AC-63.17: un tableau vide n'impose aucun plancher et ne contraint rien", async () => {
  for (const v of [2, 3, 4, 5, 6]) {
    const config = await open(base({ v, ipFilters: [] }));
    assertEquals(config.v, v, `v${v}`);
    assertEquals(config.ipFilters, [], `v${v}`);
  }
});

test("AC-63.3: un blob portant dix-sept prefixes est refuse au dechiffrement", async () => {
  const seventeen = Array.from({ length: 17 }, (_, i) => `203.0.${i}.0/24`);
  await assertRefused(base({ ipFilters: seventeen }));
  // Seize passent, pour que le refus porte bien sur le plafond et pas sur la forme.
  const sixteen = await open(base({ ipFilters: seventeen.slice(0, 16) }));
  assertEquals(sixteen.ipFilters?.length, 16);
});

test("AC-63.15 + AC-63.16: un ipFilters mal type est refuse au dechiffrement", async () => {
  for (const value of ["203.0.113.0/24", 42, null, {}, [42], [null], [["203.0.113.0/24"]]]) {
    await assertRefused(base({ ipFilters: value }), JSON.stringify(value));
  }
});

test("AC-63.6 + AC-63.7 + AC-63.8: une entree hors dialecte est refusee au dechiffrement", async () => {
  for (const entry of [
    "203.0.113.7/24",
    "0.0.0.0/0",
    "::/0",
    "::ffff:203.0.113.0/120",
    "runner.example.com/32",
    "203.0.113.7",
    "fe80::1%eth0/64",
    "203.0.113.0/33",
    "",
  ]) {
    await assertRefused(base({ ipFilters: [entry] }), entry);
  }
});

test("AC-66.11: allowAnyOrigin ne pose aucun plancher de version", async () => {
  // L'objet logs est decorrele de la version du blob, et le drapeau reste sans effet faute
  // de liste : un blob v2 qui le porte doit rester lisible.
  const config = await open(
    base({ v: 2, logs: { enabled: true, detailed: false, allowAnyOrigin: true } }),
  );
  assertEquals(config.v, 2);
  assertEquals(config.logs?.allowAnyOrigin, true);
});

test("AC-64.10: la liste des versions acceptees est fermee et contient v6", async () => {
  // Pendant du refus d'un v inconnu : une instance anterieure refuse un blob v6, et
  // celle-ci accepte exactement les six versions connues.
  for (const v of [2, 3, 4, 5, 6]) {
    const config = await open(base({ v, scopes: ["GET:/v1/apps"] }));
    assertEquals(config.v, v, `v${v}`);
  }
});
