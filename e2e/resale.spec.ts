import { buy, createEvent, expect, newPerson, openTicket, signUp, test } from "./fixtures";

test("resale above the cap is refused, listing at the cap sells, balances and public history update", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, { name: "Resale Test Night", face: "50", cap: "10", fee: "5", limit: 4 });

  const seller = await newPerson(browser, "Sam Seller", { money: true });
  const buyer = await newPerson(browser, "Bea Buyer", { money: true });
  await buy(seller.page, id, 1);

  await openTicket(seller.page, "Resale Test Night");
  const price = seller.page.getByLabel(/Price \(maximum \$55\.00\)/);
  await price.fill("60");
  await expect(seller.page.getByRole("alert")).toContainText("The maximum resale price is $55.00.");
  await expect(seller.page.getByRole("button", { name: "List for resale" })).toBeDisabled();

  await price.fill("55");
  await expect(seller.page.getByText("You receive $52.25 after the organizer's 5% fee.")).toBeVisible();
  await seller.page.getByRole("button", { name: "List for resale" }).click();
  await expect(seller.page.getByTestId("ticket-state")).toHaveText("Listed for resale");
  await expect(seller.page.getByText("A listed ticket has no gate pass.")).toBeVisible();
  await expect(seller.page.getByTestId("gate-qr")).toHaveCount(0);
  await expect(seller.page.getByRole("button", { name: "Show gate pass" })).toHaveCount(0);

  await buyer.page.goto(`/events/${id}`);
  await buyer.page.getByRole("button", { name: "Buy resale" }).click();
  await expect(buyer.page.getByText("Bought! The ticket is in My tickets.")).toBeVisible();
  await buyer.page.goto("/tickets");
  await expect(buyer.page.getByTestId("ticket").filter({ hasText: "Resale Test Night" })).toHaveCount(1);

  // $500 - $55 for the buyer; $500 - $50 + $52.25 for the seller; $2.75 fee for the organizer.
  await buyer.page.goto("/money");
  await expect(buyer.page.getByTestId("balance")).toHaveText("$445.00");
  await seller.page.goto("/money");
  await expect(seller.page.getByTestId("balance")).toHaveText("$502.25");
  await org.goto("/money");
  await expect(org.getByTestId("balance")).toHaveText("$2.75");
  await seller.page.goto("/tickets");
  await expect(seller.page.getByTestId("ticket").filter({ hasText: "Resale Test Night" })).toHaveCount(0);

  const visitor = await browser.newPage();
  await visitor.goto(`/e/${id}`);
  await expect(visitor.getByTestId("resale-table")).toContainText("$55.00");
  await visitor.close();
  await seller.context.close();
  await buyer.context.close();
});
