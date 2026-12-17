"use client";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import type { MyBalancesDto } from "@splitzy/shared";
import { api } from "@/lib/api";
import { money } from "@/lib/format";
import { SettlementRow } from "@/components/items";
import { Card, EmptyState, ErrorState, ListSkeleton, TabPage } from "@/components/shell";

export default function BalancesPage() {
  const q = useQuery({ queryKey: ["my-balances"], queryFn: () => api<MyBalancesDto>("/balances/me") });
  return (
    <TabPage title="Balances">
      {q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : !q.data ? <ListSkeleton rows={4} /> : (
        <>
          {q.data.totals.map((t) => (
            <div key={t.currency} className="grid grid-cols-2 gap-3">
              <Card><p className="text-xs text-muted-foreground">To receive · {t.currency}</p><p className="mt-1 text-xl font-semibold text-positive tabular-nums" data-testid={`owed-${t.currency}`}>{money(t.owed, t.currency)}</p></Card>
              <Card><p className="text-xs text-muted-foreground">You owe · {t.currency}</p><p className="mt-1 text-xl font-semibold text-negative tabular-nums" data-testid={`owe-${t.currency}`}>{money(t.owe, t.currency)}</p></Card>
            </div>
          ))}
          {q.data.pending.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">Pending confirmations</h2>
              {q.data.pending.map((s) => <SettlementRow key={s.id} settlement={s} showGroup />)}
            </section>
          )}
          <section className="space-y-2">
            <h2 className="text-sm font-medium text-muted-foreground">Suggested settlements</h2>
            {q.data.suggestions.length === 0 ? <EmptyState icon={CheckCircle2} title="You’re all settled up" hint="No repayments to make or collect." />
              : q.data.suggestions.map((s) => (
                <Link key={`${s.groupId}-${s.from.memberId}-${s.to.memberId}`} href={`/groups/${s.groupId}`} className="block">
                  <Card className="flex items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm"><b className="font-medium">{s.from.name}</b> pays <b className="font-medium">{s.to.name}</b></p>
                      <p className="truncate text-xs text-muted-foreground">{s.groupName}</p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums">{money(s.amount, s.currency)}</span>
                  </Card>
                </Link>
              ))}
          </section>
        </>
      )}
    </TabPage>
  );
}
