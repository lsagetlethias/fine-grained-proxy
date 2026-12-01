import type { Child } from "hono/jsx";
import { raw } from "hono/html";

import { readEnv } from "../env.ts";
import { assetUrl } from "./asset-version.ts";

const FGP_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><path d="M16 2L4 8v8c0 7.2 5.1 13.3 12 15 6.9-1.7 12-7.8 12-15V8L16 2z" fill="#4c6ef5" opacity="0.15"/><path d="M16 2L4 8v8c0 7.2 5.1 13.3 12 15 6.9-1.7 12-7.8 12-15V8L16 2z" stroke="#4c6ef5" stroke-width="1.5" fill="none"/><rect x="12.5" y="14" width="7" height="6" rx="1" stroke="#3b5bdb" stroke-width="1.5" fill="none"/><path d="M13.5 14v-2.5a2.5 2.5 0 015 0V14" stroke="#3b5bdb" stroke-width="1.5" stroke-linecap="round" fill="none"/><circle cx="16" cy="17" r="1" fill="#3b5bdb"/></svg>`;

const FGP_FAVICON_URI = `data:image/svg+xml,${encodeURIComponent(FGP_LOGO_SVG)}`;

const FGP_DESCRIPTION =
  "Fine-Grained Proxy : proxy HTTP stateless qui ajoute des tokens fine-grained (scoping par app, par action) devant n'importe quelle API.";

// Une instance auto-hebergee ne connait pas son URL publique : derriere un reverse proxy,
// l'origine de la requete est celle du hop interne. Une canonique fausse est pire qu'aucune,
// donc sans FGP_PUBLIC_URL valide les balises canonical et og:url ne sont pas emises.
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

export function FgpLogo({ size = 32 }: { size?: number }) {
  return (
    <span
      dangerouslySetInnerHTML={{
        __html: FGP_LOGO_SVG.replace("<svg ", `<svg width="${size}" height="${size}" `),
      }}
    />
  );
}

export function Layout({ children }: { children: Child }) {
  const url = publicUrl();
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="fr">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>FGP (Fine-Grained Proxy)</title>

          <meta name="description" content={FGP_DESCRIPTION} />
          <meta name="theme-color" content="#4c6ef5" />
          {url && <link rel="canonical" href={url} />}
          <link rel="icon" type="image/svg+xml" href={FGP_FAVICON_URI} />
          <link rel="describedby" type="text/markdown" href="/llms.txt" />

          <meta property="og:type" content="website" />
          {url && <meta property="og:url" content={url} />}
          <meta property="og:title" content="FGP (Fine-Grained Proxy)" />
          <meta property="og:description" content={FGP_DESCRIPTION} />
          <meta property="og:image" content={FGP_FAVICON_URI} />

          <meta name="twitter:card" content="summary" />
          <meta name="twitter:title" content="FGP (Fine-Grained Proxy)" />
          <meta name="twitter:description" content={FGP_DESCRIPTION} />

          <link rel="stylesheet" href={assetUrl("/static/styles.css")} />
        </head>
        <body class="bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-gray-100 min-h-screen antialiased">
          <a
            href="#fgp-form"
            class="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-fgp-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg focus:outline-hidden focus:ring-2 focus:ring-fgp-500"
          >
            Aller au formulaire
          </a>
          <div class="max-w-7xl mx-auto px-4 py-8 sm:py-12">{children}</div>
        </body>
      </html>
    </>
  );
}
