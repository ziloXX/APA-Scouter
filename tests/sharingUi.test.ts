import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Analysis } from "../src/components/Analysis";

test("sharing remains enabled during a background refresh and after a search warning", () => {
  for (const props of [{ refreshing: true }, { warning: "Search incomplete" }]) {
    const html = renderToStaticMarkup(createElement(Analysis, {
      mode: "smogon", results: [{ replayId: "gen9ou-1", replayUrl: "https://replay.pokemonshowdown.com/gen9ou-1",
        format: "gen9ou", playerName: "Alice", opponentName: "Bob", team: [] }], summary: [], onNewScout() {}, ...props,
    }));
    const button = html.match(/<button[^>]*title="Genera un link para que otros vean este scout"[^>]*>/)?.[0];
    assert.ok(button, "share button must be rendered");
    assert.doesNotMatch(button, /disabled/);
  }
});
