import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import { resolveClientIp } from "../../../src/net/client-ip.ts";
import type { ClientIpResolution } from "../../../src/middleware/ip-filter.ts";

// Serie AC-60 : resolution de l'adresse source (ADR-0012 D4). Une seule implementation sert
// le filtre d'acces et le journal, et c'est la raison pour laquelle elle est testee a ce
// niveau : l'integration paierait une derivation PBKDF2 par cas pour la meme assertion.

const PEER = "198.51.100.7";

function hdrs(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

// Headers.get agrege les occurrences multiples en les joignant par « , ». Passer par la
// vraie classe plutot que par un faux est ce qui donne sa valeur a AC-60.15.
function realHeaders(pairs: [string, string][]): Headers {
  const headers = new Headers();
  for (const [name, value] of pairs) headers.append(name, value);
  return headers;
}

function withHops<T>(hops: string | null, body: () => T): T {
  const previous = process.env.FGP_TRUSTED_PROXY_HOPS;
  if (hops === null) delete process.env.FGP_TRUSTED_PROXY_HOPS;
  else process.env.FGP_TRUSTED_PROXY_HOPS = hops;
  try {
    return body();
  } finally {
    if (previous === undefined) delete process.env.FGP_TRUSTED_PROXY_HOPS;
    else process.env.FGP_TRUSTED_PROXY_HOPS = previous;
  }
}

function establishedIp(resolution: ClientIpResolution): string | null {
  return resolution.kind === "established" ? resolution.ip : null;
}

function unresolvedReason(resolution: ClientIpResolution): string | null {
  return resolution.kind === "unresolved" ? resolution.reason : null;
}

test("AC-60.1: zero saut declare et aucun en-tete, l'adresse du pair fait foi", () => {
  withHops(null, () => {
    assertEquals(establishedIp(resolveClientIp(hdrs({}), PEER)), PEER);
  });
  // La variable absente et la variable a zero doivent se comporter a l'identique.
  withHops("0", () => {
    assertEquals(establishedIp(resolveClientIp(hdrs({}), PEER)), PEER);
  });
});

test("AC-60.2: zero saut declare et X-Forwarded-For present, aucune adresse resolue", () => {
  withHops("0", () => {
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.7" }), PEER);
    assertEquals(resolution.kind, "unresolved");
    assertEquals(unresolvedReason(resolution), "untrusted_provenance");
    // L'adresse du pair n'est pas retenue en repli, meme si elle reste connue.
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.3: zero saut declare et X-Real-IP seul, aucune adresse resolue", () => {
  withHops("0", () => {
    const resolution = resolveClientIp(hdrs({ "x-real-ip": "203.0.113.7" }), PEER);
    assertEquals(unresolvedReason(resolution), "untrusted_provenance");
  });
});

test("AC-60.4: zero saut declare et en-tete present mais vide, aucune adresse resolue", () => {
  withHops("0", () => {
    // Le piege : tester la verite de la valeur plutot que la presence de l'en-tete confond
    // ce cas avec AC-60.1 et retombe sur le pair. La spec dit « present meme vide ».
    for (const headers of [hdrs({ "x-forwarded-for": "" }), hdrs({ "x-real-ip": "" })]) {
      const resolution = resolveClientIp(headers, PEER);
      assertEquals(resolution.kind, "unresolved");
      assertEquals(unresolvedReason(resolution), "untrusted_provenance");
    }
  });
});

test("AC-60.5: zero saut declare et les deux en-tetes presents, aucune adresse resolue", () => {
  withHops("0", () => {
    const resolution = resolveClientIp(
      hdrs({ "x-forwarded-for": "203.0.113.7", "x-real-ip": "198.51.100.1" }),
      PEER,
    );
    assertEquals(unresolvedReason(resolution), "untrusted_provenance");
  });
});

test("AC-60.6: un saut declare, la premiere entree en partant de la droite", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(
      hdrs({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }),
      "10.0.0.1",
    );
    assertEquals(establishedIp(resolution), "203.0.113.7");
  });
});

test("AC-60.7: deux sauts declares, la deuxieme entree en partant de la droite", () => {
  withHops("2", () => {
    const resolution = resolveClientIp(
      hdrs({ "x-forwarded-for": "1.2.3.4, 203.0.113.7, 198.51.100.9" }),
      "10.0.0.1",
    );
    assertEquals(establishedIp(resolution), "203.0.113.7");
  });
});

test("AC-60.8: un saut declare et une liste d'un seul element, cette entree est retenue", () => {
  withHops("1", () => {
    // La liste est juste assez longue pour un saut : ce n'est pas un cas de refus. Le
    // critere AC-45.13 decrivait ici un repli vers l'adresse du pair qui n'a jamais existe.
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.7" }), PEER);
    assertEquals(establishedIp(resolution), "203.0.113.7");
  });
});

