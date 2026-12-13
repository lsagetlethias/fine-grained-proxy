import type {
  FilterData,
  QueryFilterData,
  ScopeFiltersData,
  SerializedFilter,
  SerializedFilterValue,
  SerializedQueryFilter,
  SerializedScope,
} from "./types.ts";
import { getScopesWithFilters, getScopesWithQueryFilters, parseScope } from "./scopes.ts";

// Une saisie incomplete n'est pas un filtre absent : traduite en « rien a serialiser », elle
// faisait retomber le scope en simple chaine, donc en blob SANS aucune contrainte de query,
// pendant que le panneau affichait l'alerte de deni par defaut et une chip qui affirmaient le
// contraire. Le cas invalide remonte donc jusqu'a l'appelant, qui bloque la generation.
export type QueryValueResult =
  | { ok: true; value: SerializedFilterValue }
  | { ok: false; reason: string };

export interface BuiltScopes {
  scopes: SerializedScope[];
  errors: string[];
}

// Une valeur de query est toujours une chaine : aucun sous-type a lire, a aucune
// profondeur d'imbrication (§19.3).
export function serializeQueryValue(type: string, raw: string): QueryValueResult {
  if (type === "wildcard") return { ok: true, value: { type: "wildcard", value: "*" } };
  const value = raw.trim();
  if (!value) return { ok: false, reason: "valeur manquante" };
  if (type === "regex") return { ok: true, value: { type: "regex", value } };
  if (type === "stringwildcard") return { ok: true, value: { type: "stringwildcard", value } };
  return { ok: true, value: { type: "any", value } };
}

export type QueryFilterResult =
  | { ok: true; filter: SerializedQueryFilter }
  | { ok: false; reason: string };

export function serializeQueryFilter(filter: QueryFilterData): QueryFilterResult {
  const param = filter.param || "";
  if (!param.trim()) return { ok: false, reason: "nom du parametre manquant" };
  // Le jumeau exact du chemin de corps : les parametres se comparent par leur nom entier, donc
  // un parametre retrime a l'emission ne contraint plus celui que le panneau affiche.
  if (param !== param.trim()) {
    return { ok: false, reason: "nom du parametre borde d'espaces" };
  }

  const values: SerializedFilterValue[] = [];

  if (filter.filterType === "wildcard") {
    values.push({ type: "wildcard", value: "*" });
  } else if (filter.filterType === "not") {
    const inner = serializeQueryValue(filter.notInnerType || "any", filter.notInnerValue || "");
    if (!inner.ok) return { ok: false, reason: "valeur manquante dans l'exclusion" };
    values.push({ type: "not", value: inner.value });
  } else if (filter.filterType === "and") {
    const conditions = filter.andConditions || [];
    if (conditions.length === 0) return { ok: false, reason: "aucune condition" };
    const subs: SerializedFilterValue[] = [];
    for (const cond of conditions) {
      if (cond.conditionType === "not") {
        const inner = serializeQueryValue(cond.notInnerType || "any", cond.notInnerValue || "");
        if (!inner.ok) return { ok: false, reason: "condition incomplete" };
        subs.push({ type: "not", value: inner.value });
        continue;
      }
      const sub = serializeQueryValue(cond.conditionType, cond.value);
      // Une condition vide etait ecartee et le « ET » restant aplati en sa seule condition
      // survivante : la contrainte se RELACHAIT au lieu de disparaitre, ce qui est pire que
      // les deux. L'aplatissement ne vaut donc que pour un « ET » a une seule condition
      // reellement ecrite par l'auteur, jamais pour un reste de saisie.
      if (!sub.ok) return { ok: false, reason: "condition incomplete" };
      subs.push(sub.value);
    }
    if (subs.length === 1) values.push(subs[0]);
    else values.push({ type: "and", value: subs });
  } else {
    for (const raw of filter.values) {
      const value = serializeQueryValue(filter.filterType, raw);
      if (!value.ok) return { ok: false, reason: value.reason };
      values.push(value.value);
    }
  }

  if (values.length === 0) return { ok: false, reason: "valeur manquante" };
  const serialized: SerializedQueryFilter = { param, values };
  if (filter.required) serialized.required = true;
  return { ok: true, filter: serialized };
}

interface QueryFiltersResult {
  filters: SerializedQueryFilter[];
  errors: string[];
}

