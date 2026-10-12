import type { ScoutedTeam } from "../types";

/** Convierte un equipo scouteado al formato de texto estándar de Showdown/Pokepaste */
export function teamToPasteText(team: ScoutedTeam): string {
  return team.team
    .map((mon) => {
      let out = mon.species;
      if (mon.item) out += ` @ ${mon.item}`;
      out += "\n";
      if (mon.ability) out += `Ability: ${mon.ability}\n`;
      if (mon.teraType) out += `Tera Type: ${mon.teraType}\n`;
      for (const move of mon.moves) out += `- ${move}\n`;
      return out;
    })
    .join("\n");
}

/**
 * Abre un pokepast.es con el equipo en una pestaña nueva.
 * pokepast.es no tiene API con CORS, pero un POST de formulario clásico no lo necesita.
 */
export function openPokepaste(team: ScoutedTeam): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = "https://pokepast.es/create";
  form.target = "_blank";

  const fields: Record<string, string> = {
    paste: teamToPasteText(team),
    title: `${team.playerName} vs ${team.opponentName} (${team.format})`,
    author: "APA Scouter",
    notes: `Extraído de ${team.replayUrl}`,
  };
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("textarea");
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }

  form.style.display = "none";
  document.body.appendChild(form);
  form.submit();
  document.body.removeChild(form);
}
