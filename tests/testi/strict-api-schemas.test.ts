import { test } from "node:test";

import { assertEquals, assertNotEquals, assertStringIncludes } from "../_assert.ts";
import { app } from "../../src/main.ts";

// Une faute de frappe sur le nom d'un champ restrictif produisait un blob accepte en 200 qui
// ne portait pas la restriction : l'auteur croyait son token borne, le proxy le servait sans
// la borne, et rien ne le lui disait. Le point d'arret est la generation. Au dechiffrement le
// blob a ete forge par le detenteur de la cle, et une cle inconnue y est une faute de frappe
// et non une attaque, ce que la politique de plafonds en double couvre separement.
//
// Un cas par axe de restriction du blob : v3 bodyFilters, v4 auth, v5 queryFilters,
// v6 ipFilters, plus la capture de logs qui est decorrelee de la version.

const SALT = "strict-api-schemas-salt";
const originalFetch = globalThis.fetch;

function setEnv(): void {
  process.env.FGP_SALT = SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  // Une parite cassee laisserait la requete atteindre le handler : sans ce garde-fou la
  // sonde partirait reellement sur le reseau au lieu d'echouer sur l'assertion.
  globalThis.fetch = (): Promise<Response> => Promise.resolve(new Response("{}", { status: 200 }));
}

function clearEnv(): void {
  globalThis.fetch = originalFetch;
  delete process.env.FGP_SALT;
  delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
}

