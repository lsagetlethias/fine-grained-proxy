import { readEnv } from "./env.ts";

// Une instance auto-hebergee ne connait pas son URL publique : derriere un reverse proxy,
// l'origine de la requete est celle du hop interne. Une URL fausse est pire qu'aucune, donc
// sans FGP_PUBLIC_URL valide rien de ce qui en depend n'est emis.
export function publicUrl(): string | undefined {
  const raw = readEnv("FGP_PUBLIC_URL");
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
