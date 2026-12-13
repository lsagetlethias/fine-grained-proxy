import type {
  AndCondition,
  FilterData,
  QueryAndCondition,
  QueryFilterData,
  ScopeFiltersData,
  SerializedFilter,
  SerializedFilterValue,
  SerializedQueryFilter,
} from "./types.ts";

let nextRestoreId = 9000;

// Les types de valeur que le formulaire sait afficher a plat, c'est-a-dire sans imbrication.
// Le modele de l'UI porte UN type par filtre et une liste de valeurs : tout ce qui sort de
// cette forme n'est pas representable, et le taire produirait un formulaire qui affirme une
// contrainte differente de celle du blob qu'on vient d'importer.
//
// Les deux axes ont exactement ce vocabulaire : les quatre selects du panneau de corps
// (body-filters.ts) n'offrent pas d'autre type imbriquable que ces trois-la.
const PLAIN_VALUE_TYPES = ["any", "regex", "stringwildcard"];

// Le sous-type que le formulaire affiche a cote d'une valeur, et null quand il ne sait pas
// l'ecrire. Son modele ne porte qu'une chaine et son sous-type : un objet ou un tableau n'y
// entre pas, et String() en ferait un « [object Object] » que la regeneration enverrait comme
// contrainte. Un motif, lui, n'accepte qu'une chaine, c'est tout ce que le panneau en fait.
function displaySubType(type: string, value: unknown): string | null {
  if (type !== "any") return typeof value === "string" ? "text" : null;
  if (value === null) return "null";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  return typeof value === "string" ? "text" : null;
}

type ScalarDisplay =
  | { ok: true; subType: string; text: string }
  | { ok: false; reason: string };

// Le sous-type ET le texte affiche pour un scalaire, ou le refus. buildScopes relit le
// sous-type pour retrouver la valeur d'origine, donc le texte d'un « null » n'a aucune
// importance et le champ reste vide.
//
// Tout autre sous-type est relu par son TEXTE, et buildScopes lui applique un trim() avant de
// jeter la valeur restee vide : un scalaire dont le texte ne survit pas a ce trim revient dans
// le formulaire mais pas dans le token regenere. La perte est silencieuse des deux cotes, et
// quand elle emporte le dernier filtre du scope, celui-ci retombe en simple chaine, donc en
// blob SANS aucune contrainte de corps, sous le bandeau vert d'une restauration fidele.
function displayScalar(type: string, value: unknown): ScalarDisplay {
  const subType = displaySubType(type, value);
  if (subType === null) return { ok: false, reason: "non representable" };
  const text = value === null ? "" : String(value);
  if (subType === "null") return { ok: true, subType, text };
  if (!text || text !== text.trim()) {
    return { ok: false, reason: "vide ou bordee d'espaces" };
  }
  return { ok: true, subType, text };
}

// Une valeur de query est toujours une chaine, y compris sous « not » et dans un « and » :
// la restauration n'a donc aucun sous-type a deduire (§19.3).
function deserializeQueryValue(ov: SerializedFilterValue): { type: string; value: string } {
  if (ov.type === "wildcard") return { type: "wildcard", value: "" };
  return { type: ov.type, value: ov.value != null ? String(ov.value) : "" };
}

function isSerializedValue(ov: unknown): ov is SerializedFilterValue {
  if (typeof ov !== "object" || ov === null) return false;
  return typeof (ov as { type?: unknown }).type === "string";
}

export type QueryFilterRestore =
  | { ok: true; filter: QueryFilterData }
  | { ok: false; reason: string };

function restoreAndConditions(
  subs: unknown,
): { ok: true; conditions: QueryAndCondition[] } | { ok: false; reason: string } {
  if (!Array.isArray(subs) || subs.length === 0) {
    return { ok: false, reason: "condition « ET » vide" };
  }
  const conditions: QueryAndCondition[] = [];
  for (const sub of subs) {
    if (!isSerializedValue(sub)) return { ok: false, reason: "condition « ET » illisible" };
    if (sub.type === "not") {
      const raw = sub.value;
      if (!isSerializedValue(raw) || PLAIN_VALUE_TYPES.indexOf(raw.type) === -1) {
        return { ok: false, reason: "exclusion imbriquee non representable" };
      }
      const inner = deserializeQueryValue(raw);
      conditions.push({
        id: nextRestoreId++,
        conditionType: "not",
        value: "",
        notInnerType: inner.type,
        notInnerValue: inner.value,
      });
      continue;
    }
    if (sub.type !== "wildcard" && PLAIN_VALUE_TYPES.indexOf(sub.type) === -1) {
      return { ok: false, reason: `condition « ${sub.type} » non representable dans un ET` };
    }
    const plain = deserializeQueryValue(sub);
    conditions.push({
      id: nextRestoreId++,
      conditionType: plain.type,
      value: plain.value,
      notInnerType: null,
      notInnerValue: null,
    });
  }
  return { ok: true, conditions };
}

