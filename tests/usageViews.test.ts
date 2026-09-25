import { test } from "node:test";
import assert from "node:assert/strict";
import * as usage from "../src/lib/usage";
import type { ScoutedTeam } from "../src/types";

const games: ScoutedTeam[] = [
  { replayId: "1", replayUrl: "", playerName: "A", opponentName: "B", format: "gen5ou", won: true, leads: ["Rotom-Wash"], team: [{ species: "Rotom-Wash", moves: [], item: "Leftovers" }] },
  { replayId: "2", replayUrl: "", playerName: "A", opponentName: "B", format: "gen5ou", won: false, leads: ["Rotom-Wash"], team: [{ species: "Rotom-Wash", moves: [] }] },
  { replayId: "3", replayUrl: "", playerName: "A", opponentName: "B", format: "gen5ou", team: [{ species: "Rotom-Wash", moves: [], item: "Choice Scarf" }] },
];
test("lead percentages exclude unavailable leads and count games individually", () => {
  assert.deepEqual((usage as any).computeLeadUsage(games), [{ combo: ["Rotom-Wash"], use: 2, usagePct: 100, winPct: 50 }]);
});
test("item frequencies expose unrevealed items without treating them as no item", () => {
  const rows = (usage as any).computeItemUsage(games);
  assert.equal(rows[0].use, 3);
  assert.equal(rows[0].unrevealed, 1);
  assert.deepEqual(rows[0].items.map((i: any) => [i.item, i.count]), [["Choice Scarf", 1], ["Leftovers", 1]]);
  assert.equal(Math.round(rows[0].items[0].pct), 33);
});
