import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";

import { encryptBlob } from "../../src/crypto/blob.ts";
import { ENV_NAMES, HOST_ENV_NAMES } from "../../src/env.ts";
import { assertEquals, assertExists } from "../_assert.ts";

// Lance le serveur comme la production le lance : bundle esbuild, node --permission avec la
// liste exacte du Procfile, environnement fourni par l'hote. Aucun autre test ne passe par
// main.ts sous import.meta.main, donc ni lockdownEnv() ni le modele de permissions ne sont
// exerces ailleurs, et un refus d'acces sur un chemin rare ne se verrait qu'en production.

const CLIENT_KEY = "e2e-launch-key-0123456789abcdef";
const SERVER_SALT = "e2e-launch-salt";
const FOREIGN_SECRET = "FGP_E2E_FOREIGN_SECRET";

interface Upstream {
  port: number;
  bodies: number[];
  close: () => Promise<void>;
}

let workDir = "";
let child: ChildProcess | null = null;
let upstream = null as Upstream | null;
let baseUrl = "";
let stdout = "";
let stderr = "";
let expectedRemoved: string[] = [];

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function startUpstream(): Promise<Upstream> {
  const bodies: number[] = [];
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let bytes = 0;
      req.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
      });
      req.on("end", () => {
        bodies.push(bytes);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ bytes }));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        port: typeof addr === "object" && addr !== null ? addr.port : 0,
        bodies,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

async function readLaunchFlags(): Promise<string[]> {
  const procfile = await readFile("Procfile", "utf8");
  const match = procfile.match(/^web:\s*node\s+(.*)\s+dist\/main\.js\s*$/m);
  assertExists(match, "Procfile illisible : la commande web a change de forme");
  return match[1].split(/\s+/);
}

async function waitForServer(url: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child?.exitCode !== null) {
      throw new Error(`le serveur est sorti au demarrage.\nstdout:\n${stdout}\nstderr:\n${stderr}`);
    }
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`le serveur n'a pas ecoute en 10 s.\nstderr:\n${stderr}`);
}

before(async () => {
  // Sous dist/ et pas sous le tmpdir du systeme : sous macOS il passe par un lien /var, et
  // la lecture implicite du script d entree ne couvre pas la resolution de ce lien.
  await mkdir("dist", { recursive: true });
  workDir = await mkdtemp(join("dist", "e2e-launch-"));
  const bundle = join(workDir, "main.js");
  // Un bundle frais, pas dist/main.js : un dist/ perime ferait passer le test sur du code
  // qui n'est plus celui du depot.
  await build({
    entryPoints: ["src/main.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    outfile: bundle,
    logLevel: "silent",
  });

  upstream = await startUpstream();
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;

  const env = {
    PATH: process.env.PATH ?? "",
    PORT: String(port),
    FGP_SALT: SERVER_SALT,
    FGP_LOGS_ENABLED: "1",
    FGP_EGRESS_ALLOW_PRIVATE: "1",
    [FOREIGN_SECRET]: "secret-d-un-autre-service",
  };
  // L'OS ajoute ses propres variables a un environnement explicite (macOS pose
  // __CF_USER_TEXT_ENCODING) : le decompte attendu se mesure sur un processus sonde.
  const seen: string[] = JSON.parse(
    execFileSync(
      process.execPath,
      ["-e", "process.stdout.write(JSON.stringify(Object.keys(process.env)))"],
      {
        env,
      },
    ).toString(),
  );
  const keep = new Set<string>([...ENV_NAMES, ...HOST_ENV_NAMES]);
  expectedRemoved = seen.filter((name) => !keep.has(name));

  child = spawn(process.execPath, [...(await readLaunchFlags()), bundle], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  await waitForServer(`${baseUrl}/logs/health`);
});

after(async () => {
  child?.kill();
  await upstream?.close();
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

test("AC-61.1: le demarrage purge l'environnement, et seulement ce qui est hors registre", () => {
  assertEquals(expectedRemoved.includes(FOREIGN_SECRET), true);
  assertEquals(
    stdout.includes(
      `[fgp] env lockdown: ${expectedRemoved.length} variables hors registre retirees`,
    ),
    true,
    `ligne de lockdown absente ou fausse.\nstdout:\n${stdout}`,
  );
});

test("AC-61.2: les routes servies par le processus repondent sous --permission", async () => {
  for (const path of ["/", "/api/salt", "/api/openapi.json", "/api/docs", "/llms.txt", "/logs"]) {
    const res = await fetch(`${baseUrl}${path}`);
    await res.arrayBuffer();
    assertEquals(res.status, 200, `${path} a repondu ${res.status}`);
  }
  const css = await fetch(`${baseUrl}/static/styles.css`);
  assertEquals(
    css.status,
    200,
    "static/ illisible, la permission de lecture ne couvre plus le root",
  );
  assertEquals((await css.text()).length > 0, true);
});

test("AC-61.3: un corps proxifie avec capture detailed, puis lu par le flux SSE", async () => {
  assertExists(upstream);
  const blob = await encryptBlob(
    {
      v: 2,
      token: "tk-e2e",
      target: `http://127.0.0.1:${upstream.port}`,
      auth: "bearer",
      scopes: ["*:*"],
      ttl: 3600,
      createdAt: Math.floor(Date.now() / 1000),
      logs: { enabled: true, detailed: true },
    },
    CLIENT_KEY,
    SERVER_SALT,
  );
  const headers = { "X-FGP-Blob": blob, "X-FGP-Key": CLIENT_KEY };

  // Sous les 32 Ko de FGP_LOGS_DETAILED_MAX_KB : au-dessus, la capture detailed seule fait
  // aujourd'hui repondre 413 au lieu de tronquer (defaut de main, suivi a part).
  const payload = JSON.stringify({ data: "x".repeat(16 * 1024) });
  const res = await fetch(`${baseUrl}/v1/items`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: payload,
  });
  assertEquals(res.status, 200);
  assertEquals((await res.json()).bytes, payload.length);

  const controller = new AbortController();
  const stream = await fetch(`${baseUrl}/logs/stream`, { headers, signal: controller.signal });
  assertEquals(stream.status, 200);
  assertExists(stream.body);
  const reader = stream.body.getReader();
  let received = "";
  try {
    while (!received.includes("/v1/items")) {
      const { value, done } = await reader.read();
      if (done) break;
      received += new TextDecoder().decode(value);
    }
  } finally {
    controller.abort();
  }
  assertEquals(received.includes("/v1/items"), true, `entree absente du flux:\n${received}`);
});

test("AC-61.4: aucun refus d'acces du modele de permissions sur tout le parcours", () => {
  assertEquals(stderr.includes("ERR_ACCESS_DENIED"), false, stderr);
});
