"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  CURRENCIES, Decimal, EXPENSE_CATEGORIES, computeExpense, expenseBody,
  type CurrencyCode, type ExpenseBody, type ExpenseCategory, type ExpenseDto, type GroupDto, type SplitMethod,
} from "@splitzy/shared";
import { api, uploadImage } from "@/lib/api";
import { money, today } from "@/lib/format";
import { haptic } from "@/lib/telegram";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Choice, ImageDrop } from "./choice";
import { Avatar, EXPENSE_COLORS, EXPENSE_ICONS, chip } from "./items";
import { Card, PrimaryAction, SubPage } from "./shell";

const METHODS: Record<SplitMethod, string> = { EQUAL: "Equally", UNEQUAL: "By amount", PERCENTAGE: "By percent" };
const normalize = (v: string) => v.trim().replace(",", ".");

export function ExpenseForm({ group, expense }: { group: GroupDto; expense?: ExpenseDto }) {
  const router = useRouter();
  const client = useQueryClient();
  const base = group.baseCurrency;
  const involved = new Set(expense ? [...expense.payers, ...expense.splits].map((l) => l.memberId) : []);
  const members = group.members.filter((m) => m.active || involved.has(m.id));

  const [title, setTitle] = useState(expense?.title ?? "");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(expense?.amount ?? "");
  const [currency, setCurrency] = useState<CurrencyCode>(expense?.currency ?? base);
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? "FOOD_DRINKS");
  const [date, setDate] = useState(expense?.expenseDate ?? today());
  const [manualRate, setManualRate] = useState<string | null>(null);
  const [multi, setMulti] = useState((expense?.payers.length ?? 0) > 1);
  const [payer, setPayer] = useState(expense?.payers[0]?.memberId ?? group.myMemberId);
  const [paid, setPaid] = useState<Record<string, string>>(
    Object.fromEntries(expense?.payers.map((p) => [p.memberId, p.amount]) ?? []),
  );
  const [method, setMethod] = useState<SplitMethod>(expense?.splitMethod ?? "EQUAL");
  const [selected, setSelected] = useState<Set<string>>(
    new Set(expense?.splitMethod === "EQUAL" ? expense.splits.map((s) => s.memberId) : members.filter((m) => m.active).map((m) => m.id)),
  );
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(expense?.splits.map((s) => [s.memberId, (expense.splitMethod === "PERCENTAGE" ? s.percentage : s.amount) ?? ""]) ?? []),
  );
  const [receipt, setReceipt] = useState<File | null>(null);
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");

  const foreign = currency !== base;
  const storedRate = expense && expense.currency === currency ? expense.exchangeRate : null;
  const fetched = useQuery({
    queryKey: ["rate", currency, base],
    queryFn: () => api<{ rate: string }>(`/currencies/rate?from=${currency}&to=${base}`),
    enabled: foreign && !storedRate,
    retry: false,
  });
  const defaultRate = foreign ? (storedRate ?? fetched.data?.rate ?? "") : "1";
  const rate = foreign ? (manualRate ?? defaultRate) : "1";

  function build(): ExpenseBody {
    const total = normalize(amount);
    const entries = members
      .map((m) => ({ memberId: m.id, value: normalize(values[m.id] ?? "") }))
      .filter((e) => e.value !== "" && !/^0*\.?0*$/.test(e.value));
    return {
      title, description, category, currency,
      amount: total,
      expenseDate: date,
      ...(foreign && manualRate !== null ? { exchangeRate: normalize(manualRate) } : {}),
      payers: multi
        ? members.map((m) => ({ memberId: m.id, amount: normalize(paid[m.id] ?? "") })).filter((p) => p.amount !== "" && !/^0*\.?0*$/.test(p.amount))
        : [{ memberId: payer, amount: total }],
      split:
        method === "EQUAL" ? { method, memberIds: members.filter((m) => selected.has(m.id)).map((m) => m.id) }
        : method === "UNEQUAL" ? { method, shares: entries.map((e) => ({ memberId: e.memberId, amount: e.value })) }
        : { method, shares: entries.map((e) => ({ memberId: e.memberId, percentage: e.value })) },
    };
  }

  function compute() {
    const parsed = expenseBody.safeParse(build());
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      if (issue.path[0] === "payers") throw new Error("Enter how much each person paid");
      if (issue.path[0] === "split") throw new Error(method === "EQUAL" ? "Choose at least one person to split with" : "Enter a valid share for at least one person");
      throw new Error(issue.path[0] === "expenseDate" ? "Choose a date" : issue.message);
    }
    if (foreign && !/^\d+(\.\d+)?$/.test(normalize(rate))) throw new Error("Enter the exchange rate");
    return computeExpense({ ...parsed.data, baseCurrency: base, rate: new Decimal(normalize(rate)) });
  }

  const save = useMutation({
    mutationFn: async () => {
      const saved = expense
        ? await api<ExpenseDto>(`/expenses/${expense.id}`, "PATCH", build())
        : await api<ExpenseDto>(`/groups/${group.id}/expenses`, "POST", build());
      if (receipt) {
        // The expense is already saved at this point, so a failed upload must not look like a failed save.
        await uploadImage(`/expenses/${saved.id}/receipt`, receipt).catch((e: Error) => toast.error(`Expense saved, but the receipt wasn’t attached: ${e.message}`));
      }
      return saved;
    },
    onSuccess: (saved) => {
      haptic("success");
      toast.success(expense ? "Expense updated" : "Expense added");
      void client.invalidateQueries();
      router.replace(expense ? `/expenses/${saved.id}` : `/groups/${group.id}`);
    },
    onError: (e) => {
      haptic("error");
      setError(e.message);
    },
  });

  function next() {
    setError("");
    try {
      compute();
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    if (review) save.mutate();
    else {
      setReview(true);
      window.scrollTo(0, 0);
    }
  }

  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? "Unknown";
  let summary: ReturnType<typeof compute> | null = null;
  if (review) {
    try {
      summary = compute();
    } catch {
      summary = null;
    }
  }

  let progress: string | null = null;
  if (method !== "EQUAL") {
    const sum = members.reduce((a, m) => {
      const v = normalize(values[m.id] ?? "");
      return /^\d+(\.\d+)?$/.test(v) ? a.plus(v) : a;
    }, new Decimal(0));
    progress = method === "PERCENTAGE"
      ? `${sum.toFixed()}% of 100%`
      : `${sum.toFixed()} of ${normalize(amount) || "0"} ${currency} assigned`;
  }

  const Icon = EXPENSE_ICONS[category];
  const color = EXPENSE_COLORS[category];
  // Dark text on the bright colours in both themes; the muted one follows the theme.
  const hero = cn("rounded-3xl border border-ink p-5 shadow-hard transition-colors", color, color !== "bg-muted" && "text-[#161412]");
  const back = expense ? `/expenses/${expense.id}` : `/groups/${group.id}`;
  return (
    <SubPage title={review ? "Check and save" : expense ? "Edit expense" : "Add expense"} back={back}>
      {review && summary ? (
        <>
          <div className={cn(hero, "space-y-1 text-center")} data-testid="summary">
            <p className="text-sm font-medium">{title} · {EXPENSE_CATEGORIES[category]}</p>
            <p className="font-display text-5xl tabular-nums">{money(summary.amount.toFixed(), currency)}</p>
            {foreign && <p className="text-sm">{money(summary.baseAmount.toFixed(), base)} at 1 {currency} = {normalize(rate)} {base}</p>}
          </div>
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">Paid by</h2>
            <Card className="divide-y p-0">
              {summary.payers.map((p) => (
                <div key={p.memberId} className="flex justify-between p-3 text-sm"><span>{nameOf(p.memberId)}</span><span className="font-medium tabular-nums">{money(p.amount.toFixed(), currency)}</span></div>
              ))}
            </Card>
          </section>
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">Each person’s share</h2>
            <Card className="divide-y p-0">
              {summary.splits.map((s) => (
                <div key={s.memberId} className="flex justify-between p-3 text-sm" data-testid="summary-share">
                  <span>{nameOf(s.memberId)}</span>
                  <span className="text-right tabular-nums">
                    <span className="font-medium">{money(s.amount.toFixed(), currency)}</span>
                    {foreign && <span className="ml-2 text-muted-foreground">{money(s.baseAmount.toFixed(), base)}</span>}
                  </span>
                </div>
              ))}
            </Card>
          </section>
          {receipt && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Paperclip className="size-4" />{receipt.name}</p>}
          <Button variant="ghost" className="w-full" onClick={() => setReview(false)} disabled={save.isPending}>Back to editing</Button>
        </>
      ) : (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); next(); }}>
          <div className={cn(hero, "space-y-4")}>
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-ink bg-card text-foreground"><Icon className="size-5" aria-hidden /></span>
              <Input id="title" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Dinner at the riverside" maxLength={120} className="h-11 border-ink bg-card text-foreground dark:bg-card" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="amount">Amount</Label>
              <Input id="amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" className="h-16 border-ink bg-card text-center font-display text-4xl text-foreground tabular-nums md:text-4xl dark:bg-card" />
            </div>
            <div role="radiogroup" aria-label="Currency" className="grid grid-cols-4 gap-2">
              {(Object.keys(CURRENCIES) as CurrencyCode[]).map((c) => (
                <Choice key={c} name="currency" checked={currency === c} onSelect={() => { setCurrency(c); setManualRate(null); }} label={`${c} · ${CURRENCIES[c].name}`} className="py-2 text-sm">
                  {c}
                </Choice>
              ))}
            </div>
          </div>
          {foreign && (
            <Field label={`Exchange rate: ${base} per 1 ${currency}`} id="rate">
              <Input id="rate" value={rate} onChange={(e) => setManualRate(e.target.value)} inputMode="decimal" placeholder={fetched.isFetching ? "Fetching today’s rate…" : "Enter the rate"} />
              <p className="text-xs text-muted-foreground">
                {manualRate !== null ? "Using your rate." : storedRate ? "The rate saved with this expense. It won’t change unless you edit it." : fetched.isError ? "No live rate available. Enter the rate you used." : "Today’s rate. Edit it if you paid at a different one."}
              </p>
            </Field>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Category</legend>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(EXPENSE_CATEGORIES) as ExpenseCategory[]).map((k) => {
                const CategoryIcon = EXPENSE_ICONS[k];
                return (
                  <Choice key={k} name="category" checked={category === k} onSelect={() => setCategory(k)} className="min-w-0 justify-start gap-2 px-2 py-2 text-[11px] min-[360px]:text-xs">
                    <span className={cn(chip(EXPENSE_COLORS[k]), "size-8")}><CategoryIcon className="size-5" aria-hidden /></span>
                    {EXPENSE_CATEGORIES[k]}
                  </Choice>
                );
              })}
            </div>
          </fieldset>
          <DatePicker label="Date" value={date} onChange={setDate} />

          <fieldset className="space-y-2">
            <legend className="mb-2 flex w-full items-center justify-between text-sm font-medium">
              Paid by
              <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setMulti(!multi)}>{multi ? "One person paid" : "Several people paid"}</Button>
            </legend>
            {multi ? (
              members.map((m) => (
                <label key={m.id} className="flex items-center gap-3 rounded-2xl border bg-card p-2 text-sm">
                  <Avatar name={m.name} src={m.photoUrl} className="size-8" />
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  <Input className="w-32 text-right tabular-nums" inputMode="decimal" placeholder="0" aria-label={`Amount paid by ${m.name}`}
                    value={paid[m.id] ?? ""} onChange={(e) => setPaid({ ...paid, [m.id]: e.target.value })} />
                </label>
              ))
            ) : (
              <Select value={payer} onValueChange={setPayer}>
                <SelectTrigger className="w-full bg-card data-[size=default]:h-11" aria-label="Paid by"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {members.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}{m.id === group.myMemberId ? " (you)" : ""}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium">Split</legend>
            <div role="radiogroup" aria-label="Split method" className="grid grid-cols-3 gap-2">
              {(Object.keys(METHODS) as SplitMethod[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={method === k} onClick={() => { if (k !== method) { setMethod(k); setValues({}); } }}
                  className={cn("rounded-2xl border bg-card py-2 text-sm font-semibold transition-all", method === k && "border-ink bg-accent text-accent-foreground shadow-hard")}>
                  {METHODS[k]}
                </button>
              ))}
            </div>
            <Card className="divide-y p-0">
              {members.map((m) => (
                <label key={m.id} className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
                  {method === "EQUAL" ? (
                    <>
                      <Checkbox checked={selected.has(m.id)} onCheckedChange={(on) => {
                        const copy = new Set(selected);
                        if (on) copy.add(m.id); else copy.delete(m.id);
                        setSelected(copy);
                      }} />
                      <Avatar name={m.name} src={m.photoUrl} className="size-8" />
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                    </>
                  ) : (
                    <>
                      <Avatar name={m.name} src={m.photoUrl} className="size-8" />
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <Input className="w-28 text-right tabular-nums" inputMode="decimal" placeholder="0"
                        aria-label={`${method === "PERCENTAGE" ? "Percentage" : "Share"} for ${m.name}`}
                        value={values[m.id] ?? ""} onChange={(e) => setValues({ ...values, [m.id]: e.target.value })} />
                      <span className="w-9 text-muted-foreground">{method === "PERCENTAGE" ? "%" : currency}</span>
                    </>
                  )}
                </label>
              ))}
            </Card>
            {progress && <p className="text-right text-xs text-muted-foreground tabular-nums">{progress}</p>}
          </fieldset>

          <Field label="Note (optional)" id="description">
            <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
          </Field>
          <ImageDrop title={expense?.hasReceipt ? "Replace receipt (optional)" : "Receipt photo (optional)"} file={receipt} onChange={setReceipt} />
          <button type="submit" hidden />
        </form>
      )}
      {error && <p role="alert" className="rounded-xl bg-negative/10 p-3 text-sm text-negative">{error}</p>}
      <PrimaryAction text={review ? (expense ? "Save changes" : "Save expense") : "Review"} onClick={next} busy={save.isPending} />
    </SubPage>
  );
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
