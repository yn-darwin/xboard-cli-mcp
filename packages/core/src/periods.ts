import { XboardError } from "./errors.js";

export type LegacyOrderPeriod =
  | "month_price"
  | "quarter_price"
  | "half_year_price"
  | "year_price"
  | "two_year_price"
  | "three_year_price"
  | "onetime_price"
  | "reset_price";

export type ModernPlanPeriod =
  | "monthly"
  | "quarterly"
  | "half_yearly"
  | "yearly"
  | "two_yearly"
  | "three_yearly"
  | "onetime"
  | "reset_traffic";

const TO_ORDER_PERIOD: Record<string, LegacyOrderPeriod> = {
  monthly: "month_price",
  month: "month_price",
  month_price: "month_price",
  quarterly: "quarter_price",
  quarter: "quarter_price",
  quarter_price: "quarter_price",
  half_yearly: "half_year_price",
  half_year: "half_year_price",
  half_year_price: "half_year_price",
  yearly: "year_price",
  year: "year_price",
  year_price: "year_price",
  two_yearly: "two_year_price",
  two_year: "two_year_price",
  two_year_price: "two_year_price",
  three_yearly: "three_year_price",
  three_year: "three_year_price",
  three_year_price: "three_year_price",
  onetime: "onetime_price",
  one_time: "onetime_price",
  onetime_price: "onetime_price",
  reset_traffic: "reset_price",
  reset: "reset_price",
  reset_price: "reset_price"
};

const TO_PLAN_PERIOD: Record<string, ModernPlanPeriod> = {
  monthly: "monthly",
  month: "monthly",
  month_price: "monthly",
  quarterly: "quarterly",
  quarter: "quarterly",
  quarter_price: "quarterly",
  half_yearly: "half_yearly",
  half_year: "half_yearly",
  half_year_price: "half_yearly",
  yearly: "yearly",
  year: "yearly",
  year_price: "yearly",
  two_yearly: "two_yearly",
  two_year: "two_yearly",
  two_year_price: "two_yearly",
  three_yearly: "three_yearly",
  three_year: "three_yearly",
  three_year_price: "three_yearly",
  onetime: "onetime",
  one_time: "onetime",
  onetime_price: "onetime",
  reset_traffic: "reset_traffic",
  reset: "reset_traffic",
  reset_price: "reset_traffic"
};

/**
 * Normalizes friendly or V2 period names to the legacy period keys required by
 * Xboard's OrderSave and Admin OrderAssign FormRequests.
 */
export function normalizeOrderPeriod(period: string): LegacyOrderPeriod {
  const key = period.trim().toLowerCase();
  const mapped = TO_ORDER_PERIOD[key];
  if (!mapped) {
    throw new XboardError(
      `Unsupported subscription period "${period}". Expected one of: monthly (month_price), quarterly (quarter_price), half_yearly (half_year_price), yearly (year_price), two_yearly (two_year_price), three_yearly (three_year_price), onetime (onetime_price), reset_traffic (reset_price).`
    );
  }
  return mapped;
}

/**
 * Normalizes plan price dictionary keys to Xboard V2 Plan::getAvailablePeriods() keys.
 */
export function normalizePlanPrices(
  prices?: Record<string, number | null | undefined>
): Record<ModernPlanPeriod, number> | undefined {
  if (!prices) {
    return undefined;
  }
  const normalized: Partial<Record<ModernPlanPeriod, number>> = {};
  for (const [rawKey, val] of Object.entries(prices)) {
    if (val === null || val === undefined) {
      continue;
    }
    const mapped = TO_PLAN_PERIOD[rawKey.trim().toLowerCase()];
    if (!mapped) {
      throw new XboardError(`Unsupported plan price period key "${rawKey}".`);
    }
    normalized[mapped] = val;
  }
  return normalized as Record<ModernPlanPeriod, number>;
}
