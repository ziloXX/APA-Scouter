import { toId } from "./normalize";

export interface Pairing {
  left: string;
  right: string;
  winner?: string;
  round?: string;
}

/** Identidad de un cruce sin importar el orden: "alice:bob". */
export const pairingKey = (p: Pick<Pairing, "left" | "right">) => [toId(p.left), toId(p.right)].sort().join(":");
export interface EvidencePost {
  text: string;
  mentions?: string[];
}

/** Una sustitución solo vale con dirección explícita y dos menciones reales del foro. */
export function substitution(post: EvidencePost): { incoming: string; outgoing: string } | null {
  // Las listas de pairings pueden etiquetar cientos de usuarios: no se compara
  // cada par de nombres salvo que el post tenga una frase de sustitución.
  if (!/\b(?:in\s+for|replaces|replacing|subbing|substitute|subbed\s+out\s+for|replaced\s+by)\b/i.test(post.text))
    return null;
  const names = [...new Set(post.mentions ?? [])];
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const byId = new Map(names.map((name) => [toId(name), name]));
  const changes = new Map<string, { incoming: string; outgoing: string }>();
  for (const incoming of names) {
    const i = `@?${escape(incoming)}`;
    // Se captura el nombre saliente y después se valida su mención real en el foro:
    // lineal en menciones, sin compilar cada par ordenado.
    const o = "(@?[^\\n]+?)";
    const patterns = [
      `${i}\\s+(?:(?:is|will be)\\s+)?(?:subbing\\s+in\\s+for|in\\s+for|replaces|replacing)\\s+${o}`,
      `(?:subbing|substitute)\\s+${i}\\s+(?:in\\s+)?for\\s+${o}`,
      `${o}\\s+(?:is\\s+)?(?:subbed\\s+out\\s+for|replaced\\s+by)\\s+${i}`,
    ];
    for (const pattern of patterns) {
      for (const match of post.text.matchAll(new RegExp(`(?:^|\\n)\\s*${pattern}[.!\\s]*$`, "gim"))) {
        const outgoing = byId.get(toId(match[1]));
        if (outgoing && toId(incoming) !== toId(outgoing)) {
          changes.set(`${toId(incoming)}:${toId(outgoing)}`, { incoming, outgoing });
        }
      }
    }
  }
  return changes.size === 1 ? [...changes.values()][0] : null;
}

export function applySubstitution(pairings: Pairing[], post: EvidencePost): Pairing[] {
  const sub = substitution(post);
  if (!sub) return pairings;
  const reference = roundOf(post.text);
  return pairings.map((pairing) => {
    if (reference && pairing.round && reference !== pairing.round) return pairing;
    return {
      ...pairing,
      left: toId(pairing.left) === toId(sub.outgoing) ? sub.incoming : pairing.left,
      right: toId(pairing.right) === toId(sub.outgoing) ? sub.incoming : pairing.right,
      ...(pairing.winner && toId(pairing.winner) === toId(sub.outgoing) ? { winner: sub.incoming } : {}),
    };
  });
}

export function roundOf(text: string): string | undefined {
  const m = text
    .replace(/\*\*/g, "")
    .match(/\b(week|round)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  if (!m) return undefined;
  const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  return `${m[1].toLowerCase()}:${Number(m[2]) || words.indexOf(m[2].toLowerCase())}`;
}

export function previousRound(round?: string): string | undefined {
  if (!round) return undefined;
  const [kind, number] = round.split(":");
  return Number(number) > 1 ? `${kind}:${Number(number) - 1}` : undefined;
}

export function extractPairings(text: string, tierIds: string[], defaultRound?: string): Pairing[] {
  const out: Pairing[] = [];
  let round = defaultRound;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (/predictions?(?: format| template)?\s*:?$/i.test(line)) break;
    if (/^(?:\*\*)?(?:round|week)\s+/i.test(line)) round = roundOf(line) ?? round;
    if (line.length > 160 || /https?:\/\/|\b(?:won|lost|ggs?)\b/i.test(line)) continue;
    const m = line.match(/^(?:([^:]{1,25}):\s*)?(.*?)\s+vs\.?\s+(.*)$/i);
    if (!m) continue;
    const [, prefix, rawLeft, rawRight] = m;
    if (
      prefix &&
      /^(rby|gsc|adv|dpp|dp|bw|xy|oras|sm|usum|usm|ss|swsh|sv|gen\d)/.test(toId(prefix)) &&
      !tierIds.includes(toId(prefix))
    )
      continue;
    const clean = (s: string) =>
      s
        .replace(/\*\*/g, "")
        .replace(/[*~[\]()]/g, "")
        .trim();
    const left = clean(rawLeft),
      right = clean(rawRight);
    if (!left || !right || /^(won|lost|win|lose|ggs?)\b/i.test(left)) continue;
    const boldName = (rawName: string, name: string) =>
      [...rawName.matchAll(/\*\*([^*]+)\*\*/g)].some((b) => toId(b[1]) === toId(name));
    const lb = boldName(rawLeft, left),
      rb = boldName(rawRight, right);
    out.push({ left, right, round, ...(lb !== rb ? { winner: lb ? left : right } : {}) });
  }
  return [...new Map(out.map((p) => [pairingKey(p) + p.round, p])).values()];
}

