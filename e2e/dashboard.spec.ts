import { buy, createEvent, expect, newPerson, openTicket, signUp, test } from "./fixtures";

const ADDRESS = /0x[0-9a-fA-F]{40}/;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

test("dashboard updates within 10 s after a sale; the public page shows no addresses or emails", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, {
    name: "Dashboard Test Night",
    face: "40",
    cap: "25",
    fee: "10",
    supply: 50,
  });
  await expect(org.getByTestId("stat-sold")).toHaveText("0");
  await expect(org.getByTestId("stat-remaining")).toHaveText("50");

  const fan = await newPerson(browser, "Duda", { money: true });
  const other = await newPerson(browser, "Edu", { money: true });
  await buy(fan.page, id, 2);
  const soldAt = Date.now();
  await expect(org.getByTestId("stat-sold")).toHaveText("2", { timeout: 10_000 });
  expect(Date.now() - soldAt).toBeLessThan(10_000);
  await expect(org.getByTestId("stat-remaining")).toHaveText("48");
  await expect(org.getByTestId("stat-proceeds")).toHaveText("$80.00");

  // One resale at the $50.00 cap: 10% fee to the organizer.
  await openTicket(fan.page, "Dashboard Test Night");
  await fan.page.getByLabel(/Price/).fill("50");
  await fan.page.getByRole("button", { name: "List for resale" }).click();
  await expect(fan.page.getByTestId("ticket-state")).toHaveText("Listed for resale");
  await expect(org.getByTestId("stat-listings")).toHaveText("1", { timeout: 10_000 });
  await other.page.goto(`/events/${id}`);
  await other.page.getByRole("button", { name: "Buy resale" }).click();
  await expect(other.page.getByText("Bought! The ticket is in My tickets.")).toBeVisible();
  await expect(org.getByTestId("stat-resales")).toHaveText("1", { timeout: 10_000 });
  await expect(org.getByTestId("stat-volume")).toHaveText("$50.00");
  await expect(org.getByTestId("stat-fees")).toHaveText("$5.00");
  await expect(org.getByTestId("stat-listings")).toHaveText("0");

  const visitor = await browser.newPage();
  await visitor.goto(`/e/${id}`);
  await expect(visitor.getByTestId("resale-table")).toContainText("$50.00");
  const text = await visitor.locator("body").innerText();
  const html = await visitor.content();
  expect(text).not.toMatch(ADDRESS);
  expect(html).not.toMatch(ADDRESS);
  expect(text).not.toMatch(EMAIL);
  await visitor.close();
  await fan.context.close();
  await other.context.close();
});
