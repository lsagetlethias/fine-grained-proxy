import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import {
  canonicalizePath,
  checkAccess,
  checkRequestAccess,
  splitPathAndQuery,
} from "../../../src/middleware/scopes.ts";

test("AC-44.1: le percent-encoding ne contourne pas le scope", () => {
  const v = checkRequestAccess(["GET:/v1/public/*"], "GET", "/v1/public/..%2f..%2fadmin");
  assertEquals(v.allowed, false);
  assertEquals(v.denial?.axis, "path_encoded");
});

test("AC-44.2: la contre-oblique encodee ne contourne pas non plus", () => {
  const v = checkRequestAccess(["GET:/v1/public/*"], "GET", "/v1/public/..%5c..%5cadmin");
  assertEquals(v.allowed, false);
  assertEquals(v.denial?.axis, "path_encoded");
});

test("AC-44.3: le double encodage est refuse", () => {
  const v = checkRequestAccess(["GET:/v1/public/*"], "GET", "/v1/public/..%252f..%252fadmin");
  assertEquals(v.allowed, false);
});

test("AC-44.4: cas GitLab, un identifiant contenant %2F reste autorise", () => {
  const v = checkRequestAccess(
    ["GET:/api/v4/projects/*"],
    "GET",
    "/api/v4/projects/groupe%2Fprojet",
  );
  assertEquals(v.allowed, true);
});

test("AC-44.5: table de canonicalisation", () => {
  const cas: [string, string][] = [
    ["/v1//a//b", "/v1/a/b"],
    ["/v1/./a/../b", "/v1/b"],
    ["/v1/public/..%2f..%2fadmin", "/admin"],
    ["/a%5cb", "/a/b"],
    ["/v1/items", "/v1/items"],
    ["/", "/"],
  ];
  for (const [entree, attendu] of cas) {
    assertEquals(canonicalizePath(entree), attendu, entree);
  }
});

test("AC-44.6: un caractere de controle apres decodage est refuse", () => {
  const v = checkRequestAccess(["*:*"], "GET", "/v1/items%00.json");
  assertEquals(v.allowed, false);
  assertEquals(v.denial?.axis, "invalid_path");
});

test("AC-44.7: un chemin sans encodage donne le meme verdict qu'avant", () => {
  assertEquals(checkRequestAccess(["GET:/v1/apps/*"], "GET", "/v1/apps/my-app").allowed, true);
  assertEquals(checkRequestAccess(["GET:/v1/apps/*"], "POST", "/v1/apps/my-app").allowed, false);
  assertEquals(checkRequestAccess(["GET:/v1/apps/*"], "GET", "/v2/apps/my-app").allowed, false);
});

test("AC-44.10: la regle des deux formes est monotone, elle n'ouvre jamais un acces", () => {
  // Corpus dont le verdict est connu sous le controle de la seule forme brute, que rend
  // checkAccess. La propriete a proteger n'est pas la valeur d'un verdict mais le sens de
  // l'ecart : ajouter une forme de verification ne peut que reduire l'ensemble autorise,
  // quelle que soit la forme ajoutee plus tard.
  const corpus: [string[], string, string][] = [
    [["GET:/v1/public/*"], "GET", "/v1/public/rapport.json"],
    [["GET:/v1/public/*"], "GET", "/v1/public/..%2f..%2fadmin"],
    [["GET:/v1/public/*"], "GET", "/v1/public/..%5c..%5cadmin"],
    [["GET:/v1/public/*"], "GET", "/v1/public/..%252f..%252fadmin"],
    [["GET:/api/v4/projects/*"], "GET", "/api/v4/projects/groupe%2Fprojet"],
    [["GET:/projects/groupe%2Fprojet"], "GET", "/projects/groupe%2Fprojet"],
    [["*:*"], "GET", "/v1//items"],
    [["*:*"], "GET", "/v1/./items"],
    [["GET:/v1/items"], "GET", "/v1/items?action=delete"],
    [["GET:/v1/items"], "POST", "/v1/items"],
    [["GET:/v1/a/*"], "GET", "/v1/a/b/../../c"],
    [["GET:/v1/a/*"], "GET", "/v1/a/%FF/..%2F..%2Fc"],
    [["GET:/v1/a/*"], "GET", "/v1/a/100%25"],
  ];

  let resserres = 0;
  for (const [scopes, method, path] of corpus) {
    // La query est retiree de la ligne de base : checkAccess compare le chemin tel quel, la
    // laisser comparerait l'axe chemin a l'axe chemin plus query et l'ecart mesure ne serait
    // plus celui de la regle des deux formes.
    const formeBrute = checkAccess(scopes, method, splitPathAndQuery(path)[0]);
    const deuxFormes = checkRequestAccess(scopes, method, path).allowed;
    assertEquals(
      formeBrute === false && deuxFormes === true,
      false,
      `la regle a ouvert un acces sur ${method} ${path}`,
    );
    if (formeBrute && !deuxFormes) resserres++;
  }

  // Sans au moins un resserrement, le corpus ne distinguerait pas la monotonie d'une
  // regle qui ne fait rien : le test passerait sur un checkRequestAccess evide.
  assertEquals(resserres > 0, true, "le corpus n'exerce aucun resserrement, il ne prouve rien");
});