function serializeQueryFilters(
  scopeKey: string,
  queryFiltersData: Record<string, QueryFilterData[]>,
): QueryFiltersResult {
  const filters: SerializedQueryFilter[] = [];
  const errors: string[] = [];
  const declared = queryFiltersData[scopeKey] || [];
  for (let i = 0; i < declared.length; i++) {
    const result = serializeQueryFilter(declared[i]);
    if (result.ok) {
      filters.push(result.filter);
      continue;
    }
    const named = (declared[i].param || "").trim();
    const label = named ? `« ${named} »` : `n° ${i + 1}`;
    errors.push(
      `Filtre query ${label} incomplet sur ${scopeKey} (${result.reason}) : ` +
        "renseignez-le ou supprimez-le.",
    );
  }
  return { filters, errors };
}

// Les types de valeur que le panneau de corps sait saisir a plat. Le repli final reecrivait
// tout le reste en stringwildcard, donc un type inconnu partait en contrainte de motif.
const BODY_VALUE_TYPES = ["any", "regex", "stringwildcard"];

export type BodyValueResult =
  | { ok: true; value: SerializedFilterValue }
  | { ok: false; reason: string };

// Le pendant de serializeQueryValue pour l'axe corps, ou une valeur porte un sous-type. Meme
// promesse qu'en tete de ce fichier, cote generation cette fois : un champ vide ou rempli
// d'espaces etait jete sans un mot, et quand il emportait le dernier filtre du scope, celui-ci
// retombait en simple chaine, donc en blob SANS aucune contrainte de corps. Seul le sous-type
// « null » porte legitimement un texte vide, sa valeur ne se lisant pas dans le champ.
export function serializeBodyValue(
  type: string,
  subType: string,
  raw: string,
): BodyValueResult {
  if (type === "wildcard") return { ok: true, value: { type: "wildcard", value: "*" } };
  if (BODY_VALUE_TYPES.indexOf(type) === -1) {
    return { ok: false, reason: `type « ${type} » inconnu` };
  }
  if (type === "any") {
    if (subType === "null") return { ok: true, value: { type: "any", value: null } };
    if (subType === "boolean") {
      return { ok: true, value: { type: "any", value: raw.trim() === "true" } };
    }
    if (subType === "number") {
      const text = raw.trim();
      const num = Number(text);
      if (!text || isNaN(num)) return { ok: false, reason: "valeur numerique invalide" };
      return { ok: true, value: { type: "any", value: num } };
    }
  }
  const value = raw.trim();
  if (!value) return { ok: false, reason: "valeur manquante" };
  return { ok: true, value: { type, value } };
}

export type BodyFilterResult =
  | { ok: true; filter: SerializedFilter }
  | { ok: false; reason: string };

export function serializeBodyFilter(filter: FilterData): BodyFilterResult {
  const objectPath = filter.objectPath || "";
  if (!objectPath.trim()) return { ok: false, reason: "chemin manquant" };
  // Le trim d'emission reecrivait le chemin saisi : resolveObjectPath teste chaque segment par
  // hasOwnProperty, donc le filtre regenere surveillait un champ different de celui que le
  // panneau affichait. Meme garde que sur les valeurs.
  if (objectPath !== objectPath.trim()) {
    return { ok: false, reason: "chemin borde d'espaces" };
  }

  const values: SerializedFilterValue[] = [];

  if (filter.filterType === "wildcard") {
    values.push({ type: "wildcard", value: "*" });
  } else if (filter.filterType === "not") {
    const inner = serializeBodyValue(
      filter.notInnerType || "any",
      filter.notInnerSubType || "text",
      filter.notInnerValue || "",
    );
    if (!inner.ok) return { ok: false, reason: `exclusion : ${inner.reason}` };
    values.push({ type: "not", value: inner.value });
  } else if (filter.filterType === "and") {
    const conditions = filter.andConditions || [];
    if (conditions.length === 0) return { ok: false, reason: "aucune condition" };
    const subs: SerializedFilterValue[] = [];
    for (const cond of conditions) {
      if (cond.conditionType === "not") {
        const inner = serializeBodyValue(
          cond.notInnerType || "any",
          cond.notInnerSubType || "text",
          cond.notInnerValue || "",
        );
        if (!inner.ok) return { ok: false, reason: `condition incomplete (${inner.reason})` };
        subs.push({ type: "not", value: inner.value });
        continue;
      }
      const sub = serializeBodyValue(
        cond.conditionType,
        cond.valueSubType || "text",
        cond.value || "",
      );
      // Meme regle que sur l'axe query : l'aplatissement d'un « ET » ne vaut que pour celui
      // qui n'a qu'une condition reellement ecrite, jamais pour un reste de saisie.
      if (!sub.ok) return { ok: false, reason: `condition incomplete (${sub.reason})` };
      subs.push(sub.value);
    }
    if (subs.length === 1) values.push(subs[0]);
    else values.push({ type: "and", value: subs });
  } else {
    const subTypes = filter.valueSubTypes || [];
    for (let vi = 0; vi < filter.values.length; vi++) {
      const value = serializeBodyValue(
        filter.filterType,
        subTypes[vi] || "text",
        filter.values[vi],
      );
      if (!value.ok) return { ok: false, reason: value.reason };
      values.push(value.value);
    }
  }

  if (values.length === 0) return { ok: false, reason: "valeur manquante" };
  return { ok: true, filter: { objectPath, objectValue: values } };
}

