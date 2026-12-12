import type { Auth } from "../../auth/spec.ts";
import { assertElement } from "./elements.ts";
import { applyAuthToForm } from "./auth-mode.ts";
import type { AuthModeDeps } from "./auth-mode.ts";
import { restoreScopeFilters } from "./restore-filters.ts";
import type { ScopeFiltersData } from "./types.ts";
import type { IpFiltersApi } from "./ip-filters.ts";
import type { LogsTabApi } from "./logs-tab.ts";

interface RedactedHeaderEntry {
  name: string;
  valueRedacted: string;
}

type DecodedAuth =
  | string
  | { type: "headers"; headers: RedactedHeaderEntry[] }
  | { type: "scalingo-addon"; app: string; addonId: string; apiUrl?: string };

interface DecodeResponse {
  target: string;
  auth: DecodedAuth;
  scopes: unknown[];
  ipFilters?: string[];
  ttl: number;
  createdAt: number;
  version: number;
  tokenRedacted: string;
}

interface ScopeEntry {
  methods: string[];
  pattern: string;
  bodyFilters?: unknown[];
}

function extractBlob(input: string): string {
  const trimmed = input.trim();
  try {
    const url = new URL(trimmed);
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length > 0) return segments[0];
  } catch {
    // not a URL, treat as raw blob
  }
  return trimmed;
}

function scopeToString(scope: unknown): string {
  if (typeof scope === "string") return scope;
  const entry = scope as ScopeEntry;
  const methods = entry.methods.join("|");
  return `${methods}:${entry.pattern}`;
}

// Une valeur redactee n'est jamais reutilisable pour regenerer : elle revient vide,
// avec la consigne de ressaisie portee par le placeholder et le hint de section.
function toFormAuth(auth: DecodedAuth): Auth {
  if (typeof auth === "string") return auth;
  if (auth.type === "headers") {
    return { type: "headers", headers: auth.headers.map((h) => ({ name: h.name, value: "" })) };
  }
  return auth;
}

interface ApplyOutcome {
  ipRefusal: string | null;
  originClosed: boolean;
}

function applyDecodedConfig(
  data: DecodeResponse,
  authDeps: AuthModeDeps,
  filtersData: ScopeFiltersData,
  ipFilters: IpFiltersApi,
  logsTab: LogsTabApi,
): ApplyOutcome {
  const targetInput = document.getElementById("target") as HTMLInputElement | null;
  if (targetInput) targetInput.value = data.target;

  applyAuthToForm(toFormAuth(data.auth), authDeps, true);
  const ipRefusal = ipFilters.setEntries(data.ipFilters ?? []);
  // /api/decode n'expose pas le champ « logs » du blob : l'import ne peut pas appliquer une
  // politique qu'il ne voit pas, il revient donc au defaut, qui ferme. Laisser la case cochee
  // ferait partir le blob regenere avec « allowAnyOrigin » sur la liste importee, et son
  // porteur lirait les journaux depuis n'importe quelle origine. « logs-enabled » reste tel
  // quel, journaliser n'ouvre aucun acces.
  const originClosed = logsTab.closeOrigin();

  const scopesTextarea = document.getElementById("scopes") as HTMLTextAreaElement | null;
  if (scopesTextarea) {
    scopesTextarea.value = data.scopes.map(scopeToString).join("\n");
    // Les filtres sont restaures AVANT l'evenement : le rendu du panneau et la purge des
    // cles orphelines se font sur l'etat complet, pas sur un etat intermediaire ou le
    // scope existe deja mais ses filtres pas encore.
    restoreScopeFilters(data.scopes, filtersData);
    scopesTextarea.dispatchEvent(new Event("input"));
  }

  const tokenInput = document.getElementById("token") as HTMLInputElement | null;
  if (tokenInput) tokenInput.value = "";

  const ttlValue = String(data.ttl);
  const ttlRadios = document.querySelectorAll<HTMLInputElement>("input[name=ttl]");
  let matched = false;
  ttlRadios.forEach((radio) => {
    if (radio.value === ttlValue) {
      radio.checked = true;
      radio.dispatchEvent(new Event("change"));
      matched = true;
    }
  });
  if (!matched) {
    const customRadio = document.querySelector<HTMLInputElement>("input[name=ttl][value=custom]");
    if (customRadio) {
      customRadio.checked = true;
      customRadio.dispatchEvent(new Event("change"));
      const customInput = document.getElementById("custom-ttl") as HTMLInputElement | null;
      if (customInput) customInput.value = ttlValue;
    }
  }

  return { ipRefusal, originClosed };
}

