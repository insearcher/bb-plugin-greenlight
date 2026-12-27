// "23-9": from 23:00 to 9:00. Nothing means that every card has a sound.
export const quietPattern = /^(?:([01]?\d|2[0-3])\s*-\s*([01]?\d|2[0-3]))?$/;

// Cards still come at night, but without a sound.
export function isQuiet(hours: string, timeZone: string, now = Date.now()) {
  const [, from, to] = quietPattern.exec(hours.trim()) ?? [];
  if (!from || !to) return false;
  try {
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        hourCycle: "h23",
        timeZone,
      }).format(now),
    );
    const [start, end] = [Number(from), Number(to)];
    return start <= end
      ? hour >= start && hour < end
      : hour >= start || hour < end;
  } catch {
    return false;
  }
}
export function knownZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}