async function post(path: string, body: unknown): Promise<Response> {
  return await app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function generate(body: Record<string, unknown>): Promise<Response> {
  return await post("/api/generate", {
    target: "https://api.mock.local",
    auth: "bearer",
    token: "tk-test",
    scopes: ["GET:/v1/apps"],
    ttl: 3600,
    ...body,
  });
}

async function assertRefused(res: Response, named: string): Promise<void> {
  assertEquals(res.status, 400, `attendu 400, recu ${res.status}`);
  const body = await res.json();
  assertEquals(body.error, "unknown_field");
  assertStringIncludes(body.message, named);
}

test("AC-70.1 (v6): ipFilter au singulier est refuse et nomme", async () => {
  setEnv();
  try {
    await assertRefused(await generate({ ipFilter: ["203.0.113.0/24"] }), '"ipFilter"');
  } finally {
    clearEnv();
  }
});

test("AC-70.2 (v5): queryFilter au singulier est refuse avec son chemin dans le scope", async () => {
  setEnv();
  try {
    const res = await generate({
      scopes: [
        {
          methods: ["GET"],
          pattern: "/v1/apps",
          queryFilter: [{ param: "env", values: [{ type: "any", value: "staging" }] }],
        },
      ],
    });
    // Le chemin compte autant que le nom : « queryFilter » seul ne dit pas lequel des scopes
    // porte la faute quand la liste en compte dix.
    await assertRefused(res, '"scopes[0].queryFilter"');
  } finally {
    clearEnv();
  }
});

test("AC-70.3 (v3): bodyFilter au singulier est refuse avec son chemin dans le scope", async () => {
  setEnv();
  try {
    const res = await generate({
      scopes: [
        {
          methods: ["POST"],
          pattern: "/v1/apps",
          bodyFilter: [{ objectPath: "env", objectValue: [{ type: "any", value: "staging" }] }],
        },
      ],
    });
    await assertRefused(res, '"scopes[0].bodyFilter"');
  } finally {
    clearEnv();
  }
});

test("AC-70.4 (v3): une faute dans un body filter est nommee a sa profondeur", async () => {
  setEnv();
  try {
    const res = await generate({
      scopes: [
        {
          methods: ["POST"],
          pattern: "/v1/apps",
          bodyFilters: [{ objectpath: "env", objectValue: [{ type: "any", value: "staging" }] }],
        },
      ],
    });
    await assertRefused(res, '"scopes[0].bodyFilters[0].objectpath"');
  } finally {
    clearEnv();
  }
});

test("AC-70.5 (v5): required mal orthographie relacherait le filtre sans le dire", async () => {
  setEnv();
  try {
    const res = await generate({
      scopes: [
        {
          methods: ["GET"],
          pattern: "/v1/apps",
          queryFilters: [
            { param: "env", values: [{ type: "any", value: "staging" }], require: true },
          ],
        },
      ],
    });
    await assertRefused(res, '"scopes[0].queryFilters[0].require"');
  } finally {
    clearEnv();
  }
});

test("AC-70.6 (v4): une cle inconnue dans un AuthSpec structure est refusee", async () => {
  setEnv();
  try {
    const res = await generate({
      auth: { type: "headers", headers: [{ name: "X-API-Key", valeur: "sk-live-1" }] },
      token: undefined,
    });
    await assertRefused(res, '"auth.headers[0].valeur"');
  } finally {
    clearEnv();
  }
});

test("AC-70.7 (v4): apiURL mal capitalise ne retombe plus en silence sur la region par defaut", async () => {
  setEnv();
  try {
    const res = await generate({
      auth: {
        type: "scalingo-addon",
        app: "mon-app",
        addonId: "ad-1111-2222",
        apiURL: "https://api.osc-secnum-fr1.scalingo.com",
      },
    });
    await assertRefused(res, '"auth.apiURL"');
  } finally {
    clearEnv();
  }
});

test("AC-70.8 (logs): allowAnyOrigins au pluriel est refuse avec son chemin", async () => {
  setEnv();
  try {
    const res = await generate({
      ipFilters: ["203.0.113.0/24"],
      logs: { enabled: true, detailed: false, allowAnyOrigins: true },
    });
    // Le champ ouvre le stream a toute origine : accepte en silence sous un nom fautif, il
    // laissait croire a une ouverture que le serveur n'appliquait pas, et l'inverse vaut
    // aussi. Les deux lectures sont fausses, donc aucune ne doit passer.
    await assertRefused(res, '"logs.allowAnyOrigins"');
  } finally {
    clearEnv();
  }
});

test("AC-70.9: un champ requis mal orthographie est nomme, pas rendu comme un manque", async () => {
  setEnv();
  try {
    const res = await post("/api/generate", {
      target: "https://api.mock.local",
      auth: "bearer",
      token: "tk-test",
      scope: ["GET:/v1/apps"],
      ttl: 3600,
    });
    // « scopes manquant » est vrai mais inutile : seul le nom ecrit dit ou regarder. La cle
    // inconnue passe donc devant les champs manquants qu'elle explique.
    await assertRefused(res, '"scope"');
  } finally {
    clearEnv();
  }
});

test("AC-70.10: plusieurs cles inconnues sont toutes nommees", async () => {
  setEnv();
  try {
    const res = await generate({ ipFilter: ["203.0.113.0/24"], logz: { enabled: true } });
    const body = await res.json();
    assertEquals(res.status, 400);
    assertEquals(body.error, "unknown_field");
    assertStringIncludes(body.message, '"ipFilter"');
    assertStringIncludes(body.message, '"logz"');
  } finally {
    clearEnv();
  }
});

test("AC-70.11: le refus nomme le champ, jamais la valeur qui lui etait donnee", async () => {
  setEnv();
  try {
    const res = await generate({ ipFilter: ["198.51.100.77/32"], secretish: "tk-us-NE-PAS-DIRE" });
    const raw = await res.text();
    assertEquals(res.status, 400);
    assertEquals(raw.includes("tk-us-NE-PAS-DIRE"), false, "une valeur postee est ressortie");
    assertEquals(raw.includes("198.51.100.77"), false, "une valeur postee est ressortie");
  } finally {
    clearEnv();
  }
});

test("AC-70.11 bis: le nombre de cles nommees est borne, et le reste est compte", async () => {
  setEnv();
  try {
    const extra: Record<string, unknown> = {};
    for (let i = 0; i < 40; i++) extra[`inconnu${i}`] = 1;
    const res = await generate(extra);
    const raw = await res.text();
    assertEquals(res.status, 400);

    const body = JSON.parse(raw);
    assertEquals(body.error, "unknown_field");
    // Dix noms, puis un compte : nommer les quarante rendrait une reponse de la taille de la
    // requete, que personne ne lit (ADR-0010).
    assertEquals((raw.match(/inconnu/g) ?? []).length, 10);
    assertStringIncludes(body.message, "and 30 more");
  } finally {
    clearEnv();
  }
});

test("AC-70.11 ter: un nom de champ demesure est tronque et non reflete entier", async () => {
  setEnv();
  try {
    const huge = "x".repeat(4096);
    const res = await generate({ [huge]: 1 });
    const raw = await res.text();
    assertEquals(res.status, 400);

    const body = JSON.parse(raw);
    assertEquals(body.error, "unknown_field");
    assertEquals(
      body.message.length < 300,
      true,
      `message non borne : ${body.message.length} caracteres`,
    );
    assertStringIncludes(body.message, "...");
  } finally {
    clearEnv();
  }
});

test("AC-70.12: le durcissement ne refuse pas un corps legitime", async () => {
  setEnv();
  try {
    const res = await generate({
      name: "Production",
      ipFilters: ["203.0.113.0/24"],
      logs: { enabled: true, detailed: true, allowAnyOrigin: true },
      scopes: [
        {
          methods: ["POST"],
          pattern: "/v1/apps",
          bodyFilters: [{ objectPath: "env", objectValue: [{ type: "any", value: "staging" }] }],
          queryFilters: [
            {
              param: "region",
              values: [{ type: "stringwildcard", value: "osc-*" }],
              required: true,
            },
          ],
        },
      ],
    });
    assertEquals(res.status, 200);
  } finally {
    clearEnv();
  }
});

test("AC-70.13: /api/test-proxy refuse une cle inconnue, l'avis de scope ne peut pas mentir", async () => {
  setEnv();
  try {
    const res = await post("/api/test-proxy", {
      method: "GET",
      path: "/v1/apps",
      target: "https://api.mock.local",
      auth: "bearer",
      token: "tk-test",
      scopes: [
        {
          methods: ["GET"],
          pattern: "/v1/apps",
          queryFilter: [{ param: "env", values: [{ type: "any", value: "staging" }] }],
        },
      ],
    });
    // Le testeur de scope lit les memes scopes que la production. Un filtre strippe ici
    // ferait afficher une autorisation que le proxy, lui, n'accorderait pas.
    await assertRefused(res, '"scopes[0].queryFilter"');
  } finally {
    clearEnv();
  }
});

test("AC-70.14: /api/share/encode refuse une cle inconnue", async () => {
  setEnv();
  try {
    const res = await post("/api/share/encode", {
      target: "https://api.mock.local",
      auth: "bearer",
      scopes: ["GET:/v1/apps"],
      ttl: 3600,
      ipFilter: ["203.0.113.0/24"],
    });
    await assertRefused(res, '"ipFilter"');
  } finally {
    clearEnv();
  }
});

test("AC-70.15: le nom de configuration traverse le partage au lieu d'y etre retire", async () => {
  setEnv();
  try {
    const res = await post("/api/share/encode", {
      name: "Production Scalingo",
      target: "https://api.mock.local",
      auth: "bearer",
      scopes: ["GET:/v1/apps"],
      ttl: 3600,
    });
    assertEquals(res.status, 200);
    const { encoded } = await res.json();

    const back = await post("/api/share/decode", { encoded });
    assertEquals(back.status, 200);
    const config = await back.json();
    assertEquals(config.name, "Production Scalingo");
  } finally {
    clearEnv();
  }
});

// --- Arbitrage : les trois schemas laisses ouverts ---

test("AC-70.16 ARBITRAGE: decode, list-apps et list-addons tolerent un champ en plus", async () => {
  setEnv();
  try {
    // Aucun de leurs champs ne restreint quoi que ce soit, et tous sont requis sauf la
    // region : une faute de frappe y echoue deja sur le champ manquant. Les durcir ne
    // fermerait aucun silence et casserait un appelant tiers qui envoie un champ de plus.
    // Si l'arbitrage change un jour, ce test le dira au lieu de le laisser deriver.
    const probes: [string, Record<string, unknown>][] = [
      ["/api/decode", { blob: "pas-un-blob", key: "pas-une-cle", extra: 1 }],
      ["/api/list-apps", { token: "tk-us-test", extra: 1 }],
      ["/api/list-addons", { token: "tk-us-test", app: "mon-app", extra: 1 }],
    ];
    // Le critere porte sur le code rendu et non sur le status : un 400 peut arriver a ces
    // routes pour une autre raison sans qu'elles aient ete durcies, et le test mentirait.
    for (const [path, body] of probes) {
      const res = await post(path, body);
      const payload = await res.json();
      assertNotEquals(payload.error, "unknown_field", `${path} a ete durci`);
    }
  } finally {
    clearEnv();
  }
});

// --- Parite OpenAPI ---

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

type ErrorSchema = { $ref?: string; properties?: { error?: { enum?: string[] } } };

type Operation = {
  requestBody?: unknown;
  responses: Record<string, { content?: Record<string, { schema?: ErrorSchema }> }>;
};

type Spec = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, ErrorSchema> };
};

