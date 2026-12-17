"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { CURRENCIES, GROUP_CATEGORIES, createGroupBody, type CurrencyCode, type GroupCategory, type GroupDto } from "@splitzy/shared";
import { api, uploadImage } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "./providers";
import { PrimaryAction, SubPage } from "./shell";

export function GroupForm({ group }: { group?: GroupDto }) {
  const me = useMe();
  const router = useRouter();
  const client = useQueryClient();
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [category, setCategory] = useState<GroupCategory>(group?.category ?? "FRIENDS");
  const [currency, setCurrency] = useState<CurrencyCode>(group?.baseCurrency ?? me.preferredCurrency);
  const [cover, setCover] = useState<File | null>(null);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const body = { name, description, category, baseCurrency: currency };
      const saved = group ? await api<GroupDto>(`/groups/${group.id}`, "PATCH", body) : await api<GroupDto>("/groups", "POST", body);
      if (cover) await uploadImage(`/groups/${saved.id}/cover`, cover).catch((e: Error) => toast.error(`Group saved, but the cover wasn’t uploaded: ${e.message}`));
      return saved;
    },
    onSuccess: (saved) => {
      toast.success(group ? "Group updated" : "Group created");
      void client.invalidateQueries();
      router.replace(`/groups/${saved.id}`);
    },
    onError: (e) => setError(e.message),
  });

  function submit() {
    setError("");
    const parsed = createGroupBody.safeParse({ name, description, category, baseCurrency: currency });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    save.mutate();
  }

  return (
    <SubPage title={group ? "Edit group" : "New group"} back={group ? `/groups/${group.id}` : "/groups"}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="space-y-2">
          <Label htmlFor="name">Group name</Label>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Siem Reap weekend" maxLength={80} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="description">Description (optional)</Label>
          <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="category">Category</Label>
            <Select value={category} onValueChange={(v) => setCategory(v as GroupCategory)}>
              <SelectTrigger id="category" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(GROUP_CATEGORIES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="currency">Group currency</Label>
            <Select value={currency} onValueChange={(v) => setCurrency(v as CurrencyCode)} disabled={group?.hasExpenses}>
              <SelectTrigger id="currency" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(CURRENCIES).map(([k, v]) => <SelectItem key={k} value={k}>{k} · {v.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        {group?.hasExpenses && <p className="text-xs text-muted-foreground">The currency is locked because this group already has expenses.</p>}
        <div className="space-y-2">
          <Label htmlFor="cover">{group?.hasCover ? "Replace cover image (optional)" : "Cover image (optional)"}</Label>
          <Input id="cover" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
        </div>
        <button type="submit" hidden />
      </form>
      {error && <p role="alert" className="rounded-xl bg-negative/10 p-3 text-sm text-negative">{error}</p>}
      <PrimaryAction text={group ? "Save changes" : "Create group"} onClick={submit} busy={save.isPending} />
    </SubPage>
  );
}
