"use client";
import { ImagePlus } from "lucide-react";
import { cn } from "@/lib/utils";
import { chip } from "./items";

/** A radio button drawn as a tile. The native input keeps keyboard and screen reader behaviour. */
export function Choice({ name, checked, onSelect, label, className, children }: {
  name: string; checked: boolean; onSelect: () => void; label?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <label className={cn("flex cursor-pointer items-center justify-center rounded-2xl border bg-card font-semibold text-foreground transition-all focus-within:ring-[3px] focus-within:ring-ring/50",
      checked && "border-ink bg-accent text-accent-foreground shadow-hard", className)}>
      <input type="radio" className="sr-only" name={name} checked={checked} onChange={onSelect} aria-label={label} />
      {children}
    </label>
  );
}

/** An image upload drawn as a dashed box. */
export function ImageDrop({ title, file, onChange }: { title: string; file: File | null; onChange: (file: File | null) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-ink bg-card p-4 focus-within:ring-[3px] focus-within:ring-ring/50">
      <span className={cn(chip("bg-lime"), "size-11")}><ImagePlus className="size-5" aria-hidden /></span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{file?.name ?? "JPG, PNG or WebP"}</span>
      </span>
      <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
    </label>
  );
}
