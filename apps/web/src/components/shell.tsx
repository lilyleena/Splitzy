"use client";
import { motion } from "framer-motion";
import { Activity, ArrowLeft, Home, Scale, UserRound, Users, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { webApp } from "@/lib/telegram";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const TABS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/groups", label: "Groups", icon: Users },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/balances", label: "Balances", icon: Scale },
  { href: "/profile", label: "Profile", icon: UserRound },
];

const safeTop = "pt-[calc(1rem+var(--tg-safe-area-inset-top,0px)+var(--tg-content-safe-area-inset-top,0px))]";

/** A top-level tab screen with bottom navigation. */
export function TabPage({ title, action, children }: { title: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className={cn("mx-auto max-w-lg px-4 pb-28", safeTop)}>
      <header className="flex min-h-11 items-center justify-between gap-3 pb-4">
        <h1 className="min-w-0 truncate text-3xl">{title}</h1>
        {action}
      </header>
      <main className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none">{children}</main>
      <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-3 pb-[calc(0.75rem+var(--tg-safe-area-inset-bottom,env(safe-area-inset-bottom)))]">
        <ul className="pointer-events-auto mx-auto flex max-w-lg gap-1 rounded-2xl border border-ink bg-card p-1.5 shadow-hard">
          {TABS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <li key={href} className="flex-1">
                <Link href={href} aria-current={active ? "page" : undefined}
                  className={cn("relative flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-medium text-muted-foreground transition-colors", active && "font-bold text-[#161412]")}>
                  {active && <motion.span layoutId="tab" className="absolute inset-0 rounded-xl border border-ink bg-primary" />}
                  <Icon className="relative size-5" aria-hidden />
                  <span className="relative">{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

function useInTelegram() {
  const [inside, setInside] = useState(false);
  useEffect(() => setInside(webApp() !== null), []);
  return inside;
}

/** A nested screen: Telegram BackButton inside Telegram, an arrow link outside it. */
export function SubPage({ title, back, action, children }: { title: React.ReactNode; back: string; action?: React.ReactNode; children: React.ReactNode }) {
  const router = useRouter();
  const inside = useInTelegram();
  useEffect(() => {
    const tg = webApp();
    if (!tg?.isVersionAtLeast("6.1")) return;
    const go = () => router.push(back);
    tg.BackButton.show();
    tg.BackButton.onClick(go);
    return () => {
      tg.BackButton.offClick(go);
      tg.BackButton.hide();
    };
  }, [back, router]);
  return (
    <div className={cn("mx-auto max-w-lg px-4 pb-28", safeTop)}>
      <header className="flex min-h-11 items-center gap-2 pb-4">
        {!inside && (
          <Button asChild variant="ghost" size="icon" className="-ml-2">
            <Link href={back} aria-label="Back"><ArrowLeft className="size-5" /></Link>
          </Button>
        )}
        <h1 className="min-w-0 flex-1 truncate text-2xl">{title}</h1>
        {action}
      </header>
      {/* Fade only: a transform here would move the fixed PrimaryAction button. */}
      <main className="space-y-6 animate-in fade-in duration-300 motion-reduce:animate-none">{children}</main>
    </div>
  );
}

/** The screen's primary action: Telegram's MainButton when available, otherwise a fixed button. */
export function PrimaryAction({ text, onClick, disabled, busy }: { text: string; onClick: () => void; disabled?: boolean; busy?: boolean }) {
  const inside = useInTelegram();
  const handler = useRef(onClick);
  useEffect(() => {
    handler.current = onClick;
  });
  useEffect(() => {
    const tg = webApp();
    if (!tg) return;
    const click = () => handler.current();
    tg.MainButton.onClick(click);
    return () => {
      tg.MainButton.offClick(click);
      tg.MainButton.hideProgress();
      tg.MainButton.hide();
    };
  }, []);
  useEffect(() => {
    const tg = webApp();
    if (!tg) return;
    tg.MainButton.setParams({ text, is_active: !disabled && !busy, is_visible: true });
    if (busy) tg.MainButton.showProgress();
    else tg.MainButton.hideProgress();
  }, [text, disabled, busy]);
  if (inside) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-card/95 p-3 backdrop-blur">
      <Button className="mx-auto flex h-12 w-full max-w-lg rounded-xl text-base" onClick={onClick} disabled={disabled || busy}>
        {busy ? "Please wait…" : text}
      </Button>
    </div>
  );
}

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-2xl border bg-card p-4 shadow-xs", className)} {...props} />;
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-16 w-full rounded-2xl" />)}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, hint, action }: { icon: LucideIcon; title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center">
      <span className="rounded-full bg-secondary p-3 text-secondary-foreground"><Icon className="size-6" aria-hidden /></span>
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <EmptyState icon={TriangleAlert} title="Something didn’t load"
      hint={error instanceof Error ? error.message : "Please try again."}
      action={<Button variant="secondary" onClick={retry}>Try again</Button>} />
  );
}

export function Confirm({ open, onOpenChange, title, description, confirmLabel, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; confirmLabel: string; onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep as is</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
