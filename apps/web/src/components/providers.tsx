"use client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { io } from "socket.io-client";
import { Toaster } from "sonner";
import type { UserDto } from "@splitzy/shared";
import { api, getToken, setMockIdentity, signIn } from "@/lib/api";
import { startParam, webApp } from "@/lib/telegram";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const UserContext = createContext<UserDto | null>(null);
export function useMe() {
  const user = useContext(UserContext);
  if (!user) throw new Error("useMe outside of an authenticated tree");
  return user;
}

function useTheme(theme: UserDto["theme"]) {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const tg = webApp();
    const apply = () => {
      const system = tg ? tg.colorScheme === "dark" : media.matches;
      document.documentElement.classList.toggle("dark", theme === "DARK" || (theme === "SYSTEM" && system));
    };
    apply();
    media.addEventListener("change", apply);
    tg?.onEvent("themeChanged", apply);
    return () => {
      media.removeEventListener("change", apply);
      tg?.offEvent("themeChanged", apply);
    };
  }, [theme]);
}

function Realtime() {
  const client = useQueryClient();
  useEffect(() => {
    const socket = io({
      path: "/api/socket.io",
      addTrailingSlash: false,
      auth: (cb) => cb({ token: getToken() }),
    });
    socket.on("group:changed", () => void client.invalidateQueries());
    socket.on("connect_error", (err) => {
      // An expired token: sign in again, then retry with the new one.
      if (err.message === "unauthorized") void signIn().then((u) => u && socket.connect()).catch(() => {});
    });
    return () => void socket.close();
  }, [client]);
  return null;
}

function DevLogin({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [id, setId] = useState("1001");
  const [error, setError] = useState("");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-primary">Splitzy</h1>
        <p className="mt-1 text-muted-foreground">Split expenses, not friendships.</p>
      </div>
      <p className="rounded-xl bg-secondary p-3 text-sm text-secondary-foreground">
        Open Splitzy from Telegram to sign in. For local development you can continue as a test user.
      </p>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          setMockIdentity({ telegramId: Number(id), firstName: name });
          try {
            await signIn();
            onDone();
          } catch (err) {
            setMockIdentity(null);
            setError(err instanceof Error ? err.message : "Sign in failed");
          }
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="dev-name">Name</Label>
          <Input id="dev-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Sokha" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="dev-id">Test Telegram ID</Label>
          <Input id="dev-id" value={id} onChange={(e) => setId(e.target.value)} required inputMode="numeric" pattern="[0-9]+" />
        </div>
        {error && <p role="alert" className="text-sm text-negative">{error}</p>}
        <Button type="submit" className="w-full">Continue as test user</Button>
      </form>
    </main>
  );
}

function Session({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<"loading" | "anonymous" | "ready" | "error">("loading");
  const load = () => {
    setState("loading");
    signIn()
      .then((u) => setState(u ? "ready" : "anonymous"))
      .catch(() => setState("error"));
  };
  useEffect(() => {
    const tg = webApp();
    tg?.ready();
    tg?.expand();
    load();
  }, []);

  const me = useQuery({ queryKey: ["me"], queryFn: () => api<UserDto>("/users/me"), enabled: state === "ready" });
  useTheme(me.data?.theme ?? "SYSTEM");

  const [deepLinked, setDeepLinked] = useState(false);
  useEffect(() => {
    if (state !== "ready" || deepLinked) return;
    setDeepLinked(true);
    const match = startParam()?.match(/^inv_([A-Za-z0-9_-]{32})$/);
    if (match && pathname !== "/join") router.replace(`/join?token=${match[1]}`);
  }, [state, deepLinked, pathname, router]);

  if (state === "anonymous") return <DevLogin onDone={load} />;
  if (state === "error" || me.isError)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-lg font-semibold">We couldn’t sign you in</h1>
        <p className="text-sm text-muted-foreground">Check your connection, or close Splitzy and open it again from Telegram.</p>
        <Button onClick={() => (state === "error" ? load() : void me.refetch())}>Try again</Button>
      </main>
    );
  if (state !== "ready" || !me.data)
    return (
      <main className="flex min-h-dvh items-center justify-center" aria-busy="true">
        <p className="animate-pulse text-2xl font-semibold text-primary">Splitzy</p>
      </main>
    );
  return (
    <UserContext.Provider value={me.data}>
      <Realtime />
      {children}
    </UserContext.Provider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000 } } }));
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <Session>{children}</Session>
        <Toaster position="top-center" richColors />
      </MotionConfig>
    </QueryClientProvider>
  );
}
