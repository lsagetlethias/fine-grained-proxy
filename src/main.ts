import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { type ErrorHandler, Hono, type MiddlewareHandler } from "hono";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";

import { blobHeaderProxy, proxyMiddleware } from "./middleware/proxy.ts";
import { uiRoutes } from "./routes/ui.tsx";
import { logsRoutes } from "./routes/logs.tsx";
import { logsEnabled } from "./logs/config.ts";
import { purge } from "./logs/store.ts";
import { purgeExpiredKeys } from "./crypto/key-cache.ts";
import { lockdownEnv, readEnv, readEnvInt } from "./env.ts";
import {
  FGP_OWNED_PATHS,
  FGP_SECURITY_HEADERS,
  FGP_SOURCE_HEADER,
  FGP_SOURCE_PROXY,
  SWAGGER_DOCS_PATH,
  SWAGGER_UI_CDN,
} from "./constants.ts";

const app = new Hono();

const baseSecurityOptions = {
  crossOriginOpenerPolicy: "same-origin",
  crossOriginResourcePolicy: "same-origin",
  // Le blob chiffre peut voyager dans l'URL (/{blob}/path) : aucun Referer ne doit fuir.
  referrerPolicy: "no-referrer",
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
  xFrameOptions: "DENY",
  permissionsPolicy: {
    accelerometer: [],
    ambientLightSensor: [],
    autoplay: [],
    battery: [],
    bluetooth: [],
    camera: [],
    displayCapture: [],
    geolocation: [],
    gyroscope: [],
    hid: [],
    idleDetection: [],
    magnetometer: [],
    microphone: [],
    midi: [],
    payment: [],
    publickeyCredentialsGet: [],
    screenWakeLock: [],
    serial: [],
    usb: [],
    xrSpatialTracking: [],
  },
};

const uiSecurityHeaders = secureHeaders({
  ...baseSecurityOptions,
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    baseUri: ["'none'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    imgSrc: ["'self'", "data:"],
    fontSrc: ["'self'"],
    connectSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    manifestSrc: ["'self'"],
  },
});

// Swagger UI charge ses assets depuis jsDelivr et pose un <script> inline non nonce-able.
const swaggerSecurityHeaders = secureHeaders({
  ...baseSecurityOptions,
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    baseUri: ["'none'"],
    scriptSrc: ["'self'", "'unsafe-inline'", SWAGGER_UI_CDN],
    styleSrc: ["'self'", "'unsafe-inline'", SWAGGER_UI_CDN],
    imgSrc: ["'self'", "data:", SWAGGER_UI_CDN],
    fontSrc: ["'self'", "data:", SWAGGER_UI_CDN],
    connectSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
  },
});

const securityHeaders: MiddlewareHandler = (c, next) =>
  c.req.path === SWAGGER_DOCS_PATH ? swaggerSecurityHeaders(c, next) : uiSecurityHeaders(c, next);

// Sur la route proxy, les erreurs generees par FGP (401 missing_key, 403 scope_denied,
// 410 token_expired) sont des reponses FGP et doivent porter les en-tetes ; les reponses
// forwardees portent X-FGP-Source: upstream et restent intouchees (ADR-0006).
function withProxyErrorSecurity(inner: MiddlewareHandler): MiddlewareHandler {
  return async (c, next) => {
    // next() ne resout pas vers une Response : ne retenir que ce que inner a vraiment produit.
    const returned = await inner(c, next);
    const res = returned instanceof Response ? returned : c.res;

    // Le test sur la CSP evite de re-estampiller une reponse deja traitee par
    // securityHeaders, ce qui ecraserait la CSP permissive de /api/docs.
    if (
      res.headers.get(FGP_SOURCE_HEADER) === FGP_SOURCE_PROXY &&
      !res.headers.has("Content-Security-Policy")
    ) {
      for (const [name, value] of FGP_SECURITY_HEADERS) {
        res.headers.set(name, value);
      }
    }
    return res;
  };
}

// Le projet n'emet jamais d'HTTPException lui-meme, c'est une regle de CLAUDE.md. Mais une
// dependance peut en lever une, et l'aplatir en 500 transforme un refus de contrat en panne
// serveur : @hono/zod-openapi 1.6.3 leve un HTTPException 415 sur un Content-Type non JSON,
// ce qui faisait repondre 500 a toutes les routes /api/* pour une requete simplement mal
// formee. On honore donc le status porte, en gardant la shape {error, message} du produit.
const HTTP_EXCEPTION_CODES: Record<number, string> = {
  400: "invalid_body",
  413: "payload_too_large",
  415: "unsupported_media_type",
};

export const fgpErrorHandler: ErrorHandler = (err, c) => {
  const status = err instanceof HTTPException ? err.status : 500;
  const known = HTTP_EXCEPTION_CODES[status];

  // Un 500 reste une anomalie a diagnostiquer, un refus de contrat n'en est pas une.
  if (status === 500) console.error("[fgp] unhandled error:", err);

  const response = c.json(
    status === 500
      ? { error: "internal_error", message: "Internal server error" }
      : { error: known ?? "invalid_request", message: err.message },
    status,
  );
  response.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  return response;
};

app.onError(fgpErrorHandler);

app.use("*", logger());
app.use("*", withProxyErrorSecurity(blobHeaderProxy()));

