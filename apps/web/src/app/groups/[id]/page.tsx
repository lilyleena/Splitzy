"use client";
import { use } from "react";
import { GroupDetails } from "@/components/group-details";

export default function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  return <GroupDetails id={use(params).id} />;
}
