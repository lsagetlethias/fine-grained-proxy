import { Buffer } from "node:buffer";

import type { BlobConfig } from "../crypto/blob.ts";
import { decodeBase64Url, encodeBase64Url } from "../crypto/base64url.ts";
import { canonicalizePath } from "../middleware/scopes.ts";
import { buildUpstreamUrl, EgressFailure, egressFetch, parseTargetUrl } from "../net/egress.ts";
import { publicUrl } from "../public-url.ts";
import { appNameCache, cachedSingleflight, hashToken } from "./cache.ts";
import { isOperatorScalingoUrl, isScalingoHost, resolveScalingoAuthUrl } from "./client.ts";
import { obtainBearerViaExchange } from "./credentials.ts";

export const TERRAFORM_SCALINGO_AUTH = "terraform-scalingo";

const EXCHANGE_PATH = "/v1/tokens/exchange";
const KEY_CLAIM = "fgp_key";
const JWT_LIFETIME_SECONDS = 3600;

const AUTH_API_SEGMENTS = new Set([
  "regions",
  "scm_integrations",
  "keys",
  "users",
  "tokens",
  "organizations",
]);

const APP_IDENTIFIER = /^[A-Za-z0-9_-]{1,64}$/;
const APP_PATH = /^\/v1\/apps\/([^/]+)(\/.*)?$/;
const NAME_CHANGING_SUBPATH = /^\/(rename\/?)?$/;

export interface TerraformDenial {
  status: 403 | 502;
  code: string;
  message: string;
}

// Un seul refus pour une app introuvable, interdite ou hors scope : les distinguer dirait a
// l'appelant quelles apps existent sur le compte (ADR-0013 D6).
const SCOPE_DENIED: TerraformDenial = {
  status: 403,
  code: "scope_denied",
  message: "Insufficient permissions for this action",
};

const RESOLUTION_FAILED: TerraformDenial = {
  status: 502,
  code: "app_resolution_failed",
  message: "Unable to resolve Scalingo app",
};

export function isExchangeRequest(method: string, path: string): boolean {
  return method.toUpperCase() === "POST" && path === EXCHANGE_PATH;
}

function keyFromBasic(encoded: string): string | null {
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  return separator === -1 ? null : decoded.slice(separator + 1) || null;
}

function keyFromJwt(jwt: string): string | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]))) as Record<
      string,
      unknown
    > | null;
    const key = claims?.[KEY_CLAIM];
    return typeof key === "string" && key !== "" ? key : null;
  } catch {
    return null;
  }
}

export function clientKeyFromAuthorization(
  authorization: string | undefined,
  method: string,
  path: string,
): string | null {
  const match = /^(basic|bearer) +(\S+)$/i.exec(authorization ?? "");
  if (!match) return null;
  if (match[1].toLowerCase() === "bearer") return keyFromJwt(match[2]);
  return isExchangeRequest(method, path) ? keyFromBasic(match[2]) : null;
}

function encodeJson(value: unknown): string {
  return encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

// La signature n'est jamais verifiee par FGP : elle existe parce que le provider refuse un
// JWT dont le troisieme segment n'est pas du base64url valide. L'autorite est le
// dechiffrement du blob (ADR-0013 D2).
export async function issueJwt(clientKey: string, config: BlobConfig): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const blobExpiry = config.ttl === 0 ? Number.POSITIVE_INFINITY : config.createdAt + config.ttl;
  const exp = Math.min(now + JWT_LIFETIME_SECONDS, blobExpiry);

  const unsigned = `${encodeJson({ alg: "HS256", typ: "JWT" })}.${encodeJson({
    exp,
    [KEY_CLAIM]: clientKey,
  })}`;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(clientKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(unsigned));
  return `${unsigned}.${encodeBase64Url(new Uint8Array(signature))}`;
}

// Le routage et la resolution d'app lisent le chemin brut. Une forme que l'amont lirait
// autrement est refusee, comme toute variante de l'echange : relayee, elle rendrait un vrai
// token Scalingo a l'appelant (ADR-0013 D1 et D4).
// Tout `%` est refuse d'emblee : un seul echappement invalide (`%FF`) fait abandonner le
// decodage du chemin entier, qui ressortirait identique a sa forme brute.
export function isPathAccepted(path: string): boolean {
  if (path.includes("%")) return false;
  const canonical = canonicalizePath(path);
  return canonical === path && !canonical.toLowerCase().startsWith(EXCHANGE_PATH);
}

