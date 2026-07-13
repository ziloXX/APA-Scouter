/** Normaliza un nombre de usuario igual que Showdown (toID): minúsculas y solo alfanuméricos */
export function toId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}
