"use client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Plus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { GROUP_CATEGORIES, type GroupSummaryDto } from "@splitzy/shared";
import { apiPage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { GroupRow } from "@/components/items";
import { EmptyState, ErrorState, ListSkeleton, TabPage } from "@/components/shell";

export default function GroupsPage() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [status, setStatus] = useState("false");
  const q = useInfiniteQuery({
    queryKey: ["groups", search, category, status],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiPage<GroupSummaryDto>(`/groups?${new URLSearchParams({
      archived: status, ...(search.trim() ? { search } : {}), ...(category !== "ALL" ? { category } : {}), ...(pageParam ? { cursor: pageParam } : {}),
    })}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.data) ?? [];
  const filtered = search || category !== "ALL" || status === "true";
  return (
    <TabPage title="Groups" action={<Button asChild size="sm" className="rounded-full"><Link href="/groups/new"><Plus />New group</Link></Button>}>
      <div className="space-y-2">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search groups" aria-label="Search groups" />
        <div className="grid grid-cols-2 gap-2">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-full" aria-label="Category"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All categories</SelectItem>
              {Object.entries(GROUP_CATEGORIES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-full" aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="false">Active</SelectItem>
              <SelectItem value="true">Archived</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} />
        : q.isPending ? <ListSkeleton />
        : items.length === 0 ? <EmptyState icon={Users} title={filtered ? "No matching groups" : "No groups yet"} hint={filtered ? "Try different filters." : "Create a group for your next trip, flat or dinner."} />
        : <div className="space-y-2">{items.map((g) => <GroupRow key={g.id} group={g} />)}</div>}
      {q.hasNextPage && <Button variant="ghost" className="w-full" onClick={() => void q.fetchNextPage()}>Load more</Button>}
    </TabPage>
  );
}
