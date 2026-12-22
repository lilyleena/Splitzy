"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bed, Car, Clapperboard, ImageIcon, Lightbulb, Receipt, ShoppingBag, ShoppingCart, Utensils, ArrowRight,
  Plane, House, Users, PartyPopper, Shapes, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory, type ExpenseDto, type GroupCategory, type GroupSummaryDto, type SettlementDto, type SettlementStatus,
} from "@splitzy/shared";
import { api, fetchImage } from "@/lib/api";
import { day, money, tone } from "@/lib/format";
import { haptic } from "@/lib/telegram";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, Confirm } from "./shell";

export const EXPENSE_ICONS: Record<ExpenseCategory, LucideIcon> = {
  FOOD_DRINKS: Utensils, TRANSPORTATION: Car, ACCOMMODATION: Bed, SHOPPING: ShoppingBag,
  ENTERTAINMENT: Clapperboard, UTILITIES: Lightbulb, GROCERIES: ShoppingCart, OTHER: Receipt,
};
export const GROUP_ICONS: Record<GroupCategory, LucideIcon> = {
  TRIP: Plane, ROOMMATES: House, FRIENDS: Users, FOOD_DINING: Utensils, EVENTS: PartyPopper, OTHER: Shapes,
};

export const EXPENSE_COLORS: Record<ExpenseCategory, string> = {
  FOOD_DRINKS: "bg-primary", TRANSPORTATION: "bg-blue", ACCOMMODATION: "bg-pink", SHOPPING: "bg-pink",
  ENTERTAINMENT: "bg-blue", UTILITIES: "bg-lime", GROCERIES: "bg-lime", OTHER: "bg-muted",
};
export const GROUP_COLORS: Record<GroupCategory, string> = {
  TRIP: "bg-blue", ROOMMATES: "bg-lime", FRIENDS: "bg-pink", FOOD_DINING: "bg-primary", EVENTS: "bg-pink", OTHER: "bg-muted",
};
/** Dark text on a bright chip in both themes; the muted chip follows the theme. */
export const chip = (color: string) => cn("flex shrink-0 items-center justify-center rounded-xl border border-ink", color, color !== "bg-muted" && "text-[#161412]");

export function Avatar({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  const base = cn("flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground", className);
  if (src && !failed)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={cn(base, "object-cover")} />;
  return <span aria-hidden className={base}>{Array.from(name.trim())[0]?.toUpperCase() ?? "?"}</span>;
}

/** An image behind the authenticated API, shown through an object URL. */
export function PrivateImage({ path, version, alt, className }: { path: string; version: string; alt: string; className?: string }) {
  const { data } = useQuery({ queryKey: ["image", path, version], queryFn: () => fetchImage(path), staleTime: Infinity });
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!data) return;
    const next = URL.createObjectURL(data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [data]);
  if (!url) return <div className={cn("flex items-center justify-center bg-muted", className)}><ImageIcon className="size-6 text-muted-foreground" aria-hidden /></div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} className={cn("object-cover", className)} />;
}

export function GroupRow({ group }: { group: GroupSummaryDto }) {
  const Icon = GROUP_ICONS[group.category];
  return (
    <Link href={`/groups/${group.id}`} className="block">
      <Card className="flex items-center gap-3 p-3 transition-transform active:scale-[0.99]">
        {group.hasCover
          ? <PrivateImage path={`/groups/${group.id}/cover`} version={group.updatedAt} alt="" className="size-12 shrink-0 rounded-xl" />
          : <span className={cn(chip(GROUP_COLORS[group.category]), "size-12")}><Icon className="size-6" aria-hidden /></span>}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{group.name}</p>
          <p className="text-xs text-muted-foreground">{group.memberCount} {group.memberCount === 1 ? "member" : "members"} · {group.baseCurrency}</p>
        </div>
        <span className={cn("text-sm font-semibold tabular-nums", tone(group.myNet))}>{money(group.myNet, group.baseCurrency, { sign: true })}</span>
      </Card>
    </Link>
  );
}

