import type { Context } from "hono";
import { swaggerUI } from "@hono/swagger-ui";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import { type BlobConfig, decryptBlob, encryptBlob } from "../crypto/blob.ts";
import { readEnv } from "../env.ts";
import { decodePublicConfig, encodePublicConfig } from "../crypto/share.ts";
import {
  CLIENT_KEY_MAX_LENGTH,
  CLIENT_KEY_MIN_LENGTH,
  validateClientKey,
} from "../crypto/client-key.ts";
import {
  exchangeToken,
  isOperatorScalingoUrl,
  isScalingoHost,
  normalizeAddons,
  resolveScalingoApiUrl,
} from "../auth/client.ts";
import {
  forgetAppsAfterWrite,
  forgetRejectedBearer,
  isExchangeRequest,
  isPathAccepted,
  isScalingoTarget,
  resolveScopePath,
  TERRAFORM_SCALINGO_AUTH,
  upstreamBaseFor,
} from "../auth/terraform-scalingo.ts";
import {
  type Auth,
  type AuthSpec,
  isAuthSpec,
  isHeadersSpec,
  validateAuthSpecLimits,
  validateAuthSpecShape,
} from "../auth/spec.ts";
import { obtainAddonToken, obtainBearerViaExchange } from "../auth/credentials.ts";
import { validateScopeLimits, validateScopePatterns } from "../middleware/scope-limits.ts";
import { MAX_IP_FILTERS, validateIpFilters } from "../middleware/ip-filter.ts";
import { resolveRequestIp } from "../net/client-ip.ts";
import {
  buildUpstreamUrl,
  classifyLiteralHost,
  EgressError,
  EgressFailure,
  egressFetch,
  EgressNetworkError,
  parseTargetUrl,
} from "../net/egress.ts";
import { renderLlmsTxt } from "./llms.ts";
import { ConfigPage } from "../ui/config-page.tsx";
import { describeSeenAddress } from "../ui/config/ip-seen.ts";
import { ASSET_VERSION } from "../ui/asset-version.ts";
import { checkRequestAccess, type Scope, splitPathAndQuery } from "../middleware/scopes.ts";
import { FGP_SOURCE_HEADER, FGP_SOURCE_PROXY } from "../constants.ts";

function getRequestOrigin(c: Context): string {
  const forwardedProto = c.req.header("X-Forwarded-Proto");
  const forwardedHost = c.req.header("X-Forwarded-Host");

  if (forwardedHost) {
    const proto = forwardedProto ?? "https";
    return `${proto}://${forwardedHost}`;
  }

  return new URL(c.req.url).origin;
}

const LLMS_TXT_PATH = "/llms.txt";
const LLMS_LINK_HEADER = `<${LLMS_TXT_PATH}>; rel="describedby"; type="text/markdown"`;

function errorSchema<const T extends readonly [string, ...string[]]>(codes: T, name: string) {
  return z
    .object({
      error: z.enum(codes),
      message: z.string(),
    })
    .openapi(name);
}

const DecodeError400Schema = errorSchema(["invalid_body"], "DecodeError400");
const DecodeError401Schema = errorSchema(["invalid_credentials"], "DecodeError401");
const DecodeError500Schema = errorSchema(["server_error", "internal_error"], "DecodeError500");

const ShareEncodeError400Schema = errorSchema(
  ["invalid_body", "unknown_field"],
  "ShareEncodeError400",
);

const ShareDecodeError400Schema = errorSchema(
  ["invalid_body", "unknown_field", "invalid_encoded"],
  "ShareDecodeError400",
);

const GenerateError400Schema = errorSchema(
  [
    "invalid_body",
    "unknown_field",
    "blob_too_large",
    "scope_limit_exceeded",
    "auth_limit_exceeded",
    "invalid_key",
    "invalid_target",
    "invalid_scope",
    "invalid_ip_filter",
  ],
  "GenerateError400",
);
const GenerateError500Schema = errorSchema(["server_error", "internal_error"], "GenerateError500");

const SaltError500Schema = errorSchema(["server_error", "internal_error"], "SaltError500");

const ListAppsError400Schema = errorSchema(["invalid_body", "invalid_target"], "ListAppsError400");
const ListAppsError401Schema = errorSchema(["token_exchange_failed"], "ListAppsError401");
const ListAppsError502Schema = errorSchema(
  ["upstream_unreachable", "upstream_list_apps_failed"],
  "ListAppsError502",
);

const ListAddonsError400Schema = errorSchema(
  ["invalid_body", "invalid_target"],
  "ListAddonsError400",
);
const ListAddonsError401Schema = errorSchema(["token_exchange_failed"], "ListAddonsError401");
const ListAddonsError404Schema = errorSchema(["app_not_found"], "ListAddonsError404");
const ListAddonsError502Schema = errorSchema(
  ["upstream_unreachable", "upstream_list_addons_failed"],
  "ListAddonsError502",
);

const TestProxyError400Schema = errorSchema(["invalid_body", "unknown_field"], "TestProxyError400");

// Le 413 n'est produit par aucun handler mais par le bodyLimit monte sur /api/* dans
// src/main.ts : createRoute ne voit que le handler, la reponse doit donc etre declaree a la
// main sur chaque route plafonnee. Schema partage, le code est le meme pour toutes puisqu'il
// sort du meme middleware.
const PayloadTooLargeErrorSchema = errorSchema(["payload_too_large"], "PayloadTooLargeError");

const payloadTooLargeResponse = {
  description: "Request body exceeds the body size cap of this route",
  content: { "application/json": { schema: PayloadTooLargeErrorSchema } },
};

// Meme situation que le 413 : produit par le controle de type de media de
// @hono/zod-openapi et non par un handler, donc invisible de createRoute. Distinct de
// invalid_body, qui reste le code du corps mal forme une fois le type accepte.
const UnsupportedMediaTypeErrorSchema = errorSchema(
  ["unsupported_media_type"],
  "UnsupportedMediaTypeError",
);

const unsupportedMediaTypeResponse = {
  description: "Content-Type is absent or is not application/json",
  content: { "application/json": { schema: UnsupportedMediaTypeErrorSchema } },
};

