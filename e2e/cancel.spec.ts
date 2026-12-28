import { buy, createEvent, expect, newPerson, signUp, test } from "./fixtures";

test("organizer cancels: holder sees Refunded and gets the face value back within 10 s", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, { name: "Cancel Test Night", face: "20" });
  const dashboard = org.url();

  const fan = await newPerson(browser, "Caio", { money: true });
  await buy(fan.page, id, 1);
  await fan.page.goto("/money");
  await expect(fan.page.getByTestId("balance")).toHaveText("$480.00");

  await org.goto(dashboard);
  await org.getByRole("button", { name: "Cancel event" }).click();
  await org
    .getByRole("dialog", { name: "Confirm cancellation" })
    .getByRole("button", { name: "Yes, cancel and refund everyone" })
    .click();
  await expect(org.getByText(/Cancelled\. \d+ of 1 tickets refunded so far\./)).toBeVisible();
  const cancelledAt = Date.now();

  await fan.page.goto("/tickets");
  const ticket = fan.page.getByTestId("ticket").filter({ hasText: "Cancel Test Night" });
  await expect(ticket.getByTestId("ticket-state")).toHaveText("Refunded", { timeout: 10_000 });
  await fan.page.goto("/money");
  await expect(fan.page.getByTestId("balance")).toHaveText("$500.00", { timeout: 10_000 });
  expect(Date.now() - cancelledAt).toBeLessThan(10_000);
  await fan.context.close();
});
