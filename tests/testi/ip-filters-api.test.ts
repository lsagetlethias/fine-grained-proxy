import { test } from "node:test";

import { assertEquals, assertExists, assertStringIncludes } from "../_assert.ts";
import { app } from "../../src/main.ts";
import { decryptBlob } from "../../src/crypto/blob.ts";
import { MAX_IP_FILTERS } from "../../src/middleware/ip-filter.ts";

// Serie AC-68 : generation, export, import et partage de la liste. Le dialecte est verifie
// unitairement ; ce qui se verifie ici est le code d'erreur rendu, le passage par la
// serialisation, et ce que les routes divulguent.

const SALT = "ip-filters-api-salt";

function setEnv(): void {
  process.env.FGP_SALT = SALT;
  process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
}

function clearEnv(): void {
  delete process.env.FGP_SALT;
  delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
}

async function generate(body: Record<string, unknown>): Promise<Response> {
  return await app.request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      target: "https://api.mock.local",
      auth: "bearer",
      token: "tk-test",
      scopes: ["GET:/v1/apps"],
      ttl: 3600,
      ...body,
    }),
  });
}

test("AC-68.1: la liste generee est portee par le blob et le porte en v6", async () => {
  setEnv();
  try {
    const res = await generate({ ipFilters: ["203.0.113.0/24", "2001:db8::/32"] });
    assertEquals(res.status, 200);
    const body = await res.json();
    const config = await decryptBlob(body.blob, body.key, SALT);
    assertEquals(config.ipFilters, ["203.0.113.0/24", "2001:db8::/32"]);
    assertEquals(config.v, 6);
  } finally {
    clearEnv();
  }
});

test("AC-68.2: une liste absente ou vide ne porte pas le blob en v6", async () => {
  setEnv();
  try {
    for (const ipFilters of [undefined, []]) {
      const res = await generate({ ipFilters });
      assertEquals(res.status, 200);
      const body = await res.json();
      const config = await decryptBlob(body.blob, body.key, SALT);
      // Un axe non utilise ne doit pas fermer la lecture du blob aux instances anterieures.
      assertEquals(config.v < 6, true, JSON.stringify(ipFilters));
    }
  } finally {
    clearEnv();
  }
});

test("AC-68.3: une entree hors dialecte est refusee en 400 invalid_ip_filter", async () => {
  setEnv();
  try {
    for (const entry of ["203.0.113.7/24", "runner.example.com", "0.0.0.0/0", "203.0.113.7"]) {
      const res = await generate({ ipFilters: [entry] });
      assertEquals(res.status, 400, entry);
      const body = await res.json();
      assertEquals(body.error, "invalid_ip_filter", entry);
      // Le message doit etre actionnable : il nomme l'entree fautive.
      assertStringIncludes(body.message, entry);
    }
  } finally {
    clearEnv();
  }
});

test("AC-68.5: les espaces autour d'une entree sont tolerants a la saisie", async () => {
  setEnv();
  try {
    const res = await generate({ ipFilters: ["  203.0.113.0/24  ", "\t2001:db8::/32"] });
    assertEquals(res.status, 200);
    const body = await res.json();
    const config = await decryptBlob(body.blob, body.key, SALT);
    // Les entrees sont stockees sans espaces : sinon le plafond de 64 caracteres et la
    // detection de doublons compteraient des espaces.
    assertEquals(config.ipFilters, ["203.0.113.0/24", "2001:db8::/32"]);
  } finally {
    clearEnv();
  }
});

test("AC-63.2: la dix-septieme entree est refusee a la generation", async () => {
  setEnv();
  try {
    const filters = Array.from({ length: MAX_IP_FILTERS + 1 }, (_, i) => `203.0.${i}.0/24`);
    const res = await generate({ ipFilters: filters });
    assertEquals(res.status, 400);
    const body = await res.json();
    assertEquals(body.error, "invalid_ip_filter");
    assertStringIncludes(body.message, String(MAX_IP_FILTERS));
  } finally {
    clearEnv();
  }
});

