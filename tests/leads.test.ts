import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReplayLog } from "../src/lib/parser";

test("lead is the opening switch, not team preview order or a later switch", () => {
  const parsed = parseReplayLog("|poke|p1|Tyranitar|\n|poke|p1|Rotom-Wash|\n|switch|p1a: Washer|Rotom-Wash|100/100\n|switch|p2a: Lando|Landorus-Therian|100/100\n|turn|1\n|switch|p1a: Tar|Tyranitar|100/100");
  assert.deepEqual((parsed as any).leads, { p1: ["Rotom-Wash"], p2: ["Landorus-Therian"] });
});

test("double battles keep both leads and truncated logs do not invent them", () => {
  const doubles = parseReplayLog("|switch|p1a: A|Groudon|100/100\n|switch|p1b: B|Kyogre|100/100\n|turn|1\n|switch|p1a: C|Rayquaza|100/100");
  assert.deepEqual((doubles as any).leads.p1, ["Groudon", "Kyogre"]);
  assert.deepEqual((parseReplayLog("|poke|p1|Groudon|\n|turn|3\n|switch|p1a: B|Kyogre|100/100") as any).leads.p1, []);
});