export function mentionsName(text: string, name: string): boolean {
  const words =
    name
      .normalize("NFKC")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? [];
  if (!words.length) return false;
  return new RegExp(`(?:^|[^a-z0-9])${words.join("[^a-z0-9]*")}(?:$|[^a-z0-9])`, "i").test(text.normalize("NFKC"));
}

export const isExtension = (text: string) =>
  /\b(?:extension|extended|last (?:round|week)|previous (?:round|week)|ronda anterior|extensi[oó]n)\b/i.test(text);

export interface PairingPost extends EvidencePost {
  author: string;
  replayLinks: string[];
  evidenceText?: string;
}

export function pairingTimeline(posts: PairingPost[], title: string, tierIds: string[]) {
  let active: Pairing[] = [];
  const host = posts[0] ? toId(posts[0].author) : undefined;
  let round = roundOf(title);
  const history = new Map<string, Pairing[]>();
  const timeline = posts.map((post) => {
    const text = post.evidenceText ?? post.text;
    const announced = extractPairings(text, tierIds, round);
    const administrative = /^(?:\s*(?:coinflips?|activity|act(?:ivity)? calls?)\s*:)/im.test(post.text);
    if (announced.length && !administrative && host === toId(post.author)) {
      const newRound = announced.at(-1)?.round;
      if (!active.length || (newRound && newRound !== round)) active = announced;
      else active = [...active, ...announced];
      round = newRound ?? round;
      active = [...new Map(active.map((p) => [pairingKey(p), p])).values()];
    }
    active = applySubstitution(active, post);
    const reference = roundOf(post.text);
    if (reference && reference !== round && history.has(reference)) {
      history.set(reference, applySubstitution(history.get(reference)!, post));
    }
    for (const scope of new Set(active.map((p) => p.round ?? ""))) {
      history.set(
        scope,
        active.filter((p) => (p.round ?? "") === scope),
      );
    }
    return { post, pairings: active, round };
  });
  return { timeline, history: [...history.values()].flat() };
}

/** Varios anuncios de resultado en un post exigen grupos de links separados. */
export function resultBlocks(post: PairingPost): PairingPost[] {
  const text = post.evidenceText ?? post.text;
  const resultLine = /^\s*(?:(?:i|we)\s+)?(?:won|lost|win|loss)\b/i;
  const lines = text.split("\n");
  const claims = lines.filter((line) => resultLine.test(line));
  if (claims.length <= 1) return [post];
  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (resultLine.test(line) && current.some((l) => resultLine.test(l))) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  blocks.push(current.join("\n"));
  const scoped = blocks.map((block) => ({
    ...post,
    text: block,
    evidenceText: block,
    replayLinks: post.replayLinks.filter((url) => block.includes(url)),
  }));
  if (
    scoped.some((b) => !b.replayLinks.length) ||
    scoped.reduce((n, b) => n + b.replayLinks.length, 0) !== post.replayLinks.length
  )
    return [];
  return scoped;
}

export interface ReplayEvidence {
  players: Record<string, string>;
  winner?: string;
}