// Ne lisait que values[0] et sortait sur « not » comme sur « and » : les valeurs suivantes
// disparaissaient sans un mot, et un filtre a plusieurs valeurs revenait plus permissif qu'il
// n'etait parti. Ce qui n'est pas representable est desormais nomme, jamais tronque.
export function restoreQueryFilter(sqf: SerializedQueryFilter): QueryFilterRestore {
  if (!sqf.param || !Array.isArray(sqf.values) || sqf.values.length === 0) {
    return { ok: false, reason: "filtre sans parametre ou sans valeur" };
  }
  // decodePublicConfig rend le JSON du lien sans aucune validation de schema : appeler une
  // methode de chaine sur ce champ levait une TypeError qui interrompait la restauration
  // entiere, formulaire deja modifie a moitie et aucun message, la ou un refus nomme laisse
  // les entrees suivantes se restaurer.
  if (typeof sqf.param !== "string") {
    return { ok: false, reason: "nom du parametre non textuel" };
  }
  // Le jumeau du chemin de corps : un parametre se compare par son nom entier, donc un nom
  // borde d'espaces que la generation retrime ne contraint plus celui qui etait partage.
  if (sqf.param !== sqf.param.trim()) {
    return { ok: false, reason: "nom du parametre borde d'espaces" };
  }
  if (!sqf.values.every(isSerializedValue)) {
    return { ok: false, reason: "valeur illisible" };
  }

  const filter: QueryFilterData = {
    id: nextRestoreId++,
    param: sqf.param,
    required: sqf.required === true,
    filterType: "any",
    values: [],
  };

  const first = sqf.values[0];

  if (first.type === "not" || first.type === "and" || first.type === "wildcard") {
    if (sqf.values.length > 1) {
      return {
        ok: false,
        reason: `« ${first.type} » combine a d'autres valeurs OR`,
      };
    }
    if (first.type === "wildcard") {
      filter.filterType = "wildcard";
      return { ok: true, filter };
    }
    if (first.type === "not") {
      const raw = first.value;
      if (!isSerializedValue(raw) || PLAIN_VALUE_TYPES.indexOf(raw.type) === -1) {
        return { ok: false, reason: "exclusion non representable" };
      }
      const inner = deserializeQueryValue(raw);
      filter.filterType = "not";
      filter.notInnerType = inner.type;
      filter.notInnerValue = inner.value;
      return { ok: true, filter };
    }
    const conditions = restoreAndConditions(first.value);
    if (!conditions.ok) return { ok: false, reason: conditions.reason };
    filter.filterType = "and";
    filter.andConditions = conditions.conditions;
    return { ok: true, filter };
  }

  if (PLAIN_VALUE_TYPES.indexOf(first.type) === -1) {
    return { ok: false, reason: `type « ${first.type} » inconnu` };
  }
  // Le formulaire porte UN type pour toute la liste OR : un melange de types se serait
  // reaffiche sous le type du premier, en changeant le sens de toutes les autres valeurs.
  for (const value of sqf.values) {
    if (value.type !== first.type) {
      return { ok: false, reason: "types melanges dans la liste OR" };
    }
    filter.values.push(value.value != null ? String(value.value) : "");
  }
  filter.filterType = first.type;
  return { ok: true, filter };
}

export type BodyFilterRestore =
  | { ok: true; filter: FilterData }
  | { ok: false; reason: string };

