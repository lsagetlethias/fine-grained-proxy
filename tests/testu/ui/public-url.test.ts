import { afterEach, test } from "node:test";

import { assertEquals, assertStringIncludes } from "../../_assert.ts";
import { publicUrl } from "../../../src/public-url.ts";
import { Layout } from "../../../src/ui/layout.tsx";

function setPublicUrl(value: string | null) {
  if (value === null) delete process.env.FGP_PUBLIC_URL;
  else process.env.FGP_PUBLIC_URL = value;
}

afterEach(() => setPublicUrl(null));

async function renderHead(): Promise<string> {
  return String(await Layout({ children: "" }));
}

test("FGP_PUBLIC_URL absente : ni canonical ni og:url", async () => {
  setPublicUrl(null);
  const html = await renderHead();
  assertEquals(html.includes('rel="canonical"'), false);
  assertEquals(html.includes('property="og:url"'), false);
});

test("FGP_PUBLIC_URL valide : canonical et og:url pointent sur l'URL normalisee", async () => {
  setPublicUrl("https://fgp.example.org");
  const html = await renderHead();
  assertStringIncludes(html, '<link rel="canonical" href="https://fgp.example.org/"/>');
  assertStringIncludes(html, '<meta property="og:url" content="https://fgp.example.org/"/>');
});

test("FGP_PUBLIC_URL hors http(s) ou illisible vaut absence", () => {
  for (const value of ["", "pas une url", "javascript:alert(1)", "ftp://fgp.example.org/"]) {
    setPublicUrl(value);
    assertEquals(publicUrl(), undefined, value);
  }
});
