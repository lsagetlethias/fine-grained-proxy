// La confidentialite du pair, isolee dans son fichier parce qu'elle se joue sous
// FGP_EGRESS_ALLOW_PRIVATE : chaque fichier de test tourne dans son propre processus, la
// bascule ne peut donc pas atteindre les autres series.
//
// Ce que ces cas tiennent : le commutateur de sortie dit ou le processus a le droit d'aller,
// pas ce que le proxy a le droit de reveler de son reseau. Les deux etaient lies par
// classifyLiteralHost, qui rend « public » des que le commutateur est pose, et l'adresse
// privee du pair partait alors dans le corps du 403 ip_forbidden.
import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import { resolveClientIp } from "../../../src/net/client-ip.ts";
import { type ClientIpResolution, ipAccessDenial } from "../../../src/middleware/ip-filter.ts";

const PRIVATE_PEER = "10.0.0.7";
const PUBLIC_PEER = "198.51.100.7";

function hdrs(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

function peerOf(resolution: ClientIpResolution): string | null {
  return resolution.kind === "unresolved" ? resolution.publicPeer : null;
}

function withAllowPrivate<T>(on: boolean, body: () => T): T {
  const previous = process.env.FGP_EGRESS_ALLOW_PRIVATE;
  if (on) process.env.FGP_EGRESS_ALLOW_PRIVATE = "1";
  else delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
  try {
    return body();
  } finally {
    if (previous === undefined) delete process.env.FGP_EGRESS_ALLOW_PRIVATE;
    else process.env.FGP_EGRESS_ALLOW_PRIVATE = previous;
  }
}

// Zero saut declare et un en-tete de provenance present : le cas de l'origine non etablie
// qui porte le pair, le seul ou publicPeer est consulte.
function unresolvedWithPeer(peer: string): ClientIpResolution {
  delete process.env.FGP_TRUSTED_PROXY_HOPS;
  return resolveClientIp(hdrs({ "x-forwarded-for": "203.0.113.7" }), peer);
}

test("AC-65.5: un pair prive reste masque sous FGP_EGRESS_ALLOW_PRIVATE", () => {
  withAllowPrivate(true, () => {
    assertEquals(peerOf(unresolvedWithPeer(PRIVATE_PEER)), null);
  });
});

test("AC-65.5: un pair prive reste masque sans le commutateur", () => {
  withAllowPrivate(false, () => {
    assertEquals(peerOf(unresolvedWithPeer(PRIVATE_PEER)), null);
  });
});

test("AC-65.5: un pair public garde son suffixe de diagnostic dans les deux modes", () => {
  for (const on of [true, false]) {
    withAllowPrivate(on, () => {
      assertEquals(peerOf(unresolvedWithPeer(PUBLIC_PEER)), PUBLIC_PEER);
    });
  }
});

// Les plages tenues par la table partagee, pas par une copie locale : v4 privees, lien
// local, boucle locale, metadonnees d'hebergeur, et leurs equivalents v6.
test("AC-65.5: chaque classe d'adresse non publique est masquee, commutateur pose", () => {
  withAllowPrivate(true, () => {
    for (const peer of [
      "10.0.0.7",
      "172.16.3.9",
      "192.168.1.1",
      "127.0.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "fd00::1",
      "fe80::1",
      "::1",
      "::ffff:169.254.169.254",
    ]) {
      assertEquals(peerOf(unresolvedWithPeer(peer)), null, peer);
    }
  });
});

test("AC-65.5: le message du 403 ne cite pas un pair prive, commutateur pose", () => {
  withAllowPrivate(true, () => {
    const message = ipAccessDenial(["203.0.113.0/24"], unresolvedWithPeer(PRIVATE_PEER));
    assertEquals(message, "Request source address could not be established");
  });
});
