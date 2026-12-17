# Financial logic

Pure functions computed with decimal.js. Allocation and split computation live in `packages/shared` (the web app runs the same code for its review screen); balances and simplification live in `apps/api/src/domain`.

## Precision

Currency decimals: USD 2, THB 2, EUR 2, KHR 0. An amount with more decimals than its currency allows is rejected, not rounded. Maximum amount: 999,999,999,999.

## Allocation

One primitive, `allocate(total, weights, decimals)`, does every division of money:

1. Convert `total` to integer minor units.
2. Give each weight `floor(units * weight / sum(weights))`.
3. Hand out the remaining units one each, largest fractional remainder first, ties broken by input order.

The result always sums exactly to `total`. Participants are sorted by member id first, so output does not depend on request order.

## Split methods

- **Equal:** weights are all 1. `10.00 / 3` gives `3.34, 3.33, 3.33`.
- **Unequal:** client sends amounts; they must sum exactly to the total.
- **Percentage:** client sends percentages (up to 2 decimals) summing to exactly 100; they are the weights.
- **Multiple payers:** client sends an amount per payer; they must sum exactly to the total.

## Currency conversion

`rate` is units of base currency per 1 unit of expense currency.

1. `baseAmount = round_half_up(amount * rate, baseDecimals)`. Rounded once. If it rounds to zero the expense is rejected.
2. Payers: `allocate(baseAmount, payerAmounts)`.
3. Splits: `allocate(baseAmount, splitAmounts)`.

Both sides therefore sum to the same `baseAmount`. The rate is stored on the expense and is only changed by an explicit edit of that expense.

## Balances

For each member, in base currency, over non-deleted expenses and `CONFIRMED` settlements:

```
paid  = sum of the member's ExpensePayer.baseAmount
share = sum of the member's ExpenseSplit.baseAmount
net   = paid - share + settlementsSent - settlementsReceived
```

`net > 0`: should receive. `net < 0`: owes. `sum(net) = 0` for every group, always.

"You owe" and "owed to you" are the sums of the suggested transfers out of and into the member.

## Debt simplification

Input: net balances summing to zero. Output: transfers `{from, to, amount}`.

Balances are netted first, so cycles (A owes B, B owes C, C owes A, same amount) vanish before the algorithm runs.

With `n` non-zero balances, any set that splits into `k` disjoint zero-sum subsets can be settled in `n - k` transfers, so minimizing transfers means maximizing `k`.

- `n <= 15`: exact. Bitmask DP finds the maximum `k`, then each subset is settled greedily in `size - 1` transfers.
- `n > 15`: the problem is NP-hard, so match largest debtor to largest creditor. At most `n - 1` transfers, not guaranteed minimal.

Invariants, covered by property tests: applying the plan zeroes every balance; only debtors pay and only creditors receive; nobody pays or receives more than their balance; all amounts are positive.

## Repayment state machine

```
PENDING ──mark-paid (payer)──▶ AWAITING_CONFIRMATION ──confirm (recipient)──▶ CONFIRMED
   │                              │
   └──cancel (creator)            ├──reject (recipient)──▶ REJECTED
                                  └──cancel (creator)────▶ CANCELLED
```

Only the payer or the recipient can create a record. A recipient recording money they already received still has to press confirm. Confirmation re-checks under the group lock that the amount does not exceed what the payer currently owes or what the recipient is currently owed.