export function ExpenseRow({ expense, showGroup }: { expense: ExpenseDto; showGroup?: boolean }) {
  const Icon = EXPENSE_ICONS[expense.category];
  const payers = expense.payers.length === 1 ? expense.payers[0]!.name : `${expense.payers.length} people`;
  return (
    <Link href={`/expenses/${expense.id}`} className="block">
      <Card className="flex items-center gap-3 p-3 transition-transform active:scale-[0.99]">
        <span className={cn(chip(EXPENSE_COLORS[expense.category]), "size-10")} title={EXPENSE_CATEGORIES[expense.category]}><Icon className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{expense.title}</p>
          <p className="truncate text-xs text-muted-foreground">{payers} paid · {day(expense.expenseDate)}{showGroup && ` · ${expense.groupName}`}</p>
        </div>
        <div className="text-right tabular-nums">
          <p className="text-sm font-semibold">{money(expense.amount, expense.currency)}</p>
          {expense.currency !== expense.baseCurrency && <p className="text-xs text-muted-foreground">{money(expense.baseAmount, expense.baseCurrency)}</p>}
        </div>
      </Card>
    </Link>
  );
}

const STATUS: Record<SettlementStatus, { label: string; className: string }> = {
  PENDING: { label: "Pending", className: "bg-muted text-muted-foreground" },
  AWAITING_CONFIRMATION: { label: "Awaiting confirmation", className: "bg-secondary text-secondary-foreground" },
  CONFIRMED: { label: "Confirmed", className: "bg-positive/10 text-positive" },
  REJECTED: { label: "Rejected", className: "bg-negative/10 text-negative" },
  CANCELLED: { label: "Cancelled", className: "bg-muted text-muted-foreground line-through" },
};
const ACTIONS = {
  "mark-paid": "I’ve paid", confirm: "Confirm received", reject: "Not received", cancel: "Cancel",
} as const;

export function SettlementRow({ settlement: s, showGroup }: { settlement: SettlementDto; showGroup?: boolean }) {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState<"reject" | "cancel" | null>(null);
  const run = useMutation({
    mutationFn: (action: SettlementDto["actions"][number]) => api(`/settlements/${s.id}/${action}`, "POST", {}),
    onSuccess: () => {
      haptic("success");
      toast.success("Repayment updated");
    },
    onError: (e) => {
      haptic("error");
      toast.error(e.message);
    },
    onSettled: () => client.invalidateQueries(),
  });
  return (
    <Card className="space-y-3 p-3" data-testid="settlement">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <span className="truncate">{s.from.name}</span>
            <ArrowRight className="size-3.5 shrink-0" aria-label="pays" />
            <span className="truncate">{s.to.name}</span>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{day(s.createdAt)}{showGroup && ` · ${s.groupName}`}{s.note && ` · ${s.note}`}</p>
        </div>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{money(s.amount, s.currency)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS[s.status].className)}>{STATUS[s.status].label}</span>
        <span className="flex-1" />
        {s.actions.map((a) => (
          <Button key={a} size="sm" disabled={run.isPending}
            variant={a === "confirm" || a === "mark-paid" ? "default" : "ghost"}
            onClick={() => (a === "reject" || a === "cancel" ? setConfirming(a) : run.mutate(a))}>
            {ACTIONS[a]}
          </Button>
        ))}
      </div>
      <Confirm open={confirming !== null} onOpenChange={(o) => !o && setConfirming(null)}
        title={confirming === "reject" ? "Mark as not received?" : "Cancel this repayment?"}
        description={confirming === "reject" ? "The repayment will be rejected and balances will not change." : "The record stays in history as cancelled and balances will not change."}
        confirmLabel={confirming === "reject" ? "Not received" : "Cancel repayment"}
        onConfirm={() => confirming && run.mutate(confirming)} />
    </Card>
  );
}
