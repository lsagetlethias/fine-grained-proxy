import { test } from "node:test";

import { assertEquals } from "../_assert.ts";
import { type EnvName, readEnv, readEnvFlag, readEnvInt } from "../../src/env.ts";
import {
  type LogsConfig,
  MAX_BUFFER_DETAILED,
  MAX_BUFFER_NETWORK,
  MAX_DETAILED_KB,
  MAX_INACTIVITY_MIN,
  readLogsConfig,
} from "../../src/logs/config.ts";
import { MAX_BUFFERED_BODY } from "../../src/middleware/proxy.ts";
import { trustedProxyHops } from "../../src/net/client-ip.ts";

const LOGS_ENV_NAMES = [
  "FGP_LOGS_BUFFER_NETWORK",
  "FGP_LOGS_BUFFER_DETAILED",
  "FGP_LOGS_INACTIVITY_MIN",
  "FGP_LOGS_DETAILED_MAX_KB",
] as const;

function withEnv(name: EnvName, value: string | null) {
  if (value === null) delete process.env[name];
  else process.env[name] = value;
}

test("AC-58.11: readEnvInt retient un entier decimal au moins egal au minimum, le reste retombe sur le defaut", () => {
  const cases: [string | null, number][] = [
    [null, 42],
    ["", 42],
    ["abc", 42],
    ["1.5", 42],
    ["Infinity", 42],
    ["-3", 42],
    ["0", 42],
    ["7", 7],
    ["007", 7],
    ["010", 10],
  ];
  try {
    for (const [raw, expected] of cases) {
      withEnv("FGP_LOGS_BUFFER_NETWORK", raw);
      assertEquals(readEnvInt("FGP_LOGS_BUFFER_NETWORK", 42, 1, 1000), expected, `raw=${raw}`);
    }
  } finally {
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
  }
});

test("AC-58.12: a min 0, zero est retenu et le negatif retombe sur le defaut", () => {
  const cases: [string | null, number][] = [
    [null, 0],
    ["", 0],
    ["0", 0],
    ["-1", 0],
    ["2", 2],
    ["2.5", 0],
  ];
  try {
    for (const [raw, expected] of cases) {
      withEnv("FGP_TRUSTED_PROXY_HOPS", raw);
      assertEquals(readEnvInt("FGP_TRUSTED_PROXY_HOPS", 0, 0, 16), expected, `raw=${raw}`);
      assertEquals(trustedProxyHops(), expected, `trustedProxyHops raw=${raw}`);
    }
  } finally {
    withEnv("FGP_TRUSTED_PROXY_HOPS", null);
  }
});

test("AC-58.13: readEnvFlag ne vaut vrai que sur la chaine 1", () => {
  try {
    withEnv("FGP_LOGS_BUFFER_NETWORK", "1");
    assertEquals(readEnvFlag("FGP_LOGS_BUFFER_NETWORK"), true);
    for (const raw of ["", "0", "true", "yes", "11"]) {
      withEnv("FGP_LOGS_BUFFER_NETWORK", raw);
      assertEquals(readEnvFlag("FGP_LOGS_BUFFER_NETWORK"), false, `raw=${raw}`);
    }
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
    assertEquals(readEnvFlag("FGP_LOGS_BUFFER_NETWORK"), false);
  } finally {
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
  }
});

// Le jour ou quelqu'un ajoutera un cache dans src/env.ts pour « economiser » un appel, ces
// trois assertions tomberont. C'est le but : 34 fichiers de test basculent les memes
// variables dans un processus unique, un cache ferait dependre le resultat de leur ordre.
test("AC-58.14: aucune valeur d'environnement n'est memoisee", () => {
  try {
    withEnv("FGP_TRUSTED_PROXY_HOPS", "1");
    assertEquals(readEnv("FGP_TRUSTED_PROXY_HOPS"), "1");
    assertEquals(trustedProxyHops(), 1);

    withEnv("FGP_TRUSTED_PROXY_HOPS", "3");
    assertEquals(readEnv("FGP_TRUSTED_PROXY_HOPS"), "3");
    assertEquals(trustedProxyHops(), 3);

    withEnv("FGP_TRUSTED_PROXY_HOPS", null);
    assertEquals(readEnv("FGP_TRUSTED_PROXY_HOPS"), undefined);
    assertEquals(trustedProxyHops(), 0);
  } finally {
    withEnv("FGP_TRUSTED_PROXY_HOPS", null);
  }
});

