"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LinkIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { toast } from "sonner";
import type { GroupCategory, GroupDto } from "@splitzy/shared";
import { api } from "@/lib/api";
import { requestWriteAccess } from "@/lib/telegram";
import { Button } from "@/components/ui/button";
import { GROUP_ICONS } from "@/components/items";
import { Card, EmptyState, ListSkeleton, PrimaryAction, SubPage } from "@/components/shell";

type Preview = { groupId: string; name: string; category: GroupCategory; memberCount: number; invitedBy: string; alreadyMember: boolean };

function Join() {
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ["invite", token], queryFn: () => api<Preview>("/invitations/preview", "POST", { token }), retry: false });
  const join = useMutation({
    mutationFn: () => api<GroupDto>("/invitations/accept", "POST", { token }),
    onSuccess: (group) => {
      requestWriteAccess();
      toast.success(`You joined ${group.name}`);
      void client.invalidateQueries();
      router.replace(`/groups/${group.id}`);
    },
    onError: (e) => toast.error(e.message),
  });
  if (q.isError)
    return <EmptyState icon={LinkIcon} title="This invite doesn’t work" hint="It may have expired or been revoked. Ask your friend for a new link." action={<Button asChild variant="secondary"><Link href="/">Go to Home</Link></Button>} />;
  if (!q.data) return <ListSkeleton rows={2} />;
  const p = q.data;
  const Icon = GROUP_ICONS[p.category];
  return (
    <>
      <Card className="flex flex-col items-center gap-3 py-10 text-center">
        <span className="rounded-2xl bg-secondary p-4 text-secondary-foreground"><Icon className="size-10" aria-hidden /></span>
        <h2 className="text-xl font-semibold">{p.name}</h2>
        <p className="text-sm text-muted-foreground">{p.invitedBy} invited you · {p.memberCount} {p.memberCount === 1 ? "member" : "members"}</p>
      </Card>
      <PrimaryAction text={p.alreadyMember ? "Open group" : "Join group"} busy={join.isPending}
        onClick={() => (p.alreadyMember ? router.replace(`/groups/${p.groupId}`) : join.mutate())} />
    </>
  );
}

export default function JoinPage() {
  return (
    <SubPage title="Group invite" back="/">
      <Suspense fallback={<ListSkeleton rows={2} />}><Join /></Suspense>
    </SubPage>
  );
}
