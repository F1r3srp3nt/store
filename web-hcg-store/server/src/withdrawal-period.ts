/**
 * The statutory 14-day right of withdrawal (angrerettloven § 21; LIFEOS-PREORDER-001 A1, founder decision of
 * 15 December 2026), counted on the Europe/Oslo calendar from the contract date, never from a release timestamp.
 *
 * AUTHORITY (founder direction "Shared Commercial Contracts & Gate Consolidation", 16 Dec 2026): HCG Payments is
 * authoritative for the shared contract hcg.withdrawal-period/1 (HCG Payments docs/contracts/WITHDRAWAL-PERIOD-1.md):
 * the contract time (the provider's payment time), the statutory end, the operational margin and `deliver_after`. The
 * Store records HCG Payments' `delivery.withdrawal` once per order and never shows or enforces a date of its own. The
 * calculation below is kept ONLY to detect a discrepancy (checkWithdrawalRecord) and, where HCG Payments has given no
 * record, to classify a withdrawal notice in the customer's favour; it never authorizes a delivery.
 *
 * - The day the contract is concluded is not counted; the period's last day is the contract date + 14 days.
 * - Rule "next-working-day" (the contract's default): a last day that is a Saturday, Sunday or Norwegian public holiday
 *   moves to the next working day (fristloven § 5, EU Regulation 1182/71 art. 3(4)). Rule "calendar-days": it does not
 *   move. [[COUNSEL: confirm the rule and the margin; both parties apply them provisionally]]
 * - The period ends at 24:00 Oslo time on the last day (`endsAt`, an exclusive instant), whatever the DST changes.
 *   A customer may withdraw until `endsAt − 1 ms`. A held delivery happens at HCG Payments' `deliver_after`
 *   (`endsAt` + the operational margin) at the earliest; the margin is never shown as a legal deadline.
 */
export const WITHDRAWAL_CALCULATION = "hcg.withdrawal-period/1";
export type WithdrawalRule = "next-working-day" | "calendar-days";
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

export function withdrawalPeriod(contractAt: number, rule: WithdrawalRule = "next-working-day"): WithdrawalPeriod {
  const contract = osloDate(contractAt);
  const nominal = addDays(contract, WITHDRAWAL_PERIOD_DAYS);
  let last = nominal;
  if (rule === "next-working-day") while (!isWorkingDay(last)) last = addDays(last, 1);
  return { contractDate: key(contract), lastDay: key(last), extendedFrom: key(last) === key(nominal) ? null : key(nominal), endsAt: osloMidnight(addDays(last, 1)) };
}

// ------------------------------------------------------------------ HCG Payments' authoritative record

/** HCG Payments' `delivery.withdrawal` as the Store records it (once per order; never recomputed). */
export interface AuthoritativeWithdrawal {
  calculation: typeof WITHDRAWAL_CALCULATION;
  rule: WithdrawalRule;
  deliveryHeld: boolean;
  contractAt: number;
  contractDate: string;
  lastDay: string;
  extendedFrom: string | null;
  endsAt: number;
  marginMinutes: number;
  deliverAfter: number;
}

/**
 * Why the Store holds a delivery that HCG Payments' record does not (yet) support. Each is recorded on the order
 * (`delivery_hold_reason`, an order event) and shown to staff; the customer sees only that delivery is being confirmed.
 */
export type WithdrawalHoldReason =
  | "withdrawal_record_missing" // no delivery.withdrawal in the read-back
  | "withdrawal_contract_unsupported" // a calculation other than hcg.withdrawal-period/1
  | "withdrawal_dates_pending" // HCG Payments does not know the payment time yet
  | "withdrawal_record_invalid" // a field is missing or malformed
  | "withdrawal_hold_mismatch" // HCG Payments' delivery_held disagrees with the customer's choice at checkout
  | "withdrawal_record_inconsistent" // the record contradicts itself or the payment
  | "withdrawal_calculation_discrepancy" // the Store's defensive calculation gives another period
  | "withdrawal_record_changed"; // a later read-back differs from the record already fixed for the order

export type WithdrawalCheck = { ok: true; record: AuthoritativeWithdrawal } | { ok: false; reason: WithdrawalHoldReason; detail: string };

/** Tolerances: HCG Payments' contract time is the provider's payment time, which it also reports as `succeeded_at`. */
const CONTRACT_AT_VS_SUCCEEDED_AT_MS = 2_000;
const CONTRACT_AT_BEFORE_ORDER_MS = 5_000;
const CONTRACT_AT_AFTER_RECEIPT_MS = 120_000;
/** Plausibility floor only: 14 days after the contract time, less the hour a spring DST change can remove. */
const MIN_PERIOD_MS = WITHDRAWAL_PERIOD_DAYS * 86_400_000 - 3_600_000;
const MAX_MARGIN_MINUTES = 7 * 24 * 60;

const ymd = /^\d{4}-\d{2}-\d{2}$/;
const instant = (v: unknown) => (typeof v === "string" && v.length <= 40 ? Date.parse(v) : NaN);

/**
 * Validates HCG Payments' `delivery.withdrawal` for one order. `held`: the customer kept the right of withdrawal at
 * checkout (no consent to delivery inside the period). `succeededAt`: the read-back's provider payment time, if given.
 * `orderCreatedAt` / `receivedAt`: the Store's own bounds for a plausible payment time. Never throws.
 */