// Meme angle mort que le 413 et le 415 : app.onError (src/main.ts) rend ce code sur tout
// throw non rattrape et createRoute ne voit pas un handler global. Difference qui compte,
// il ne depend ni du chemin ni de la presence d'un corps : aucune operation n'y echappe,
// donc aucune ne peut s'en dispenser.
const InternalErrorSchema = errorSchema(["internal_error"], "InternalError");

const internalErrorResponse = {
  description: "Unhandled exception, rendered by the global error handler",
  content: { "application/json": { schema: InternalErrorSchema } },
};

// Discriminee sur « type » et pas seulement unie : un type inconnu doit designer le type, et
// une anomalie interne doit remonter du seul membre vise. Une union libre fait essayer les six
// et melange leurs reproches, ce qui rend le refus illisible la ou l'auteur a juste mal ecrit
// un nom de champ.
const ObjectValueSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("any"), value: z.unknown() }),
  z.object({ type: z.literal("wildcard") }),
  z.object({ type: z.literal("stringwildcard"), value: z.string() }),
  z.object({ type: z.literal("regex"), value: z.string() }),
  z.object({ type: z.literal("and"), value: z.array(z.unknown()) }),
  z.object({ type: z.literal("not"), value: z.unknown() }),
]);

const BodyFilterSchema = z
  .object({
    objectPath: z.string().min(1),
    objectValue: z.array(ObjectValueSchema).min(1),
  })
  .strict();

const QueryFilterSchema = z
  .object({
    param: z.string().min(1),
    values: z.array(ObjectValueSchema).min(1),
    required: z.boolean().optional(),
  })
  .strict();

// Strict, et pas seulement etendu : une cle mal placee ou mal orthographiee doit etre
// refusee, jamais strippee en silence. Un blob amputé de sa contrainte, ou une configuration
// partagee qui perd son filtre en route, sont le meme fail-open que le deni par defaut
// existe pour fermer, rouvert par la porte d'a cote (§19.5).
const ScopeEntrySchema = z
  .object({
    methods: z.array(z.string().min(1)).min(1),
    pattern: z.string(),
    bodyFilters: z.array(BodyFilterSchema).optional(),
    queryFilters: z.array(QueryFilterSchema).optional(),
  })
  .strict();

const ScopeSchema = z.union([z.string(), ScopeEntrySchema]);

const AuthHeaderEntrySchema = z
  .object({
    name: z.string().min(1).openapi({ example: "X-API-Key" }),
    value: z.string().min(1).openapi({ example: "sk-live-xxxxxxxxxxxx" }),
  })
  .strict();

const ScalingoAddonFields = {
  app: z.string().min(1).openapi({ example: "my-app" }),
  addonId: z.string().min(1).openapi({ example: "ad-1111-2222-3333" }),
  apiUrl: z.string().optional().openapi({ example: "https://api.osc-fr1.scalingo.com" }),
};

const AuthSpecSchema = z
  .discriminatedUnion("type", [
    z
      .object({
        type: z.literal("headers"),
        headers: z.array(AuthHeaderEntrySchema).min(1),
      })
      .strict(),
    z.object({ type: z.literal("scalingo-addon"), ...ScalingoAddonFields }).strict(),
  ])
  .openapi("AuthSpec");

const AuthSchema = z.union([z.string().min(1), AuthSpecSchema]);

const RedactedAuthSpecSchema = z
  .union([
    z.object({
      type: z.literal("headers"),
      headers: z.array(z.object({ name: z.string(), valueRedacted: z.string() })),
    }),
    z.object({ type: z.literal("scalingo-addon"), ...ScalingoAddonFields }),
  ])
  .openapi("RedactedAuthSpec");

// Une URL de partage ne transporte ni secret ni topologie de compte : le mode et la region
// suffisent au destinataire, il ressaisit ou recharge l'application et la base.
const ShareAuthSpecSchema = z
  .discriminatedUnion("type", [
    z
      .object({
        type: z.literal("headers"),
        headers: z.array(z.object({ name: z.string().min(1), value: z.string() }).strict()),
      })
      .strict(),
    z
      .object({
        type: z.literal("scalingo-addon"),
        app: z.string(),
        addonId: z.string(),
        apiUrl: z.string().optional(),
      })
      .strict(),
  ])
  .openapi("ShareAuthSpec");

const ShareAuthSchema = z.union([z.string().min(1), ShareAuthSpecSchema]);

const LogsConfigSchema = z
  .object({
    enabled: z.boolean(),
    detailed: z.boolean(),
    allowAnyOrigin: z.boolean().optional().openapi({
      description:
        "Let /logs/stream be read from any origin even when the blob carries ipFilters. Named after what it opens: absent means the stream follows ipFilters. Dropped when ipFilters is empty.",
    }),
  })
  .strict()
  .openapi("LogsConfig");

const GenerateBodySchema = z
  .object({
    token: z.string().min(1).optional().openapi({
      example: "tk-us-xxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      description: "Upstream secret. Required for every auth mode except the headers AuthSpec.",
    }),
    target: z.string().min(1).openapi({ example: "https://api.osc-fr1.scalingo.com" }),
    auth: AuthSchema.openapi({
      example: "scalingo-exchange",
      description:
        "Auth mode: bearer, basic, scalingo-exchange, terraform-scalingo, header:{name}, or a structured AuthSpec",
    }),
    key: z
      .string()
      .optional()
      .openapi({
        example: "K7x_qP2mVz9-tRbN4wYsH1jGcE8aLdFu",
        description: `Client key to use instead of a server-generated one. ${CLIENT_KEY_MIN_LENGTH} to ${CLIENT_KEY_MAX_LENGTH} printable ASCII characters, no space.`,
      }),
    scopes: z.array(ScopeSchema).openapi({
      example: ["GET:/v1/apps/*", "POST:/v1/apps/my-app/scale"],
      description: "List of scopes: string patterns or structured ScopeEntry objects",
    }),
    ttl: z.number().openapi({
      example: 3600,
      description: "Validity duration in seconds. 0 = no expiration",
    }),
    name: z.string().optional().openapi({
      example: "Production Scalingo",
      description: "Human-readable configuration name stored in the blob (optional)",
    }),
    ipFilters: z
      .array(z.string())
      .optional()
      .openapi({
        example: ["203.0.113.0/24", "2001:db8::/32"],
        description: `CIDR prefix allowlist, IPv4 or IPv6, at most ${MAX_IP_FILTERS} entries. Absent or empty constrains nothing. A non-empty list makes the blob version 6.`,
      }),
    logs: LogsConfigSchema.optional().openapi({
      description: "Enable in-memory logs capture for this blob (optional)",
    }),
  })
  // Strict a la racine et pas seulement sur les sous-schemas : une faute de frappe sur le nom
  // d'un champ de restriction (« ipFilter » au singulier) rendait un 200 et un blob sans
  // filtre, que son auteur croyait ferme. C'est le fail-open de §19.5 par la porte d'a cote,
  // et le silence en est le defaut, pas la faute de frappe (AC-63.19).
  .strict()
  .openapi("GenerateBody");

