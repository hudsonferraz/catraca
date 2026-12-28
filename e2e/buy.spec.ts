import {
  buy,
  createEvent,
  expect,
  FORBIDDEN_WORDS,
  getDemoMoney,
  newPerson,
  openTicket,
  signUp,
  test,
} from "./fixtures";

test("organizer creates event; fan buys 2, a 5th ticket over the limit of 4 is refused; public page shows rules", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, { name: "Buy Test Night", face: "50", cap: "10", fee: "5", limit: 4 });

  // SC-001: first visit to a ticket in hand in under 2 minutes.
  const started = Date.now();
  const fan = await newPerson(browser, "Fabi");
  await getDemoMoney(fan.page);
  await buy(fan.page, id, 2);
  await fan.page.goto("/tickets");
  await expect(fan.page.getByTestId("ticket").filter({ hasText: "Buy Test Night" })).toHaveCount(2);
  expect(Date.now() - started).toBeLessThan(120_000);

  await fan.page.goto(`/events/${id}`);
  await expect(fan.page.getByText("You hold 2 of 4 allowed. You can buy 2 more.")).toBeVisible();
  await fan.page.getByLabel("Quantity").fill("3");
  await fan.page.getByRole("button", { name: /^Buy for/ }).click();
  await expect(fan.page.getByRole("alert")).toContainText("Purchase limit reached for this event.");
  await fan.page.goto("/tickets");
  await expect(fan.page.getByTestId("ticket").filter({ hasText: "Buy Test Night" })).toHaveCount(2);

  // No wallet jargon anywhere a fan goes after buying, including the gate pass.
  await openTicket(fan.page, "Buy Test Night");
  await fan.page.getByRole("button", { name: "Show gate pass" }).click();
  await expect(fan.page.getByTestId("gate-qr")).toBeVisible();
  expect(await fan.page.locator("body").innerText()).not.toMatch(FORBIDDEN_WORDS);
  for (const path of ["/tickets", `/events/${id}`, `/e/${id}`, "/organizer"]) {
    await fan.page.goto(path);
    await fan.page.waitForLoadState("networkidle");
    expect(await fan.page.locator("body").innerText(), path).not.toMatch(FORBIDDEN_WORDS);
  }

  // Rules are public, no sign-in needed.
  const visitor = await browser.newPage();
  await visitor.goto(`/e/${id}`);
  await expect(visitor.locator("body")).toContainText("Buy Test Night");
  const rule = (k: string) => visitor.locator(`[data-rule="${k}"]`);
  await expect(rule("Face value")).toHaveText("$50.00");
  await expect(rule("Maximum resale price")).toHaveText("$55.00");
  await expect(rule("Organizer resale fee")).toHaveText("5%");
  await expect(rule("Purchase limit")).toHaveText("4 per account");
  await visitor.close();
  await fan.context.close();
});
