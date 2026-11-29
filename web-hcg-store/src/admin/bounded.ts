/** A request that does not answer within `ms` fails with `message` instead of leaving the page loading forever. */
export class TimedOut extends Error {}

export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new TimedOut(message)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

export const PUBLISHING_TIMEOUT_MS = 10_000;