function restoreAndCondition(
  sub: SerializedFilterValue,
): { ok: true; condition: AndCondition } | { ok: false; reason: string } {
  if (sub.type === "wildcard") {
    return {
      ok: true,
      condition: {
        id: nextRestoreId++,
        conditionType: "wildcard",
        value: "",
        valueSubType: "text",
        notInnerType: null,
        notInnerSubType: null,
        notInnerValue: null,
      },
    };
  }
  if (sub.type === "not") {
    const raw = sub.value;
    if (!isSerializedValue(raw) || PLAIN_VALUE_TYPES.indexOf(raw.type) === -1) {
      return { ok: false, reason: "exclusion imbriquee non representable" };
    }
    const scalar = displayScalar(raw.type, raw.value);
    if (!scalar.ok) {
      return { ok: false, reason: `valeur exclue ${scalar.reason} dans un ET` };
    }
    return {
      ok: true,
      condition: {
        id: nextRestoreId++,
        conditionType: "not",
        value: "",
        valueSubType: "text",
        notInnerType: raw.type,
        notInnerSubType: scalar.subType,
        notInnerValue: scalar.text,
      },
    };
  }
  if (PLAIN_VALUE_TYPES.indexOf(sub.type) === -1) {
    return { ok: false, reason: `condition « ${sub.type} » non representable dans un ET` };
  }
  const scalar = displayScalar(sub.type, sub.value);
  if (!scalar.ok) {
    return { ok: false, reason: `valeur ${scalar.reason} dans un ET` };
  }
  return {
    ok: true,
    condition: {
      id: nextRestoreId++,
      conditionType: sub.type,
      value: scalar.text,
      valueSubType: scalar.subType,
      notInnerType: null,
      notInnerSubType: null,
      notInnerValue: null,
    },
  };
}

// Le pendant de restoreQueryFilter pour l'axe corps, et il n'existait pas : la restauration
// degradait en silence, la ou le principe en tete de ce fichier est le meme pour les deux axes.
// Trois pertes en sortaient. Un « not » dont la valeur interne est composite, reduite par
// String() a « [object Object] ». Un « and » portant un « not », dont les champs internes
// etaient mis a null. Et le repli final, qui reecrivait TOUT type inconnu en stringwildcard.
// Deux autres ne venaient pas du traducteur mais de son appelant : les valeurs OR suivantes
// etaient jetees des que le premier type n'etait pas « any », et un melange de types etait
// reaffiche sous celui du premier.
//
// Ce qui est representable est defini par ce que buildScopes sait reemettre, pas par ce que le
// traducteur sait lire : un filtre qui ne revient pas a l'identique ment sur le token qu'il va
// regenerer, et c'est la seule question qui compte ici.
export function restoreBodyFilter(bf: SerializedFilter): BodyFilterRestore {
  const objectPath = typeof bf.objectPath === "string" ? bf.objectPath : "";
  if (!objectPath.trim()) return { ok: false, reason: "filtre sans chemin" };
  // resolveObjectPath decoupe le chemin sur « . » puis teste chaque segment par
  // hasOwnProperty : « a » et « a » borde d'espaces sont deux champs distincts. Un chemin
  // retrime surveille donc un autre champ, en general absent du corps, et le filtre cesse de
  // refuser ce qu'il refusait. Meme garde que sur les valeurs, et pour la meme raison.
  if (objectPath !== objectPath.trim()) {
    return { ok: false, reason: "chemin borde d'espaces" };
  }
  if (!Array.isArray(bf.objectValue) || bf.objectValue.length === 0) {
    return { ok: false, reason: "filtre sans valeur" };
  }
  if (!bf.objectValue.every(isSerializedValue)) {
    return { ok: false, reason: "valeur illisible" };
  }

  const filter: FilterData = {
    id: nextRestoreId++,
    objectPath,
    filterType: "any",
    values: [],
    valueSubTypes: [],
  };

  const first = bf.objectValue[0];

  if (first.type === "wildcard" || first.type === "not" || first.type === "and") {
    // Le formulaire ne porte qu'une de ces formes par filtre : les valeurs OR qui la suivent
    // n'ont nulle part ou s'afficher et disparaitraient de la regeneration.
    if (bf.objectValue.length > 1) {
      return { ok: false, reason: `« ${first.type} » combine a d'autres valeurs OR` };
    }
    if (first.type === "wildcard") {
      filter.filterType = "wildcard";
      return { ok: true, filter };
    }
    if (first.type === "not") {
      const raw = first.value;
      if (!isSerializedValue(raw) || PLAIN_VALUE_TYPES.indexOf(raw.type) === -1) {
        return { ok: false, reason: "exclusion non representable" };
      }
      const scalar = displayScalar(raw.type, raw.value);
      if (!scalar.ok) return { ok: false, reason: `valeur exclue ${scalar.reason}` };
      filter.filterType = "not";
      filter.notInnerType = raw.type;
      filter.notInnerSubType = scalar.subType;
      filter.notInnerValue = scalar.text;
      return { ok: true, filter };
    }
    if (!Array.isArray(first.value) || first.value.length === 0) {
      return { ok: false, reason: "condition « ET » vide" };
    }
    const conditions: AndCondition[] = [];
    for (const sub of first.value) {
      if (!isSerializedValue(sub)) return { ok: false, reason: "condition « ET » illisible" };
      const restored = restoreAndCondition(sub);
      if (!restored.ok) return { ok: false, reason: restored.reason };
      conditions.push(restored.condition);
    }
    filter.filterType = "and";
    filter.andConditions = conditions;
    return { ok: true, filter };
  }

  if (PLAIN_VALUE_TYPES.indexOf(first.type) === -1) {
    return { ok: false, reason: `type « ${first.type} » inconnu` };
  }
  // Le formulaire porte UN type pour toute la liste OR, comme sur l'axe query : un melange se
  // serait reaffiche sous le type du premier, en changeant le sens de toutes les autres.
  for (const value of bf.objectValue) {
    if (value.type !== first.type) {
      return { ok: false, reason: "types melanges dans la liste OR" };
    }
    const scalar = displayScalar(value.type, value.value);
    if (!scalar.ok) return { ok: false, reason: `valeur ${scalar.reason}` };
    filter.values.push(scalar.text);
    filter.valueSubTypes.push(scalar.subType);
  }
  filter.filterType = first.type;
  return { ok: true, filter };
}

