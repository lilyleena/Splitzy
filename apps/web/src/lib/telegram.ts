/** The only module that touches window.Telegram. Every call is feature-checked. */
type Button = {
  show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void;
};
type MainButton = Button & {
  setParams(p: { text?: string; is_active?: boolean; is_visible?: boolean }): void;
  showProgress(leaveActive?: boolean): void; hideProgress(): void;
};
type WebApp = {
  initData: string;
  initDataUnsafe: { start_param?: string };
  colorScheme: "light" | "dark";
  ready(): void;
  expand(): void;
  isVersionAtLeast(v: string): boolean;
  onEvent(e: string, fn: () => void): void;
  offEvent(e: string, fn: () => void): void;
  openTelegramLink(url: string): void;
  requestWriteAccess?(cb?: (ok: boolean) => void): void;
  HapticFeedback?: { notificationOccurred(t: "success" | "error"): void };
  MainButton: MainButton;
  BackButton: Button;
};

export function webApp(): WebApp | null {
  if (typeof window === "undefined") return null;
  const app = (window as { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
  // The script defines WebApp in any browser; initData is only present inside Telegram.
  return app?.initData ? app : null;
}

export function startParam(): string | null {
  return webApp()?.initDataUnsafe.start_param ?? new URLSearchParams(window.location.search).get("startapp");
}

export function haptic(type: "success" | "error") {
  const app = webApp();
  if (app?.isVersionAtLeast("6.1")) app.HapticFeedback?.notificationOccurred(type);
}

export function shareLink(url: string, text: string) {
  const share = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  const app = webApp();
  if (app) app.openTelegramLink(share);
  else window.open(share, "_blank", "noopener");
}

export function requestWriteAccess() {
  const app = webApp();
  if (app?.isVersionAtLeast("6.9")) app.requestWriteAccess?.();
}
