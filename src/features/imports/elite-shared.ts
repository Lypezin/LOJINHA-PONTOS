export const ELITE_SETTING_KEY = "points.eliteCourierIds";
export const MAX_ELITE_COURIER_IDS = 20_000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeEliteCourierIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim().toLowerCase();
    if (UUID_PATTERN.test(id)) unique.add(id);
    if (unique.size >= MAX_ELITE_COURIER_IDS) break;
  }
  return [...unique].sort();
}

export function eliteCourierIdsFromSetting(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return normalizeEliteCourierIds((value as Record<string, unknown>).ids);
}

export function parseEliteCourierIds(text: string) {
  const tokens = text.trim() ? text.trim().split(/[\s,;]+/u) : [];
  const ids = new Set<string>();
  const invalid: string[] = [];

  for (const token of tokens) {
    const id = token.trim().toLowerCase();
    if (!UUID_PATTERN.test(id)) {
      invalid.push(token);
      continue;
    }
    ids.add(id);
  }

  return {
    ids: [...ids].sort(),
    invalid,
    exceedsLimit: ids.size > MAX_ELITE_COURIER_IDS,
  };
}