test("AC-44.11: un scope en correspondance exacte avec du percent-encoding devient plus strict", () => {
  // Cout ergonomique assume de la decision, documente pour que personne ne le prenne plus
  // tard pour un bug : la forme canonique /projects/groupe/projet n'est pas couverte par un
  // pattern sans wildcard, donc le scope ne matche plus sa propre ecriture.
  const exact = ["GET:/projects/groupe%2Fprojet"];
  assertEquals(checkAccess(exact, "GET", "/projects/groupe%2Fprojet"), true);
  const v = checkRequestAccess(exact, "GET", "/projects/groupe%2Fprojet");
  assertEquals(v.allowed, false);
  assertEquals(v.denial?.axis, "path_encoded");

  // Le contournement est le wildcard, et il reste ouvert : c'est la voie de sortie a
  // donner a qui tombe dessus (AC-44.4).
  assertEquals(
    checkRequestAccess(["GET:/projects/*"], "GET", "/projects/groupe%2Fprojet").allowed,
    true,
  );
});

test("AC-44.14: un echappement invalide n'eteint pas le controle de la forme canonique", () => {
  const scopes = ["GET:/v1/apps/ok/*"];
  const chemins = [
    "/v1/apps/ok/%FF/..%2F..%2Fautre",
    "/v1/apps/ok/%/..%2F..%2Fautre",
    "/v1/apps/ok/%zz/..%2F..%2Fautre",
    "/v1/apps/ok/..%2Fautre%FF",
    "/v1/apps/ok/%c0%af",
    "/v1/apps/ok/%u002e%u002e",
    "/v1/apps/ok/100%",
    // Invalide au second tour seulement.
    "/v1/apps/ok/%25FF/..%252F..%252Fautre",
    "/v1/apps/ok/%25FF",
    "/v1/apps/ok/%25u002e%25u002e%25u002fautre",
  ];
  for (const chemin of chemins) {
    const v = checkRequestAccess(scopes, "GET", chemin);
    assertEquals(v.allowed, false, chemin);
    assertEquals(v.denial?.axis, "invalid_path", chemin);
    assertEquals(checkRequestAccess(["*:*"], "GET", chemin).allowed, false, `*:* ${chemin}`);
  }
});

test("AC-44.15: un encodage plus profond que trois tours est refuse, pas ignore", () => {
  const scopes = ["GET:/v1/apps/ok/*"];
  const trois = checkRequestAccess(scopes, "GET", "/v1/apps/ok/..%25252Fautre");
  assertEquals(trois.allowed, false);
  assertEquals(trois.denial?.axis, "path_encoded");

  const quatre = checkRequestAccess(scopes, "GET", "/v1/apps/ok/..%2525252Fautre");
  assertEquals(quatre.allowed, false);
  assertEquals(quatre.denial?.axis, "invalid_path");

  // Exactement trois tours atteignent le point fixe : la borne ne doit pas mordre dessus.
  assertEquals(checkRequestAccess(scopes, "GET", "/v1/apps/ok/a%25252Fb").allowed, true);
});

test("AC-44.16: un % litteral encode %25 reste autorise, sans rien masquer", () => {
  const scopes = ["GET:/v1/apps/ok/*"];
  for (const chemin of ["/v1/apps/ok/100%25", "/v1/apps/ok/100%25/x", "/v1/apps/ok/5%25%20net"]) {
    assertEquals(checkRequestAccess(scopes, "GET", chemin).allowed, true, chemin);
  }
  assertEquals(canonicalizePath("/v1/100%25"), "/v1/100%");

  for (const chemin of [
    "/v1/apps/ok/100%25/..%2F..%2Fautre",
    "/v1/apps/ok/100%25/..%252F..%252Fautre",
    // Le % litteral se recombine avec ce que le tour suivant decode.
    "/v1/apps/ok/..%252%2566autre",
  ]) {
    const v = checkRequestAccess(scopes, "GET", chemin);
    assertEquals(v.allowed, false, chemin);
    assertEquals(v.denial?.axis, "path_encoded", chemin);
  }

  // Cout assume : un % litteral suivi de deux chiffres hexadecimaux est indiscernable
  // d'un double encodage. Il passe si les octets sont valides, il est refuse sinon.
  assertEquals(checkRequestAccess(scopes, "GET", "/v1/apps/ok/50%25de").allowed, false);
});

test("AC-46.1: la query n'est pas contrainte et le verdict le dit", () => {
  const v = checkRequestAccess(["GET:/v1/items"], "GET", "/v1/items?action=delete&scope=all");
  assertEquals(v.allowed, true);
  assertEquals(v.queryConstrained, false);
});