test("AC-58.15: la config logs se relit a chaque appel, elle n'est pas figee", () => {
  try {
    withEnv("FGP_LOGS_BUFFER_NETWORK", "7");
    assertEquals(readLogsConfig().bufferNetwork, 7);
    withEnv("FGP_LOGS_BUFFER_NETWORK", "9");
    assertEquals(readLogsConfig().bufferNetwork, 9);
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
    assertEquals(readLogsConfig().bufferNetwork, 50);
  } finally {
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
  }
});

// Une forme par cas : un echec nomme la forme qui a repasse, pas une boucle anonyme.
const REFUSED_FORMS: [label: string, raw: string][] = [
  ["des blancs autour", " 7 "],
  ["un saut de ligne final", "7\n"],
  ["une tabulation initiale", "\t7"],
  ["un espace seul", " "],
  ["un saut de ligne seul", "\n"],
  ["le signe plus", "+7"],
  ["le zero negatif", "-0"],
  ["un exposant", "1e1"],
  ["un exposant en majuscule", "1E1"],
  ["un exposant signe", "1e+1"],
  ["un exposant qui deborde", "1e400"],
  ["une mantisse sans entier et un exposant", ".7e1"],
  ["l'hexadecimal", "0x10"],
  ["l'hexadecimal en majuscule", "0X10"],
  ["le binaire", "0b11"],
  ["l'octal", "0o17"],
  ["une decimale nulle", "7.0"],
  ["un point final", "7."],
  ["un separateur de milliers", "1_0"],
  ["des chiffres arabes-indic", "\u0661\u0660"],
  ["des chiffres pleine chasse", "\uFF11\uFF10"],
  ["NaN", "NaN"],
  ["un entier que le double arrondit", "9007199254740993"],
  ["un entier au-dela de 2^53", "100000000000000000000"],
];

for (const [label, raw] of REFUSED_FORMS) {
  test(`AC-58.18: readEnvInt refuse ${label}`, () => {
    try {
      withEnv("FGP_TRUSTED_PROXY_HOPS", raw);
      assertEquals(readEnvInt("FGP_TRUSTED_PROXY_HOPS", 42, 1, 16), 42, "minimum 1");
      assertEquals(readEnvInt("FGP_TRUSTED_PROXY_HOPS", 42, 0, 16), 42, "minimum 0");
      assertEquals(trustedProxyHops(), 0, "trustedProxyHops");
    } finally {
      withEnv("FGP_TRUSTED_PROXY_HOPS", null);
    }
  });
}

test("AC-58.18: les quatre reglages logs retombent sur leur defaut face a une forme refusee", () => {
  const names = [
    "FGP_LOGS_BUFFER_NETWORK",
    "FGP_LOGS_BUFFER_DETAILED",
    "FGP_LOGS_INACTIVITY_MIN",
    "FGP_LOGS_DETAILED_MAX_KB",
  ] as const;
  try {
    for (const raw of ["1e1", "0x10", " 7 "]) {
      for (const name of names) withEnv(name, raw);
      const config = readLogsConfig();
      assertEquals(config.bufferNetwork, 50, `bufferNetwork raw=${raw}`);
      assertEquals(config.bufferDetailed, 10, `bufferDetailed raw=${raw}`);
      assertEquals(config.inactivityMin, 10, `inactivityMin raw=${raw}`);
      assertEquals(config.detailedMaxKb, 32, `detailedMaxKb raw=${raw}`);
    }
  } finally {
    for (const name of names) withEnv(name, null);
  }
});

test("readEnvInt refuse une valeur au-dessus du plafond et retombe sur le defaut", () => {
  const cases: [string, number][] = [
    ["1", 1],
    ["9", 9],
    ["10", 10],
    ["11", 42],
    ["12", 42],
    // La forme reste honnete, c'est le plafond qui refuse : c'est tout l'objet du parametre.
    ["9007199254740991", 42],
  ];
  try {
    for (const [raw, expected] of cases) {
      withEnv("FGP_LOGS_BUFFER_NETWORK", raw);
      assertEquals(readEnvInt("FGP_LOGS_BUFFER_NETWORK", 42, 1, 10), expected, `raw=${raw}`);
    }
  } finally {
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
  }
});