test("AC-68.6: /api/decode rend la liste sans la redacter", async () => {
  setEnv();
  try {
    const gen = await (await generate({ ipFilters: ["203.0.113.0/24"] })).json();
    const res = await app.request("/api/decode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blob: gen.blob, key: gen.key }),
    });
    assertEquals(res.status, 200);
    const body = await res.json();
    // Une plage d'adresses n'est pas un secret d'authentification : la redacter
    // empecherait l'auteur de relire ce qu'il a genere, sans rien proteger.
    assertEquals(body.ipFilters, ["203.0.113.0/24"]);
    // Contraste : le token l'est, lui. La liste n'est pas traitee comme un secret.
    assertEquals(body.tokenRedacted.includes("tk-test"), false);
    assertEquals(JSON.stringify(body).includes("tk-test"), false);
  } finally {
    clearEnv();
  }
});

test("AC-68.7: l'URL de partage transporte la liste, jamais le token", async () => {
  setEnv();
  try {
    const encodeRes = await app.request("/api/share/encode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "https://api.mock.local",
        auth: "bearer",
        scopes: ["GET:/v1/apps"],
        ipFilters: ["203.0.113.0/24", "2001:db8::/32"],
        ttl: 3600,
      }),
    });
    assertEquals(encodeRes.status, 200);
    const { encoded } = await encodeRes.json();
    assertEquals(encoded.includes("tk-test"), false);

    const decodeRes = await app.request("/api/share/decode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ encoded }),
    });
    assertEquals(decodeRes.status, 200);
    const shared = await decodeRes.json();
    // La liste traverse le partage : sans elle, celui qui reprend la config regenere un
    // blob sans filtre et croit avoir repris la configuration a l'identique.
    assertEquals(shared.ipFilters, ["203.0.113.0/24", "2001:db8::/32"]);
  } finally {
    clearEnv();
  }
});

test("AC-68.8: une liste absente ne cree pas de champ dans l'URL de partage", async () => {
  setEnv();
  try {
    const encodeRes = await app.request("/api/share/encode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "https://api.mock.local",
        auth: "bearer",
        scopes: ["GET:/v1/apps"],
        ttl: 3600,
      }),
    });
    const { encoded } = await encodeRes.json();
    const decodeRes = await app.request("/api/share/decode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ encoded }),
    });
    const shared = await decodeRes.json();
    assertEquals(shared.ipFilters, undefined);
  } finally {
    clearEnv();
  }
});