/** La evidencia pertenece a un cruce y una serie, nunca solo a quien la postea. */
export function inferIdentity(
  fixtures: Pairing[],
  targetIds: Set<string>,
  post: EvidencePost & { author: string },
  games: ReplayEvidence[],
  ambiguousOpponents: Set<string> = new Set(),
): string[] {
  const candidates = fixtures.filter((p) => targetIds.has(toId(p.left)) !== targetIds.has(toId(p.right)));
  const accepted = new Set<string>();
  for (const pairing of candidates) {
    const target = targetIds.has(toId(pairing.left)) ? pairing.left : pairing.right;
    const opponent = target === pairing.left ? pairing.right : pairing.left;
    const authorId = toId(post.author);
    const isParticipant = targetIds.has(authorId) || authorId === toId(opponent);
    const namesBoth = mentionsName(post.text, target) && mentionsName(post.text, opponent);
    if (!isParticipant && !namesBoth) continue;
    if (
      ambiguousOpponents.has(toId(opponent)) &&
      !namesBoth &&
      !(authorId === toId(opponent) && mentionsName(post.text, target))
    )
      continue;
    // Un resultado explícito contra otra persona pesa más que un cruce genérico del cuadro.
    const versus = post.text.match(/\b(?:won|lost|win|loss)(?:\s+\d[-–]\d)?\s+(?:vs\.?|v\.?|against)\s+([^\n]+)/i);
    if (
      versus &&
      isParticipant &&
      !mentionsName(versus[1], authorId === toId(opponent) ? target : opponent) &&
      [...fixtures.flatMap((p) => [p.left, p.right]), ...games.flatMap((g) => Object.values(g.players))].some(
        (n) => toId(n) !== authorId && mentionsName(versus[1], n),
      )
    )
      continue;
    const matched = games.map((g) => {
      const name = matchedPlayer([pairing], targetIds, Object.values(g.players));
      return name ? { game: g, name } : null;
    });
    // Rivales mezclados en un post necesitan bloques de resultado separados.
    if (!matched.length || matched.some((m) => !m)) continue;
    const seriesGames = matched.filter((m) => m !== null);
    if (pairing.winner) {
      const winnerIsTarget = toId(pairing.winner) === toId(target);
      const claim = post.text.match(/(?:^|\n)\s*(?:i\s+)?(won|lost|win|loss)\b/i)?.[1]?.toLowerCase();
      if (claim && isParticipant) {
        const posterWon = claim === "won" || claim === "win";
        const targetWon = targetIds.has(authorId) ? posterWon : !posterWon;
        if (targetWon !== winnerIsTarget) continue;
      }
      const knownGames = seriesGames.filter(({ game }) => !!game.winner);
      const wins = knownGames.filter(({ game, name }) => toId(game.winner!) === toId(name)).length;
      const losses = knownGames.length - wins;
      // Una derrota suelta de un BO3 ganado no se descarta: se compara la serie.
      if (knownGames.length === seriesGames.length && wins !== losses && wins > losses !== winnerIsTarget) continue;
    }
    for (const { name } of seriesGames) accepted.add(name);
  }
  return [...accepted];
}

/** El lado del scouteado solo se identifica si el otro jugador es su rival en el pairing. */
export function matchedPlayer(pairings: Pairing[], targetIds: Set<string>, players: string[]): string | null {
  if (players.length !== 2) return null;
  // Los hosts suelen repetir los cruces en una plantilla de predicciones.
  pairings = [...new Map(pairings.map((p) => [pairingKey(p), p])).values()];
  const matches = new Set<string>();
  for (const { left, right } of pairings) {
    const l = targetIds.has(toId(left)),
      r = targetIds.has(toId(right));
    if (l === r) continue;
    const opponent = toId(l ? right : left);
    // Los pools son ambiguos: el rival puede estar posteando otro cruce.
    if (pairings.filter((p) => [p.left, p.right].some((n) => toId(n) === opponent)).length !== 1) continue;
    const other = players.findIndex((p) => toId(p) === opponent);
    if (other >= 0) matches.add(players[1 - other]);
  }
  return matches.size === 1 ? [...matches][0] : null;
}
