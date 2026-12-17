"use client";
import { useQuery } from "@tanstack/react-query";
import { use } from "react";
import type { GroupDto } from "@splitzy/shared";
import { api } from "@/lib/api";
import { ExpenseForm } from "@/components/expense-form";
import { ErrorState, ListSkeleton, SubPage } from "@/components/shell";

export default function NewExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ["group", id], queryFn: () => api<GroupDto>(`/groups/${id}`) });
  if (q.data) return <ExpenseForm group={q.data} />;
  return <SubPage title="Add expense" back={`/groups/${id}`}>{q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : <ListSkeleton />}</SubPage>;
}
