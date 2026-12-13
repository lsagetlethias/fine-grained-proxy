import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import { restoreQueryFilter, restoreScopeFilters } from "../../../src/ui/client/restore-filters.ts";
import type { RestoreReport } from "../../../src/ui/client/restore-filters.ts";
import { buildScopes } from "../../../src/ui/client/build-scopes.ts";
import type {
  ScopeFiltersData,
  ScopeWithFilters,
  SerializedFilter,
  SerializedQueryFilter,
} from "../../../src/ui/client/types.ts";

const SCOPE = "GET:/v1/items";

function emptyData(): ScopeFiltersData {
  return { bodyFiltersData: {}, queryFiltersData: {} };
}

function scopeWith(queryFilters: SerializedQueryFilter[]): unknown {
  return { methods: ["GET"], pattern: "/v1/items", queryFilters };
}

function roundTrip(queryFilters: SerializedQueryFilter[]): SerializedQueryFilter[] | undefined {
  const data = emptyData();
  const report = restoreScopeFilters([scopeWith(queryFilters)], data);
  assertEquals(report.unsupported, []);
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors, []);
  const entry = built.scopes.find((s): s is ScopeWithFilters => typeof s !== "string");
  return entry?.queryFilters;
}

// L'aller-retour est le seul critere qui compte : ce que le formulaire regenere doit etre ce
// que le blob importe contenait. Une restauration partielle produit un token plus large sous
// le meme bandeau vert qu'une restauration fidele.
test("aller-retour : liste OR de plusieurs valeurs", () => {
  const filters: SerializedQueryFilter[] = [
    {
      param: "status",
      values: [
        { type: "any", value: "open" },
        { type: "any", value: "closed" },
      ],
    },
  ];
  assertEquals(roundTrip(filters), filters);
});

test("aller-retour : exclusion", () => {
  const filters: SerializedQueryFilter[] = [
    {
      param: "force",
      values: [{ type: "not", value: { type: "any", value: "true" } }],
      required: true,
    },
  ];
  assertEquals(roundTrip(filters), filters);
});

test("aller-retour : conjonction, y compris une exclusion imbriquee", () => {
  const filters: SerializedQueryFilter[] = [
    {
      param: "opts",
      values: [
        {
          type: "and",
          value: [
            { type: "stringwildcard", value: "v*" },
            { type: "not", value: { type: "regex", value: "beta" } },
          ],
        },
      ],
    },
  ];
  assertEquals(roundTrip(filters), filters);
});

test("aller-retour : wildcard et required", () => {
  const filters: SerializedQueryFilter[] = [
    {
      param: "trace",
      values: [{ type: "wildcard", value: "*" }],
      required: true,
    },
  ];
  assertEquals(roundTrip(filters), filters);
});

// Les formes que le modele du formulaire ne porte pas. Lues sur values[0], elles revenaient
// amputees et silencieuses ; elles doivent desormais etre nommees.
test("non representable : une exclusion combinee a d'autres valeurs OR", () => {
  const result = restoreQueryFilter({
    param: "status",
    values: [
      { type: "not", value: { type: "any", value: "deleted" } },
      { type: "any", value: "open" },
    ],
  });
  assertEquals(result.ok, false);
});

test("non representable : des types melanges dans la liste OR", () => {
  const result = restoreQueryFilter({
    param: "status",
    values: [
      { type: "any", value: "open" },
      { type: "regex", value: "clo.*" },
    ],
  });
  assertEquals(result.ok, false);
});

test("non representable : une conjonction imbriquee dans une conjonction", () => {
  const result = restoreQueryFilter({
    param: "opts",
    values: [
      {
        type: "and",
        value: [
          { type: "any", value: "a" },
          { type: "and", value: [{ type: "any", value: "b" }] },
        ],
      },
    ],
  });
  assertEquals(result.ok, false);
});

test("le rapport nomme le scope et le parametre non representables", () => {
  const data = emptyData();
  const report = restoreScopeFilters(
    [
      scopeWith([
        {
          param: "status",
          values: [
            { type: "any", value: "open" },
            { type: "regex", value: "clo.*" },
          ],
        },
      ]),
    ],
    data,
  );
  assertEquals(report.unsupported.length, 1);
  assertEquals(report.unsupported[0].includes("status"), true, report.unsupported[0]);
  assertEquals(report.unsupported[0].includes(SCOPE), true, report.unsupported[0]);
  // Rien n'est ecrit a moitie : le scope n'a pas de filtre restaure du tout.
  assertEquals(data.queryFiltersData[SCOPE], undefined);
});

