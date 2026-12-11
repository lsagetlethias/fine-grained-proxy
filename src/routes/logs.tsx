import type { Context } from "hono";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import { type BlobConfig, decryptBlob, isExpired } from "../crypto/blob.ts";
import { FGP_SOURCE_HEADER, FGP_SOURCE_PROXY } from "../constants.ts";
import { logsEnabled } from "../logs/config.ts";
import { resolveRequestIp } from "../net/client-ip.ts";
import {
  ipAccessDenial,
  logsOriginChecked,
  type UnresolvedReason,
} from "../middleware/ip-filter.ts";
import { computeBlobId } from "../logs/blob-id.ts";
import { flushSince, getStreamCount, subscribe } from "../logs/store.ts";
import type { LogEntry } from "../logs/events.ts";
import { LogsPage } from "../ui/logs-page.tsx";
import { readEnv } from "../env.ts";

const HEARTBEAT_MS = 15_000;
const MAX_BLOB_LENGTH = 4096;

const HealthResponseSchema = z
  .object({
    enabled: z.boolean(),
  })
  .openapi("LogsHealthResponse");

// "not_found", rendu par notFound() quand le kill switch est off, n'y figure pas : la section
// 14 de docs/specs.md le declare hors shape d'erreur de la route. Un type et non un schema Zod
// comme au-dessus : /logs/stream n'est pas publiee dans l'OpenAPI, non-goal v1 de la feature.
type StreamErrorCode =
  | "invalid_request"
  | "missing_key"
  | "invalid_credentials"
  | "logs_not_enabled"
  | "ip_forbidden"
  | "logs_stream_conflict"
  | "token_expired"
  | "blob_too_large";

const healthRoute = createRoute({
  method: "get",
  path: "/logs/health",
  tags: ["Logs"],
  summary: "Logs feature health",
  description:
    "Returns whether the logs feature is enabled on this FGP instance. Always 200, public, no auth.",
  responses: {
    200: {
      description: "Feature status",
      content: { "application/json": { schema: HealthResponseSchema } },
    },
  },
});

export const logsRoutes = new OpenAPIHono();

logsRoutes.openapi(healthRoute, (c) => {
  c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  return c.json({ enabled: logsEnabled() }, 200);
});

function jsonStreamError(
  c: Context,
  status: 400 | 401 | 403 | 409 | 410 | 414,
  error: StreamErrorCode,
  message: string,
  originReason?: UnresolvedReason,
): Response {
  const body = originReason === undefined ? { error, message } : { error, message, originReason };
  const res = c.json(body, status);
  res.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  return res;
}

function notFound(c: Context): Response {
  const res = c.json({ error: "not_found", message: "Endpoint not found" }, 404);
  res.headers.set(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
  return res;
}

logsRoutes.get("/logs", (c) => {
  if (!logsEnabled()) return notFound(c);
  c.header("Link", '</llms.txt>; rel="describedby"; type="text/markdown"');
  return c.html(<LogsPage />);
});

logsRoutes.get("/logs/stream", async (c) => {
  if (!logsEnabled()) return notFound(c);

  const blobRaw = c.req.header("X-FGP-Blob");
  const clientKey = c.req.header("X-FGP-Key");

  if (!blobRaw || !clientKey) {
    return jsonStreamError(c, 401, "missing_key", "X-FGP-Blob and X-FGP-Key are required");
  }

  if (blobRaw.length > MAX_BLOB_LENGTH) {
    return jsonStreamError(c, 414, "blob_too_large", "Encrypted blob exceeds maximum size");
  }

  const sinceParam = c.req.query("since");
  let since: number | undefined;
  if (sinceParam !== undefined) {
    const n = Number(sinceParam);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
      return jsonStreamError(c, 400, "invalid_request", "Invalid since cursor");
    }
    since = n;
  }

  const serverSalt = readEnv("FGP_SALT");
  if (!serverSalt) {
    return jsonStreamError(c, 401, "invalid_credentials", "Unable to decrypt blob");
  }

  let config: BlobConfig;
  try {
    config = await decryptBlob(blobRaw, clientKey, serverSalt);
  } catch {
    return jsonStreamError(c, 401, "invalid_credentials", "Unable to decrypt blob");
  }

  if (isExpired(config)) {
    return jsonStreamError(c, 410, "token_expired", "This token has expired");
  }

  if (config.logs?.enabled !== true) {
    return jsonStreamError(c, 403, "logs_not_enabled", "Logs not enabled for this blob");
  }

  // Le blob a deux consommateurs : un filtre qui n'en couvre qu'un laisserait un porteur du
  // blob et de la cle lire les journaux hors de la liste, corps « detailed » compris,
  // puisque c'est cette cle qui les dechiffre (ADR-0012 D10).
  //
  // La dispense saute la resolution entiere, le refus de l'origine non etablie compris :
  // refuser une consultation declaree ouverte a toute origine au motif qu'on ignore de
  // quelle origine elle vient n'aurait aucun sens.
  //
  // Avant la detection du conflit de stream et avant le flush du buffer : un seul stream est
  // autorise par blob, donc un refus place apres laisserait un appelant hors liste occuper
  // l'emplacement unique et priver l'operateur legitime de ses journaux.
  const ipFilters = config.ipFilters ?? [];
  if (logsOriginChecked(ipFilters.length, config.logs.allowAnyOrigin === true)) {
    const resolution = resolveRequestIp(c);
    const denial = ipAccessDenial(ipFilters, resolution);
    if (denial) {
      return jsonStreamError(
        c,
        403,
        "ip_forbidden",
        denial,
        resolution.kind === "unresolved" ? resolution.reason : undefined,
      );
    }
  }

  const blobId = await computeBlobId(blobRaw);
  if (getStreamCount(blobId) > 0) {
    return jsonStreamError(
      c,
      409,
      "logs_stream_conflict",
      "Another stream is already active for this blob",
    );
  }

  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          cleanup();
        }
      };

      const initial = flushSince(blobId, since);
      for (const entry of initial) {
        safeEnqueue(encoder.encode(formatLogEvent(entry)));
      }

      const unsub = subscribe(blobId, (entry: LogEntry) => {
        safeEnqueue(encoder.encode(formatLogEvent(entry)));
      });

      const heartbeat = setInterval(() => {
        safeEnqueue(encoder.encode("event: ping\ndata: {}\n\n"));
      }, HEARTBEAT_MS) as unknown as number;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsub();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      c.req.raw.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      [FGP_SOURCE_HEADER]: FGP_SOURCE_PROXY,
    },
  });
});

function formatLogEvent(entry: LogEntry): string {
  return `event: log\ndata: ${JSON.stringify(entry)}\n\n`;
}
