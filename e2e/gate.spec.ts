import type { Page } from "@playwright/test";
import {
  addVirtualAuthenticator,
  buy,
  createEvent,
  eventTime,
  expect,
  newPerson,
  openTicket,
  signUp,
  test,
} from "./fixtures";

async function currentCode(fan: Page) {
  const el = fan.getByTestId("gate-code");
  await expect(el).toHaveText(/^CTX1\./);
  return ((await el.textContent()) ?? "").trim();
}

async function paste(scanner: Page, code: string) {
  await scanner.getByLabel("Paste code").fill(code);
  await scanner.getByRole("button", { name: "Check code" }).click();
}

test("offline gate: authorize scanner, admit, already used, expired code, sync on reconnect, fan sees Attended", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, { name: "Gate Test Night", face: "20" });
  const dashboard = org.url();

  const fan = await newPerson(browser, "Gil", { money: true });
  await buy(fan.page, id, 1);
  const tokenId = await openTicket(fan.page, "Gate Test Night");
  await fan.page.getByRole("button", { name: "Show gate pass" }).click();
  await expect(fan.page.getByTestId("gate-qr")).toBeVisible();

  // The fan's phone makes codes with no network at all (app shell from the service worker).
  await fan.context.setOffline(true);
  await fan.page.reload();
  await expect(fan.page.getByTestId("gate-qr")).toBeVisible();
  const staleCode = await currentCode(fan.page);

  // Gate device: its own browser, no passkey; fake clock so we can age codes later.
  const scannerCtx = await browser.newContext();
  const scanner = await scannerCtx.newPage();
  await addVirtualAuthenticator(scannerCtx, scanner);
  await scanner.clock.install();
  await scanner.goto("/gate");
  await expect(scanner.getByTestId("scanner-id")).toHaveText(/^0x[0-9a-fA-F]{40}$/);
  const scannerId = ((await scanner.getByTestId("scanner-id").textContent()) ?? "").trim();

  await org.goto(dashboard);
  await org.getByLabel("Scanner ID").fill(scannerId);
  await org.getByRole("button", { name: "Authorize scanner" }).click();
  await expect(org.getByTestId("scanner-list")).toContainText(scannerId.toLowerCase());

  await eventTime(id, "doors");
  await scanner.getByLabel("Event number").fill(id);
  await scanner.getByRole("button", { name: "Load holder list" }).click();
  await expect(scanner.getByText(/Holder list loaded: 1 tickets/)).toBeVisible();

  await scannerCtx.setOffline(true);
  await scanner.reload();
  await expect(scanner.getByText(/Event \d+: 1 tickets/)).toBeVisible();

  // A gate phone that refuses camera access gets a clear way out, and the paste form still works.
  await scanner.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
  });
  await scanner.getByRole("button", { name: "Scan with camera" }).click();
  await expect(scanner.getByRole("alert")).toHaveText(
    "Camera blocked. Allow it in your browser settings, or paste the code.",
  );
  await expect(scanner.getByLabel("Paste code")).toBeVisible();
  await scanner.getByRole("button", { name: "Stop camera" }).click();

  const fresh = await currentCode(fan.page);
  await paste(scanner, fresh);
  await expect(scanner.getByTestId("verdict")).toHaveAttribute("data-verdict", "ADMITTED");
  await expect(scanner.getByTestId("verdict")).toContainText("Admitted");

  await paste(scanner, fresh);
  await expect(scanner.getByTestId("verdict")).toHaveAttribute("data-verdict", "ALREADY_USED");
  await expect(scanner.getByTestId("verdict")).toContainText("First admitted");

  // Two minutes later the screenshot-age code is refused.
  await scanner.clock.fastForward("02:00");
  await paste(scanner, staleCode);
  await expect(scanner.getByTestId("verdict")).toHaveAttribute("data-verdict", "EXPIRED");
  await expect(scanner.getByText("1 admissions waiting to sync")).toBeVisible();

  await scannerCtx.setOffline(false);
  await expect(scanner.getByText(/Synced 1 admissions \(1 recorded, 0 flagged/)).toBeVisible({
    timeout: 30_000,
  });
  await expect(scanner.getByText("0 admissions waiting to sync")).toBeVisible();

  await fan.context.setOffline(false);
  await fan.page.goto("/tickets");
  await expect(fan.page.locator(`a[href="/tickets/${tokenId}"]`).getByTestId("ticket-state")).toHaveText(
    "Attended",
  );
  await org.goto(dashboard);
  await expect(org.getByTestId("stat-admissions")).toHaveText("1");
  await scannerCtx.close();
  await fan.context.close();
});