export function setupImportConfig(
  authDeps: AuthModeDeps,
  filtersData: ScopeFiltersData,
  ipFilters: IpFiltersApi,
  logsTab: LogsTabApi,
): void {
  const importBlobInput = assertElement("import-blob", HTMLInputElement);
  const importKeyInput = assertElement("import-key", HTMLInputElement);
  const btnDecode = assertElement("btn-import-decode", HTMLButtonElement);
  const importStatus = assertElement("import-status", HTMLElement);

  btnDecode.addEventListener("click", async () => {
    const blobRaw = importBlobInput.value;
    const key = importKeyInput.value.trim();

    if (!blobRaw || !key) {
      importStatus.textContent = "Blob et cl\u00e9 requis";
      importStatus.className = "text-sm font-medium text-red-600 dark:text-red-400";
      return;
    }

    const blob = extractBlob(blobRaw);

    btnDecode.disabled = true;
    btnDecode.textContent = "D\u00e9codage\u2026";
    importStatus.textContent = "";

    try {
      const res = await fetch("/api/decode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blob, key }),
      });

      if (!res.ok) {
        const err = await res.json() as { message?: string };
        importStatus.textContent = err.message ?? `Erreur ${res.status}`;
        importStatus.className = "text-sm font-medium text-red-600 dark:text-red-400";
        return;
      }

      const data = await res.json() as DecodeResponse;

      // Repetition a blanc avant d'ecrire quoi que ce soit dans le formulaire : un filtre que
      // l'ecran ne sait pas reafficher fidelement ne doit pas produire un import a moitie
      // applique sous un bandeau vert. L'auteur croirait reconduire son token et en
      // regenererait un strictement plus large.
      const probe: ScopeFiltersData = { bodyFiltersData: {}, queryFiltersData: {} };
      const report = restoreScopeFilters(data.scopes, probe);
      if (report.unsupported.length > 0) {
        importStatus.textContent = "Import refusé, filtre non représentable dans le " +
          "formulaire : " + report.unsupported[0];
        importStatus.className = "text-sm font-medium text-red-600 dark:text-red-400";
        return;
      }

      const { ipRefusal, originClosed } = applyDecodedConfig(
        data,
        authDeps,
        filtersData,
        ipFilters,
        logsTab,
      );
      // Sur les deux messages et non sur le seul bandeau vert : un reglage qui change sous
      // les yeux de l'auteur doit se lire, que le reste de l'import ait abouti ou non.
      const originNotice = originClosed
        ? " La lecture des journaux depuis n'importe quelle adresse a \u00e9t\u00e9 d\u00e9coch\u00e9e : " +
          "le blob d\u00e9cod\u00e9 ne dit pas si elle \u00e9tait autoris\u00e9e, et le d\u00e9faut ferme."
        : "";
      // Hors d'atteinte par le serveur, qui refuse deja la liste au dechiffrement : reste
      // qu'un import a moitie applique ne doit jamais passer sous un bandeau vert.
      if (ipRefusal !== null) {
        importStatus.textContent = "Import partiel, " + ipRefusal + originNotice;
        importStatus.className = "text-sm font-medium text-red-600 dark:text-red-400";
        return;
      }

      const usesHeaders = typeof data.auth !== "string" && data.auth.type === "headers";
      importStatus.textContent = (usesHeaders
        ? "Config import\u00e9e. Ressaisissez les valeurs des headers pour g\u00e9n\u00e9rer ou tester."
        : `Config import\u00e9e, token: ${data.tokenRedacted} (fournir le token pour g\u00e9n\u00e9rer/tester)`) +
        originNotice;
      importStatus.className = "text-sm font-medium text-green-600 dark:text-green-400";
    } catch {
      importStatus.textContent = "Erreur r\u00e9seau";
      importStatus.className = "text-sm font-medium text-red-600 dark:text-red-400";
    } finally {
      btnDecode.disabled = false;
      btnDecode.textContent = "D\u00e9coder";
    }
  });
}