test("readEnvInt accepte un intervalle reduit a une seule valeur", () => {
  try {
    withEnv("FGP_LOGS_BUFFER_NETWORK", "5");
    assertEquals(readEnvInt("FGP_LOGS_BUFFER_NETWORK", 42, 5, 5), 5);
    withEnv("FGP_LOGS_BUFFER_NETWORK", "6");
    assertEquals(readEnvInt("FGP_LOGS_BUFFER_NETWORK", 42, 5, 5), 42);
    withEnv("FGP_LOGS_BUFFER_NETWORK", "4");
    assertEquals(readEnvInt("FGP_LOGS_BUFFER_NETWORK", 42, 5, 5), 42);
  } finally {
    withEnv("FGP_LOGS_BUFFER_NETWORK", null);
  }
});

// Un plafond pose sous le defaut du meme reglage ferait retomber ce reglage sur une valeur
// que le plafond refuse : incoherence muette, et seule une relecture la verrait.
test("chaque defaut des reglages logs tient dans ses propres bornes", () => {
  for (const name of LOGS_ENV_NAMES) withEnv(name, null);
  const cfg = readLogsConfig();
  const bounds: [string, number, number][] = [
    ["bufferNetwork", cfg.bufferNetwork, MAX_BUFFER_NETWORK],
    ["bufferDetailed", cfg.bufferDetailed, MAX_BUFFER_DETAILED],
    ["inactivityMin", cfg.inactivityMin, MAX_INACTIVITY_MIN],
    ["detailedMaxKb", cfg.detailedMaxKb, MAX_DETAILED_KB],
  ];
  for (const [label, value, max] of bounds) {
    if (value < 1 || value > max) {
      throw new Error(`${label}: defaut ${value} hors de [1, ${max}]`);
    }
  }
});

// Le plafond du body detailed n'est pas un nombre choisi : c'est le plafond de lecture du
// corps bufferise de l'ADR-0010 D7, exprime en Ko. Les deux ne peuvent pas diverger sans
// qu'un reglage d'environnement depasse D7 sur le chemin ou seule la capture lit le corps.
test("le plafond du body detailed vaut exactement MAX_BUFFERED_BODY", () => {
  assertEquals(MAX_DETAILED_KB * 1024, MAX_BUFFERED_BODY);
});

test("les quatre reglages logs acceptent leur plafond et refusent la valeur suivante", () => {
  const cases: [name: EnvName, max: number, read: (c: LogsConfig) => number, def: number][] = [
    ["FGP_LOGS_BUFFER_NETWORK", MAX_BUFFER_NETWORK, (c) => c.bufferNetwork, 50],
    ["FGP_LOGS_BUFFER_DETAILED", MAX_BUFFER_DETAILED, (c) => c.bufferDetailed, 10],
    ["FGP_LOGS_INACTIVITY_MIN", MAX_INACTIVITY_MIN, (c) => c.inactivityMin, 10],
    ["FGP_LOGS_DETAILED_MAX_KB", MAX_DETAILED_KB, (c) => c.detailedMaxKb, 32],
  ];
  for (const [name, max, read, def] of cases) {
    try {
      withEnv(name, String(max));
      assertEquals(read(readLogsConfig()), max, `${name} au plafond`);
      withEnv(name, String(max + 1));
      assertEquals(read(readLogsConfig()), def, `${name} au plafond plus un`);
      withEnv(name, "9007199254740991");
      assertEquals(read(readLogsConfig()), def, `${name} a l'entier maximal`);
    } finally {
      withEnv(name, null);
    }
  }
});

test("FGP_TRUSTED_PROXY_HOPS accepte seize sauts et refuse dix-sept", () => {
  try {
    withEnv("FGP_TRUSTED_PROXY_HOPS", "16");
    assertEquals(trustedProxyHops(), 16);
    withEnv("FGP_TRUSTED_PROXY_HOPS", "17");
    assertEquals(trustedProxyHops(), 0);
    withEnv("FGP_TRUSTED_PROXY_HOPS", "9007199254740991");
    assertEquals(trustedProxyHops(), 0);
  } finally {
    withEnv("FGP_TRUSTED_PROXY_HOPS", null);
  }
});
