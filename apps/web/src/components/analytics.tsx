"use client";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { EXPENSE_CATEGORIES, type AnalyticsDto } from "@splitzy/shared";
import { money } from "@/lib/format";
import { Card } from "./shell";

// Numbers are converted to floats here only to size bars. Every printed figure uses the exact string.
const size = (v: string) => Number(v);

type Row = Record<string, string | number>;

function Tip({ active, payload, label, data, series }: {
  active?: boolean; payload?: { payload: Row }[]; label?: string; data: AnalyticsDto; series: { key: string; name: string }[];
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-lg border bg-popover p-2 text-xs shadow-sm">
      <p className="mb-1 font-medium">{label}</p>
      {series.map((s) => <p key={s.key} className="tabular-nums text-muted-foreground">{s.name}: {money(String(row[`${s.key}Text`]), data.currency)}</p>)}
    </div>
  );
}

export default function Analytics({ data }: { data: AnalyticsDto }) {
  const top = Math.max(...data.byCategory.map((c) => size(c.amount)));
  const months = data.byMonth.map((m) => ({
    label: new Date(`${m.month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "2-digit" }),
    total: size(m.amount), totalText: m.amount,
  }));
  const members = data.byMember.map((m) => ({ label: m.name, paid: size(m.paid), paidText: m.paid, share: size(m.share), shareText: m.share }));
  const axis = { fontSize: 11, fill: "var(--muted-foreground)" };
  return (
    <div className="space-y-4">
      <Card>
        <p className="text-xs text-muted-foreground">Total group spending</p>
        <p className="text-2xl font-semibold tabular-nums">{money(data.total, data.currency)}</p>
        <p className="text-xs text-muted-foreground">{data.expenseCount} {data.expenseCount === 1 ? "expense" : "expenses"}</p>
      </Card>
      <Card>
        <h3 className="mb-3 text-sm font-medium">Spending by category</h3>
        <ul className="space-y-3">
          {data.byCategory.map((c) => (
            <li key={c.category}>
              <div className="mb-1 flex justify-between text-xs"><span>{EXPENSE_CATEGORIES[c.category]}</span><span className="tabular-nums text-muted-foreground">{money(c.amount, data.currency)}</span></div>
              <div className="h-2"><div className="h-full min-w-1 rounded-r bg-[var(--chart-1)]" style={{ width: `${(size(c.amount) / top) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <h3 className="mb-3 text-sm font-medium">Spending by month</h3>
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={months} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => Intl.NumberFormat("en", { notation: "compact" }).format(v)} />
            <Tooltip cursor={{ fill: "var(--muted)" }} content={<Tip data={data} series={[{ key: "total", name: "Spent" }]} />} />
            <Bar dataKey="total" fill="var(--chart-1)" maxBarSize={28} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </Card>
      <Card>
        <h3 className="mb-2 text-sm font-medium">Individual contributions</h3>
        <div className="mb-3 flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-[var(--chart-1)]" />Paid</span>
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-[var(--chart-2)]" />Share of costs</span>
        </div>
        <ResponsiveContainer width="100%" height={members.length * 58 + 30}>
          <BarChart data={members} layout="vertical" barGap={2} margin={{ top: 0, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid horizontal={false} stroke="var(--border)" />
            <XAxis type="number" tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => Intl.NumberFormat("en", { notation: "compact" }).format(v)} />
            <YAxis type="category" dataKey="label" tick={axis} tickLine={false} axisLine={false} width={72} />
            <Tooltip cursor={{ fill: "var(--muted)" }} content={<Tip data={data} series={[{ key: "paid", name: "Paid" }, { key: "share", name: "Share" }]} />} />
            <Bar dataKey="paid" fill="var(--chart-1)" maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
            <Bar dataKey="share" fill="var(--chart-2)" maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer text-muted-foreground">View as table</summary>
          <table className="mt-2 w-full tabular-nums">
            <thead><tr className="text-muted-foreground"><th className="text-left font-medium">Member</th><th className="text-right font-medium">Paid</th><th className="text-right font-medium">Share</th></tr></thead>
            <tbody>{data.byMember.map((m) => <tr key={m.memberId}><td>{m.name}</td><td className="text-right">{money(m.paid, data.currency)}</td><td className="text-right">{money(m.share, data.currency)}</td></tr>)}</tbody>
          </table>
        </details>
      </Card>
    </div>
  );
}