interface BodyFiltersResult {
  filters: SerializedFilter[];
  errors: string[];
}

function serializeBodyFilters(
  scopeKey: string,
  bodyFiltersData: Record<string, FilterData[]>,
): BodyFiltersResult {
  const filters: SerializedFilter[] = [];
  const errors: string[] = [];
  const declared = bodyFiltersData[scopeKey] || [];
  for (let i = 0; i < declared.length; i++) {
    const result = serializeBodyFilter(declared[i]);
    if (result.ok) {
      filters.push(result.filter);
      continue;
    }
    const named = (declared[i].objectPath || "").trim();
    const label = named ? `« ${named} »` : `n° ${i + 1}`;
    errors.push(
      `Filtre de corps ${label} incomplet sur ${scopeKey} (${result.reason}) : ` +
        "renseignez-le ou supprimez-le.",
    );
  }
  return { filters, errors };
}

export function buildScopes(scopesText: string, data: ScopeFiltersData): BuiltScopes {
  const bodyFiltersData = data.bodyFiltersData;
  const queryFiltersData = data.queryFiltersData;
  const textareaScopes = scopesText
    .split("\n")
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean);
  const result: SerializedScope[] = [];
  const errors: string[] = [];

  // Le textarea est la liste des scopes qui fait foi. La purge des cles orphelines tient deja
  // les deux maps a jour, mais elle depend du moment ou l'interface se rafraichit : l'endroit
  // qui produit reellement le blob ne doit dependre d'aucun rafraichissement, sans quoi un
  // scope que son auteur a retire continue d'accorder l'acces.
  const declared = getScopesWithFilters(bodyFiltersData);
  for (const key of getScopesWithQueryFilters(queryFiltersData)) {
    if (declared.indexOf(key) === -1) declared.push(key);
  }
  const withFilters = declared.filter((key) => textareaScopes.indexOf(key) !== -1);

  for (let i = 0; i < withFilters.length; i++) {
    const scopeKey = withFilters[i];
    const parsed = parseScope(scopeKey);
    if (!parsed) continue;
    const body = serializeBodyFilters(scopeKey, bodyFiltersData);
    const query = serializeQueryFilters(scopeKey, queryFiltersData);
    // Invariant : un scope qui porte au moins un filtre ne ressort JAMAIS en chaine. Tant
    // qu'un de ses filtres est incomplet, sur l'un ou l'autre axe, le scope entier sort du
    // jeu : la generation est de toute facon bloquee, et un scope amoindri vaut mieux qu'un
    // scope elargi.
    if (body.errors.length > 0 || query.errors.length > 0) {
      for (const error of body.errors) errors.push(error);
      for (const error of query.errors) errors.push(error);
      continue;
    }

    if (body.filters.length > 0 || query.filters.length > 0) {
      const methods = parsed.method === "*"
        ? ["*"]
        : (parsed.method.includes("|") ? parsed.method.split("|") : [parsed.method]);
      const entry: SerializedScope = {
        methods: methods,
        pattern: parsed.path,
      };
      if (body.filters.length > 0) entry.bodyFilters = body.filters;
      if (query.filters.length > 0) entry.queryFilters = query.filters;
      result.push(entry);
    } else {
      result.push(scopeKey);
    }
  }

  for (let j = 0; j < textareaScopes.length; j++) {
    if (withFilters.indexOf(textareaScopes[j]) === -1) {
      result.push(textareaScopes[j]);
    }
  }

  return { scopes: result, errors };
}
