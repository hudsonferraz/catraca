import {
  accountId,
  apiGet,
  buy,
  createEvent,
  eventTime,
  expect,
  newPerson,
  openTicket,
  signUp,
  test,
} from "./fixtures";

test("after the event ends a ticket can be sent as a keepsake, and the gate says Event closed", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, { name: "Keepsake Test Night", face: "10" });
  const dashboard = org.url();

  const fan = await newPerson(browser, "Fifi", { money: true });
  const friend = await newPerson(browser, "Guga");
  const friendId = await accountId(friend.page);
  await buy(fan.page, id, 1);

  // Before the end the ticket cannot leave the marketplace: there is no send form.
  const tokenId = await openTicket(fan.page, "Keepsake Test Night");
  await expect(fan.page.getByRole("button", { name: "Send ticket" })).toHaveCount(0);
  await fan.page.getByRole("button", { name: "Show gate pass" }).click();
  await expect(fan.page.getByTestId("gate-code")).toHaveText(/^CTX1\./);
  const code = ((await fan.page.getByTestId("gate-code").textContent()) ?? "").trim();

  const scannerCtx = await browser.newContext();
  const scanner = await scannerCtx.newPage();
  await scanner.clock.install();
  await scanner.goto("/gate");
  await expect(scanner.getByTestId("scanner-id")).toHaveText(/^0x/);
  const scannerId = ((await scanner.getByTestId("scanner-id").textContent()) ?? "").trim();
  await org.goto(dashboard);
  await org.getByLabel("Scanner ID").fill(scannerId);
  await org.getByRole("button", { name: "Authorize scanner" }).click();
  await expect(org.getByTestId("scanner-list")).toContainText(scannerId.toLowerCase());
  await eventTime(id, "doors");
  await scanner.getByLabel("Event number").fill(id);
  await scanner.getByRole("button", { name: "Load holder list" }).click();
  await expect(scanner.getByText(/Holder list loaded/)).toBeVisible();

  // `bun run time:end`; the gate device's own clock moves on by the same amount.
  const ev = await apiGet<{ doorsOpen: number; end: number }>(`/events/${id}`);
  await eventTime(id, "end");
  await scanner.clock.fastForward((ev.end - ev.doorsOpen + 60) * 1000);
  await scanner.getByLabel("Paste code").fill(code);
  await scanner.getByRole("button", { name: "Check code" }).click();
  await expect(scanner.getByTestId("verdict")).toHaveAttribute("data-verdict", "EVENT_CLOSED");
  await expect(scanner.getByTestId("verdict")).toContainText("Event closed");

  await fan.page.goto(`/tickets/${tokenId}`);
  await expect(fan.page.getByTestId("ticket-state")).toHaveText("Not attended · collectible");
  await fan.page.getByLabel("Recipient's Catraca account").fill(friendId);
  await fan.page.getByRole("button", { name: "Send ticket" }).click();
  // The confirmation must survive the ticket leaving the fan's account: wait until the read model
  // shows the friend as owner, then past one UI refresh (3 s), before checking it.
  await expect
    .poll(async () =>
      (await apiGet<{ tokenId: string }[]>(`/accounts/${friendId}/tickets`)).some(
        (t) => t.tokenId === tokenId,
      ),
    )
    .toBe(true);
  await fan.page.waitForTimeout(3_500);
  await expect(fan.page.getByText("Sent.")).toBeVisible();

  await friend.page.goto("/tickets");
  await expect(
    friend.page.getByTestId("ticket").filter({ hasText: "Keepsake Test Night" }).getByTestId("ticket-state"),
  ).toHaveText("Not attended · collectible");
  await fan.page.goto("/tickets");
  await expect(fan.page.getByTestId("ticket").filter({ hasText: "Keepsake Test Night" })).toHaveCount(0);
  await scannerCtx.close();
  await fan.context.close();
  await friend.context.close();
});
