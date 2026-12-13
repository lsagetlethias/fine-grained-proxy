import { test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import { buildScopes } from "../../../src/ui/client/build-scopes.ts";
import {
  getEligibleScopes,
  isEligible,
  parseScope,
  pruneOrphanScopeFilters,
} from "../../../src/ui/client/scopes.ts";
import type {
  FilterData,
  QueryFilterData,
  ScopeFiltersData,
  ScopeWithFilters,
} from "../../../src/ui/client/types.ts";

const SCOPE = "GET:/v1/items";

function emptyData(): ScopeFiltersData {
  return { bodyFiltersData: {}, queryFiltersData: {} };
}

function queryFilter(partial: Partial<QueryFilterData>): QueryFilterData {
  return {
    id: 1,
    param: "status",
    required: false,
    filterType: "any",
    values: [],
    ...partial,
  };
}

function withQueryFilter(filter: QueryFilterData): ScopeFiltersData {
  const data = emptyData();
  data.queryFiltersData[SCOPE] = [filter];
  return data;
}

function entries(scopes: unknown[]): ScopeWithFilters[] {
  return scopes.filter((s): s is ScopeWithFilters => typeof s !== "string");
}

test("un filtre query complet produit bien une entree structuree", () => {
  const data = withQueryFilter(queryFilter({ values: ["open"] }));
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors, []);
  assertEquals(built.scopes.length, 1);
  assertEquals(entries(built.scopes)[0].queryFilters, [
    {
      param: "status",
      values: [{ type: "any", value: "open" }],
    },
  ]);
});

// Les quatre formes de vide. Chacune produisait un blob SANS contrainte de query, en v3 au
// lieu de v5, pendant que l'alerte de deni par defaut et la chip du scope affirmaient le
// contraire a l'ecran, sans message, sans champ en erreur et avec le bouton actif.
const EMPTY_FORMS: [string, QueryFilterData][] = [
  ["parametre vide", queryFilter({ param: "  ", values: ["open"] })],
  ["valeur vide", queryFilter({ values: [""] })],
  ["liste de valeurs vide", queryFilter({ values: [] })],
  ["not vide", queryFilter({ filterType: "not", notInnerType: "any", notInnerValue: "" })],
  ["and sans condition", queryFilter({ filterType: "and", andConditions: [] })],
];

for (const [label, filter] of EMPTY_FORMS) {
  test(`saisie incomplete bloquante : ${label}`, () => {
    const built = buildScopes(SCOPE, withQueryFilter(filter));
    assertEquals(built.errors.length, 1, label);
    // L'invariant : jamais de retombee en scope chaine, qui serait une autorisation large.
    assertEquals(built.scopes, [], label);
  });
}

test("le message nomme le scope et le filtre fautif", () => {
  const built = buildScopes(SCOPE, withQueryFilter(queryFilter({ param: "page", values: [""] })));
  assertEquals(built.errors[0].includes("page"), true, built.errors[0]);
  assertEquals(built.errors[0].includes(SCOPE), true, built.errors[0]);

  const anonymous = buildScopes(SCOPE, withQueryFilter(queryFilter({ param: "", values: [""] })));
  assertEquals(anonymous.errors[0].includes("n° 1"), true, anonymous.errors[0]);
});

test("un ET dont une condition est vide ne se replie pas sur l'autre", () => {
  // Cas derive : l'aplatissement RELACHAIT la contrainte au lieu de la supprimer. L'auteur
  // ecrivait « status=open ET version=2 », oubliait la seconde, et obtenait « status=open ».
  const built = buildScopes(
    SCOPE,
    withQueryFilter(
      queryFilter({
        filterType: "and",
        andConditions: [
          { id: 1, conditionType: "any", value: "open", notInnerType: null, notInnerValue: null },
          { id: 2, conditionType: "any", value: "", notInnerType: null, notInnerValue: null },
        ],
      }),
    ),
  );
  assertEquals(built.errors.length, 1);
  assertEquals(built.scopes, []);
});