export function checkWithdrawalRecord(raw: unknown, ctx: { held: boolean; succeededAt: number | null; orderCreatedAt: number; receivedAt: number }): WithdrawalCheck {
  const bad = (reason: WithdrawalHoldReason, detail: string): WithdrawalCheck => ({ ok: false, reason, detail });
  if (raw === undefined || raw === null) return bad("withdrawal_record_missing", "The read-back has no delivery.withdrawal.");
  if (typeof raw !== "object" || Array.isArray(raw)) return bad("withdrawal_record_invalid", "delivery.withdrawal is not an object.");
  const w = raw as Record<string, unknown>;
  if (w.calculation !== WITHDRAWAL_CALCULATION) return bad("withdrawal_contract_unsupported", `calculation ${JSON.stringify(w.calculation)?.slice(0, 60)} is not ${WITHDRAWAL_CALCULATION}.`);
  if (typeof w.delivery_held !== "boolean") return bad("withdrawal_record_invalid", "delivery_held is not a boolean.");
  if (w.delivery_held !== ctx.held) return bad("withdrawal_hold_mismatch", `HCG Payments says delivery_held=${w.delivery_held}; the customer ${ctx.held ? "kept" : "waived"} the right at checkout.`);
  if (w.contract_at === null || w.ends_at === null || w.deliver_after === null) return bad("withdrawal_dates_pending", "HCG Payments has not fixed the period yet (payment time not known).");
  if (w.contract_at_source !== "provider_payment_time") return bad("withdrawal_record_invalid", "contract_at_source is not provider_payment_time.");
  if (w.rule !== "next-working-day" && w.rule !== "calendar-days") return bad("withdrawal_record_invalid", "Unknown rule.");
  const contractAt = instant(w.contract_at), endsAt = instant(w.ends_at), deliverAfter = instant(w.deliver_after);
  if (![contractAt, endsAt, deliverAfter].every(Number.isFinite)) return bad("withdrawal_record_invalid", "contract_at, ends_at or deliver_after is not an instant.");
  if (typeof w.contract_date !== "string" || !ymd.test(w.contract_date) || typeof w.last_day !== "string" || !ymd.test(w.last_day)) return bad("withdrawal_record_invalid", "contract_date or last_day is not a date.");
  if (w.extended_from !== null && (typeof w.extended_from !== "string" || !ymd.test(w.extended_from))) return bad("withdrawal_record_invalid", "extended_from is not a date or null.");
  const margin = w.margin_minutes;
  if (typeof margin !== "number" || !Number.isInteger(margin) || margin < 0 || margin > MAX_MARGIN_MINUTES) return bad("withdrawal_record_invalid", "margin_minutes is not a whole number of minutes in range.");
  // Internal consistency.
  if (deliverAfter !== endsAt + margin * 60_000) return bad("withdrawal_record_inconsistent", "deliver_after is not ends_at plus the margin.");
  if (endsAt < contractAt + MIN_PERIOD_MS) return bad("withdrawal_record_inconsistent", "ends_at is less than 14 days after contract_at.");
  // HCG Payments' own plausibility floor for a held order (16 Dec 2026): never deliver less than 14 × 24 h after the contract.
  if (w.delivery_held === true && deliverAfter < contractAt + WITHDRAWAL_PERIOD_DAYS * 86_400_000) return bad("withdrawal_record_inconsistent", "deliver_after is less than 14 × 24 h after contract_at.");
  if (ctx.succeededAt !== null && Math.abs(contractAt - ctx.succeededAt) > CONTRACT_AT_VS_SUCCEEDED_AT_MS) return bad("withdrawal_record_inconsistent", "contract_at is not the payment's succeeded_at.");
  if (contractAt < ctx.orderCreatedAt - CONTRACT_AT_BEFORE_ORDER_MS || contractAt > ctx.receivedAt + CONTRACT_AT_AFTER_RECEIPT_MS) return bad("withdrawal_record_inconsistent", "contract_at is outside the order's lifetime.");
  // The Store's defensive calculation, for discrepancy detection only.
  const mine = withdrawalPeriod(contractAt, w.rule);
  if (mine.contractDate !== w.contract_date || mine.lastDay !== w.last_day || mine.extendedFrom !== w.extended_from || mine.endsAt !== endsAt)
    return bad("withdrawal_calculation_discrepancy", `HCG Payments: last day ${w.last_day}, ends ${new Date(endsAt).toISOString()}; Store check: last day ${mine.lastDay}, ends ${new Date(mine.endsAt).toISOString()}.`);
  return {
    ok: true,
    record: { calculation: WITHDRAWAL_CALCULATION, rule: w.rule, deliveryHeld: w.delivery_held, contractAt, contractDate: w.contract_date, lastDay: w.last_day, extendedFrom: (w.extended_from as string | null) ?? null, endsAt, marginMinutes: margin, deliverAfter },
  };
}

/** The record in HCG Payments' wire form (what the simulated gateway serves, and what the Store stores). */
export function withdrawalWire(contractAt: number | null, opts: { held: boolean; rule?: WithdrawalRule; marginMinutes?: number; now: number }) {
  const rule = opts.rule ?? "next-working-day";
  const margin = opts.marginMinutes ?? 60;
  const common = { calculation: WITHDRAWAL_CALCULATION, delivery_held: opts.held, contract_at_source: "provider_payment_time" as const, rule, margin_minutes: margin };
  if (contractAt === null) return { ...common, contract_at: null, contract_date: null, last_day: null, extended_from: null, ends_at: null, deliver_after: null, passed: false };
  const p = withdrawalPeriod(contractAt, rule);
  const deliverAfter = p.endsAt + margin * 60_000;
  return {
    ...common, contract_at: new Date(contractAt).toISOString(), contract_date: p.contractDate, last_day: p.lastDay, extended_from: p.extendedFrom,
    ends_at: new Date(p.endsAt).toISOString(), deliver_after: new Date(deliverAfter).toISOString(), passed: opts.now >= deliverAfter,
  };
}
