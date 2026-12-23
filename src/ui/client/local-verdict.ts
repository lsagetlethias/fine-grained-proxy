import { type AccessVerdict, checkRequestAccess, type Scope } from "../../middleware/scopes.ts";

// En mode terraform-scalingo, les scopes portent sur le nom de l'app alors que le chemin peut
// porter son ID : le navigateur ne sait pas faire la conversion, seul le proxy la fait.
export function localVerdict(
  authMode: string,
  scopes: Scope[],
  method: string,
  path: string,
  body: unknown,
): AccessVerdict | null {
  if (authMode === "terraform-scalingo") return null;
  return checkRequestAccess(scopes, method.toUpperCase(), path, body);
}