test("un ET a une seule condition reellement ecrite reste aplati", () => {
  // L'aplatissement existe parce que « and » a une condition est refuse a la generation :
  // le fermer sur la saisie incomplete ne doit pas casser la saisie complete.
  const built = buildScopes(
    SCOPE,
    withQueryFilter(
      queryFilter({
        filterType: "and",
        andConditions: [
          { id: 1, conditionType: "any", value: "open", notInnerType: null, notInnerValue: null },
        ],
      }),
    ),
  );
  assertEquals(built.errors, []);
  assertEquals(entries(built.scopes)[0].queryFilters?.[0].values, [
    {
      type: "any",
      value: "open",
    },
  ]);
});

test("un filtre incomplet n'empeche pas les autres scopes de sortir", () => {
  const data = emptyData();
  data.queryFiltersData[SCOPE] = [queryFilter({ values: [""] })];
  const built = buildScopes(`${SCOPE}\nGET:/v1/other`, data);
  assertEquals(built.errors.length, 1);
  assertEquals(built.scopes, ["GET:/v1/other"]);
});

// --- Purge des scopes orphelins ---

test("une cle de query filter que le textarea ne declare plus est purgee", () => {
  // buildScopes itere l'union des cles des deux maps sans consulter le textarea : sans purge,
  // un scope retire par son auteur reste dans le blob et continue d'accorder l'acces.
  const data = withQueryFilter(queryFilter({ values: ["open"] }));
  data.bodyFiltersData["POST:/v1/deploys"] = [
    {
      id: 2,
      objectPath: "ref",
      filterType: "any",
      values: ["main"],
      valueSubTypes: ["text"],
    },
  ];

  // buildScopes ne depend d'aucun rafraichissement de l'interface : un scope absent du
  // textarea ne sort pas, purge ou pas.
  assertEquals(buildScopes("", data).scopes, []);
  assertEquals(buildScopes(`${SCOPE}\nPOST:/v1/deploys`, data).scopes.length, 2);

  pruneOrphanScopeFilters([], data);
  assertEquals(Object.keys(data.queryFiltersData), []);
  assertEquals(Object.keys(data.bodyFiltersData), []);
  assertEquals(buildScopes("", data).scopes, []);
});

test("la purge ne touche pas les cles encore declarees", () => {
  const data = withQueryFilter(queryFilter({ values: ["open"] }));
  data.queryFiltersData["GET:/v1/other"] = [queryFilter({ id: 3, values: ["x"] })];
  pruneOrphanScopeFilters([SCOPE], data);
  assertEquals(Object.keys(data.queryFiltersData), [SCOPE]);
});

// --- eligibilite aux body filters ---

// L'eligibilite de l'interface doit couvrir exactement les methodes dont le proxy lit le
// corps (methodsWithBody dans src/middleware/proxy.ts). Une methode manquante ici rend le
// filtre inatteignable depuis le formulaire alors que le proxy saurait l'appliquer.
test("isEligible: DELETE porte un corps et doit pouvoir porter des body filters", () => {
  assertEquals(isEligible(parseScope("DELETE:/v1/apps/my-app/containers")), true);
  assertEquals(isEligible(parseScope("POST:/v1/apps")), true);
  assertEquals(isEligible(parseScope("PUT:/v1/apps")), true);
  assertEquals(isEligible(parseScope("PATCH:/v1/apps")), true);
  assertEquals(isEligible(parseScope("*:/v1/apps")), true);
  assertEquals(isEligible(parseScope("GET:/v1/apps")), false);
  assertEquals(isEligible(parseScope("HEAD:/v1/apps")), false);
});

test("isEligible: DELETE dans une liste de methodes rend le scope eligible", () => {
  assertEquals(isEligible(parseScope("GET|DELETE:/v1/apps/*")), true);
  assertEquals(isEligible(parseScope("get|delete:/v1/apps/*")), true);
  assertEquals(isEligible(parseScope("GET|HEAD:/v1/apps/*")), false);
});

test("getEligibleScopes: retient les lignes DELETE", () => {
  assertEquals(getEligibleScopes("GET:/a\nDELETE:/b\nHEAD:/c"), ["DELETE:/b"]);
});

