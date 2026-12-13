import { test } from "node:test";

import { assertEquals } from "../_assert.ts";
import { resolvePort } from "../../src/main.ts";

function withPort(value: string | null) {
  if (value === null) delete process.env.PORT;
  else process.env.PORT = value;
}

// resolvePort avertit sur la console quand il refuse une valeur : les tests le capturent au
// lieu de le laisser polluer la sortie, et deux d'entre eux verifient qu'il parle.
function capturingWarnings<T>(run: () => T): [T, string[]] {
  const lines: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    return [run(), lines];
  } finally {
    console.warn = original;
  }
}

function portOf(raw: string | null): number {
  withPort(raw);
  return capturingWarnings(resolvePort)[0];
}

test("PORT absent vaut 8000", () => {
  try {
    assertEquals(portOf(null), 8000);
  } finally {
    withPort(null);
  }
});

test("PORT retient un port valide, y compris sous 1024", () => {
  const cases: [string, number][] = [
    ["1", 1],
    // Sous 1024 la liaison demande des privileges, et c'est a l'operateur de le savoir :
    // refuser ici empecherait un conteneur qui les a d'ecouter sur 443.
    ["80", 80],
    ["443", 443],
    ["1024", 1024],
    ["8000", 8000],
    ["65535", 65535],
    ["08000", 8000],
  ];
  try {
    for (const [raw, expected] of cases) {
      assertEquals(portOf(raw), expected, `raw=${raw}`);
    }
  } finally {
    withPort(null);
  }
});

// Le defaut porte par ces formes etait le vrai defaut : Number("") vaut zero, le systeme lit
// zero comme « donne m'en un libre », et l'instance ecoutait sur un port ephemere.
const REFUSED_PORTS: [label: string, raw: string][] = [
  ["la chaine vide", ""],
  ["zero", "0"],
  ["plusieurs zeros", "000"],
  ["un port au-dessus de 65535", "65536"],
  ["un port a cinq chiffres hors plage", "99999"],
  ["un port a six chiffres", "100000"],
  ["l'entier maximal", "9007199254740991"],
  ["un exposant", "1e3"],
  ["l'hexadecimal", "0x1f40"],
  ["des blancs autour", " 8000 "],
  ["un saut de ligne final", "8000\n"],
  ["le signe plus", "+8000"],
  ["un port negatif", "-8000"],
  ["une decimale", "8000.5"],
  ["du texte", "http"],
];

for (const [label, raw] of REFUSED_PORTS) {
  test(`PORT refuse ${label} et retombe sur 8000`, () => {
    try {
      assertEquals(portOf(raw), 8000, `raw=${JSON.stringify(raw)}`);
    } finally {
      withPort(null);
    }
  });
}

test("un PORT refuse est annonce sur la console", () => {
  try {
    withPort("0");
    const [port, warnings] = capturingWarnings(resolvePort);
    assertEquals(port, 8000);
    assertEquals(warnings.length, 1);
    if (!warnings[0].includes("8000")) {
      throw new Error(`l'avertissement ne nomme pas le port retenu : ${warnings[0]}`);
    }
  } finally {
    withPort(null);
  }
});

// L'avertissement sert a diagnostiquer un refus, pas a commenter chaque demarrage : pose sur
// une valeur acceptee, ou sur une forme refusee qui donne quand meme le port voulu, il
// apprendrait a l'operateur a ne plus le lire.
test("un PORT retenu ne declenche aucun avertissement", () => {
  try {
    for (const raw of ["8000", "08000", "3000", " 8000 ", "0x1f40"]) {
      withPort(raw);
      const [, warnings] = capturingWarnings(resolvePort);
      assertEquals(warnings, [], `raw=${JSON.stringify(raw)}`);
    }
  } finally {
    withPort(null);
  }
});