test("AC-68.10: la generation refuse une liste hors dialecte avant tout appel sortant", async () => {
  setEnv();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as typeof fetch;
  try {
    const res = await generate({ ipFilters: ["runner.example.com"] });
    assertEquals(res.status, 400);
    assertEquals(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    clearEnv();
  }
});

test("AC-66.15: allowAnyOrigin n'est pas serialise quand la liste est vide", async () => {
  setEnv();
  try {
    for (const ipFilters of [undefined, []]) {
      const res = await generate({
        ipFilters,
        logs: { enabled: true, detailed: false, allowAnyOrigin: true },
      });
      assertEquals(res.status, 200);
      const body = await res.json();
      const config = await decryptBlob(body.blob, body.key, SALT);
      assertExists(config.logs);
      // Un champ qui dispenserait d'un controle qui n'a pas lieu n'occupe pas de place dans
      // un blob plafonne a 4096 caracteres.
      assertEquals(config.logs.allowAnyOrigin, undefined, JSON.stringify(ipFilters));
    }
  } finally {
    clearEnv();
  }
});

test("AC-66.15: allowAnyOrigin est serialise quand la liste existe", async () => {
  setEnv();
  try {
    const res = await generate({
      ipFilters: ["203.0.113.0/24"],
      logs: { enabled: true, detailed: false, allowAnyOrigin: true },
    });
    const body = await res.json();
    const config = await decryptBlob(body.blob, body.key, SALT);
    assertEquals(config.logs?.allowAnyOrigin, true);
  } finally {
    clearEnv();
  }
});

test("AC-68.11: le plafond du blob tient compte de la liste dans son diagnostic", async () => {
  setEnv();
  try {
    // Seize plages IPv6 longues plus des scopes volumineux : le refus doit nommer la liste
    // comme contributeur, sinon l'auteur raccourcit les scopes sans comprendre.
    const filters = Array.from(
      { length: MAX_IP_FILTERS },
      (_, i) => `2001:0db8:${i.toString(16).padStart(4, "0")}:0000::/64`,
    );
    // Le JSON est gzippe avant la mesure : des scopes repetitifs tombent sous le plafond.
    // Les UUID ne se compressent pas, le depassement est donc reel.
    const scopes = Array.from(
      { length: 300 },
      (_, i) =>
        `GET:/v1/apps/${crypto.randomUUID()}-${crypto.randomUUID()}-${i}/containers/${crypto.randomUUID()}/restart`,
    );
    const res = await generate({ ipFilters: filters, scopes });
    assertEquals(res.status, 400);
    const body = await res.json();
    assertEquals(body.error, "blob_too_large");
    assertStringIncludes(body.message.toLowerCase(), "ip");
  } finally {
    clearEnv();
  }
});

test("AC-63.18: un tableau vide est omis a la serialisation", async () => {
  setEnv();
  try {
    // Un champ sans effet n'occupe pas de place dans un blob plafonne a 4096 caracteres, et
    // son absence evite qu'un lecteur du blob croie a une liste en vigueur.
    for (const ipFilters of [undefined, []]) {
      const res = await generate({ ipFilters });
      const body = await res.json();
      const config = (await decryptBlob(body.blob, body.key, SALT)) as unknown as Record<
        string,
        unknown
      >;
      assertEquals("ipFilters" in config, false, JSON.stringify(ipFilters));
    }
  } finally {
    clearEnv();
  }
});

test("AC-63.19: une cle mal orthographiee est refusee et nommee, jamais ignoree", async () => {
  setEnv();
  try {
    // Une faute de frappe sur le nom du champ produirait un blob sans filtre, en 200, que son
    // auteur croit filtre. Le silence est le defaut : la requete est refusee en 400.
    for (const typo of ["ipFilterz", "ipFilter", "ipfilters"]) {
      const res = await generate({ [typo]: ["203.0.113.0/24"] });
      assertEquals(res.status, 400, typo);
      const body = await res.json();
      assertEquals(body.error, "unknown_field", typo);
      assertStringIncludes(body.message, typo);
    }

    const ok = await generate({ ipFilters: ["203.0.113.0/24"] });
    assertEquals(ok.status, 200);
    const body = await ok.json();
    const config = await decryptBlob(body.blob, body.key, SALT);
    assertEquals(config.v, 6);
    assertEquals(config.ipFilters, ["203.0.113.0/24"]);
  } finally {
    clearEnv();
  }
});

test("AC-63.20: PARITE, le plafond de seize est le meme aux deux bouts", async () => {
  setEnv();
  try {
    // Le salt est public, donc un blob se forge hors ligne : un plafond tenu seulement a la
    // generation ne protegerait rien. Les deux bornes sont derivees du comportement reel et
    // non d'une constante recopiee.
    const sixteen = Array.from({ length: MAX_IP_FILTERS }, (_, i) => `203.0.${i}.0/24`);
    const ok = await generate({ ipFilters: sixteen });
    assertEquals(ok.status, 200);
    const body = await ok.json();
    const config = await decryptBlob(body.blob, body.key, SALT);
    assertEquals(config.ipFilters?.length, MAX_IP_FILTERS);

    const seventeen = [...sixteen, "203.0.200.0/24"];
    const refused = await generate({ ipFilters: seventeen });
    assertEquals(refused.status, 400);
    // Et le meme nombre est refuse au dechiffrement : couvert par blob-v6.test.ts, qui forge
    // le blob sans passer par la generation.
    assertEquals((await refused.json()).error, "invalid_ip_filter");
  } finally {
    clearEnv();
  }
});

test("AC-63.13: un identifiant de zone est refuse dans une entree generee", async () => {
  setEnv();
  try {
    for (const entry of ["fe80::1%eth0/64", "fe80::%25eth0/10"]) {
      const res = await generate({ ipFilters: [entry] });
      assertEquals(res.status, 400, entry);
      assertEquals((await res.json()).error, "invalid_ip_filter", entry);
    }
  } finally {
    clearEnv();
  }
});
