"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { CURRENCIES, type NotificationPrefsDto, type UserDto } from "@splitzy/shared";
import { api, mockIdentity, setMockIdentity } from "@/lib/api";
import { requestWriteAccess, webApp } from "@/lib/telegram";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Avatar } from "@/components/items";
import { useMe } from "@/components/providers";
import { Card, ErrorState, ListSkeleton, TabPage } from "@/components/shell";

const PREFS: Record<keyof NotificationPrefsDto, string> = {
  INVITATIONS: "Someone accepts my invite",
  EXPENSE_CREATED: "New expenses",
  EXPENSE_CHANGED: "Edited or deleted expenses",
  SETTLEMENT_REQUESTED: "Repayment requests",
  SETTLEMENT_RESOLVED: "Repayment confirmations",
  MEMBERSHIP: "Group membership changes",
};

export default function ProfilePage() {
  const me = useMe();
  const client = useQueryClient();
  const [displayName, setDisplayName] = useState(me.displayName ?? "");
  const update = useMutation({
    mutationFn: (body: object) => api<UserDto>("/users/me", "PATCH", body),
    onSuccess: (user) => {
      client.setQueryData(["me"], user);
      void client.invalidateQueries();
      toast.success("Saved");
    },
    onError: (e) => toast.error(e.message),
  });
  const prefs = useQuery({ queryKey: ["prefs"], queryFn: () => api<NotificationPrefsDto>("/notifications/preferences") });
  const setPref = useMutation({
    mutationFn: (body: Partial<NotificationPrefsDto>) => api<NotificationPrefsDto>("/notifications/preferences", "PATCH", body),
    onSuccess: (data, body) => {
      client.setQueryData(["prefs"], data);
      if (Object.values(body).includes(true)) requestWriteAccess();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <TabPage title="Profile">
      <Card className="flex items-center gap-4">
        <Avatar name={me.name} src={me.photoUrl} className="size-14 text-lg" />
        <div className="min-w-0">
          <p className="truncate font-semibold">{me.name}</p>
          <p className="truncate text-sm text-muted-foreground">{me.username ? `@${me.username}` : [me.firstName, me.lastName].filter(Boolean).join(" ")}</p>
        </div>
      </Card>
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Account</h2>
        <Card className="space-y-5">
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); update.mutate({ displayName: displayName.trim() || null }); }}>
            <Label htmlFor="display-name">Display name</Label>
            <div className="flex gap-2">
              <Input id="display-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={me.firstName} maxLength={64} />
              <Button type="submit" disabled={update.isPending}>Save</Button>
            </div>
            <p className="text-xs text-muted-foreground">Leave empty to use your Telegram name.</p>
          </form>
          <div className="space-y-2">
            <Label htmlFor="currency">Preferred currency</Label>
            <Select value={me.preferredCurrency} onValueChange={(v) => update.mutate({ preferredCurrency: v })}>
              <SelectTrigger id="currency" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(CURRENCIES).map(([k, v]) => <SelectItem key={k} value={k}>{k} · {v.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="theme">Theme</Label>
            <Select value={me.theme} onValueChange={(v) => update.mutate({ theme: v })}>
              <SelectTrigger id="theme" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="SYSTEM">Match Telegram</SelectItem>
                <SelectItem value="LIGHT">Light</SelectItem>
                <SelectItem value="DARK">Dark</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </Card>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Telegram notifications</h2>
        {prefs.isError ? <ErrorState error={prefs.error} retry={() => void prefs.refetch()} /> : !prefs.data ? <ListSkeleton /> : (
          <Card className="divide-y p-0">
            {(Object.keys(PREFS) as (keyof NotificationPrefsDto)[]).map((k) => (
              <div key={k} className="flex items-center justify-between gap-3 p-3">
                <Label htmlFor={k} className="font-normal">{PREFS[k]}</Label>
                <Switch id={k} checked={prefs.data[k]} disabled={setPref.isPending} onCheckedChange={(on) => setPref.mutate({ [k]: on })} />
              </div>
            ))}
          </Card>
        )}
      </section>
      {!webApp() && mockIdentity() && (
        <Button variant="ghost" className="w-full text-muted-foreground" onClick={() => { setMockIdentity(null); window.location.assign("/"); }}>Sign out of test user</Button>
      )}
    </TabPage>
  );
}