const GenerateResponseSchema = z
  .object({
    url: z.string().openapi({ example: "https://fgp.example.com/eyJhbGci.../" }),
    key: z.string().openapi({ example: "a7f2c9d4-1234-5678-abcd-ef0123456789" }),
    blob: z.string().openapi({
      example: "eyJhbGci...",
      description: "Raw encrypted blob, for use with X-FGP-Blob header mode",
    }),
  })
  .openapi("GenerateResponse");

const SaltResponseSchema = z
  .object({
    salt: z.string(),
  })
  .openapi("SaltResponse");

const ListAppsBodySchema = z
  .object({
    token: z.string().min(1).openapi({
      example: "tk-us-xxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      description: "Scalingo API token (tk-us-...)",
    }),
    target: z.string().optional().openapi({
      example: "https://api.osc-fr1.scalingo.com",
      description: "Scalingo API URL (defaults to osc-fr1 if omitted)",
    }),
  })
  .openapi("ListAppsBody");

const ListAppsResponseSchema = z
  .object({
    apps: z.array(z.string()).openapi({
      example: ["my-app", "other-app", "staging-app"],
    }),
  })
  .openapi("ListAppsResponse");

const ListAddonsBodySchema = z
  .object({
    token: z.string().min(1).openapi({
      example: "tk-us-xxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      description: "Scalingo API token (tk-us-...)",
    }),
    app: z.string().min(1).openapi({
      example: "my-app",
      description: "Scalingo application name",
    }),
    target: z.string().optional().openapi({
      example: "https://api.osc-fr1.scalingo.com",
      description: "Scalingo API URL of the region (defaults to osc-fr1 if omitted)",
    }),
  })
  .openapi("ListAddonsBody");

const ListAddonsResponseSchema = z
  .object({
    addons: z
      .array(
        z.object({
          id: z.string().openapi({
            example: "ad-1111-2222-3333",
            description: "Addon identifier. The only field stored in a blob, as addonId.",
          }),
          resourceId: z.string().openapi({
            example: "my-db-123",
            description: "Display-only readable name. Never stored in a blob.",
          }),
          provider: z.string().openapi({
            example: "PostgreSQL",
            description: "Display-only. Never stored in a blob.",
          }),
          plan: z.string().openapi({
            example: "postgresql-starter-512",
            description: "Display-only. Never stored in a blob.",
          }),
        }),
      )
      .openapi({
        description:
          "Addons of the application. Only id reaches a blob: resourceId, provider and plan are display-only.",
      }),
  })
  .openapi("ListAddonsResponse");

