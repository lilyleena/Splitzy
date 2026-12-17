import { describe, expect, it } from "vitest";
import type { SplitInput } from "@splitzy/shared";
import { Decimal, allocate, parseAmount } from "../../src/domain/money";
import { computeExpense } from "../../src/domain/expense";
import { computeBalances } from "../../src/domain/balances";
import { simplifyDebts, type Balance } from "../../src/domain/simplify";

const d = (v: string | number) => new Decimal(v);
const strs = (xs: Decimal[]) => xs.map((x) => x.toString());

// Deterministic PRNG so property-test failures reproduce.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("parseAmount", () => {
  it.each(["0", "0.00", "-1", "1.001", "1000000000000"])("rejects %s USD", (v) => {
    expect(() => parseAmount(v, "USD")).toThrow();
  });
  it("rejects decimals in KHR", () => {
    expect(() => parseAmount("100.5", "KHR")).toThrow(/at most 0/);
  });
  it("accepts trailing zeros beyond the currency precision", () => {
    expect(parseAmount("1.500", "USD").toString()).toBe("1.5");
  });
});

describe("allocate", () => {
  it.each([
    ["10", 3, 2, ["3.34", "3.33", "3.33"]],
    ["0.01", 3, 2, ["0.01", "0", "0"]],
    ["100000", 3, 0, ["33334", "33333", "33333"]],
    ["0.30", 3, 2, ["0.1", "0.1", "0.1"]],
  ])("%s across %i", (total, n, dp, expected) => {
    expect(strs(allocate(d(total), Array(n).fill(d(1)), dp))).toEqual(expected);
  });

  it("gives leftover units to the largest remainders", () => {
    expect(strs(allocate(d("1.00"), [d(1), d(5)], 2))).toEqual(["0.17", "0.83"]);
  });

  it("gives nothing to a zero weight", () => {
    expect(strs(allocate(d("0.05"), [d(0), d(1), d(1)], 2))).toEqual(["0", "0.03", "0.02"]);
  });

  it("never creates or loses a unit, and stays within one unit of the exact share", () => {
    const rand = rng(1);
    for (let run = 0; run < 3000; run++) {
      const dp = rand() < 0.3 ? 0 : 2;
      const units = Math.floor(rand() * 10_000_000);
      const total = d(units).div(10 ** dp);
      const weights = Array.from({ length: 1 + Math.floor(rand() * 12) }, () => d(1 + Math.floor(rand() * 9999)).div(100));
      const parts = allocate(total, weights, dp);
      const wsum = weights.reduce((a, w) => a.plus(w), d(0));
      expect(parts.reduce((a, p) => a.plus(p), d(0)).eq(total)).toBe(true);
      parts.forEach((p, i) => {
        expect(p.minus(total.times(weights[i]!).div(wsum)).abs().lt(d(1).div(10 ** dp))).toBe(true);
      });
    }
  });
});

