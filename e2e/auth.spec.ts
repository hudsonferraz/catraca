import { expect, FORBIDDEN_WORDS, signUp, test } from "./fixtures";

test("sign up with a passkey and get demo money, with no wallet jargon", async ({ passkeyPage: page }) => {
  await signUp(page, "Ana");
  await expect(page.getByTestId("balance")).toHaveText("$0.00");
  await page.getByRole("button", { name: "Get demo money" }).click();
  await expect(page.getByText("$500 added.")).toBeVisible();
  await expect(page.getByTestId("balance")).toHaveText("$500.00");
  for (const path of ["/", "/signin", "/money"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await page.locator("body").innerText()).not.toMatch(FORBIDDEN_WORDS);
  }
});

test("bundler down: clear try-again message and no state change", async ({ passkeyPage: page }) => {
  await signUp(page, "Bia");
  await expect(page.getByTestId("balance")).toHaveText("$0.00");
  await page.route("**/rpc", (route) => route.abort("connectionrefused"));
  await page.getByRole("button", { name: "Get demo money" }).click();
  await expect(page.getByRole("alert")).toContainText(/try again/i);
  await page.unroute("**/rpc");
  await page.reload();
  await expect(page.getByTestId("balance")).toHaveText("$0.00");
});