test("AC-60.9: deux sauts declares et une liste d'un seul element, aucune adresse resolue", () => {
  withHops("2", () => {
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.7" }), PEER);
    assertEquals(unresolvedReason(resolution), "forwarded_insufficient");
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.10: sauts declares et X-Forwarded-For absent, aucun repli sur le pair", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(hdrs({}), PEER);
    assertEquals(unresolvedReason(resolution), "forwarded_insufficient");
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.11: sauts declares, X-Real-IP n'est jamais consulte", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(hdrs({ "x-real-ip": "203.0.113.7" }), PEER);
    assertEquals(unresolvedReason(resolution), "forwarded_insufficient");
    // Ni l'en-tete, ni le pair : des que des sauts sont declares, X-Real-IP sort du modele.
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.12: sauts declares et X-Forwarded-For present mais vide, aucune adresse resolue", () => {
  withHops("1", () => {
    const resolution = resolveClientIp(
      hdrs({ "x-forwarded-for": "", "x-real-ip": "203.0.113.7" }),
      PEER,
    );
    assertEquals(unresolvedReason(resolution), "forwarded_insufficient");
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.13: sauts declares et liste reduite a des separateurs, aucune adresse resolue", () => {
  withHops("1", () => {
    for (const value of [", ,", ",", " , , "]) {
      const resolution = resolveClientIp(hdrs({ "x-forwarded-for": value }), PEER);
      assertEquals(unresolvedReason(resolution), "forwarded_insufficient", value);
    }
  });
});

test("AC-60.14: espaces et virgules surnumeraires, l'index compte sur la liste nettoyee", () => {
  withHops("1", () => {
    // Une virgule finale posee par un proxy decalerait la lecture d'un cran et ferait
    // retenir l'entree ecrite par l'appelant si le nettoyage venait apres le calcul.
    const resolution = resolveClientIp(
      hdrs({ "x-forwarded-for": "  1.2.3.4 ,, 203.0.113.7  ," }),
      "10.0.0.1",
    );
    assertEquals(establishedIp(resolution), "203.0.113.7");
  });
});

test("AC-60.15: en-tete X-Forwarded-For repete, les valeurs forment une seule liste", () => {
  withHops("1", () => {
    const headers = realHeaders([
      ["x-forwarded-for", "1.2.3.4"],
      ["x-forwarded-for", "203.0.113.7"],
    ]);
    // Prendre une seule occurrence ferait retenir une valeur de la partie gauche.
    assertEquals(establishedIp(resolveClientIp(headers, "10.0.0.1")), "203.0.113.7");
  });
});

test("AC-60.16: entree retenue qui n'est pas une adresse, aucune adresse resolue", () => {
  withHops("1", () => {
    // La lecture ne glisse pas vers l'entree voisine : glisser laisserait l'appelant
    // choisir l'index en inserant une entree invalide.
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "1.2.3.4, not-an-ip" }), PEER);
    assertEquals(unresolvedReason(resolution), "invalid_address");
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.17: le port accole est ignore, parce qu'un proxy reel en ecrit", () => {
  withHops("1", () => {
    const cases: [string, string][] = [
      ["203.0.113.7:48512", "203.0.113.7"],
      ["[2001:db8::1]:48512", "2001:db8::1"],
      ["[2001:db8::1]", "2001:db8::1"],
      ["[::ffff:203.0.113.7]:443", "203.0.113.7"],
    ];
    for (const [written, expected] of cases) {
      const resolution = resolveClientIp(hdrs({ "x-forwarded-for": written }), "10.0.0.1");
      assertEquals(establishedIp(resolution), expected, written);
    }
  });
});

test("AC-60.21: un port malforme ne resout pas, et ne fait pas glisser la lecture", () => {
  withHops("1", () => {
    // La tolerance porte sur une forme nommee, pas sur tout ce qui ressemble a une adresse
    // suivie de bruit : c'est une valeur que l'appelant ecrit.
    for (const value of [
      "203.0.113.7:",
      "203.0.113.7:abc",
      "203.0.113.7:123456",
      "[2001:db8::1",
      "[2001:db8::1]x",
      "[2001:db8::1]:",
    ]) {
      const resolution = resolveClientIp(hdrs({ "x-forwarded-for": value }), PEER);
      assertEquals(unresolvedReason(resolution), "invalid_address", value);
    }
  });
});

test("AC-60.18: FGP_TRUSTED_PROXY_HOPS qui n'est pas une suite de chiffres decimaux retombe a zero saut", () => {
  // Une valeur illisible ne vaut jamais opt-in : le comportement doit etre celui de zero
  // saut, donc le refus d'AC-60.2 des qu'un en-tete de provenance est present. Les formes
  // que Number() tire en entier (0x1, 1e1, +1, 1.0, blancs, 0b1) sont des valeurs illisibles
  // comme les autres : readEnvInt ne retient que des chiffres decimaux (AC-58.18).
  for (const value of [
    "-1",
    "-2",
    "1.5",
    "abc",
    "",
    " ",
    "NaN",
    "Infinity",
    "0x1",
    "1e1",
    "+1",
    "1.0",
    " 1 ",
    "0b1",
  ]) {
    withHops(value, () => {
      assertEquals(
        unresolvedReason(resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.7" }), PEER)),
        "untrusted_provenance",
        value,
      );
      assertEquals(establishedIp(resolveClientIp(hdrs({}), PEER)), PEER, value);
    });
  }
});

test("AC-60.18: une ecriture numerique de dix ne declare pas dix sauts, l'appelant ne choisit pas l'adresse", () => {
  // Dix sauts declares sur onze entrees feraient lire la deuxieme, que l'appelant ecrit : la
  // partie gauche de la liste n'appartient a aucune infrastructure. Une liste trop courte
  // masquerait le defaut en tombant sur forwarded_insufficient, d'ou les onze entrees.
  const forged = [
    "9.9.9.9",
    "198.51.100.200",
    "1.1.1.1",
    "1.1.1.2",
    "1.1.1.3",
    "1.1.1.4",
    "1.1.1.5",
    "1.1.1.6",
    "1.1.1.7",
    "1.1.1.8",
    "1.1.1.9",
  ].join(", ");
  for (const value of ["1e1", "0xA", " 10 "]) {
    withHops(value, () => {
      const resolution = resolveClientIp(hdrs({ "x-forwarded-for": forged }), PEER);
      assertEquals(unresolvedReason(resolution), "untrusted_provenance", value);
      assertEquals(establishedIp(resolution), null, value);
    });
  }
  withHops("10", () => {
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": forged }), PEER);
    assertEquals(establishedIp(resolution), "198.51.100.200", "dix ecrit en decimal reste dix");
  });
});

test("AC-60.19: pair illisible, zero saut, aucun en-tete, aucune adresse resolue", () => {
  withHops(null, () => {
    // La chaine vide ne doit pas franchir le filtre comme si elle etait une adresse.
    const resolution = resolveClientIp(hdrs({}), "");
    assertEquals(unresolvedReason(resolution), "no_peer");
    assertEquals(establishedIp(resolution), null);
  });
});

test("AC-60.19: un pair illisible ne resout pas davantage avec des sauts declares", () => {
  withHops("1", () => {
    assertEquals(unresolvedReason(resolveClientIp(hdrs({}), "")), "forwarded_insufficient");
  });
});

test("AC-65.5: l'adresse du pair n'est portee que lorsqu'elle est publique", () => {
  withHops(null, () => {
    // Garantie portee par le type et non par la discipline des appelants : derriere le
    // routeur d'un hebergeur, l'adresse du pair decrit l'adressage interne de
    // l'infrastructure, et elle ne part pas vers un appelant anonyme.
    for (const peer of ["10.0.0.1", "192.168.1.4", "127.0.0.1", "::1", "169.254.1.1"]) {
      const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "1.2.3.4" }), peer);
      assertEquals(resolution.kind === "unresolved" && resolution.publicPeer, null, peer);
    }
    const publicPeer = resolveClientIp(hdrs({ "x-forwarded-for": "1.2.3.4" }), "198.51.100.7");
    assertEquals(publicPeer.kind === "unresolved" && publicPeer.publicPeer, "198.51.100.7");
  });
});

test("AC-62.2: une IPv4 mappee est normalisee des la resolution", () => {
  withHops(null, () => {
    // La normalisation a lieu une fois, a la resolution : le filtre et le journal recoivent
    // alors la meme adresse, quelle que soit la pile d'ecoute du serveur.
    assertEquals(establishedIp(resolveClientIp(hdrs({}), "::ffff:203.0.113.7")), "203.0.113.7");
  });
  withHops("1", () => {
    const resolution = resolveClientIp(hdrs({ "x-forwarded-for": "::ffff:203.0.113.7" }), "");
    assertEquals(establishedIp(resolution), "203.0.113.7");
  });
});

test("AC-60.20: STRUCTUREL, une seule implementation sert le filtre et les journaux", async () => {
  // Deux implementations divergeraient, et la divergence serait invisible : le journal
  // nommerait une adresse pendant que le filtre en compare une autre. La garantie se tient
  // par la structure, pas par une assertion de comportement qui passerait sur les deux.
  const read = async (path: string) =>
    await (await import("node:fs/promises")).readFile(new URL(path, import.meta.url), "utf8");

  const logsIp = await read("../../../src/logs/ip.ts");
  // src/logs/ip.ts ne garde que les derivations du journal : il ne lit aucun en-tete et ne
  // connait pas le contexte de la requete.
  for (const forbidden of ["x-forwarded-for", "x-real-ip", "getConnInfo", "remoteAddr"]) {
    assertEquals(logsIp.includes(forbidden), false, `src/logs/ip.ts mentionne ${forbidden}`);
  }
  assertEquals(logsIp.includes("trustedProxyHops"), false);

  // Les deux consommateurs passent par le meme point d'entree.
  for (const path of ["../../../src/middleware/proxy.ts", "../../../src/routes/logs.tsx"]) {
    const source = await read(path);
    assertEquals(source.includes("resolveRequestIp"), true, path);
    assertEquals(source.includes("net/client-ip.ts"), true, path);
  }

  // Et la capture du journal derive son prefixe de la meme resolution, au lieu de relire
  // l'adresse pour son compte.
  const proxy = await read("../../../src/middleware/proxy.ts");
  assertEquals(proxy.includes("logIpPrefix"), true);
});
