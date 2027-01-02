/** When a model costs less, in the reader's own time. */

/** hours counts the hours of the week in UTC from Monday at midnight. An empty answer means not today. */
export function offPeakToday(hours: readonly number[], now = new Date()): string {
  const lower = new Set(hours);
  // Half hours, because some time zones are half an hour off.
  const day = Array.from({ length: 48 }, (_, slot) => {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, slot * 30);
    return lower.has(((at.getUTCDay() + 6) % 7) * 24 + at.getUTCHours());
  });
  if (day.every(Boolean)) return "全天";
  const clock = (slot: number) => `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 ? "30" : "00"}`;
  const until = (slot: number) => {
    const end = day.indexOf(false, slot);
    return end === -1 ? day.length : end;
  };
  return day
    .flatMap((on, slot) => (on && !day[slot - 1] ? [`${clock(slot)} 到 ${clock(until(slot))}`] : []))
    .join("，");
}
