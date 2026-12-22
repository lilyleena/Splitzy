"use client";
import { useQuery } from "@tanstack/react-query";
import { Plus, Receipt, Users } from "lucide-react";
import Link from "next/link";
import type { ActivityItemDto, GroupSummaryDto, MyBalancesDto } from "@splitzy/shared";
import { api, apiPage } from "@/lib/api";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ExpenseRow, GroupRow, SettlementRow } from "@/components/items";
import { useMe } from "@/components/providers";
import { EmptyState, ErrorState, ListSkeleton, TabPage } from "@/components/shell";

const BALANCE_COLORS = ["bg-lime", "bg-pink", "bg-blue"];

export default function HomePage() {
  const me = useMe();
  const balances = useQuery({ queryKey: ["my-balances"], queryFn: () => api<MyBalancesDto>("/balances/me") });
  const groups = useQuery({ queryKey: ["groups", "home"], queryFn: () => apiPage<GroupSummaryDto>("/groups?limit=3") });
  const expenses = useQuery({ queryKey: ["activity", "home-expenses"], queryFn: () => apiPage<ActivityItemDto>("/analytics/activity?type=expense&limit=5") });
  const settlements = useQuery({ queryKey: ["activity", "home-settlements"], queryFn: () => apiPage<ActivityItemDto>("/analytics/activity?type=settlement&limit=3") });
  const totals = balances.data?.totals.length ? balances.data.totals : [{ currency: me.preferredCurrency, net: "0", owe: "0", owed: "0" }];
  const sorted = [...totals].sort((a, b) => Number(b.currency === me.preferredCurrency) - Number(a.currency === me.preferredCurrency));
  return (
    <TabPage title={`Hi, ${me.name.split(" ")[0]}`}>
      {balances.isError ? <ErrorState error={balances.error} retry={() => void balances.refetch()} />
        : !balances.data ? <Skeleton className="h-40 w-full rounded-3xl" />
        : sorted.map((t, i) => (
          <div key={t.currency} className={cn("rounded-3xl border border-ink p-5 text-[#161412] shadow-hard", BALANCE_COLORS[i % BALANCE_COLORS.length])} data-testid="balance-card">
            <p className="text-sm text-[#161412]/70">Total balance · {t.currency}</p>
            <p className="mt-1 font-display text-5xl tabular-nums">{money(t.net, t.currency, { sign: true })}</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-[#161412]/25 bg-white/50 p-3"><p className="text-xs text-[#161412]/70">You’re owed</p><p className="mt-0.5 font-semibold tabular-nums">{money(t.owed, t.currency)}</p></div>
              <div className="rounded-2xl border border-[#161412]/25 bg-white/50 p-3"><p className="text-xs text-[#161412]/70">You owe</p><p className="mt-0.5 font-semibold tabular-nums">{money(t.owe, t.currency)}</p></div>
            </div>
          </div>
        ))}
      <div className="grid grid-cols-2 gap-3">
        <Button asChild className="h-12 rounded-xl"><Link href="/add"><Plus />Add expense</Link></Button>
        <Button asChild variant="secondary" className="h-12 rounded-xl"><Link href="/groups/new"><Users />Create group</Link></Button>
      </div>
      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-sm font-medium text-muted-foreground">Active groups</h2>
          <Link href="/groups" className="text-xs font-semibold underline decoration-primary decoration-2 underline-offset-4">See all</Link>
        </div>
        {groups.isError ? <ErrorState error={groups.error} retry={() => void groups.refetch()} />
          : !groups.data ? <ListSkeleton rows={2} />
          : groups.data.data.length === 0 ? <EmptyState icon={Users} title="No groups yet" hint="Create a group, then invite your friends from Telegram." />
          : <div className="space-y-2">{groups.data.data.map((g) => <GroupRow key={g.id} group={g} />)}</div>}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Recent expenses</h2>
        {expenses.isError ? <ErrorState error={expenses.error} retry={() => void expenses.refetch()} />
          : !expenses.data ? <ListSkeleton rows={2} />
          : expenses.data.data.length === 0 ? <EmptyState icon={Receipt} title="No expenses yet" hint="Expenses from all your groups will show up here." />
          : <div className="space-y-2">{expenses.data.data.map((x) => x.type === "expense" && <ExpenseRow key={x.expense.id} expense={x.expense} showGroup />)}</div>}
      </section>
      {!!settlements.data?.data.length && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Recent settlements</h2>
          <div className="space-y-2">{settlements.data.data.map((x) => x.type === "settlement" && <SettlementRow key={x.settlement.id} settlement={x.settlement} showGroup />)}</div>
        </section>
      )}
    </TabPage>
  );
}