function declaredErrorCodes(spec: Spec, operation: Operation, status: string): string[] {
  const schema = operation.responses[status]?.content?.["application/json"]?.schema;
  if (!schema) return [];
  const resolved = schema.$ref
    ? spec.components.schemas[schema.$ref.replace("#/components/schemas/", "")]
    : schema;
  return resolved?.properties?.error?.enum ?? [];
}

test("AC-70.17: PARITE, toute route qui refuse une cle inconnue declare le code", async () => {
  setEnv();
  try {
    const spec = (await (await app.request("/api/openapi.json")).json()) as Spec;
    const operations: { path: string; method: string; operation: Operation }[] = [];
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(item)) {
        if (HTTP_METHODS.includes(method) && operation.requestBody) {
          operations.push({ path, method, operation });
        }
      }
    }
    assertNotEquals(operations.length, 0, "aucune operation a corps enumeree, rien n'est verifie");

    // Le couple (status, code) n'est pas recopie : il est mesure sur chaque route. Une cle
    // inconnue suffit comme sonde, Zod la signale en meme temps que les champs manquants,
    // donc le corps n'a pas besoin d'etre valide par ailleurs.
    const undeclared: string[] = [];
    for (const { path, method, operation } of operations) {
      const res = await app.request(path, {
        method: method.toUpperCase(),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fgpUnknownFieldProbe: true }),
      });
      const body = (await res.json()) as { error?: string };
      if (body.error !== "unknown_field") continue;
      if (!declaredErrorCodes(spec, operation, String(res.status)).includes(body.error)) {
        undeclared.push(`${method.toUpperCase()} ${path}`);
      }
    }

    assertEquals(
      undeclared,
      [],
      `unknown_field rendu mais absent de l'enum OpenAPI : ${undeclared.join(", ")}`,
    );
  } finally {
    clearEnv();
  }
});
