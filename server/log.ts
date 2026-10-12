/**
 * Logs del server en JSON de una línea: en Render se filtran por "level",
 * "event", "account" o "path" en vez de leer texto suelto.
 */
type Level = "info" | "warn" | "error";

export function log(level: Level, event: string, fields: Record<string, unknown> = {}) {
  const { error, ...rest } = fields;
  const line: Record<string, unknown> = { time: new Date().toISOString(), level, event, ...rest };
  if (error instanceof Error) {
    line.error = error.message;
    line.stack = error.stack?.split("\n").slice(1, 5).join(" | ");
  } else if (error !== undefined) {
    line.error = String(error);
  }
  (level === "error" ? console.error : console.log)(JSON.stringify(line));
}
