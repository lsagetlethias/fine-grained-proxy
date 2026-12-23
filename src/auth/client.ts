import { egressFetch, parseTargetUrl } from "../net/egress.ts";
import { readEnv } from "../env.ts";

const DEFAULT_AUTH_URL = "https://auth.scalingo.com";
const DEFAULT_API_URL = "https://api.osc-fr1.scalingo.com";

export interface ScalingoAddon {
  id: string;
  resourceId: string;
  provider: string;
  plan: string;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

export function resolveScalingoApiUrl(apiUrl?: string): string {
  return stripTrailingSlashes(apiUrl || readEnv("SCALINGO_API_URL") || DEFAULT_API_URL);
}

// Ce mode presente un bearer de compte a l'hote designe : l'agnosticisme est une
// propriete de « target », pas d'un mode d'auth proprietaire (ADR-0009 §2).
export function isScalingoHost(rawUrl: string): boolean {
  const parsed = parseTargetUrl(rawUrl);
  if ("error" in parsed) return false;
  // Un point final designe le meme hote DNS.
  const hostname = parsed.url.hostname.replace(/\.$/, "");
  return hostname === "scalingo.com" || hostname.endsWith(".scalingo.com");
}

// Les valeurs d'origine operateur ne viennent pas d'un appelant : elles echappent a la
// contrainte d'hote, ce qui permet aussi aux tests de pointer un mock local.
export function isOperatorScalingoUrl(rawUrl: string): boolean {
  const url = stripTrailingSlashes(rawUrl);
  if (url === "") return false;
  return [readEnv("SCALINGO_API_URL"), readEnv("SCALINGO_AUTH_URL")].some(
    (operatorUrl) => stripTrailingSlashes(operatorUrl ?? "") === url,
  );
}

export function resolveScalingoAuthUrl(): string {
  return stripTrailingSlashes(readEnv("SCALINGO_AUTH_URL") || DEFAULT_AUTH_URL);
}

export class TokenExchangeError extends Error {}

export async function exchangeToken(apiToken: string, signal?: AbortSignal): Promise<string> {
  const credentials = btoa(`:${apiToken}`);

  const response = await egressFetch(new URL(`${resolveScalingoAuthUrl()}/v1/tokens/exchange`), {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/json",
    },
    signal,
  });

  if (!response.ok) {
    throw new TokenExchangeError(
      `Token exchange failed: ${response.status} ${response.statusText}`,
    );
  }

  let body: { token?: unknown } | null;
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new TokenExchangeError("Token exchange failed: unreadable response");
  }
  if (typeof body?.token !== "string") {
    throw new TokenExchangeError("Token exchange failed: unexpected response format");
  }

  return body.token as string;
}

export async function fetchAddonToken(
  bearer: string,
  apiUrl: string,
  app: string,
  addonId: string,
): Promise<string> {
  const base = resolveScalingoApiUrl(apiUrl);
  if (!isOperatorScalingoUrl(base) && !isScalingoHost(base)) {
    throw new Error("Addon token request refused: apiUrl host is not a Scalingo host");
  }
  const response = await egressFetch(
    new URL(
      `${base}/v1/apps/${encodeURIComponent(app)}/addons/${encodeURIComponent(addonId)}/token`,
    ),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json",
      },
    },
  );

  if (!response.ok) {
    throw new Error(`Addon token request failed: ${response.status} ${response.statusText}`);
  }

  const body = (await response.json()) as { addon?: { token?: unknown } } | null;
  const token = body?.addon?.token;
  if (typeof token !== "string") {
    throw new Error("Addon token request failed: unexpected response format");
  }

  return token;
}

interface RawScalingoAddon {
  id?: unknown;
  resource_id?: unknown;
  plan?: { name?: unknown } | null;
  addon_provider?: { name?: unknown; id?: unknown } | null;
}

export function normalizeAddons(raw: unknown): ScalingoAddon[] {
  if (!Array.isArray(raw)) return [];
  const addons: ScalingoAddon[] = [];
  for (const entry of raw as RawScalingoAddon[]) {
    if (typeof entry?.id !== "string") continue;
    addons.push({
      id: entry.id,
      resourceId: typeof entry.resource_id === "string" ? entry.resource_id : "",
      provider:
        typeof entry.addon_provider?.name === "string"
          ? entry.addon_provider.name
          : typeof entry.addon_provider?.id === "string"
            ? entry.addon_provider.id
            : "",
      plan: typeof entry.plan?.name === "string" ? entry.plan.name : "",
    });
  }
  return addons;
}
