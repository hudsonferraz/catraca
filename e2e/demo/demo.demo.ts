import { join } from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import { addVirtualAuthenticator } from "../fixtures";
import { DEMO_E2E } from "./playwright.demo.config";

const B = DEMO_E2E.base;
const OUT = join(import.meta.dirname, "..", "..", "test-results", "screenshots");

const test = base.extend<{ passkeyPage: Page }>({
  passkeyPage: async ({ context, page }, use) => {
    await addVirtualAuthenticator(context, page);
    await use(page);
  },
});

async function signUp(page: Page) {
  await page.goto(`${B}signin`);
  await page.getByLabel(/your name/i).fill("Demo Visitor");
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Your balance" })).toBeVisible();
}

test("the Pages build works from /catraca/, with deep links and the demo banner on every screen", async ({
  passkeyPage: page,
}) => {
  await signUp(page);
  await expect(page).toHaveURL(new RegExp(`${B}money$`));
  await page.getByRole("button", { name: "Get demo money" }).click();
  await expect(page.getByText("$500 added.")).toBeVisible();

  // Deep links load straight from the server (reload), not only through in-app navigation.
  for (const path of ["", "tickets", "money", "organizer", "gate"]) {
    await page.goto(`${B}${path}`);
    await expect(page.getByTestId("demo-banner")).toHaveText(
      "Demo on the Base Sepolia test network. The money isn't real.",
    );
  }
  // Assets resolve under the sub-path too (the logo is decorative, so it has no img role).
  const logo = page.locator("header img").first();
  await expect(logo).toHaveAttribute("src", `${B}icon.svg`);
  expect(await logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
});

test("a slow API shows 'waking up', and an unreachable one 'paused'", async ({ page }) => {
  await page.clock.install();
  await page.goto(B);
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByTestId("service-banner")).toHaveCount(0);

  // The API stops answering: requests hang (a sleeping free host), then fail.
  let release: () => void = () => {};
  const hung = new Promise<void>((r) => {
    release = r;
  });
  await page.route(`${DEMO_E2E.apiUrl}/**`, async (route) => {
    await hung;
    await route.abort("connectionrefused");
  });
  await page.goto(`${B}tickets`);
  await page.clock.runFor(5_000);
  await expect(page.getByTestId("service-banner")).toHaveAttribute("data-state", "waking");
  await expect(page.getByTestId("service-banner")).toContainText("Waking up the demo");

  release();
  await page.clock.runFor(61_000);
  await expect(page.getByTestId("service-banner")).toHaveAttribute("data-state", "paused");

  await page.unroute(`${DEMO_E2E.apiUrl}/**`);
  await page.clock.runFor(15_000);
  await expect(page.getByTestId("service-banner")).toHaveCount(0);
});

test("banners in dark and light at phone and desktop widths, with no overflow", async ({ browser }) => {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme: theme });
      await page.goto(B);
      await expect(page.getByTestId("demo-banner")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await page.screenshot({ path: join(OUT, `demo-banner-${width}-${theme}.png`) });
      await page.close();
    }
  }
});
