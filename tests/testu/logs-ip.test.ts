import { test } from "node:test";

import { assertEquals } from "../_assert.ts";
import { truncateIp } from "../../src/logs/ip.ts";

test("AC-19.4: IPv4 is truncated to /24 by zeroing the last octet", () => {
  assertEquals(truncateIp("203.0.113.42"), "203.0.113.0/24");
  assertEquals(truncateIp("10.0.0.1"), "10.0.0.0/24");
});

test("AC-19.5: IPv6 is truncated to /48 keeping only the first 3 groups", () => {
  assertEquals(truncateIp("2001:db8:abcd:1234::1"), "2001:db8:abcd::/48");
  assertEquals(truncateIp("2001:0db8:abcd:1234::1"), "2001:db8:abcd::/48");
  assertEquals(truncateIp("fe80::1"), "fe80:0:0::/48");
});

test("AC-61.3: invalid or empty IP returns empty string", () => {
  assertEquals(truncateIp(""), "");
  assertEquals(truncateIp("not-an-ip"), "");
  assertEquals(truncateIp("1.2.3"), "");
});

// La resolution de l'origine a quitte ce module pour src/net/client-ip.ts : ses tests vivent
// dans tests/testu/net/client-ip.test.ts, et les derivations du journal qui en dependent
// dans tests/testu/logs-origin.test.ts. Ne garder ici que la troncature.
