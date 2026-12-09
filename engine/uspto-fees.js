/**
 * USPTO claim fees (37 CFR 1.16(h), (i) and (j)), by entity size.
 * Source: USPTO fee schedule, effective January 19, 2025 (checked 2026-12-09):
 * https://www.uspto.gov/learning-and-resources/fees-and-payment/uspto-fee-schedule
 * Update FEE_SCHEDULE and its effective date whenever the USPTO publishes a new fee rule.
 */

export const FEE_SCHEDULE = Object.freeze({
  effective: "2025-01-19",
  checked: "2026-12-09",
  source: "https://www.uspto.gov/learning-and-resources/fees-and-payment/uspto-fee-schedule",
  included: Object.freeze({total: 20, independent: 3}),
  fees: Object.freeze({
    //                         1.16(i)        1.16(h)               1.16(j)
    undiscounted: Object.freeze({extraClaim: 200, extraIndependent: 600, multipleDependent: 925}),
    small:        Object.freeze({extraClaim: 80,  extraIndependent: 240, multipleDependent: 370}),
    micro:        Object.freeze({extraClaim: 40,  extraIndependent: 120, multipleDependent: 185}),
  }),
});

export const ENTITY_SIZES = Object.freeze(Object.keys(FEE_SCHEDULE.fees));

/**
 * Estimates excess-claim and multiple dependent claim fees.
 *
 * Fees are owed only on claims beyond the greater of the included number and the number
 * already paid for, so amendments pass the counts paid so far in `paid`.
 * Simplification: a multiple dependent claim is counted once here. Under 37 CFR 1.75(c)
 * it counts as one claim per claim it refers to, so the Inspector shows this as an estimate.
 *
 * @param {{total:number, independent:number, hasMultipleDependent:boolean}} counts
 *        As returned by countClaims() in patent-parser.js.
 * @param {"undiscounted"|"small"|"micro"} [entity="undiscounted"]
 * @param {{total?:number, independent?:number, multipleDependent?:boolean}} [paid={}]
 * @returns {{entity:string, extraTotal:number, extraIndependent:number,
 *           lines:Array<{rule:string,label:string,count:number,each:number,amount:number}>, total:number}}
 */
export function estimateClaimFees(counts, entity = "undiscounted", paid = {}) {
  const rates = FEE_SCHEDULE.fees[entity];
  if (!rates) throw new Error("Unknown entity size: " + entity + ". Use " + ENTITY_SIZES.join(", ") + ".");
  const whole = n => Number.isInteger(n) && n >= 0;
  if (!whole(counts?.total) || !whole(counts?.independent))
    throw new Error("Claim counts must be whole numbers of zero or more.");

  const baseTotal = Math.max(FEE_SCHEDULE.included.total, paid.total ?? 0);
  const baseIndependent = Math.max(FEE_SCHEDULE.included.independent, paid.independent ?? 0);
  const extraTotal = Math.max(0, counts.total - baseTotal);
  const extraIndependent = Math.max(0, counts.independent - baseIndependent);
  const multiple = !!counts.hasMultipleDependent && !paid.multipleDependent;

  const lines = [
    {rule: "1.16(i)", label: "Claims in excess of 20", count: extraTotal, each: rates.extraClaim},
    {rule: "1.16(h)", label: "Independent claims in excess of 3", count: extraIndependent, each: rates.extraIndependent},
    {rule: "1.16(j)", label: "Multiple dependent claim", count: multiple ? 1 : 0, each: rates.multipleDependent},
  ].map(line => ({...line, amount: line.count * line.each}));

  return {entity, extraTotal, extraIndependent, lines, total: lines.reduce((sum, l) => sum + l.amount, 0)};
}