test("un scope v5 importe garde ses queryFilters au lieu de les perdre", () => {
  // L'import ne restaurait aucun filtre : l'auteur croyait reconduire son token et obtenait
  // un blob strictement plus large, pendant que l'interface affirmait la query libre.
  const data = emptyData();
  restoreScopeFilters(
    [
      scopeWith([
        {
          param: "status",
          values: [{ type: "any", value: "open" }],
        },
      ]),
    ],
    data,
  );
  assertEquals(data.queryFiltersData[SCOPE]?.length, 1);
  assertEquals(data.queryFiltersData[SCOPE][0].param, "status");
});

// --- Axe corps ---
//
// Le meme critere que pour l'axe query, et il n'y etait pas applique : la traduction des
// filtres de corps n'avait aucun chemin d'echec, donc « unsupported » ne portait jamais rien
// d'eux. Un lien dont un filtre de corps etait degrade passait sous le bandeau vert, et la
// garde de partage, qui lit ce rapport, autorisait la reecriture du lien.

function scopeWithBody(bodyFilters: SerializedFilter[]): unknown {
  return { methods: ["GET"], pattern: "/v1/items", bodyFilters };
}

function bodyRoundTrip(bodyFilters: SerializedFilter[]): SerializedFilter[] | undefined {
  const data = emptyData();
  const report = restoreScopeFilters([scopeWithBody(bodyFilters)], data);
  assertEquals(report.unsupported, []);
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors, []);
  const entry = built.scopes.find((s): s is ScopeWithFilters => typeof s !== "string");
  return entry?.bodyFilters;
}

function bodyRefusal(bodyFilters: SerializedFilter[]): string[] {
  const data = emptyData();
  const report = restoreScopeFilters([scopeWithBody(bodyFilters)], data);
  // Nomme ET absent du formulaire : l'afficher degrade est exactement le defaut corrige.
  assertEquals(data.bodyFiltersData, {});
  return report.unsupported;
}

// Les valeurs OR suivantes n'etaient accumulees que sous le type « any » : deux motifs
// revenaient reduits au premier, donc un filtre plus permissif que celui qui avait ete partage.
test("aller-retour : liste OR de plusieurs motifs", () => {
  const filters: SerializedFilter[] = [
    {
      objectPath: "name",
      objectValue: [
        { type: "regex", value: "^a" },
        { type: "regex", value: "^b" },
      ],
    },
  ];
  assertEquals(bodyRoundTrip(filters), filters);
});

// Le « not » imbrique dans un « ET » : ses trois champs etaient mis a null et sa valeur passee
// par String(), alors que le panneau sait parfaitement l'afficher.
test("aller-retour : conjonction portant une exclusion", () => {
  const filters: SerializedFilter[] = [
    {
      objectPath: "env",
      objectValue: [
        {
          type: "and",
          value: [
            { type: "stringwildcard", value: "prod-*" },
            { type: "not", value: { type: "any", value: "prod-eu" } },
          ],
        },
      ],
    },
  ];
  assertEquals(bodyRoundTrip(filters), filters);
});

// Le sous-type sous une exclusion etait fige a « text », donc un nombre exclu revenait en
// chaine : « 3 » et 3 ne sont pas la meme contrainte pour le filtre « any », qui compare le
// type JSON.
test("aller-retour : les scalaires gardent leur type JSON, exclusion comprise", () => {
  const filters: SerializedFilter[] = [
    { objectPath: "retries", objectValue: [{ type: "not", value: { type: "any", value: 3 } }] },
    {
      objectPath: "flags",
      objectValue: [
        { type: "any", value: true },
        { type: "any", value: null },
        { type: "any", value: 1.5 },
      ],
    },
  ];
  assertEquals(bodyRoundTrip(filters), filters);
});

