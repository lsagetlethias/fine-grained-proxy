// Forme exacte de ce que fetch (undici, Node 26) rejette quand la requete est partie mais
// que le reseau a echoue : TypeError "fetch failed" porteuse de la cause systeme. Un stub qui
// rejette une autre forme simule une faute locale, et egressFetch la laisse remonter en 500.
export function networkFailure(code = "ECONNREFUSED"): TypeError {
  const cause = Object.assign(new Error(`connect ${code} 127.0.0.1:1`), { code });
  return new TypeError("fetch failed", { cause });
}
