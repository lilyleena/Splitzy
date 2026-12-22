"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, BarChart3, LogOut, Pencil, Plus, Receipt, Share2, UserMinus, CheckCircle2, Link2Off } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { AnalyticsDto, ExpenseDto, GroupBalancesDto, GroupDto, MemberDto, SettlementDto, TransferDto } from "@splitzy/shared";
import { api, apiPage } from "@/lib/api";
import { money, tone } from "@/lib/format";
import { requestWriteAccess, shareLink } from "@/lib/telegram";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, ExpenseRow, PrivateImage, SettlementRow } from "./items";
import { Card, Confirm, EmptyState, ErrorState, ListSkeleton, SubPage } from "./shell";

const Analytics = dynamic(() => import("./analytics"), { ssr: false, loading: () => <Skeleton className="h-64 w-full rounded-2xl" /> });

const TABS = ["Expenses", "Balances", "Members", "Analytics"] as const;

export function GroupDetails({ id }: { id: string }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Expenses");
  const group = useQuery({ queryKey: ["group", id], queryFn: () => api<GroupDto>(`/groups/${id}`) });
  if (group.isError) return <SubPage title="Group" back="/groups"><ErrorState error={group.error} retry={() => void group.refetch()} /></SubPage>;
  if (!group.data) return <SubPage title="Group" back="/groups"><ListSkeleton rows={4} /></SubPage>;
  const g = group.data;
  const canManage = g.myRole !== "MEMBER" && !g.archived;
  return (
    <SubPage title={g.name} back="/groups"
      action={canManage && (
        <Button asChild variant="ghost" size="icon"><Link href={`/groups/${id}/edit`} aria-label="Edit group"><Pencil className="size-5" /></Link></Button>
      )}>
      {g.hasCover && <PrivateImage path={`/groups/${id}/cover`} version={g.updatedAt} alt="" className="h-32 w-full rounded-2xl" />}
      <Card className="flex justify-between">
        <div>
          <p className="text-xs text-muted-foreground">Total spent</p>
          <p className="text-xl font-semibold tabular-nums">{money(g.totalSpent, g.baseCurrency)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">Your balance</p>
          <p className={cn("text-xl font-semibold tabular-nums", tone(g.myNet))} data-testid="my-net">{money(g.myNet, g.baseCurrency, { sign: true })}</p>
        </div>
      </Card>
      {g.description && <p className="text-sm text-muted-foreground">{g.description}</p>}
      {g.archived && <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">This group is archived and read-only.</p>}
      <div role="tablist" className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={cn("rounded-lg py-1.5 text-xs font-medium text-muted-foreground transition-colors", tab === t && "bg-card text-foreground shadow-xs")}>
            {t}
          </button>
        ))}
      </div>
      <div key={tab} className="animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none">
        {tab === "Expenses" && <Expenses group={g} />}
        {tab === "Balances" && <Balances group={g} />}
        {tab === "Members" && <Members group={g} />}
        {tab === "Analytics" && <AnalyticsTab group={g} />}
      </div>
    </SubPage>
  );
}