// JAMAIS sur "*" : la route proxy transmet le corps en streaming, un bodyLimit global le
// mettrait en tampon et casserait les uploads volumineux legitimes a travers le proxy
// (ADR-0010 D6). Montage sur liste explicite, comme FGP_OWNED_PATHS pour les en-tetes.
function apiBodyLimit(maxSize: number): MiddlewareHandler {
  return bodyLimit({
    maxSize,
    onError: (c) => {
      const res = c.json({ error: "payload_too_large", message: "Request body is too large" }, 413);
      res.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
      return res;
    },
  });
}

// Le plus gros corps qui peut aboutir est celui de /api/generate : au-dela, la generation
// echouerait de toute facon en blob_too_large.
app.use("/api/decode", apiBodyLimit(8 * 1024));
app.use("/api/share/decode", apiBodyLimit(16 * 1024));
app.use("/api/list-apps", apiBodyLimit(4 * 1024));
app.use("/api/list-addons", apiBodyLimit(4 * 1024));
app.use("/api/*", apiBodyLimit(64 * 1024));

// Monte apres blobHeaderProxy et sur des chemins explicites : ADR-0006 impose qu'aucune
// reponse upstream forwardee (mode header ou mode URL /:blob/*) ne soit enrichie.
for (const path of FGP_OWNED_PATHS) {
  app.use(path, securityHeaders);
}

// Tout ce que servent les routes /api/* est produit par FGP, y compris l'enveloppe que
// /api/test-proxy met autour d'une reponse upstream : la provenance y vaut donc toujours
// proxy. Les 401, 413 et 502 la posaient deja, aucun 400 de validation ne le faisait, et
// un consommateur ne pouvait pas se fier a l'en-tete pour savoir qui a repondu. Pose ici
// plutot que dans chaque handler, sinon la prochaine route naitra avec le meme trou.
app.use("/api/*", async (c, next) => {
  await next();
  if (!c.res.headers.has(FGP_SOURCE_HEADER)) {
    c.res.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  }
});

app.get("/healthz", (c) => c.json({ status: "ok" }));

// onFound est appele apres la construction de la reponse : un c.header() y arriverait trop
// tard pour y figurer, et les assets repartiraient sans duree de cache. L'en-tete se pose
// donc sur la reponse rendue, et seulement quand le fichier a ete trouve : sur un manque,
// serveStatic passe la main et c'est le 404 ci-dessous qui repond.
// root sur static/ et non sur la racine du projet : serveStatic sonde son root au montage,
// et un root a "./" reclamait un droit de lecture sur tout le depot, node_modules et sources
// comprises, la ou --allow-read=static suffisait sous Deno.
const staticFiles = serveStatic({
  root: "./static",
  rewriteRequestPath: (path) => path.replace(/^\/static/, ""),
});

app.get("/static/*", async (c, next) => {
  const res = await staticFiles(c, next);
  if (res instanceof Response) res.headers.set("Cache-Control", "public, max-age=86400");
  return res;
});

app.get("/static/*", (c) => {
  const response = c.json({ error: "not_found", message: "Static file not found" }, 404);
  response.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  return response;
});

app.route("/", logsRoutes);
app.route("/", uiRoutes);

app.all("/api/*", (c) => {
  const response = c.json({ error: "not_found", message: "Endpoint not found" }, 404);
  response.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  return response;
});

// Le timer n'est plus conditionne a logsEnabled() : le cache de derivation a besoin de
// sa purge meme quand la feature logs est coupee (ADR-0010 D8).
// unref : le serveur en ecoute suffit a tenir le processus en vie, et sans lui tout fichier
// de test qui importe ce module garderait la boucle d'evenements ouverte indefiniment.
setInterval(() => {
  try {
    if (logsEnabled()) purge();
    purgeExpiredKeys();
  } catch (err) {
    console.error("[fgp] purge failed:", err);
  }
}, 60_000).unref();

app.use("/:blob/*", withProxyErrorSecurity(proxyMiddleware()));

export { app };

const PORT_FALLBACK = 8000;

// Un port est un champ de 16 bits, et zero n'en est pas un : le systeme le lit comme « donne
// m'en un libre » et l'instance ecoute alors ailleurs que la ou l'operateur croit. Sous 1024
// en revanche rien n'est refuse, le processus a ou n'a pas les privileges de la liaison et
// c'est a l'operateur de le savoir.
export function resolvePort(): number {
  const raw = readEnv("PORT");
  const port = readEnvInt("PORT", PORT_FALLBACK, 1, 65535);
  // Le repli sur le defaut est muet partout ailleurs, et il ne peut pas l'etre ici : la
  // plateforme pose PORT elle-meme, donc un refus silencieux ferait echouer les health checks
  // du routeur sur une instance qui a pourtant l'air demarree. Compare a Number(raw) et non a
  // la forme exacte, pour ne pas crier sur « 08000 » qui donne bien le port ecrit.
  if (raw !== undefined && Number(raw) !== port) {
    console.warn(`[fgp] PORT=${JSON.stringify(raw)} hors plage ou mal forme, ecoute sur ${port}`);
  }
  return port;
}

// L'ecoute est conditionnee a l'execution directe du module : les tests importent `app` et
// l'interrogent par app.fetch, sans jamais ouvrir de socket. C'est ici, et nulle part
// ailleurs, que PORT est pris en compte.
if (import.meta.main) {
  // Tient la place de l'allow-list --allow-env de Deno (ADR-0011). Appele ici et pas au
  // chargement de env.ts, que les fichiers de test importent : une purge a l'import
  // amputerait l'environnement du lanceur de tests.
  const removed = lockdownEnv();
  console.log(`[fgp] env lockdown: ${removed.length} variables hors registre retirees`);

  serve({
    fetch: app.fetch,
    port: resolvePort(),
    hostname: "0.0.0.0",
  });
}
