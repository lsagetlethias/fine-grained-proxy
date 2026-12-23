import { Buffer } from "node:buffer";

import type { BlobConfig } from "../crypto/blob.ts";
import { decodeBase64Url, encodeBase64Url } from "../crypto/base64url.ts";
import { readBounded } from "../crypto/bounded.ts";
import { canonicalizePath } from "../middleware/scopes.ts";
import { buildUpstreamUrl, EgressFailure, egressFetch, parseTargetUrl } from "../net/egress.ts";
import { publicUrl } from "../public-url.ts";
import { appNameCache, bearerCache, cachedSingleflight, hashToken } from "./cache.ts";
import {
  isOperatorScalingoUrl,
  isScalingoHost,
  resolveScalingoAuthUrl,
  TokenExchangeError,
} from "./client.ts";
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
const NAME_CHANGING_PATH = /^\/v1\/apps(\/[^/]+(\/rename)?)?\/?$/;
const LOOKUP_TIMEOUT_MS = 10_000;
const LOOPBACK_HOST = /^(127\.0\.0\.1|\[::1\]|(.+\.)?localhost)$/;

// Aucun nom d'app n'est vide : la valeur ne peut pas se confondre avec un nom resolu.
const APP_NOT_VISIBLE = "";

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

const EXCHANGE_FAILED: TerraformDenial = {
  status: 502,
  code: "auth_exchange_failed",
  message: "Unable to exchange Scalingo token",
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
export function isPathAccepted(path: string): boolean {
  const canonical = canonicalizePath(path);
  return canonical === path && !canonical.toLowerCase().startsWith(EXCHANGE_PATH);
}

// Un chemin de base decalerait tous les controles de chemin : avec une target finissant par
// `/v1`, l'echange s'atteindrait par `/tokens/exchange` (ADR-0013 D5).
export function isScalingoTarget(target: string): boolean {
  const parsed = parseTargetUrl(target);
  if ("error" in parsed || parsed.url.pathname !== "/") return false;
  if (isScalingoHost(target)) return parsed.url.protocol === "https:";
  return isOperatorScalingoUrl(target);
}

export function upstreamBaseFor(path: string, target: string): string {
  const segments = path.split("/");
  return segments[1] === "v1" && AUTH_API_SEGMENTS.has(segments[2])
    ? resolveScalingoAuthUrl()
    : target;
}

class AppResolutionError extends Error {}
class BearerRejectedError extends Error {}

// La resolution DNS n'ecoute pas le signal, et un echange partage peut avoir ete lance par un
// autre appelant sans delai : l'attente elle-meme est donc interrompue.
async function beforeDeadline<T>(
  deadline: AbortSignal,
  work: Promise<T>,
  expired: Error,
): Promise<T> {
  let onAbort = () => {};
  const expiry = new Promise<never>((_, reject) => {
    onAbort = () => reject(expired);
    if (deadline.aborted) onAbort();
    else deadline.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([work, expiry]);
  } finally {
    deadline.removeEventListener("abort", onAbort);
  }
}

async function fetchAppName(
  bearer: string,
  target: URL,
  identifier: string,
  deadline: AbortSignal,
): Promise<string> {
  const response = await egressFetch(buildUpstreamUrl(target, `/v1/apps/${identifier}`, ""), {
    headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json" },
    signal: deadline,
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 403 || response.status === 404) return APP_NOT_VISIBLE;
    if (response.status === 401) throw new BearerRejectedError();
    throw new AppResolutionError(`status ${response.status}`);
  }
  let body: { app?: { name?: unknown } } | null;
  try {
    if (!response.body) throw new AppResolutionError("empty response");
    body = JSON.parse(new TextDecoder().decode(await readBounded(response.body))) as typeof body;
  } catch {
    throw new AppResolutionError("unreadable response");
  }
  const name = body?.app?.name;
  if (typeof name !== "string" || !APP_IDENTIFIER.test(name)) {
    throw new AppResolutionError("unexpected response format");
  }
  return name;
}

async function obtainBearer(token: string, deadline: AbortSignal): Promise<string> {
  try {
    return await beforeDeadline(
      deadline,
      obtainBearerViaExchange(token, deadline),
      new TokenExchangeError("token exchange timed out"),
    );
  } catch (err) {
    if (err instanceof EgressFailure) throw new TokenExchangeError("token exchange unreachable");
    throw err;
  }
}

// Un bearer revoque avant sa fin de vie resterait sinon en cache jusqu'a 55 minutes.
async function lookupAppName(
  token: string,
  target: URL,
  identifier: string,
  deadline: AbortSignal,
): Promise<string> {
  const attempt = (bearer: string) =>
    beforeDeadline(
      deadline,
      fetchAppName(bearer, target, identifier, deadline),
      new AppResolutionError("app lookup timed out"),
    );

  const bearer = await obtainBearer(token, deadline);
  try {
    return await attempt(bearer);
  } catch (err) {
    if (!(err instanceof BearerRejectedError)) throw err;
    bearerCache.deleteValue(bearer);
  }
  return await attempt(await obtainBearer(token, deadline));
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
  const cacheKey = await hashToken(token, target.url.href, identifier);
  const deadline = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
  try {
    const name = await cachedSingleflight(
      appNameCache,
      cacheKey,
      () => lookupAppName(token, target.url, identifier, deadline),
      // La recherche plus recente porte le delai de la requete qui l'a lancee, plus tardif.
      (newer) => beforeDeadline(deadline, newer, new AppResolutionError("app lookup timed out")),
    );
    return name === APP_NOT_VISIBLE
      ? { denial: SCOPE_DENIED }
      : { path: `/v1/apps/${name}${rest}` };
  } catch (err) {
    if (err instanceof TokenExchangeError) return { denial: EXCHANGE_FAILED };
    if (
      err instanceof AppResolutionError ||
      err instanceof BearerRejectedError ||
      err instanceof EgressFailure
    ) {
      return { denial: RESOLUTION_FAILED };
    }
    throw err;
  }
}

// Le cache entier est vide, recherches en vol comprises : un nom cree ou libere peut etre
// memorise comme introuvable, ou etre en cours de resolution, sous n'importe quelle cle.
export function forgetAppsAfterWrite(method: string, path: string): void {
  if (["GET", "HEAD"].includes(method.toUpperCase())) return;
  if (NAME_CHANGING_PATH.test(path)) appNameCache.reset();
}

export function forgetRejectedBearer(status: number, authorization: string | null): void {
  if (status === 401 && authorization) bearerCache.deleteValue(authorization.slice(7));
}

function publicBase(): string | undefined {
  const raw = publicUrl();
  if (raw === undefined) return undefined;
  const url = new URL(raw);
  if (url.protocol !== "https:" && !LOOPBACK_HOST.test(url.hostname)) return undefined;
  return url.origin + url.pathname.replace(/\/+$/, "");
}

// Le provider suit une Location absolue en y joignant son Bearer, qui contient la cle FGP.
// Elle ne doit donc jamais designer un autre hote que FGP, ni faire partir ce Bearer en
// clair sur le reseau (ADR-0013 D7).
export function rewriteLocation(
  response: Response,
  upstreamBase: URL,
  proxyPath: string,
  blobRaw: string,
): void {
  const location = response.headers.get("Location");
  if (location === null) return;
  response.headers.delete("Location");

  const base = publicBase();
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
  response.headers.set("Location", `${base}/${blobRaw}${path}${destination.search}`);
}
