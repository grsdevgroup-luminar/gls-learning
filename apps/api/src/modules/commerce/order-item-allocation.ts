/** Split a cent amount across eligible course prices without losing a cent.
 * Ties follow checkout line order, so the stored split is deterministic. */
export function allocateCents(amount: number, prices: number[]): number[] {
  const total = prices.reduce((sum, price) => sum + price, 0);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(amount) || amount < 0 || amount > total ||
      prices.some((price) => !Number.isSafeInteger(price) || price < 0)) {
    throw new Error("Invalid order-item allocation");
  }
  if (total === 0) return prices.map(() => 0);

  const denominator = BigInt(total);
  const shares = prices.map((price, index) => {
    const numerator = BigInt(amount) * BigInt(price);
    return { index, cents: Number(numerator / denominator), remainder: numerator % denominator };
  });
  const allocated = shares.map((share) => share.cents);
  const leftover = amount - allocated.reduce((sum, value) => sum + value, 0);
  const byRemainder = shares.sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < leftover; i++) allocated[byRemainder[i]!.index]!++;
  return allocated;
}

export function netCoursePrices(
  lines: { courseId: string; priceCents: number }[],
  discountCents: number,
  eligibleCourseIds: string[],
): number[] {
  const eligible = new Set(eligibleCourseIds);
  const weights = lines.map((line) => eligible.has(line.courseId) ? line.priceCents : 0);
  const allocatedDiscount = allocateCents(discountCents, weights);
  return lines.map((line, index) => line.priceCents - allocatedDiscount[index]!);
}
