import { createHmac } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";

// Must match BOT_TOKEN in playwright.config.ts. The API verifies these signatures for real.
const BOT_TOKEN = "123456:E2E_FAKE_TOKEN";
const run = Date.now() % 1_000_000_000;

function initData(id: number, name: string, startParam?: string) {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id, first_name: name }),
    ...(startParam ? { start_param: startParam } : {}),
  };
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  return new URLSearchParams({ ...fields, hash: createHmac("sha256", secret).update(check).digest("hex") }).toString();
}

/** Open a phone-sized page that looks like Telegram to the app. */
async function telegram(browser: Browser, id: number, name: string, startParam?: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: "http://localhost:3100" });
  const page = await context.newPage();
  await page.route("https://telegram.org/**", (r) => r.abort());
  await page.addInitScript(({ data, startParam }) => {
    const button = () => {
      const handlers = new Set<() => void>();
      return {
        visible: false, text: "", handlers,
        show() { this.visible = true; }, hide() { this.visible = false; },
        onClick(f: () => void) { handlers.add(f); }, offClick(f: () => void) { handlers.delete(f); },
        setParams(p: { text?: string; is_visible?: boolean }) { this.text = p.text ?? this.text; this.visible = p.is_visible ?? this.visible; },
        showProgress() {}, hideProgress() {},
      };
    };
    (window as any).Telegram = { WebApp: {
      initData: data, initDataUnsafe: { start_param: startParam }, colorScheme: "light",
      ready() {}, expand() {}, isVersionAtLeast: () => true, onEvent() {}, offEvent() {},
      openTelegramLink() {}, requestWriteAccess() {}, HapticFeedback: { notificationOccurred() {} },
      MainButton: button(), BackButton: button(),
    } };
  }, { data: initData(id, name, startParam), startParam });
  return page;
}

async function mainButton(page: Page, text: string) {
  await page.waitForFunction((t) => {
    const b = (window as any).Telegram.WebApp.MainButton;
    return b.visible && b.text === t && b.handlers.size > 0;
  }, text);
  await page.evaluate(() => (window as any).Telegram.WebApp.MainButton.handlers.forEach((f: () => void) => f()));
}