function Expenses({ group }: { group: GroupDto }) {
  const [search, setSearch] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["expenses", group.id, search],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiPage<ExpenseDto>(`/groups/${group.id}/expenses?${new URLSearchParams({ ...(search.trim() ? { search } : {}), ...(pageParam ? { cursor: pageParam } : {}) })}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <div className="space-y-3">
      {!group.archived && (
        <Button asChild className="h-11 w-full rounded-xl"><Link href={`/groups/${group.id}/expenses/new`}><Plus />Add expense</Link></Button>
      )}
      {group.hasExpenses && <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search expenses" aria-label="Search expenses" />}
      {q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} />
        : q.isPending ? <ListSkeleton />
        : items.length === 0 ? <EmptyState icon={Receipt} title={search ? "No matching expenses" : "No expenses yet"} hint={search ? "Try a different search." : "Add the first thing someone paid for."} />
        : items.map((e) => <ExpenseRow key={e.id} expense={e} />)}
      {q.hasNextPage && <Button variant="ghost" className="w-full" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>Load more</Button>}
    </div>
  );
}

function Balances({ group }: { group: GroupDto }) {
  const [transfer, setTransfer] = useState<TransferDto | null>(null);
  const balances = useQuery({ queryKey: ["balances", group.id], queryFn: () => api<GroupBalancesDto>(`/groups/${group.id}/balances`) });
  const history = useInfiniteQuery({
    queryKey: ["settlements", group.id],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiPage<SettlementDto>(`/groups/${group.id}/settlements${pageParam ? `?cursor=${pageParam}` : ""}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  if (balances.isError) return <ErrorState error={balances.error} retry={() => void balances.refetch()} />;
  if (!balances.data) return <ListSkeleton />;
  const b = balances.data;
  const name = (id: string) => b.members.find((m) => m.memberId === id)!.name;
  const records = history.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Suggested repayments</h2>
        {b.plan.length === 0 ? <EmptyState icon={CheckCircle2} title="All settled up" hint="Nobody owes anything in this group." /> : (
          <div className="space-y-2">
            {b.plan.map((t) => {
              const mine = t.fromMemberId === group.myMemberId || t.toMemberId === group.myMemberId;
              return (
                <Card key={`${t.fromMemberId}-${t.toMemberId}`} className="flex items-center gap-3 p-3" data-testid="suggestion">
                  <p className="min-w-0 flex-1 text-sm"><b className="font-medium">{name(t.fromMemberId)}</b> pays <b className="font-medium">{name(t.toMemberId)}</b></p>
                  <span className="text-sm font-semibold tabular-nums">{money(t.amount, b.currency)}</span>
                  {mine && !group.archived && <Button size="sm" variant="secondary" onClick={() => setTransfer(t)}>Record</Button>}
                </Card>
              );
            })}
          </div>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Member balances</h2>
        <Card className="divide-y p-0">
          {b.members.filter((m) => m.active || m.paid !== "0" || m.share !== "0").map((m) => (
            <div key={m.memberId} className="flex items-center gap-3 p-3">
              <Avatar name={m.name} src={m.photoUrl} className="size-9" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.name}{!m.active && <span className="font-normal text-muted-foreground"> (left)</span>}</p>
                <p className="text-xs text-muted-foreground tabular-nums">Paid {money(m.paid, b.currency)} · Share {money(m.share, b.currency)}</p>
              </div>
              <span className={cn("text-sm font-semibold tabular-nums", tone(m.net))}>{money(m.net, b.currency, { sign: true })}</span>
            </div>
          ))}
        </Card>
      </section>
      {records.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">Repayment history</h2>
          {records.map((s) => <SettlementRow key={s.id} settlement={s} />)}
          {history.hasNextPage && <Button variant="ghost" className="w-full" onClick={() => void history.fetchNextPage()}>Load more</Button>}
        </section>
      )}
      {transfer && <RecordDialog group={group} transfer={transfer} name={name} close={() => setTransfer(null)} />}
    </div>
  );
}