export function isScalingoTarget(target: string): boolean {
  return isScalingoHost(target) || isOperatorScalingoUrl(target.replace(/\/+$/, ""));
}

export function upstreamBaseFor(path: string, target: string): string {
  const segments = path.split("/");
  return segments[1] === "v1" && AUTH_API_SEGMENTS.has(segments[2])
    ? resolveScalingoAuthUrl()
    : target;
}

class AppNotVisibleError extends Error {}
class AppResolutionError extends Error {}

async function fetchAppName(bearer: string, target: URL, identifier: string): Promise<string> {
  const response = await egressFetch(buildUpstreamUrl(target, `/v1/apps/${identifier}`, ""), {
    headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 403 || response.status === 404) throw new AppNotVisibleError();
    throw new AppResolutionError(`status ${response.status}`);
  }
  let body: { app?: { name?: unknown } } | null;
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new AppResolutionError("unreadable response");
  }
  const name = body?.app?.name;
  if (typeof name !== "string" || !APP_IDENTIFIER.test(name)) {
    throw new AppResolutionError("unexpected response format");
  }
  return name;
}

// Rend le chemin a presenter aux scopes, ou l'app est designee par son nom. Tout identifiant
// est resolu, meme s'il ressemble deja a un nom : une app peut porter un nom en forme d'ID.
export async function resolveScopePath(
  path: string,
  config: Pick<BlobConfig, "target" | "token">,
): Promise<{ path: string } | { denial: TerraformDenial }> {
  const match = APP_PATH.exec(path);
  if (!match) return { path };

  const [, identifier, rest = ""] = match;
  if (!APP_IDENTIFIER.test(identifier)) return { denial: SCOPE_DENIED };

  const target = parseTargetUrl(config.target);
  if ("error" in target) return { denial: RESOLUTION_FAILED };

  const token = config.token ?? "";
  let bearer: string;
  try {
    bearer = await obtainBearerViaExchange(token);
  } catch {
    return {
      denial: {
        status: 502,
        code: "auth_exchange_failed",
        message: "Unable to exchange Scalingo token",
      },
    };
  }

  const cacheKey = await hashToken(token, target.url.href, identifier);
  try {
    const name = await cachedSingleflight(appNameCache, cacheKey, () =>
      fetchAppName(bearer, target.url, identifier),
    );
    return { path: `/v1/apps/${name}${rest}` };
  } catch (err) {
    if (err instanceof AppNotVisibleError) return { denial: SCOPE_DENIED };
    if (err instanceof AppResolutionError || err instanceof EgressFailure) {
      return { denial: RESOLUTION_FAILED };
    }
    throw err;
  }
}

export function forgetAppAfterWrite(method: string, scopePath: string): void {
  if (["GET", "HEAD"].includes(method.toUpperCase())) return;
  const match = APP_PATH.exec(scopePath);
  if (match && NAME_CHANGING_SUBPATH.test(match[2] ?? "/")) appNameCache.deleteValue(match[1]);
}

// Le provider suit une Location absolue en y joignant son Bearer, qui contient la cle FGP.
// Elle ne doit donc jamais designer un autre hote que FGP (ADR-0013 D7).
export function rewriteLocation(
  response: Response,
  upstreamBase: URL,
  proxyPath: string,
  blobRaw: string,
): void {
  const location = response.headers.get("Location");
  if (location === null) return;
  response.headers.delete("Location");

  const base = publicUrl();
  const requested = buildUpstreamUrl(upstreamBase, proxyPath, "");
  if (base === undefined || !URL.canParse(location, requested)) return;

  const destination = new URL(location, requested);
  const upstreamPrefix = upstreamBase.pathname.replace(/\/+$/, "");
  if (
    destination.origin !== upstreamBase.origin ||
    !destination.pathname.startsWith(`${upstreamPrefix}/`)
  ) {
    return;
  }
  const path = destination.pathname.slice(upstreamPrefix.length);
  response.headers.set(
    "Location",
    `${base.replace(/\/+$/, "")}/${blobRaw}${path}${destination.search}`,
  );
}
