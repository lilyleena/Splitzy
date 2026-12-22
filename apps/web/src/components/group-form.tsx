"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CURRENCIES, GROUP_CATEGORIES, createGroupBody, type CurrencyCode, type GroupCategory, type GroupDto } from "@splitzy/shared";
import { api, uploadImage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Choice, ImageDrop } from "./choice";
import { GROUP_COLORS, GROUP_ICONS, PrivateImage, chip } from "./items";
import { useMe } from "./providers";
import { Card, PrimaryAction, SubPage } from "./shell";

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
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!cover) return setPreview(null);
    const url = URL.createObjectURL(cover);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [cover]);
  const Icon = GROUP_ICONS[category];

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
        {/* Live preview. Dark text on the bright colours in both themes; the muted one follows the theme. */}
        <div aria-hidden className={cn("flex items-center gap-4 rounded-3xl border border-ink p-5 shadow-hard transition-colors", GROUP_COLORS[category], GROUP_COLORS[category] !== "bg-muted" && "text-[#161412]")}>
          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-ink bg-card text-foreground">
            {preview
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={preview} alt="" className="size-full object-cover" />
              : group?.hasCover ? <PrivateImage path={`/groups/${group.id}/cover`} version={group.updatedAt} alt="" className="size-full" />
              : <Icon className="size-7" />}
          </span>
          <div className="min-w-0">
            <p className="truncate font-display text-2xl">{name.trim() || "Your group"}</p>
            <p className="text-sm font-medium">{GROUP_CATEGORIES[category]} · {currency}</p>
          </div>
        </div>

        <Card className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Group name</Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Siem Reap weekend" maxLength={80} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="description">Description (optional)</Label>
            <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder="What is this group for?" />
          </div>
        </Card>

        <fieldset>
          <legend className="mb-2 text-sm font-medium">Category</legend>
          <div className="grid grid-cols-3 gap-2.5">
            {(Object.keys(GROUP_CATEGORIES) as GroupCategory[]).map((k) => {
              const CategoryIcon = GROUP_ICONS[k];
              return (
                <Choice key={k} name="category" checked={category === k} onSelect={() => setCategory(k)} className="flex-col gap-1.5 px-1 py-3 text-xs">
                  <span className={cn(chip(GROUP_COLORS[k]), "size-9")}><CategoryIcon className="size-5" aria-hidden /></span>
                  {GROUP_CATEGORIES[k]}
                </Choice>
              );
            })}
          </div>
        </fieldset>

        <fieldset disabled={group?.hasExpenses} className="disabled:opacity-50">
          <legend className="mb-2 text-sm font-medium">Group currency</legend>
          <div className="grid grid-cols-4 gap-2">
            {(Object.keys(CURRENCIES) as CurrencyCode[]).map((k) => (
              <Choice key={k} name="currency" checked={currency === k} onSelect={() => setCurrency(k)} label={`${k} · ${CURRENCIES[k].name}`} className="py-2.5 text-sm">
                {k}
              </Choice>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {group?.hasExpenses ? "The currency is locked because this group already has expenses." : CURRENCIES[currency].name}
          </p>
        </fieldset>

        <ImageDrop title={group?.hasCover ? "Replace cover image (optional)" : "Cover image (optional)"} file={cover} onChange={setCover} />
        <button type="submit" hidden />
      </form>
      {error && <p role="alert" className="rounded-xl bg-negative/10 p-3 text-sm text-negative">{error}</p>}
      <PrimaryAction text={group ? "Save changes" : "Create group"} onClick={submit} busy={save.isPending} />
    </SubPage>
  );
}