export interface RestoreReport {
  // Filtres que le formulaire ne sait pas afficher fidelement. Une restauration partielle
  // silencieuse est le meme fail-open qu'une perte totale silencieuse : elle produit un
  // formulaire qui ment sur le token qu'il va regenerer.
  unsupported: string[];
}

export function restoreScopeFilters(
  scopes: unknown[],
  data: ScopeFiltersData,
): RestoreReport {
  const bodyFiltersData = data.bodyFiltersData;
  const unsupported: string[] = [];
  const seenKeys: string[] = [];

  for (const scope of scopes) {
    if (typeof scope === "string") continue;
    const entry = scope as {
      methods?: string[];
      pattern?: string;
      bodyFilters?: SerializedFilter[];
      queryFilters?: SerializedQueryFilter[];
    };
    // Meme cause que pour le nom du parametre, et ici elle precede tout : un « methods » qui
    // n'est pas un tableau faisait lever join() avant qu'une seule entree ne soit lue.
    if (!Array.isArray(entry.methods) || typeof entry.pattern !== "string" || !entry.pattern) {
      continue;
    }
    const scopeKeyBase = `${entry.methods.join("|")}:${entry.pattern}`;

    // Deux ScopeEntry de memes methodes et meme pattern sont legales, validateScopeLimits ne
    // deduplique pas, et elles sont en OU : « soit cette forme de corps, soit celle-la ». Les
    // deux maps sont indexees par la cle du scope, donc la seconde entree ecrasait la
    // premiere sans un mot. Fusionner les jeux de filtres changerait le sens, le formulaire
    // n'en porte qu'un par cle et la regeneration les exigerait TOUS. C'est donc une forme
    // qu'il ne sait pas representer, et la doctrine de ce fichier est de la nommer.
    if (seenKeys.indexOf(scopeKeyBase) !== -1) {
      unsupported.push(
        `${scopeKeyBase} : cle de scope en double, le formulaire ne porte qu'un jeu de ` +
          "filtres par scope",
      );
      continue;
    }
    seenKeys.push(scopeKeyBase);

    if (entry.queryFilters?.length) {
      const restored: QueryFilterData[] = [];
      for (const sqf of entry.queryFilters) {
        const result = restoreQueryFilter(sqf);
        if (result.ok) {
          restored.push(result.filter);
          continue;
        }
        const named = sqf && typeof sqf.param === "string" ? sqf.param : "?";
        unsupported.push(`${scopeKeyBase} : filtre query « ${named} » (${result.reason})`);
      }
      if (restored.length > 0) data.queryFiltersData[scopeKeyBase] = restored;
    }

    if (!entry.bodyFilters?.length) continue;

    const filters: FilterData[] = [];
    for (const bf of entry.bodyFilters) {
      const result = restoreBodyFilter(bf);
      if (result.ok) {
        filters.push(result.filter);
        continue;
      }
      const named = bf && typeof bf.objectPath === "string" && bf.objectPath.trim()
        ? bf.objectPath.trim()
        : "?";
      unsupported.push(`${scopeKeyBase} : filtre de corps « ${named} » (${result.reason})`);
    }

    if (filters.length > 0) {
      bodyFiltersData[scopeKeyBase] = filters;
    }
  }

  return { unsupported };
}