test("aller-retour : wildcard et exclusion de motif", () => {
  const filters: SerializedFilter[] = [
    { objectPath: "meta", objectValue: [{ type: "wildcard", value: "*" }] },
    {
      objectPath: "ref",
      objectValue: [{ type: "not", value: { type: "stringwildcard", value: "tmp-*" } }],
    },
  ];
  assertEquals(bodyRoundTrip(filters), filters);
});

// Le repli final reecrivait TOUT type inconnu en stringwildcard, en gardant sa valeur : le
// formulaire affirmait alors une contrainte que le blob ne portait pas.
test("un type inconnu est nomme au lieu de devenir un motif", () => {
  const refusals = bodyRefusal([{ objectPath: "size", objectValue: [{ type: "gt", value: 10 }] }]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "filtre de corps « size »");
  assertStringIncludes(refusals[0], "type « gt » inconnu");
});

// L'exclusion d'une forme composite : String() la reduisait a « [object Object] », que la
// regeneration renvoyait comme valeur exclue.
test("une exclusion composite est nommee au lieu d'etre reduite", () => {
  const refusals = bodyRefusal([
    {
      objectPath: "env",
      objectValue: [{ type: "not", value: { type: "and", value: [{ type: "any", value: "a" }] } }],
    },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "exclusion non representable");
});

test("un melange de types dans la liste OR est refuse, comme sur l'axe query", () => {
  const refusals = bodyRefusal([
    {
      objectPath: "status",
      objectValue: [
        { type: "any", value: "open" },
        { type: "regex", value: "clo.*" },
      ],
    },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "types melanges");
});

// Le formulaire ne porte qu'une de ces formes par filtre : les valeurs qui la suivent
// n'auraient nulle part ou s'afficher.
test("une forme unique combinee a d'autres valeurs OR est refusee", () => {
  const refusals = bodyRefusal([
    {
      objectPath: "meta",
      objectValue: [
        { type: "wildcard", value: "*" },
        { type: "any", value: "x" },
      ],
    },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "combine a d'autres valeurs OR");
});

// Le serveur refuse deja un « any » non scalaire, mais un lien de partage n'est pas un blob :
// il porte le JSON qu'on y a mis.
test("une valeur non scalaire est refusee au lieu de devenir [object Object]", () => {
  const refusals = bodyRefusal([
    { objectPath: "payload", objectValue: [{ type: "any", value: { a: 1 } }] },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "valeur non representable");
});

test("un filtre sans chemin ou sans valeur est nomme au lieu d'etre saute", () => {
  assertEquals(
    bodyRefusal([{ objectPath: "", objectValue: [{ type: "any", value: "x" }] }]).length,
    1,
  );
  assertEquals(bodyRefusal([{ objectPath: "a", objectValue: [] }]).length, 1);
});

// La classe de defaut que ce lot annonce fermer, prise par la porte d'a cote : le texte. Un
// scalaire dont le texte est vide passait la restauration sans un mot, puis buildScopes le
// jetait a la regeneration. Quand il emportait le dernier filtre du scope, celui-ci retombait
// en simple chaine, donc en token qui ne contraint plus du tout le corps, sous bandeau vert.
test("un scalaire a texte vide est refuse au lieu de disparaitre a la regeneration", () => {
  const refusals = bodyRefusal([{ objectPath: "ref", objectValue: [{ type: "any", value: "" }] }]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "filtre de corps « ref »");
  assertStringIncludes(refusals[0], "vide ou bordee d'espaces");
});

test("une exclusion a texte vide est refusee", () => {
  const refusals = bodyRefusal([
    { objectPath: "ref", objectValue: [{ type: "not", value: { type: "any", value: "" } }] },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "valeur exclue vide ou bordee d'espaces");
});

// Le « ET » ressortait reduit a sa seule condition valide : la contrainte se RELACHAIT, ce qui
// est pire que de disparaitre, puisque le formulaire continuait d'en afficher deux.
test("une condition a texte vide ne laisse pas le ET se reduire a l'autre condition", () => {
  const refusals = bodyRefusal([
    {
      objectPath: "env",
      objectValue: [
        {
          type: "and",
          value: [
            { type: "any", value: "" },
            { type: "stringwildcard", value: "prod-*" },
          ],
        },
      ],
    },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "vide ou bordee d'espaces dans un ET");
});

// Le meme trim cote generation : « open » et « open » borde d'espaces ne sont pas la meme
// valeur pour le filtre « any », qui compare le scalaire JSON.
test("un scalaire borde d'espaces est refuse au lieu de revenir trimme", () => {
  const refusals = bodyRefusal([
    { objectPath: "status", objectValue: [{ type: "any", value: " open " }] },
    { objectPath: "name", objectValue: [{ type: "regex", value: " a.b " }] },
  ]);
  assertEquals(refusals.length, 2);
  assertStringIncludes(refusals[0], "filtre de corps « status »");
  assertStringIncludes(refusals[1], "filtre de corps « name »");
});

// Un « wildcard » sans champ « value » : l'aller-retour n'est PAS exact, il pose « * ». Le
// panneau n'affiche aucune valeur pour ce type et buildScopes la reecrit toujours, donc les
// deux formes contraignent la meme chose. C'est la seule inexactitude assumee des deux axes.
test("un wildcard sans valeur revient avec la valeur canonique", () => {
  const forged = JSON.parse(
    '[{"objectPath": "meta", "objectValue": [{"type": "wildcard"}]}]',
  ) as SerializedFilter[];
  assertEquals(bodyRoundTrip(forged), [
    { objectPath: "meta", objectValue: [{ type: "wildcard", value: "*" }] },
  ]);
});

// --- Cle de scope en double ---

// Deux ScopeEntry de memes methodes et meme pattern sont legales et valent un OU : « soit
// cette forme de corps, soit celle-la ». Les deux maps etant indexees par la cle du scope, la
// seconde entree ecrasait la premiere sans un mot, et le token regenere ne portait plus qu'une
// des deux formes. Les fusionner serait pire : le formulaire n'en porte qu'un jeu par cle et
// la regeneration les exigerait toutes.
function scopesWithSameKey(bodyFilters: SerializedFilter[][]): unknown[] {
  return bodyFilters.map((filters) => ({
    methods: ["GET"],
    pattern: "/v1/items",
    bodyFilters: filters,
  }));
}

test("une cle de scope en double est nommee au lieu d'ecraser la premiere entree", () => {
  const data = emptyData();
  const report = restoreScopeFilters(
    scopesWithSameKey([
      [{ objectPath: "a", objectValue: [{ type: "any", value: 1 }] }],
      [{ objectPath: "b", objectValue: [{ type: "any", value: 2 }] }],
    ]),
    data,
  );

  assertEquals(report.unsupported.length, 1);
  assertStringIncludes(report.unsupported[0], "GET:/v1/items");
  assertStringIncludes(report.unsupported[0], "cle de scope en double");

  // La premiere entree reste intacte et la seconde n'entre pas : le formulaire montre ce
  // qu'il sait porter, le rapport nomme ce qu'il ne sait pas.
  assertEquals(data.bodyFiltersData[SCOPE].length, 1);
  assertEquals(data.bodyFiltersData[SCOPE][0].objectPath, "a");
});

test("la cle en double est nommee aussi sur l'axe query", () => {
  const data = emptyData();
  const report = restoreScopeFilters(
    [
      scopeWith([{ param: "page", values: [{ type: "any", value: "1" }] }]),
      scopeWith([{ param: "size", values: [{ type: "any", value: "2" }] }]),
    ],
    data,
  );

  assertEquals(report.unsupported.length, 1);
  assertStringIncludes(report.unsupported[0], "cle de scope en double");
  assertEquals(data.queryFiltersData[SCOPE].length, 1);
  assertEquals(data.queryFiltersData[SCOPE][0].param, "page");
});

// Le cas qui n'ecrase rien et perd quand meme : deux entrees de meme cle portant chacune un
// axe different. Rien ne s'ecrase, mais les deux jeux se retrouvent sous la meme cle, donc
// regeneres en UNE entree qui exige les deux. Le OU du blob devient un ET.
test("deux axes sous la meme cle ne se melangent pas en une seule entree", () => {
  const data = emptyData();
  const report = restoreScopeFilters(
    [
      {
        methods: ["GET"],
        pattern: "/v1/items",
        bodyFilters: [{ objectPath: "a", objectValue: [{ type: "any", value: 1 }] }],
      },
      scopeWith([{ param: "page", values: [{ type: "any", value: "1" }] }]),
    ],
    data,
  );

  assertEquals(report.unsupported.length, 1);
  assertStringIncludes(report.unsupported[0], "cle de scope en double");
  assertEquals(data.queryFiltersData, {});
});

// --- Chemin et parametre bordes d'espaces ---

// resolveObjectPath teste chaque segment par hasOwnProperty : le chemin retrime surveille un
// autre champ, en general absent du corps, donc le filtre ne refuse plus rien.
test("un chemin borde d'espaces est refuse au lieu de revenir trimme", () => {
  const refusals = bodyRefusal([
    { objectPath: " a.b ", objectValue: [{ type: "any", value: "x" }] },
  ]);
  assertEquals(refusals.length, 1);
  assertStringIncludes(refusals[0], "chemin borde d'espaces");
});

test("un nom de parametre borde d'espaces est refuse, comme le chemin de corps", () => {
  const data = emptyData();
  const report = restoreScopeFilters(
    [scopeWith([{ param: " page ", values: [{ type: "any", value: "1" }] }])],
    data,
  );
  assertEquals(report.unsupported.length, 1);
  assertStringIncludes(report.unsupported[0], "nom du parametre borde d'espaces");
  assertEquals(data.queryFiltersData, {});
});

// --- Valeurs non textuelles la ou une chaine est attendue ---

// decodePublicConfig (share.ts) rend le JSON du lien sans validation de schema : tout champ
// peut arriver d'un autre type. Une methode de chaine appelee dessus levait une TypeError qui
// interrompait la restauration ENTIERE, le formulaire deja modifie a moitie, et le catch de
// share-config.ts n'affiche rien. Un refus nomme laisse les entrees suivantes se restaurer,
// et c'est ce second point que chaque cas verifie.
function restoreJson(json: string): { report: RestoreReport; data: ScopeFiltersData } {
  const data = emptyData();
  const report = restoreScopeFilters(JSON.parse(json) as unknown[], data);
  return { report, data };
}

const NEXT_SCOPE = "GET:/v1/other";
const NEXT_ENTRY =
  '{"methods": ["GET"], "pattern": "/v1/other", "queryFilters": [{"param": "page", "values": [{"type": "any", "value": "1"}]}]}';

test("un nom de parametre numerique est refuse sans interrompre les entrees suivantes", () => {
  const { report, data } = restoreJson(
    `[{"methods": ["GET"], "pattern": "/v1/items", "queryFilters": [{"param": 123, "values": [{"type": "any", "value": "1"}]}]}, ${NEXT_ENTRY}]`,
  );

  assertEquals(report.unsupported.length, 1);
  assertStringIncludes(report.unsupported[0], "GET:/v1/items");
  assertStringIncludes(report.unsupported[0], "nom du parametre non textuel");
  assertEquals(data.queryFiltersData[SCOPE], undefined);
  assertEquals(data.queryFiltersData[NEXT_SCOPE][0].param, "page");
});

test("un chemin de corps numerique est refuse sans interrompre les entrees suivantes", () => {
  const { report, data } = restoreJson(
    `[{"methods": ["GET"], "pattern": "/v1/items", "bodyFilters": [{"objectPath": 123, "objectValue": [{"type": "any", "value": "x"}]}]}, ${NEXT_ENTRY}]`,
  );

  assertEquals(report.unsupported.length, 1);
  assertStringIncludes(report.unsupported[0], "filtre sans chemin");
  assertEquals(data.bodyFiltersData[SCOPE], undefined);
  assertEquals(data.queryFiltersData[NEXT_SCOPE][0].param, "page");
});

// « methods » precede tout : son join() levait avant qu'une seule entree ne soit lue. L'entree
// reste sautee comme n'importe quelle entree sans methodes, faute de cle pour la nommer.
test("un champ methods non tableau ne fait plus tomber la restauration", () => {
  const { report, data } = restoreJson(
    `[{"methods": 123, "pattern": "/v1/items", "queryFilters": [{"param": "page", "values": [{"type": "any", "value": "1"}]}]}, ${NEXT_ENTRY}]`,
  );

  assertEquals(report.unsupported, []);
  assertEquals(data.queryFiltersData[NEXT_SCOPE][0].param, "page");
});
