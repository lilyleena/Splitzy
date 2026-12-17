"use client";
import { useQuery } from "@tanstack/react-query";
import { use } from "react";
import type { ExpenseDto, GroupDto } from "@splitzy/shared";
import { api } from "@/lib/api";
import { ExpenseForm } from "@/components/expense-form";
import { ErrorState, ListSkeleton, SubPage } from "@/components/shell";

export default function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // Fetched once for the form: a background refetch must not reset what the user is typing.
  const expense = useQuery({ queryKey: ["expense-edit", id], queryFn: () => api<ExpenseDto>(`/expenses/${id}`), gcTime: 0, staleTime: Infinity });
  const groupId = expense.data?.groupId;
  const group = useQuery({ queryKey: ["group", groupId], queryFn: () => api<GroupDto>(`/groups/${groupId}`), enabled: !!groupId });
  if (expense.data && group.data) return <ExpenseForm group={group.data} expense={expense.data} />;
  const error = expense.error ?? group.error;
  return <SubPage title="Edit expense" back={`/expenses/${id}`}>{error ? <ErrorState error={error} retry={() => void expense.refetch()} /> : <ListSkeleton />}</SubPage>;
}
