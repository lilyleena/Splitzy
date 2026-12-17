"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { useState } from "react";
import { EXPENSE_CATEGORIES, type ActivityItemDto, type GroupSummaryDto } from "@splitzy/shared";
import { apiPage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ExpenseRow, SettlementRow } from "@/components/items";
import { EmptyState, ErrorState, ListSkeleton, TabPage } from "@/components/shell";

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <Select value={value || "ALL"} onValueChange={(v) => onChange(v === "ALL" ? "" : v)}>
      <SelectTrigger className="w-full min-w-0" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="ALL">{label}</SelectItem>
        {options.map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export default function ActivityPage() {
  const [f, setF] = useState({ type: "", groupId: "", category: "", from: "", to: "" });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const groups = useQuery({ queryKey: ["groups", "picker"], queryFn: () => apiPage<GroupSummaryDto>("/groups?limit=100") });
  const q = useInfiniteQuery({
    queryKey: ["activity", f],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiPage<ActivityItemDto>(`/analytics/activity?${new URLSearchParams({
      ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), ...(pageParam ? { cursor: pageParam } : {}),
    })}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <TabPage title="Activity">
      <div className="grid grid-cols-2 gap-2">
        <Filter label="All types" value={f.type} onChange={set("type")} options={[["expense", "Expenses"], ["settlement", "Repayments"]]} />
        <Filter label="All groups" value={f.groupId} onChange={set("groupId")} options={groups.data?.data.map((g) => [g.id, g.name]) ?? []} />
        <div className="col-span-2"><Filter label="All categories" value={f.category} onChange={set("category")} options={Object.entries(EXPENSE_CATEGORIES)} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="from" className="text-xs text-muted-foreground">From</Label><Input id="from" type="date" value={f.from} onChange={(e) => set("from")(e.target.value)} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="to" className="text-xs text-muted-foreground">To</Label><Input id="to" type="date" value={f.to} onChange={(e) => set("to")(e.target.value)} /></div>
      </div>
      {q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} />
        : q.isPending ? <ListSkeleton rows={4} />
        : items.length === 0 ? <EmptyState icon={Activity} title="Nothing here" hint={Object.values(f).some(Boolean) ? "No activity matches these filters." : "Expenses and repayments will appear here."} />
        : <div className="space-y-2">{items.map((x) => x.type === "expense" ? <ExpenseRow key={x.expense.id} expense={x.expense} showGroup /> : <SettlementRow key={x.settlement.id} settlement={x.settlement} showGroup />)}</div>}
      {q.hasNextPage && <Button variant="ghost" className="w-full" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>Load more</Button>}
    </TabPage>
  );
}
