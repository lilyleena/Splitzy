"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import { toast } from "sonner";
import { EXPENSE_CATEGORIES, type ExpenseDto, type ExpenseHistoryDto } from "@splitzy/shared";
import { api } from "@/lib/api";
import { day, money } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { PrivateImage } from "@/components/items";
import { Card, Confirm, ErrorState, ListSkeleton, SubPage } from "@/components/shell";

const ACTIONS: Record<string, string> = {
  EXPENSE_CREATED: "added this expense", EXPENSE_UPDATED: "edited this expense", RECEIPT_CHANGED: "changed the receipt",
};

export default function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState<"expense" | "receipt" | null>(null);
  const q = useQuery({ queryKey: ["expense", id], queryFn: () => api<ExpenseDto>(`/expenses/${id}`) });
  const history = useQuery({ queryKey: ["expense-history", id], queryFn: () => api<ExpenseHistoryDto>(`/expenses/${id}/history`) });
  const remove = useMutation({
    mutationFn: (what: "expense" | "receipt") => api(what === "expense" ? `/expenses/${id}` : `/expenses/${id}/receipt`, "DELETE"),
    onSuccess: (_d, what) => {
      toast.success(what === "expense" ? "Expense deleted" : "Receipt removed");
      if (what === "expense") router.replace(`/groups/${q.data!.groupId}`);
      else void client.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  if (q.isError) return <SubPage title="Expense" back="/activity"><ErrorState error={q.error} retry={() => void q.refetch()} /></SubPage>;
  if (!q.data) return <SubPage title="Expense" back="/activity"><ListSkeleton /></SubPage>;
  const e = q.data;
  const foreign = e.currency !== e.baseCurrency;
  return (
    <SubPage title={e.title} back={`/groups/${e.groupId}`}
      action={e.canEdit && <Button asChild variant="ghost" size="icon"><Link href={`/expenses/${id}/edit`} aria-label="Edit expense"><Pencil className="size-5" /></Link></Button>}>
      <Card className="space-y-1 text-center">
        <p className="text-sm text-muted-foreground">{EXPENSE_CATEGORIES[e.category]} · {day(e.expenseDate)} · {e.groupName}</p>
        <p className="text-3xl font-semibold tabular-nums">{money(e.amount, e.currency)}</p>
        {foreign && <p className="text-sm text-muted-foreground">{money(e.baseAmount, e.baseCurrency)} at 1 {e.currency} = {e.exchangeRate} {e.baseCurrency} ({e.rateSource.toLowerCase()} rate)</p>}
      </Card>
      {e.description && <p className="whitespace-pre-wrap text-sm">{e.description}</p>}
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Paid by</h2>
        <Card className="divide-y p-0">
          {e.payers.map((p) => <div key={p.memberId} className="flex justify-between p-3 text-sm"><span>{p.name}</span><span className="font-medium tabular-nums">{money(p.amount, e.currency)}</span></div>)}
        </Card>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Split {e.splitMethod === "EQUAL" ? "equally" : e.splitMethod === "UNEQUAL" ? "by amount" : "by percent"}</h2>
        <Card className="divide-y p-0">
          {e.splits.map((s) => (
            <div key={s.memberId} className="flex justify-between p-3 text-sm">
              <span>{s.name}{s.percentage && <span className="text-muted-foreground"> · {s.percentage}%</span>}</span>
              <span className="tabular-nums"><span className="font-medium">{money(s.amount, e.currency)}</span>{foreign && <span className="ml-2 text-muted-foreground">{money(s.baseAmount, e.baseCurrency)}</span>}</span>
            </div>
          ))}
        </Card>
      </section>
      {e.hasReceipt && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Receipt</h2>
          <PrivateImage path={`/expenses/${id}/receipt`} version={e.updatedAt} alt={`Receipt for ${e.title}`} className="min-h-32 w-full rounded-2xl" />
          {e.canEdit && <Button variant="ghost" size="sm" className="mt-2 text-negative" onClick={() => setConfirming("receipt")}>Remove receipt</Button>}
        </section>
      )}
      {history.data && history.data.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">History</h2>
          <Card className="divide-y p-0">
            {history.data.map((h) => (
              <div key={h.id} className="p-3 text-sm">
                <p><b className="font-medium">{h.actor}</b> {ACTIONS[h.action] ?? h.action}</p>
                <p className="text-xs text-muted-foreground">
                  {day(h.createdAt)}
                  {h.action === "EXPENSE_UPDATED" && h.before && h.after && h.before.amount !== h.after.amount && ` · amount ${String(h.before.amount)} → ${String(h.after.amount)}`}
                </p>
              </div>
            ))}
          </Card>
        </section>
      )}
      {e.canEdit && <Button variant="ghost" className="w-full text-negative" onClick={() => setConfirming("expense")}><Trash2 />Delete expense</Button>}
      <Confirm open={confirming !== null} onOpenChange={(o) => !o && setConfirming(null)}
        title={confirming === "receipt" ? "Remove this receipt?" : "Delete this expense?"}
        description={confirming === "receipt" ? "It will no longer be attached to the expense." : "Balances will be recalculated for everyone in the group. The deletion is kept in the audit log."}
        confirmLabel={confirming === "receipt" ? "Remove" : "Delete"}
        onConfirm={() => confirming && remove.mutate(confirming)} />
    </SubPage>
  );
}