// --- Filtres de corps incomplets ---

// La garde symetrique de celle de la restauration : vider un champ a la main faisait jeter la
// valeur en silence, et avec elle le dernier filtre du scope, qui retombait en simple chaine.
// decideBodyFilters rend « allow » quand bodyFilters est absent, donc le token regenere ne
// contraignait plus le corps du tout, sous le meme bandeau vert qu'une generation fidele.
function bodyFilter(partial: Partial<FilterData>): FilterData {
  return {
    id: 1,
    objectPath: "ref",
    filterType: "any",
    values: [],
    valueSubTypes: [],
    ...partial,
  };
}

test("un filtre de corps a valeur vide est signale au lieu d'etre jete", () => {
  const data = emptyData();
  data.bodyFiltersData[SCOPE] = [bodyFilter({ values: [""], valueSubTypes: ["text"] })];
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors.length, 1);
  assertStringIncludes(built.errors[0], "Filtre de corps « ref » incomplet");
  // Le scope sort du jeu plutot que de ressortir en chaine : un scope amoindri vaut mieux
  // qu'un scope elargi, et la generation est de toute facon bloquee.
  assertEquals(built.scopes, []);
});

test("un chemin vide est signale par son rang, pas tu", () => {
  const data = emptyData();
  data.bodyFiltersData[SCOPE] = [
    bodyFilter({ objectPath: "  ", values: ["main"], valueSubTypes: ["text"] }),
  ];
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors.length, 1);
  assertStringIncludes(
    built.errors[0],
    "Filtre de corps n° 1 incomplet sur GET:/v1/items (chemin manquant)",
  );
});

test("une condition vide ne reduit pas le ET a sa condition survivante", () => {
  const data = emptyData();
  data.bodyFiltersData[SCOPE] = [
    bodyFilter({
      objectPath: "env",
      filterType: "and",
      andConditions: [
        {
          id: 2,
          conditionType: "any",
          value: "",
          valueSubType: "text",
          notInnerType: null,
          notInnerSubType: null,
          notInnerValue: null,
        },
        {
          id: 3,
          conditionType: "stringwildcard",
          value: "prod-*",
          valueSubType: "text",
          notInnerType: null,
          notInnerSubType: null,
          notInnerValue: null,
        },
      ],
    }),
  ];
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors.length, 1);
  assertStringIncludes(built.errors[0], "condition incomplete (valeur manquante)");
  assertEquals(built.scopes, []);
});

// Un « null » n'a pas de texte a saisir : sa valeur se lit dans le sous-type, et la garde ne
// doit pas prendre son champ vide pour une saisie oubliee.
test("un null garde son champ vide sans etre pris pour un filtre incomplet", () => {
  const data = emptyData();
  data.bodyFiltersData[SCOPE] = [bodyFilter({ values: [""], valueSubTypes: ["null"] })];
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors, []);
  assertEquals(entries(built.scopes)[0].bodyFilters, [
    { objectPath: "ref", objectValue: [{ type: "any", value: null }] },
  ]);
});

// Le second front du chemin borde d'espaces : l'emission le retrimait, donc le token regenere
// surveillait un autre champ que celui du panneau. Les deux axes portent la meme garde, un
// parametre de query se comparant lui aussi par son nom entier.
test("un chemin borde d'espaces est signale au lieu d'etre retrime a l'emission", () => {
  const data = emptyData();
  data.bodyFiltersData[SCOPE] = [
    bodyFilter({ objectPath: " a.b ", values: ["x"], valueSubTypes: ["text"] }),
  ];
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors.length, 1);
  assertStringIncludes(built.errors[0], "chemin borde d'espaces");
  assertEquals(built.scopes, []);
});

test("un nom de parametre borde d'espaces est signale a l'emission", () => {
  const data = withQueryFilter(queryFilter({ param: " page ", values: ["1"] }));
  const built = buildScopes(SCOPE, data);
  assertEquals(built.errors.length, 1);
  assertStringIncludes(built.errors[0], "nom du parametre borde d'espaces");
  assertEquals(built.scopes, []);
});