describe("computeExpense", () => {
  const run = (split: SplitInput, over: Partial<Parameters<typeof computeExpense>[0]> = {}) =>
    computeExpense({
      amount: "100.00",
      currency: "USD",
      baseCurrency: "USD",
      rate: d(1),
      payers: [{ memberId: "a", amount: "100.00" }],
      split,
      ...over,
    });

  it("splits equally, independent of request order", () => {
    const one = run({ method: "EQUAL", memberIds: ["c", "a", "b"] });
    const two = run({ method: "EQUAL", memberIds: ["b", "c", "a"] });
    expect(one.splits.map((s) => [s.memberId, s.amount.toFixed(2)])).toEqual([["a", "33.34"], ["b", "33.33"], ["c", "33.33"]]);
    expect(two).toEqual(one);
  });

  it("accepts exact unequal splits and rejects a one-cent gap", () => {
    const shares = (b: string) => ({
      method: "UNEQUAL" as const,
      shares: [{ memberId: "a", amount: "70.10" }, { memberId: "b", amount: b }],
    });
    expect(run(shares("29.90")).splits).toHaveLength(2);
    expect(() => run(shares("29.89"))).toThrow(/add up/);
  });

  it("splits by percentage with largest remainder", () => {
    const r = run(
      { method: "PERCENTAGE", shares: [{ memberId: "a", percentage: "33.33" }, { memberId: "b", percentage: "33.33" }, { memberId: "c", percentage: "33.34" }] },
      { amount: "0.10", payers: [{ memberId: "a", amount: "0.10" }] },
    );
    expect(r.splits.map((s) => s.amount.toFixed(2))).toEqual(["0.03", "0.03", "0.04"]);
  });

  it.each(["99.99", "100.01"])("rejects percentages totalling %s", (last) => {
    expect(() => run({ method: "PERCENTAGE", shares: [{ memberId: "a", percentage: last }] })).toThrow(/100/);
  });

  it("supports multiple payers and checks their sum", () => {
    const split = { method: "EQUAL" as const, memberIds: ["a", "b"] };
    const ok = run(split, { payers: [{ memberId: "b", amount: "40" }, { memberId: "a", amount: "60" }] });
    expect(ok.payers.map((p) => p.amount.toFixed(2))).toEqual(["60.00", "40.00"]);
    expect(() => run(split, { payers: [{ memberId: "a", amount: "60" }] })).toThrow(/paid must add up/);
  });

  it("rejects duplicate payers and participants", () => {
    expect(() => run({ method: "EQUAL", memberIds: ["a", "a"] })).toThrow(/twice/);
    expect(() =>
      run({ method: "EQUAL", memberIds: ["a"] }, { payers: [{ memberId: "a", amount: "50" }, { memberId: "a", amount: "50" }] }),
    ).toThrow(/twice/);
  });

  it("converts USD to KHR and keeps both sides equal", () => {
    const r = run(
      { method: "EQUAL", memberIds: ["a", "b", "c"] },
      { amount: "10.01", baseCurrency: "KHR", rate: d("4102.5"), payers: [{ memberId: "a", amount: "3.34" }, { memberId: "b", amount: "6.67" }] },
    );
    expect(r.baseAmount.toString()).toBe("41066");
    for (const side of [r.payers, r.splits]) {
      expect(side.reduce((a, x) => a.plus(x.baseAmount), d(0)).eq(r.baseAmount)).toBe(true);
      expect(side.every((x) => x.baseAmount.isInteger())).toBe(true);
    }
  });

  it("converts KHR to USD, rounding half up once", () => {
    const r = run(
      { method: "EQUAL", memberIds: ["a"] },
      { amount: "50", currency: "KHR", rate: d("0.0025"), payers: [{ memberId: "a", amount: "50" }] },
    );
    expect(r.baseAmount.toFixed(2)).toBe("0.13");
  });

  it("rejects an amount that converts to zero", () => {
    expect(() =>
      run({ method: "EQUAL", memberIds: ["a"] }, { amount: "1", currency: "KHR", rate: d("0.000244"), payers: [{ memberId: "a", amount: "1" }] }),
    ).toThrow(/too small/);
  });

  it("is exact where binary floating point is not", () => {
    const r = run(
      { method: "UNEQUAL", shares: [{ memberId: "a", amount: "0.10" }, { memberId: "b", amount: "0.20" }] },
      { amount: "0.30", payers: [{ memberId: "a", amount: "0.30" }] },
    );
    expect(r.baseAmount.toString()).toBe("0.3");
  });
});

describe("computeBalances", () => {
  it("applies net = paid - share + sent - received", () => {
    const b = computeBalances({
      memberIds: ["a", "b", "c"],
      paid: [{ memberId: "a", amount: d(90) }],
      share: ["a", "b", "c"].map((memberId) => ({ memberId, amount: d(30) })),
      settlements: [{ from: "b", to: "a", amount: d(30) }],
    });
    expect(b.get("a")!.net.toString()).toBe("30");
    expect(b.get("b")!.net.toString()).toBe("0");
    expect(b.get("c")!.net.toString()).toBe("-30");
  });
});