const TestProxyBodySchema = z
  .object({
    method: z.string().min(1).openapi({ example: "GET" }),
    path: z.string().min(1).openapi({ example: "/v1/apps/my-app" }),
    token: z.string().min(1).optional().openapi({
      example: "tk-us-xxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    }),
    target: z.string().min(1).openapi({ example: "https://api.osc-fr1.scalingo.com" }),
    auth: AuthSchema.openapi({ example: "scalingo-exchange" }),
    scopes: z.array(ScopeSchema).min(1),
    body: z.unknown().optional(),
  })
  .strict()
  .openapi("TestProxyBody");

const UpstreamResponseSchema = z
  .object({
    status: z.number(),
    body: z.unknown(),
  })
  .openapi("UpstreamResponse");

const TestProxyResponseSchema = z
  .object({
    allowed: z.boolean(),
    reason: z.string().optional(),
    upstream: UpstreamResponseSchema.optional(),
  })
  .openapi("TestProxyResponse");

const DecodeBodySchema = z
  .object({
    blob: z.string().min(1).openapi({ example: "eyJhbGci..." }),
    key: z.string().min(1).openapi({ example: "a7f2c9d4-1234-5678-abcd-ef0123456789" }),
  })
  .openapi("DecodeBody");

const DecodeResponseSchema = z
  .object({
    target: z.string(),
    auth: z.union([z.string(), RedactedAuthSpecSchema]).openapi({
      description:
        "Auth mode. Structured AuthSpec are returned with every secret redacted (header values).",
    }),
    scopes: z.array(z.unknown()),
    ipFilters: z.array(z.string()).optional().openapi({
      description:
        "CIDR allowlist carried by the blob. Not redacted: an address range is not an authentication secret.",
    }),
    ttl: z.number(),
    createdAt: z.number(),
    version: z.number(),
    tokenRedacted: z.string().openapi({
      example: "tk-us-****xxxx",
      description: "Token with only last 4 chars visible",
    }),
  })
  .openapi("DecodeResponse");

// Tout champ de PublicConfig doit figurer ici : le handler encode le corps VALIDE, donc un
// champ absent du schema est retire du partage au lieu d'y voyager. C'est ainsi que le nom de
// configuration se perdait, saisi a l'aller et vide au retour.
const ShareEncodeBodySchema = z
  .object({
    name: z.string().optional().openapi({ example: "Production Scalingo" }),
    target: z.string().min(1).openapi({ example: "https://api.osc-fr1.scalingo.com" }),
    auth: ShareAuthSchema.openapi({ example: "scalingo-exchange" }),
    scopes: z
      .array(ScopeSchema)
      .min(1)
      .openapi({ example: ["GET:/v1/apps/*"] }),
    ipFilters: z.array(z.string()).optional(),
    ttl: z.number().openapi({ example: 3600 }),
    test: z
      .object({
        method: z.string(),
        path: z.string(),
        body: z.string().optional(),
      })
      .strict()
      .optional(),
  })
  // Le handler encode la sortie du schema : une cle strippee ici ne part pas dans le lien, et
  // c'est pire que sur /api/generate. Le blob refuse au moins ce qu'il ne comprend pas, alors
  // qu'un lien amputé est servi sans rien dire et n'est lu qu'une fois chez son destinataire,
  // qui regenere un token plus large en croyant lire celui de l'auteur (AC-53.16, bloquant B2).
  .strict()
  .openapi("ShareEncodeBody");

const ShareEncodeResponseSchema = z
  .object({
    encoded: z.string(),
    url: z.string(),
  })
  .openapi("ShareEncodeResponse");

const ShareDecodeBodySchema = z
  .object({
    // Seul transport de ce payload : le parametre d'URL /?c=... . 8192 est la limite de
    // fait des serveurs en frontal, au-dela le lien de partage est deja casse en tant que lien.
    encoded: z.string().min(1).max(8192),
  })
  .strict()
  .openapi("ShareDecodeBody");

const ShareDecodeResponseSchema = z
  .object({
    name: z.string().optional(),
    target: z.string(),
    auth: ShareAuthSchema,
    scopes: z.array(z.unknown()),
    ipFilters: z.array(z.string()).optional(),
    ttl: z.number(),
    test: z
      .object({
        method: z.string(),
        path: z.string(),
        body: z.string().optional(),
      })
      .optional(),
  })
  .openapi("ShareDecodeResponse");

// --- Route definitions ---

const decodeRoute = createRoute({
  method: "post",
  path: "/api/decode",
  tags: ["Configuration"],
  summary: "Decode an FGP blob",
  description:
    "Decrypts a blob with the provided client key and returns the config with redacted token.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: DecodeBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Decoded config with redacted token",
      content: { "application/json": { schema: DecodeResponseSchema } },
    },
    400: {
      description: "Invalid body (missing or malformed fields)",
      content: { "application/json": { schema: DecodeError400Schema } },
    },
    401: {
      description: "Unable to decrypt blob (wrong key or corrupted blob)",
      content: { "application/json": { schema: DecodeError401Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: {
      description: "Server misconfigured (FGP_SALT missing)",
      content: { "application/json": { schema: DecodeError500Schema } },
    },
  },
});

const shareEncodeRoute = createRoute({
  method: "post",
  path: "/api/share/encode",
  tags: ["Configuration"],
  summary: "Encode a public config URL",
  description:
    "Compresses a config (without token) into a gzip+base64url string for sharing via ?c= parameter.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: ShareEncodeBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Encoded config and full URL",
      content: { "application/json": { schema: ShareEncodeResponseSchema } },
    },
    400: {
      description: "Invalid body (missing or malformed fields)",
      content: { "application/json": { schema: ShareEncodeError400Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: internalErrorResponse,
  },
});

const shareDecodeRoute = createRoute({
  method: "post",
  path: "/api/share/decode",
  tags: ["Configuration"],
  summary: "Decode a public config URL",
  description: "Decompresses a gzip+base64url encoded config string back to its components.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: ShareDecodeBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Decoded public config",
      content: { "application/json": { schema: ShareDecodeResponseSchema } },
    },
    400: {
      description: "Invalid body or unable to decode the shared config string",
      content: { "application/json": { schema: ShareDecodeError400Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: internalErrorResponse,
  },
});

const saltRoute = createRoute({
  method: "get",
  path: "/api/salt",
  tags: ["Configuration"],
  summary: "Get server salt",
  description: "Returns the server salt used for PBKDF2 key derivation.",
  responses: {
    200: {
      description: "Server salt",
      content: { "application/json": { schema: SaltResponseSchema } },
    },
    500: {
      description:
        "FGP_SALT missing from the environment, or an unhandled exception rendered by the global error handler",
      content: { "application/json": { schema: SaltError500Schema } },
    },
  },
});

const generateRoute = createRoute({
  method: "post",
  path: "/api/generate",
  tags: ["Configuration"],
  summary: "Generate an FGP URL",
  description:
    "Server-side encrypted URL generation. Creates a client key, encrypts the blob, returns URL + key.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: GenerateBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Generated URL and client key",
      content: { "application/json": { schema: GenerateResponseSchema } },
    },
    400: {
      description:
        "Invalid body, generated blob exceeds 4KB, or scope limits violated (body filters, depth, etc.)",
      content: { "application/json": { schema: GenerateError400Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: {
      description: "Server misconfigured (FGP_SALT missing)",
      content: { "application/json": { schema: GenerateError500Schema } },
    },
  },
});

const listAppsRoute = createRoute({
  method: "post",
  path: "/api/list-apps",
  tags: ["Scalingo"],
  summary: "List Scalingo apps",
  description: "Scalingo helper: lists apps accessible with the provided token via token exchange.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: ListAppsBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Sorted list of app names",
      content: { "application/json": { schema: ListAppsResponseSchema } },
    },
    400: {
      description: "Invalid body (missing or malformed fields)",
      content: { "application/json": { schema: ListAppsError400Schema } },
    },
    401: {
      description: "Scalingo token exchange failed (token invalid or unauthorized)",
      content: { "application/json": { schema: ListAppsError401Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: internalErrorResponse,
    502: {
      description:
        "Scalingo API unreachable (fetch throw) or returned a non-ok status when listing apps",
      content: { "application/json": { schema: ListAppsError502Schema } },
    },
  },
});

const listAddonsRoute = createRoute({
  method: "post",
  path: "/api/list-addons",
  tags: ["Scalingo"],
  summary: "List the addons of a Scalingo app",
  description:
    "Scalingo helper: lists the addons of an application via token exchange. Returns both addon identifiers (id and resource_id) plus display-only provider and plan.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: ListAddonsBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Addons of the application",
      content: { "application/json": { schema: ListAddonsResponseSchema } },
    },
    400: {
      description: "Invalid body (missing or malformed fields)",
      content: { "application/json": { schema: ListAddonsError400Schema } },
    },
    401: {
      description: "Scalingo token exchange failed (token invalid or unauthorized)",
      content: { "application/json": { schema: ListAddonsError401Schema } },
    },
    404: {
      description: "The application does not exist on this Scalingo account",
      content: { "application/json": { schema: ListAddonsError404Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: internalErrorResponse,
    502: {
      description:
        "Scalingo API unreachable (fetch throw) or returned a non-ok status when listing addons",
      content: { "application/json": { schema: ListAddonsError502Schema } },
    },
  },
});

const testProxyRoute = createRoute({
  method: "post",
  path: "/api/test-proxy",
  tags: ["Configuration"],
  summary: "Test proxy end-to-end",
  description:
    "Checks scopes, authenticates, and forwards a real request to the target API. Returns the upstream response.",
  request: {
    body: {
      required: true as const,
      content: { "application/json": { schema: TestProxyBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Proxy test result with upstream response",
      content: { "application/json": { schema: TestProxyResponseSchema } },
    },
    400: {
      description: "Invalid body (missing or malformed fields)",
      content: { "application/json": { schema: TestProxyError400Schema } },
    },
    413: payloadTooLargeResponse,
    415: unsupportedMediaTypeResponse,
    500: internalErrorResponse,
  },
});

function redactSecret(secret: string): string {
  return secret.length > 4
    ? secret.slice(0, secret.length - 4).replace(/./g, "*") + secret.slice(-4)
    : "****";
}

type RedactedAuth = string | z.infer<typeof RedactedAuthSpecSchema>;

function redactAuth(auth: Auth): RedactedAuth {
  if (!isAuthSpec(auth)) return auth;
  if (auth.type === "headers") {
    return {
      type: "headers" as const,
      headers: auth.headers.map((h) => ({ name: h.name, valueRedacted: redactSecret(h.value) })),
    };
  }
  return {
    type: "scalingo-addon" as const,
    app: auth.app,
    addonId: auth.addonId,
    apiUrl: auth.apiUrl,
  };
}

type ShareAuth = z.infer<typeof ShareAuthSchema>;

function shareableAuth(auth: ShareAuth): ShareAuth {
  if (typeof auth === "string") return auth;
  if (auth.type === "headers") {
    return {
      type: "headers" as const,
      headers: auth.headers.map((h) => ({ name: h.name, value: "" })),
    };
  }
  return { type: "scalingo-addon" as const, app: "", addonId: "", apiUrl: auth.apiUrl };
}

// Un AuthSpec headers a une seule entree est la forme canonique header:{name} : blob plus
// petit, version inchangee, et un seul chemin de code pour le cas le plus courant.
function normalizeAuthForBlob(
  auth: Auth,
  token: string | undefined,
): { auth: Auth; token?: string } {
  if (isHeadersSpec(auth) && auth.headers.length === 1) {
    const entry = auth.headers[0];
    return { auth: `header:${entry.name}`, token: entry.value };
  }
  if (isHeadersSpec(auth)) return { auth };
  return { auth, token };
}

// Le message reflete des noms que l'appelant a ecrits, donc deux bornes, pour la meme raison
// que les autres plafonds du projet : le cout se borne avant d'etre paye (ADR-0010). Un corps
// de 64 Ko tient des milliers de cles inconnues, et les nommer toutes rend une reponse de la
// taille de la requete que personne ne lit. Le chemin legitime le plus long que le schema
// autorise tient en une cinquantaine de caracteres, la borne par nom laisse donc de la marge.
const UNKNOWN_FIELDS_NAMED = 10;
const UNKNOWN_FIELD_NAME_MAX = 120;

function formatFieldPath(path: readonly PropertyKey[], key: string): string {
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") out += `[${segment}]`;
    else out += out.length === 0 ? String(segment) : `.${String(segment)}`;
  }
  const full = out.length === 0 ? key : `${out}.${key}`;
  return full.length <= UNKNOWN_FIELD_NAME_MAX
    ? full
    : `${full.slice(0, UNKNOWN_FIELD_NAME_MAX)}...`;
}

// La descente dans invalid_union est necessaire et non defensive : Zod n'aplatit une
// unrecognized_keys que lorsqu'elle est la SEULE anomalie du membre. Un champ requis mal
// orthographie en produit deux, la cle inconnue et le champ manquant, et la cle se retrouve
// alors enterree sous un invalid_union avec un chemin relatif a son membre, d'ou le prefixe.
// Les unions a discriminant sont declarees comme telles pour que cette descente n'explore
// que le membre vise : sur une union libre, chaque membre essaye signale les cles qui lui
// manquent et le message se mettrait a nommer des champs legitimes ailleurs.
function collectUnknownFields(
  issues: readonly z.core.$ZodIssue[],
  prefix: readonly PropertyKey[],
  into: Set<string>,
): void {
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) into.add(formatFieldPath(path, key));
      continue;
    }
    if (issue.code === "invalid_union") {
      for (const branch of issue.errors) collectUnknownFields(branch, path, into);
    }
  }
}

function unknownFields(error: z.ZodError): string[] {
  const names = new Set<string>();
  collectUnknownFields(error.issues, [], names);
  return [...names];
}

export const uiRoutes = new OpenAPIHono({
  defaultHook: (result, c) => {
    if (result.success) return;

    // Une cle inconnue passe devant les champs manquants, parce qu'elle les explique : un
    // champ requis mal orthographie produit les deux issues a la fois, et seul son nom dit
    // a l'auteur ou regarder. Code distinct d'invalid_body pour la meme raison, un blob
    // ampute de la restriction qu'on croyait lui donner n'est pas un corps mal forme.
    const unknown = unknownFields(result.error);
    if (unknown.length > 0) {
      const named = unknown.slice(0, UNKNOWN_FIELDS_NAMED);
      const quoted = named.map((name) => `"${name}"`).join(", ");
      const rest = unknown.length - named.length;
      const label = unknown.length === 1 ? "field" : "fields";
      const suffix = rest > 0 ? ` and ${rest} more` : "";
      return c.json(
        { error: "unknown_field", message: `Unknown ${label}: ${quoted}${suffix}` },
        400,
      );
    }

    return c.json({ error: "invalid_body", message: "Missing or invalid fields" }, 400);
  },
});

uiRoutes.get("/", (c) => {
  c.header("Link", LLMS_LINK_HEADER);
  // L'adresse vue est propre au visiteur : un cache intermediaire qui servirait cette page
  // a un autre lui montrerait l'adresse du premier, et l'inviterait a l'autoriser.
  c.header("Cache-Control", "private, no-store");
  return c.html(
    <ConfigPage
      commitHash={ASSET_VERSION}
      seenAddress={describeSeenAddress(resolveRequestIp(c))}
    />,
  );
});

uiRoutes.get(LLMS_TXT_PATH, (c) => {
  return c.body(renderLlmsTxt(getRequestOrigin(c)), 200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
  });
});

uiRoutes.openapi(saltRoute, (c) => {
  c.header("Cache-Control", "no-store");
  // Rendre une chaine vide ici ferait passer pour saine une instance dont la seule variable
  // requise manque, alors que la route proxy, elle, repond deja 500. Le repli silencieux de
  // readEnv vaut pour les variables optionnelles, jamais pour celle-ci.
  const salt = readEnv("FGP_SALT");
  if (!salt) {
    return c.json({ error: "server_error" as const, message: "Server misconfigured" }, 500);
  }
  return c.json({ salt }, 200);
});

uiRoutes.openapi(decodeRoute, async (c) => {
  const { blob, key } = c.req.valid("json");
  c.header("Cache-Control", "no-store");

  const serverSalt = readEnv("FGP_SALT");
  if (!serverSalt) {
    return c.json({ error: "server_error" as const, message: "Server misconfigured" }, 500);
  }

  let config: BlobConfig;
  try {
    config = await decryptBlob(blob, key, serverSalt);
  } catch {
    return c.json(
      { error: "invalid_credentials" as const, message: "Unable to decrypt blob" },
      401,
    );
  }

  return c.json(
    {
      target: config.target,
      auth: redactAuth(config.auth),
      scopes: config.scopes,
      ipFilters: config.ipFilters,
      ttl: config.ttl,
      createdAt: config.createdAt,
      version: config.v,
      tokenRedacted: config.token ? redactSecret(config.token) : "****",
    },
    200,
  );
});

uiRoutes.openapi(shareEncodeRoute, async (c) => {
  const body = c.req.valid("json");
  const encoded = await encodePublicConfig({ ...body, auth: shareableAuth(body.auth) });
  const origin = getRequestOrigin(c);
  return c.json({ encoded, url: `${origin}/?c=${encoded}` }, 200);
});

uiRoutes.openapi(shareDecodeRoute, async (c) => {
  const { encoded } = c.req.valid("json");
  try {
    const config = await decodePublicConfig(encoded);
    return c.json({ ...config, auth: shareableAuth(config.auth as ShareAuth) }, 200);
  } catch {
    return c.json({ error: "invalid_encoded" as const, message: "Unable to decode config" }, 400);
  }
});

uiRoutes.openapi(generateRoute, async (c) => {
  const body = c.req.valid("json");
  c.header("Cache-Control", "no-store");

  const serverSalt = readEnv("FGP_SALT");
  if (!serverSalt) {
    return c.json({ error: "server_error" as const, message: "Server misconfigured" }, 500);
  }

  const parsedTarget = parseTargetUrl(body.target);
  if ("error" in parsedTarget) {
    return c.json({ error: "invalid_target" as const, message: parsedTarget.error.message }, 400);
  }
  // VOLONTAIREMENT INCOMPLET : seule la partie synchrone est appliquee ici, pas la
  // resolution DNS. Ne pas « completer » cette validation avec assertPublicHost.
  // Trois raisons : cet endpoint n'emet aucune requete sortante, donc il n'y a rien a
  // proteger a cet instant ; il n'a pas a dependre du DNS en latence ni en disponibilite ;
  // et la reponse DNS peut avoir change quand le blob sera reellement utilise, ce qui est
  // le rebinding que l'ADR-0009 documente comme non-garantie. Le controle de l'adresse
  // reelle vit au point de sortie, la ou la requete part.
  const hostDenial = classifyLiteralHost(parsedTarget.url.hostname);
  if (hostDenial) {
    return c.json({ error: "invalid_target" as const, message: hostDenial.message }, 400);
  }

  if (body.auth === TERRAFORM_SCALINGO_AUTH && !isScalingoTarget(body.target)) {
    return c.json(
      {
        error: "invalid_target" as const,
        message:
          "Target must be an HTTPS Scalingo host without a base path for the terraform-scalingo auth mode",
      },
      400,
    );
  }

  let clientKey: string = crypto.randomUUID();
  if (body.key !== undefined) {
    clientKey = body.key.trim();
    const keyError = validateClientKey(clientKey);
    if (keyError) {
      return c.json({ error: "invalid_key" as const, message: keyError }, 400);
    }
  }

  const scopes = body.scopes as Scope[];

  const patternError = validateScopePatterns(scopes);
  if (patternError) {
    return c.json({ error: "invalid_scope" as const, message: patternError }, 400);
  }

  const limitError = validateScopeLimits(scopes);
  if (limitError) {
    return c.json({ error: "scope_limit_exceeded" as const, message: limitError }, 400);
  }

  // Trim sans filtrage : une entree vide est une erreur, pas un silence. L'ignorer ferait
  // partir un blob avec une ligne de moins que ce que l'auteur a ecrit.
  const ipFilters = (body.ipFilters ?? []).map((entry) => entry.trim());
  if (ipFilters.length > 0) {
    const ipError = validateIpFilters(ipFilters);
    if (ipError) {
      return c.json({ error: "invalid_ip_filter" as const, message: ipError }, 400);
    }
  }

  const requestedAuth = body.auth as Auth;
  if (isAuthSpec(requestedAuth)) {
    const shapeError = validateAuthSpecShape(requestedAuth);
    if (shapeError) {
      return c.json({ error: "invalid_body" as const, message: shapeError }, 400);
    }
    const authLimitError = validateAuthSpecLimits(requestedAuth);
    if (authLimitError) {
      return c.json({ error: "auth_limit_exceeded" as const, message: authLimitError }, 400);
    }
  }

  const normalized = normalizeAuthForBlob(requestedAuth, body.token);
  const usesHeadersSpec = isHeadersSpec(normalized.auth);
  if (!usesHeadersSpec && !normalized.token) {
    return c.json(
      { error: "invalid_body" as const, message: "Token is required for this auth mode" },
      400,
    );
  }

  // Un tableau vide n'est pas une capacite utilisee : le serialiser bumperait le blob en v5
  // et le rendrait illisible par un proxy anterieur pour une contrainte nulle (§19.7).
  const serializedScopes: Scope[] = scopes.map((s) => {
    if (typeof s === "string") return s;
    if (Array.isArray(s.queryFilters) && s.queryFilters.length === 0) {
      const { queryFilters: _empty, ...rest } = s;
      return rest;
    }
    return s;
  });

  const hasStructuredScope = serializedScopes.some((s) => typeof s !== "string");
  const hasQueryFilters = serializedScopes.some(
    (s) => typeof s !== "string" && Array.isArray(s.queryFilters) && s.queryFilters.length > 0,
  );
  const config: {
    v: number;
    token?: string;
    target: string;
    auth: Auth;
    scopes: Scope[];
    ttl: number;
    createdAt: number;
    name?: string;
    logs?: { enabled: boolean; detailed: boolean; allowAnyOrigin?: boolean };
    ipFilters?: string[];
  } = {
    // Chaque axe impose un plancher, « v » est le maximum des planchers, jamais une egalite
    // testee contre un seul axe : un blob v5 peut n'avoir qu'une auth string (§19.7).
    v: Math.max(
      2,
      hasStructuredScope ? 3 : 2,
      isAuthSpec(normalized.auth) ? 4 : 2,
      hasQueryFilters ? 5 : 2,
      ipFilters.length > 0 ? 6 : 2,
    ),
    target: body.target,
    auth: normalized.auth,
    scopes: serializedScopes,
    ttl: body.ttl,
    createdAt: Math.floor(Date.now() / 1000),
  };
  if (normalized.token) config.token = normalized.token;
  if (body.name && body.name.trim().length > 0) config.name = body.name.trim();
  if (ipFilters.length > 0) config.ipFilters = ipFilters;
  if (body.logs && body.logs.enabled === true) {
    config.logs = { enabled: true, detailed: body.logs.detailed === true };
    // Sans liste d'origines la dispense n'a aucun effet : un champ sans effet n'a pas a
    // voyager dans un blob plafonne a 4096 caracteres (ADR-0012 D10), meme doctrine que la
    // suppression du token orphelin.
    if (body.logs.allowAnyOrigin === true && ipFilters.length > 0) {
      config.logs.allowAnyOrigin = true;
    }
  }

  const blob = await encryptBlob(config, clientKey, serverSalt);

  if (blob.length > 4096) {
    return c.json(
      {
        error: "blob_too_large" as const,
        message: isHeadersSpec(requestedAuth)
          ? "Generated blob exceeds 4KB limit. Auth header values are incompressible: shorten them, then reduce scopes."
          : ipFilters.length > 0
            ? "Generated blob exceeds 4KB limit. Reduce scopes, or aggregate IP filters into wider prefixes."
            : "Generated blob exceeds 4KB limit. Reduce scopes.",
      },
      400,
    );
  }

  const origin = getRequestOrigin(c);
  return c.json({ url: `${origin}/${blob}/`, key: clientKey, blob }, 200);
});

uiRoutes.openapi(listAppsRoute, async (c) => {
  const body = c.req.valid("json");

  // Helper Scalingo declare comme tel : la contrainte d'agnosticisme porte sur « target »
  // du blob, pas sur un endpoint d'aide proprietaire (ADR-0009 §2).
  const apiUrl = resolveScalingoApiUrl(body.target);
  if (!isOperatorScalingoUrl(apiUrl) && !isScalingoHost(apiUrl)) {
    return c.json(
      { error: "invalid_target" as const, message: "Target host must be a Scalingo host" },
      400,
    );
  }

  let bearer: string;
  try {
    bearer = await exchangeToken(body.token);
  } catch {
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      { error: "token_exchange_failed" as const, message: "Failed to exchange Scalingo token" },
      401,
    );
  }

  let appsResponse: Response;
  try {
    appsResponse = await egressFetch(new URL(`${apiUrl}/v1/apps`), {
      headers: { Authorization: `Bearer ${bearer}` },
    });
  } catch (err) {
    // Refus de politique et echec reseau se ressemblent ici, aucune reponse n'a ete
    // obtenue. Une panne locale ne leur ressemble pas : elle remonte a app.onError plutot
    // que d'accuser Scalingo d'un probleme qui est chez nous.
    if (!(err instanceof EgressFailure)) throw err;
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      { error: "upstream_unreachable" as const, message: "Scalingo API unreachable" },
      502,
    );
  }

  if (!appsResponse.ok) {
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      {
        error: "upstream_list_apps_failed" as const,
        message: `Scalingo returned ${appsResponse.status}`,
      },
      502,
    );
  }

  const data = (await appsResponse.json()) as { apps?: { name: string }[] };
  const apps = (data.apps || []).map((a: { name: string }) => a.name).sort();
  return c.json({ apps }, 200);
});

uiRoutes.openapi(listAddonsRoute, async (c) => {
  const body = c.req.valid("json");

  // Helper Scalingo declare comme tel : la contrainte d'agnosticisme porte sur « target »
  // du blob, pas sur un endpoint d'aide proprietaire (ADR-0009 §2).
  const apiUrl = resolveScalingoApiUrl(body.target);
  if (!isOperatorScalingoUrl(apiUrl) && !isScalingoHost(apiUrl)) {
    return c.json(
      { error: "invalid_target" as const, message: "Target host must be a Scalingo host" },
      400,
    );
  }

  let bearer: string;
  try {
    bearer = await exchangeToken(body.token);
  } catch {
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      { error: "token_exchange_failed" as const, message: "Failed to exchange Scalingo token" },
      401,
    );
  }

  let addonsResponse: Response;
  try {
    addonsResponse = await egressFetch(
      new URL(`${apiUrl}/v1/apps/${encodeURIComponent(body.app)}/addons`),
      { headers: { Authorization: `Bearer ${bearer}` } },
    );
  } catch (err) {
    if (!(err instanceof EgressFailure)) throw err;
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      { error: "upstream_unreachable" as const, message: "Scalingo API unreachable" },
      502,
    );
  }

  // Une app inexistante n'est pas une panne amont : sans ce cas, une faute de casse sur le
  // nom de l'application est indiscernable d'un incident Scalingo cote UI.
  if (addonsResponse.status === 404) {
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      {
        error: "app_not_found" as const,
        message: "Application not found on this Scalingo account",
      },
      404,
    );
  }

  if (!addonsResponse.ok) {
    c.header(FGP_SOURCE_HEADER, FGP_SOURCE_PROXY);
    return c.json(
      {
        error: "upstream_list_addons_failed" as const,
        message: `Scalingo returned ${addonsResponse.status}`,
      },
      502,
    );
  }

  const data = (await addonsResponse.json()) as { addons?: unknown } | null;
  return c.json({ addons: normalizeAddons(data?.addons) }, 200);
});

