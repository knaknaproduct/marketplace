// Чистый расчёт слотов продвижения (общий для freeFrom и MemoryRepo; SQL-версия — миграция 0009).
export const DAY = 86_400;

/**
 * Ближайшее t ≥ now, с которого окно [t, t+days) помещается: в любой момент окна занято < slots.
 * promos — только промо с окном нужного типа/раздела. slots=null → now; slots<1 → null (мест нет вообще).
 */
export function earliestSlot(promos: { startsAt: number; endsAt: number }[], slots: number | null, days: number, now: number): number | null {
  if (slots === null) return now;
  if (slots < 1) return null;
  const span = Math.max(days, 1) * DAY;
  const candidates = [...new Set([now, ...promos.map((p) => p.endsAt).filter((e) => e >= now)])].sort((a, b) => a - b);
  for (const t of candidates) {
    const end = t + span;
    const inside = promos.filter((p) => p.startsAt < end && p.endsAt > t);
    // Максимум занятости достигается в t или в момент старта какого-то промо внутри окна.
    const points = [t, ...inside.map((p) => p.startsAt).filter((s) => s > t)];
    const peak = Math.max(...points.map((pt) => inside.filter((p) => p.startsAt <= pt && p.endsAt > pt).length));
    if (peak < slots) return t;
  }
  return null;
}
