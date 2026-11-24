import { toId } from "../normalize";
import { dbApi } from "../apiClient";
import { toStoredReplay, type StoredReplayWire } from "../scoutCache";
import { defaultReplayUrl, SLOTS, teamFromSide } from "../teams";
import type { ScoutedTeam } from "../../types";
import type { ScoutRun } from "./run";

/** Equipos de las replays nuevas y las filas a guardar de cada una. */
export function buildResults(run: ScoutRun) {
  const newTeams: ScoutedTeam[] = [];
  const stored: StoredReplayWire[] = [];
  for (const { replay, source, tournament } of run.found.values()) {
    const parsed = run.replays.parse(replay);
    const privateUrl = run.replays.privateUrl(replay.id) ?? replay.replayUrl;
    stored.push(
      toStoredReplay(replay.id, run.format, replay.uploadtime, parsed.players, parsed.teams, parsed.winner, {
        leads: parsed.leads,
        ...(privateUrl ? { replayUrl: privateUrl } : {}),
      }),
    );
    // Solo identidades conocidas o verificadas; publicar una victoria no identifica al autor.
    const slot = SLOTS.find((s) => run.altIds.has(toId(parsed.players[s] ?? "")));
    if (!slot) continue;
    newTeams.push(
      teamFromSide(
        {
          replayId: replay.id,
          replayUrl: privateUrl ?? defaultReplayUrl(replay.id),
          uploadTime: replay.uploadtime,
          players: parsed.players,
          teams: parsed.teams,
          leads: parsed.leads,
          winner: parsed.winner,
        },
        slot,
        run.format,
        { source, tournament },
      ),
    );
  }
  const teams = [...run.cachedTeams, ...run.archiveTeams, ...newTeams].sort(
    (a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0),
  );
  return { teams, newTeams, stored };
}

/**
 * Guarda replays, equipos, alts y cobertura. Un período ya cubierto sin nada
 * nuevo no se reescribe: solo sumaría latencia y tráfico a la base.
 */
export async function saveScout(run: ScoutRun, { teams, newTeams, stored }: ReturnType<typeof buildResults>) {
  const { params, log } = run;
  if (!run.dbAvailable || run.signal.cancelled) return;
  if (run.gaps.length === 0 && stored.length === 0 && run.archiveTeams.length === 0) return;
  // Solo se marca cobertura si el barrido fue completo y dio resultados:
  // un scout cortado a medias no debe impedir que se reintente después
  const complete = !run.incomplete && teams.length > 0;
  try {
    await dbApi("/smogon-save", {
      identityPolicy: "pairing-v3",
      replaceDerived: !!params.fullRescan,
      smogonId: run.smogonId,
      format: run.format,
      replays: stored,
      scoutReplays: [...run.archiveTeams, ...newTeams].map((team) => ({
        smogonId: run.smogonId,
        format: run.format,
        replayId: team.replayId,
        source: team.source ?? "publica",
        tournament: team.tournament ?? null,
        playerName: team.playerName,
        won: team.won === undefined ? null : team.won ? 1 : 0,
      })),
      alts: [...run.altIds].map((id) => ({
        smogonId: run.smogonId,
        altId: id,
        altName: run.nameOf(id),
        source: params.alts.some((alt) => toId(alt) === id) ? "manual" : "pairing-v3",
      })),
      coverage: complete ? run.requestedRange : null,
      refresh: complete
        ? {
            ...run.requestedRange,
            checkedAt: run.startedAt,
            threads: run.nextThreads,
            ...(run.publicPaged ? { publicPaged: true } : {}),
          }
        : null,
    });
    log({ text: "Scout guardado en la base de datos", kind: "info" });
  } catch {
    // Los resultados están completos igual; solo no quedan en caché
    log({ text: "No se pudo guardar el scout en la base de datos", kind: "info" });
  }
}
