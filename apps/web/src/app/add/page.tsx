"use client";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Users } from "lucide-react";
import Link from "next/link";
import type { GroupSummaryDto } from "@splitzy/shared";
import { apiPage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { GROUP_ICONS } from "@/components/items";
import { Card, EmptyState, ErrorState, ListSkeleton, SubPage } from "@/components/shell";

export default function QuickAddPage() {
  const q = useQuery({ queryKey: ["groups", "picker"], queryFn: () => apiPage<GroupSummaryDto>("/groups?limit=100") });
  return (
    <SubPage title="Which group?" back="/">
      {q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} />
        : !q.data ? <ListSkeleton />
        : q.data.data.length === 0 ? <EmptyState icon={Users} title="Create a group first" hint="Expenses belong to a group." action={<Button asChild><Link href="/groups/new">Create group</Link></Button>} />
        : (
          <div className="space-y-2">
            {q.data.data.map((g) => {
              const Icon = GROUP_ICONS[g.category];
              return (
                <Link key={g.id} href={`/groups/${g.id}/expenses/new`} className="block">
                  <Card className="flex items-center gap-3 p-3">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground"><Icon className="size-5" aria-hidden /></span>
                    <span className="min-w-0 flex-1 truncate font-medium">{g.name}</span>
                    <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
                  </Card>
                </Link>
              );
            })}
          </div>
        )}
    </SubPage>
  );
}