uiRoutes.openapi(testProxyRoute, async (c) => {
  const { method, path, token, target, auth, scopes, body } = c.req.valid("json");
  const upperMethod = method.toUpperCase();

  // Aucune expression reguliere n'est compilee avant que les scopes recus n'aient passe
  // les plafonds : c'est ce qui ferme le vecteur de 37,9 secondes (ADR-0010 D1).
  const scopeError = validateScopeLimits(scopes as Scope[]);
  if (scopeError) {
    return c.json({ error: "invalid_body" as const, message: scopeError }, 400);
  }

  const [rawPath, rawSearch] = splitPathAndQuery(path);
  const isTerraform = auth === TERRAFORM_SCALINGO_AUTH;
  let scopedPath = path;
  // Meme ordre que la route proxy : ce mode presente aux scopes le nom de l'app, et
  // l'interface ne doit pas affirmer un verdict que la production n'applique pas.
  if (isTerraform) {
    if (isExchangeRequest(upperMethod, rawPath)) {
      return c.json({ allowed: true, reason: "answered_by_proxy" }, 200);
    }
    if (!isPathAccepted(rawPath)) {
      return c.json({ allowed: false, reason: "scope_denied" }, 200);
    }
    if (!isScalingoTarget(target)) {
      return c.json({ allowed: false, reason: "target_forbidden" }, 200);
    }
    const resolved = await resolveScopePath(rawPath, { target, token });
    if ("denial" in resolved) {
      return c.json({ allowed: false, reason: resolved.denial.code }, 200);
    }
    scopedPath = resolved.path + rawSearch;
  }

  if (!checkRequestAccess(scopes as Scope[], upperMethod, scopedPath, body).allowed) {
    return c.json({ allowed: false, reason: "scope_denied" }, 200);
  }

  const parsedTarget = parseTargetUrl(isTerraform ? upstreamBaseFor(rawPath, target) : target);
  if ("error" in parsedTarget) {
    return c.json({ allowed: true, reason: "target_forbidden" }, 200);
  }

  const headers = new Headers();
  const secret = token ?? "";
  if (isAuthSpec(auth as Auth)) {
    const spec = auth as AuthSpec;
    if (spec.type === "headers") {
      for (const entry of spec.headers) {
        headers.set(entry.name, entry.value);
      }
    } else {
      try {
        const addonToken = await obtainAddonToken(secret, spec.app, spec.addonId, spec.apiUrl);
        headers.set("Authorization", `Bearer ${addonToken}`);
      } catch {
        return c.json({ allowed: true, reason: "auth_addon_failed" }, 200);
      }
    }
  } else if (auth === "scalingo-exchange" || isTerraform) {
    try {
      const bearer = isTerraform
        ? await obtainBearerViaExchange(secret)
        : await exchangeToken(secret);
      headers.set("Authorization", `Bearer ${bearer}`);
    } catch {
      return c.json({ allowed: true, reason: "auth_exchange_failed" }, 200);
    }
  } else if (auth === "bearer") {
    headers.set("Authorization", `Bearer ${secret}`);
  } else if (auth === "basic") {
    headers.set("Authorization", `Basic ${btoa(":" + secret)}`);
  } else if (typeof auth === "string" && auth.startsWith("header:")) {
    headers.set(auth.slice("header:".length), secret);
  }

  const targetUrl = buildUpstreamUrl(parsedTarget.url, rawPath, rawSearch);
  const init: RequestInit = { method: upperMethod, headers };

  if (body !== undefined && !["GET", "HEAD"].includes(upperMethod)) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(body);
  }

  let res: Response;
  try {
    try {
      res = await egressFetch(targetUrl, init);
    } finally {
      if (isTerraform) forgetAppsAfterWrite(upperMethod, rawPath);
    }
  } catch (err) {
    if (err instanceof EgressError) {
      return c.json({ allowed: true, reason: "target_forbidden" }, 200);
    }
    if (err instanceof EgressNetworkError) {
      return c.json({ allowed: true, reason: "upstream_unreachable" }, 200);
    }
    // Tout ce qui n'est pas une issue connue du point de sortie est une panne locale. La
    // rendre en « upstream_unreachable » ferait accuser l'API cible par l'outil meme qui
    // sert a la diagnostiquer, et masquerait le vrai defaut.
    throw err;
  }
  if (isTerraform) forgetRejectedBearer(res.status, headers.get("Authorization"));

  let responseBody: unknown;
  try {
    const contentType = res.headers.get("content-type") ?? "";
    responseBody = contentType.includes("application/json") ? await res.json() : await res.text();
  } catch {
    // La reponse est arrivee, son corps ne se lit pas : coupure en cours de lecture ou JSON
    // annonce et malforme. Les deux sont bien amont, contrairement a ce qui precede.
    return c.json({ allowed: true, reason: "upstream_unreachable" }, 200);
  }

  return c.json({ allowed: true, upstream: { status: res.status, body: responseBody } }, 200);
});

uiRoutes.doc("/api/openapi.json", {
  openapi: "3.0.0",
  info: {
    version: "2.0.0",
    title: "Fine-Grained Proxy (FGP) API",
    description:
      "Stateless HTTP proxy that adds fine-grained token scoping on top of any API. Zero storage: the token and permission config are encrypted in the URL itself.",
  },
});

uiRoutes.get("/api/docs", swaggerUI({ url: "/api/openapi.json" }));
