import { test } from "node:test";

import { assertEquals } from "../_assert.ts";
import { type EnvName, readEnv, readEnvFlag, readEnvInt } from "../../src/env.ts";
import { readLogsConfig } from "../../src/logs/config.ts";
import { trustedProxyHops } from "../../src/net/client-ip.ts";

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
      assertEquals(readEnvInt("FGP_LOGS_BUFFER_NETWORK", 42, 1), expected, `raw=${raw}`);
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
      assertEquals(readEnvInt("FGP_TRUSTED_PROXY_HOPS", 0, 0), expected, `raw=${raw}`);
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
      assertEquals(readEnvInt("FGP_TRUSTED_PROXY_HOPS", 42, 1), 42, "minimum 1");
      assertEquals(readEnvInt("FGP_TRUSTED_PROXY_HOPS", 42, 0), 42, "minimum 0");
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
