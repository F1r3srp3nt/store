/**
 * The statutory 14-day right of withdrawal (angrerettloven § 21; LIFEOS-PREORDER-001 A1, founder decision of
 * 15 December 2026), counted on the Europe/Oslo calendar from the contract date, never from a release timestamp.
 *
 * - The day the contract is concluded is not counted; the period's last day is the contract date + 14 days.
 * - A last day that is a Saturday, Sunday or Norwegian public holiday moves to the next working day (fristloven § 5,
 *   EU Regulation 1182/71 art. 3(4)). [[COUNSEL: confirm; HCG Payments applies the same rule, also provisionally]]
 * - The period ends at 24:00 Oslo time on the last day (`endsAt`, an exclusive instant), whatever the DST changes.
 *   A customer may withdraw until `endsAt − 1 ms`; a delivery held for the period happens at `endsAt` at the earliest.
 */
export const WITHDRAWAL_PERIOD_DAYS = 14;
const ZONE = "Europe/Oslo";

type Ymd = { y: number; m: number; d: number };

const parts = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The Oslo calendar date of an instant. */
export function osloDate(ms: number): Ymd {
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

/** 00:00 Oslo time on a calendar date (Oslo never changes the clock at midnight, so this is unambiguous). */
export function osloMidnight(date: Ymd): number {
  for (const offsetHours of [1, 2]) {
    const t = Date.UTC(date.y, date.m - 1, date.d) - offsetHours * 3600_000;
    const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    if (Number(p.year) === date.y && Number(p.month) === date.m && Number(p.day) === date.d && p.hour === "00" && p.minute === "00") return t;
  }
  throw new Error(`no Oslo midnight for ${date.y}-${date.m}-${date.d}`);
}

const addDays = (date: Ymd, n: number): Ymd => {
  const u = new Date(Date.UTC(date.y, date.m - 1, date.d + n));
  return { y: u.getUTCFullYear(), m: u.getUTCMonth() + 1, d: u.getUTCDate() };
};
const key = (x: Ymd) => `${x.y}-${String(x.m).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`;

/** Gregorian Easter Sunday (anonymous algorithm). */
function easter(y: number): Ymd {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return { y, m: month, d: day };
}

/** Norwegian public holidays (helligdager and 1 and 17 May) of a year. */
export function norwegianHolidays(y: number): Set<string> {
  const e = easter(y);
  return new Set([
    key({ y, m: 1, d: 1 }), key({ y, m: 5, d: 1 }), key({ y, m: 5, d: 17 }), key({ y, m: 12, d: 25 }), key({ y, m: 12, d: 26 }),
    ...[-3, -2, 0, 1, 39, 49, 50].map((n) => key(addDays(e, n))), // Maundy Thursday … Whit Monday
  ]);
}

const isWorkingDay = (x: Ymd) => {
  const dow = new Date(Date.UTC(x.y, x.m - 1, x.d)).getUTCDay();
  return dow !== 0 && dow !== 6 && !norwegianHolidays(x.y).has(key(x));
};

export interface WithdrawalPeriod {
  contractDate: string;
  /** The last day on which the customer may withdraw (after any extension). */
  lastDay: string;
  /** The unextended last day, when it was moved. */
  extendedFrom: string | null;
  /** 24:00 Oslo on the last day: the first instant after the period. */
  endsAt: number;
}

export function withdrawalPeriod(contractAt: number): WithdrawalPeriod {
  const contract = osloDate(contractAt);
  const nominal = addDays(contract, WITHDRAWAL_PERIOD_DAYS);
  let last = nominal;
  while (!isWorkingDay(last)) last = addDays(last, 1);
  return { contractDate: key(contract), lastDay: key(last), extendedFrom: key(last) === key(nominal) ? null : key(nominal), endsAt: osloMidnight(addDays(last, 1)) };
}