describe("simplifyDebts", () => {
  const bal = (values: (string | number)[]): Balance[] =>
    values.map((v, i) => ({ memberId: `m${String(i).padStart(2, "0")}`, net: d(v) }));

  function assertValid(balances: Balance[]) {
    const plan = simplifyDebts(balances);
    const left = new Map(balances.map((b) => [b.memberId, b.net]));
    const original = new Map(left);
    for (const t of plan) {
      expect(t.amount.gt(0)).toBe(true);
      expect(original.get(t.from)!.lt(0)).toBe(true);
      expect(original.get(t.to)!.gt(0)).toBe(true);
      left.set(t.from, left.get(t.from)!.plus(t.amount));
      left.set(t.to, left.get(t.to)!.minus(t.amount));
    }
    expect([...left.values()].every((v) => v.isZero())).toBe(true);
    return plan;
  }

  it("needs no transfers for a debt cycle", () => {
    // Alice owes Bob 20, Bob owes Charlie 20, Charlie owes Alice 20.
    const b = computeBalances({
      memberIds: ["alice", "bob", "charlie"],
      paid: [{ memberId: "bob", amount: d(20) }, { memberId: "charlie", amount: d(20) }, { memberId: "alice", amount: d(20) }],
      share: [{ memberId: "alice", amount: d(20) }, { memberId: "bob", amount: d(20) }, { memberId: "charlie", amount: d(20) }],
      settlements: [],
    });
    expect(simplifyDebts([...b].map(([memberId, v]) => ({ memberId, net: v.net })))).toEqual([]);
  });

  it("handles empty and all-zero input", () => {
    expect(simplifyDebts([])).toEqual([]);
    expect(simplifyDebts(bal([0, 0, 0]))).toEqual([]);
  });

  it("collapses a chain to one transfer", () => {
    expect(assertValid(bal([-20, 0, 20]))).toHaveLength(1);
  });

  it("beats greedy when zero-sum subgroups exist", () => {
    // {8,-4,-4} and {7,-7}: 3 transfers. Largest-first greedy needs 4.
    expect(assertValid(bal([8, 7, -7, -4, -4]))).toHaveLength(3);
  });

  it("rejects balances that do not sum to zero", () => {
    expect(() => simplifyDebts(bal([10, -9]))).toThrow(/sum to zero/);
  });

  it("handles amounts beyond Number.MAX_SAFE_INTEGER once scaled", () => {
    expect(assertValid(bal(["999999999999", "-999999999998", "-1"]))).toHaveLength(2);
  });

  it("matches brute force on small random groups", () => {
    const rand = rng(7);
    for (let run = 0; run < 400; run++) {
      const values = Array.from({ length: 2 + Math.floor(rand() * 6) }, () => Math.floor(rand() * 11) - 5);
      values.push(-values.reduce((a, x) => a + x, 0));
      const nz = values.filter((v) => v !== 0);
      const maxParts = (xs: number[]): number => {
        if (xs.length === 0) return 0;
        let best = 0;
        for (let mask = 1; mask < 1 << xs.length; mask++) {
          if (!(mask & 1)) continue;
          const inSet = xs.filter((_, i) => mask & (1 << i));
          if (inSet.reduce((a, x) => a + x, 0) === 0) best = Math.max(best, 1 + maxParts(xs.filter((_, i) => !(mask & (1 << i)))));
        }
        return best;
      };
      expect(assertValid(bal(values))).toHaveLength(nz.length - maxParts(nz));
    }
  });

  it.each([15, 16, 60])("produces a valid plan for %i members", (n) => {
    const rand = rng(n);
    const values = Array.from({ length: n - 1 }, () => d(Math.floor(rand() * 200000) - 100000).div(100));
    values.push(values.reduce((a, x) => a.plus(x), d(0)).neg());
    const balances = values.map((net, i) => ({ memberId: `m${String(i).padStart(2, "0")}`, net }));
    expect(assertValid(balances).length).toBeLessThanOrEqual(n - 1);
  });
});