test("two friends split a dinner and settle up", async ({ browser }) => {
  const alice = await telegram(browser, run * 10 + 1, "Alice");
  let groupUrl = "", token = "";

  await test.step("register and create a group", async () => {
    await alice.goto("/");
    await expect(alice.getByRole("heading", { name: "Hi, Alice" })).toBeVisible();
    await expect(alice.getByText("No groups yet")).toBeVisible();
    await alice.getByRole("link", { name: "Create group" }).click();
    await alice.getByLabel("Group name").fill("Kampot weekend");
    await mainButton(alice, "Create group");
    await expect(alice.getByRole("heading", { name: "Kampot weekend" })).toBeVisible();
    groupUrl = new URL(alice.url()).pathname;
  });

  await test.step("create an invite link", async () => {
    await alice.getByRole("tab", { name: "Members" }).click();
    await alice.getByRole("button", { name: "Invite friends" }).click();
    const link = await alice.getByTestId("invite-link").innerText();
    token = link.match(/startapp=inv_([A-Za-z0-9_-]{32})/)![1]!;
  });

  const bob = await telegram(browser, run * 10 + 2, "Bob", `inv_${token}`);
  await test.step("friend joins through the deep link", async () => {
    await bob.goto("/");
    await expect(bob.getByText("Alice invited you")).toBeVisible();
    await mainButton(bob, "Join group");
    await expect(bob.getByRole("heading", { name: "Kampot weekend" })).toBeVisible();
    // Realtime: Alice's member list updates without a reload.
    await expect(alice.getByTestId("member")).toHaveCount(2);
  });

  await test.step("add a $90.01 expense split equally", async () => {
    await alice.getByRole("tab", { name: "Expenses" }).click();
    await alice.getByRole("link", { name: "Add expense" }).click();
    await alice.getByLabel("Title").fill("Seafood dinner");
    await alice.getByLabel("Amount").fill("90.01");
    await mainButton(alice, "Review");
    const shares = alice.getByTestId("summary-share");
    await expect(shares).toHaveCount(2);
    await expect(shares.filter({ hasText: "$45.01" })).toHaveCount(1);
    await expect(shares.filter({ hasText: "$45.00" })).toHaveCount(1);
    await mainButton(alice, "Save expense");
    await expect(alice).toHaveURL(groupUrl);
    await expect(alice.getByText("Seafood dinner")).toBeVisible();
  });

  await test.step("percentage split is validated, then saved", async () => {
    await alice.getByRole("link", { name: "Add expense" }).click();
    await alice.getByLabel("Title").fill("Boat trip");
    await alice.getByLabel("Amount").fill("20");
    await alice.getByRole("radio", { name: "By percent" }).click();
    await alice.getByLabel("Percentage for Alice").fill("75");
    await alice.getByLabel("Percentage for Bob").fill("20");
    await mainButton(alice, "Review");
    await expect(alice.getByText("Percentages must add up to 100")).toBeVisible();
    await alice.getByLabel("Percentage for Bob").fill("25");
    await mainButton(alice, "Review");
    await expect(alice.getByTestId("summary-share").filter({ hasText: "$15.00" })).toHaveCount(1);
    await mainButton(alice, "Save expense");
    await expect(alice).toHaveURL(groupUrl);
    await expect(alice.getByText("Boat trip")).toBeVisible();
  });

  await test.step("edit with history, using the Telegram back button", async () => {
    await alice.getByText("Boat trip").click();
    await alice.getByRole("link", { name: "Edit expense" }).click();
    await alice.getByLabel("Title").fill("River boat");
    await mainButton(alice, "Review");
    await mainButton(alice, "Save changes");
    await expect(alice.getByText("edited this expense")).toBeVisible();
    await alice.evaluate(() => (window as any).Telegram.WebApp.BackButton.handlers.forEach((f: () => void) => f()));
    await expect(alice).toHaveURL(groupUrl);
  });

  await test.step("delete needs confirmation", async () => {
    await alice.getByText("River boat").click();
    await alice.getByRole("button", { name: "Delete expense" }).click();
    await alice.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(alice).toHaveURL(groupUrl);
    await expect(alice.getByText("Seafood dinner")).toBeVisible();
    await expect(alice.getByText("River boat")).toBeHidden();
  });

  await test.step("debtor sees the suggestion and records the payment", async () => {
    await bob.getByRole("tab", { name: "Balances" }).click();
    await expect(bob.getByTestId("suggestion")).toContainText("Bob pays Alice");
    await bob.getByRole("button", { name: "Record" }).click();
    await bob.getByRole("button", { name: "I’ve paid this" }).click();
    await expect(bob.getByTestId("settlement")).toContainText("Awaiting confirmation");
    // Not settled yet: only the recipient's confirmation changes balances.
    await expect(bob.getByTestId("suggestion")).toBeVisible();
  });

  await test.step("recipient confirms and both sides are settled", async () => {
    await alice.goto("/balances");
    await alice.getByRole("button", { name: "Confirm received" }).click();
    await expect(alice.getByText("You’re all settled up")).toBeVisible();
    await expect(bob.getByText("All settled up")).toBeVisible();
  });

  await test.step("activity and analytics reflect it", async () => {
    await alice.getByRole("link", { name: "Activity" }).click();
    await expect(alice.getByText("Seafood dinner")).toBeVisible();
    await expect(alice.getByText("Confirmed")).toBeVisible();
    await alice.goto(groupUrl);
    await alice.getByRole("tab", { name: "Analytics" }).click();
    await expect(alice.getByText("Spending by category")).toBeVisible();
    await expect(alice.locator(".recharts-bar-rectangle").first()).toBeVisible();
  });

  await test.step("profile settings persist", async () => {
    await alice.goto("/profile");
    await alice.getByLabel("Theme").click();
    await alice.getByRole("option", { name: "Dark" }).click();
    await expect(alice.locator("html")).toHaveClass(/dark/);
    await alice.reload();
    await expect(alice.locator("html")).toHaveClass(/dark/);
    const pref = alice.getByRole("switch", { name: "New expenses" });
    await pref.click();
    await expect(pref).not.toBeChecked();
    await alice.reload();
    await expect(pref).not.toBeChecked();
  });
});

test("outside Telegram: development login, and no horizontal overflow on small phones", async ({ page }) => {
  await page.route("https://telegram.org/**", (r) => r.abort());
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await page.getByLabel("Name").fill("Dara");
  await page.getByLabel("Test Telegram ID").fill(String(run * 10 + 3));
  await page.getByRole("button", { name: "Continue as test user" }).click();
  for (const path of ["/", "/groups", "/activity", "/balances", "/profile", "/groups/new"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test("a forged Telegram session is refused", async ({ page }) => {
  await page.route("https://telegram.org/**", (r) => r.abort());
  await page.addInitScript(() => {
    (window as any).Telegram = { WebApp: {
      initData: "user=%7B%22id%22%3A1%7D&hash=" + "0".repeat(64), initDataUnsafe: {}, colorScheme: "light",
      ready() {}, expand() {}, isVersionAtLeast: () => true, onEvent() {}, offEvent() {},
    } };
  });
  await page.goto("/");
  await expect(page.getByText("We couldn’t sign you in")).toBeVisible();
});
