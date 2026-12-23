import { test } from "node:test";

import { assertEquals } from "../../_assert.ts";
import { localVerdict } from "../../../src/ui/client/local-verdict.ts";

const SCOPES = ["GET:/v1/apps/mon-app"];
const BY_ID = "/v1/apps/6123456789abcdef01234567";

test("testeur de scopes: terraform-scalingo laisse le proxy trancher", () => {
  assertEquals(localVerdict("terraform-scalingo", SCOPES, "GET", BY_ID, undefined), null);
});

test("testeur de scopes: les autres modes gardent leur verdict local", () => {
  assertEquals(localVerdict("bearer", SCOPES, "get", "/v1/apps/mon-app", undefined)?.allowed, true);
  assertEquals(localVerdict("scalingo-exchange", SCOPES, "GET", BY_ID, undefined)?.allowed, false);
});
