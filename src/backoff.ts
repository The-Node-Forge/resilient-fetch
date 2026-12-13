/** Exponential backoff with full jitter. */
export const backoff = (
  attempt: number,
  base: number,
  max: number,
  random = Math.random,
) => Math.round(random() * Math.min(max, base * 2 ** (attempt - 1)));

/** Parses Retry-After (seconds or an HTTP date) into ms from now. */
export const parseRetryAfter = (
  value: string | null,
  now = Date.now(),
): number | undefined => {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  // http dates always have a day or month name; this rules out things like '-5'
  if (!/[a-z]/i.test(trimmed)) return undefined;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
};