function RecordDialog({ group, transfer, name, close }: { group: GroupDto; transfer: TransferDto; name: (id: string) => string; close: () => void }) {
  const client = useQueryClient();
  const [amount, setAmount] = useState(transfer.amount);
  const [note, setNote] = useState("");
  const paying = transfer.fromMemberId === group.myMemberId;
  const save = useMutation({
    mutationFn: (markPaid: boolean) => api(`/groups/${group.id}/settlements`, "POST", {
      fromMemberId: transfer.fromMemberId, toMemberId: transfer.toMemberId, amount: amount.trim().replace(",", "."), note, markPaid,
    }),
    onSuccess: () => {
      toast.success("Repayment recorded");
      requestWriteAccess();
      void client.invalidateQueries();
      close();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{paying ? `Pay ${name(transfer.toMemberId)}` : `Repayment from ${name(transfer.fromMemberId)}`}</DialogTitle>
          <DialogDescription>
            Splitzy doesn’t move money. {paying ? "Pay however you like, then record it here. It counts once they confirm." : "This creates a pending record. It counts once you confirm you received it."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="settle-amount">Amount ({group.baseCurrency})</Label>
            <Input id="settle-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="settle-note">Note (optional)</Label>
            <Input id="settle-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="ABA transfer" />
          </div>
        </div>
        <DialogFooter>
          {paying ? (
            <>
              <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(false)}>I’ll pay later</Button>
              <Button disabled={save.isPending} onClick={() => save.mutate(true)}>I’ve paid this</Button>
            </>
          ) : (
            <Button disabled={save.isPending} onClick={() => save.mutate(false)}>Create record</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Members({ group }: { group: GroupDto }) {
  const router = useRouter();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState<{ title: string; description: string; label: string; run: () => Promise<unknown>; after?: () => void } | null>(null);
  const act = useMutation({
    mutationFn: (x: { run: () => Promise<unknown>; after?: () => void }) => x.run(),
    onSuccess: (_d, x) => {
      x.after?.();
      void client.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  const [link, setLink] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: () => api<{ url: string }>(`/groups/${group.id}/invitations`, "POST", {}),
    onSuccess: ({ url }) => {
      setLink(url);
      requestWriteAccess();
    },
    onError: (e) => toast.error(e.message),
  });
  const roleButton = (m: MemberDto, role: MemberDto["role"], label: string) => (
    <Button size="sm" variant="ghost" onClick={() => {
      const run = () => api(`/groups/${group.id}/members/${m.id}`, "PATCH", { role });
      if (role === "OWNER") setConfirm({ title: `Make ${m.name} the owner?`, description: "You will become an admin. Only the new owner can give ownership back.", label: "Transfer ownership", run });
      else act.mutate({ run });
    }}>{label}</Button>
  );
  const manage = !group.archived && group.myRole !== "MEMBER";
  return (
    <div className="space-y-4">
      {manage && (
        <div className="space-y-2">
          <Button className="h-11 w-full rounded-xl" onClick={() => invite.mutate()} disabled={invite.isPending}><Share2 />Invite friends</Button>
          {link && (
            <Card className="space-y-3">
              <p className="break-all text-xs text-muted-foreground" data-testid="invite-link">{link}</p>
              <p className="text-xs text-muted-foreground">Anyone with this link can join for the next 7 days.</p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => shareLink(link, `Join “${group.name}” on Splitzy`)}>Share on Telegram</Button>
                <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success("Link copied"), () => toast.error("Couldn’t copy the link"))}>Copy</Button>
              </div>
            </Card>
          )}
          <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={() => setConfirm({
            title: "Revoke all invite links?", description: "Links you’ve already shared will stop working. Current members are not affected.", label: "Revoke links",
            run: () => api(`/groups/${group.id}/invitations`, "DELETE"), after: () => { setLink(null); toast.success("Invite links revoked"); },
          })}><Link2Off />Revoke invite links</Button>
        </div>
      )}
      <Card className="divide-y p-0">
        {group.members.filter((m) => m.active).map((m) => (
          <div key={m.id} className="space-y-1 p-3" data-testid="member">
            <div className="flex items-center gap-3">
              <Avatar name={m.name} src={m.photoUrl} className="size-9" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.name}{m.id === group.myMemberId && " (you)"}</p>
                {m.username && <p className="truncate text-xs text-muted-foreground">@{m.username}</p>}
              </div>
              <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium capitalize text-secondary-foreground">{m.role.toLowerCase()}</span>
            </div>
            {manage && m.id !== group.myMemberId && (group.myRole === "OWNER" || m.role === "MEMBER") && (
              <div className="flex flex-wrap justify-end">
                {group.myRole === "OWNER" && (m.role === "MEMBER" ? roleButton(m, "ADMIN", "Make admin") : roleButton(m, "MEMBER", "Remove admin"))}
                {group.myRole === "OWNER" && roleButton(m, "OWNER", "Make owner")}
                <Button size="sm" variant="ghost" className="text-negative" onClick={() => setConfirm({
                  title: `Remove ${m.name}?`, description: "They’ll lose access to this group. They must be settled up first. Existing invite links will be revoked.", label: "Remove",
                  run: () => api(`/groups/${group.id}/members/${m.id}`, "DELETE"), after: () => setLink(null),
                })}><UserMinus />Remove</Button>
              </div>
            )}
          </div>
        ))}
      </Card>
      {group.myRole === "OWNER" && (
        <Button variant="secondary" className="w-full" onClick={() => group.archived
          ? act.mutate({ run: () => api(`/groups/${group.id}/unarchive`, "POST", {}) })
          : setConfirm({ title: "Archive this group?", description: "It becomes read-only for everyone. You can unarchive it later.", label: "Archive", run: () => api(`/groups/${group.id}/archive`, "POST", {}) })}>
          {group.archived ? <><ArchiveRestore />Unarchive group</> : <><Archive />Archive group</>}
        </Button>
      )}
      {!group.archived && (
        <Button variant="ghost" className="w-full text-negative" onClick={() => setConfirm({
          title: `Leave ${group.name}?`, description: "You must be settled up first. You can rejoin later with a new invite link.", label: "Leave group",
          run: () => api(`/groups/${group.id}/leave`, "POST", {}), after: () => router.replace("/groups"),
        })}><LogOut />Leave group</Button>
      )}
      <Confirm open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.title ?? ""} description={confirm?.description ?? ""} confirmLabel={confirm?.label ?? ""}
        onConfirm={() => confirm && act.mutate(confirm)} />
    </div>
  );
}

function AnalyticsTab({ group }: { group: GroupDto }) {
  const q = useQuery({ queryKey: ["analytics", group.id], queryFn: () => api<AnalyticsDto>(`/analytics/groups/${group.id}`) });
  if (q.isError) return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <ListSkeleton />;
  if (q.data.expenseCount === 0) return <EmptyState icon={BarChart3} title="Nothing to chart yet" hint="Analytics appear after the first expense." />;
  return <Analytics data={q.data} />;
}

