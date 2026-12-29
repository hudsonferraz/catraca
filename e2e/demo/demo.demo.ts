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

test("a showcase is announced or on sale with a countdown; organizers get demo timing presets", async ({
  passkeyPage: page,
}) => {
  // Visiting is what starts the showcase schedule (no visitors, no new events).
  await page.goto(B);
  const showcase = page.getByRole("link", { name: /Catraca Showcase #\d+/ }).first();
  await expect(showcase).toBeVisible({ timeout: 30_000 });
  await showcase.click();
  await expect(page.getByTestId("countdown")).toHaveText(
    /^(Sales open|Doors open) (in \d+ (s|min)|any moment)$/,
  );

  await signUp(page);
  await page.goto(`${B}organizer`);
  await page.getByRole("button", { name: "Become an organizer" }).click();
  await page.getByRole("link", { name: "Create event" }).click();
  await page.getByRole("button", { name: "Quick: 10 min sale, 5 min doors" }).click();
  await expect(page.getByText(/revenue can be withdrawn 10 min after the end/)).toBeVisible();
  await page.getByLabel("Event name").fill("Demo Quick Night");
  await page.getByLabel("Venue").fill("Demo Hall");
  await page.getByRole("button", { name: "Publish event" }).click();
  await page.waitForURL(/\/organizer\/events\/\d+$/);
  // Doors-open rounds up to the minute (the inputs have no seconds) and the countdown rounds up too.
  await expect(page.getByTestId("countdown")).toHaveText(/^Doors open in (9|10|11) min$/, {
    timeout: 20_000,
  });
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

test("banners, countdown and presets in dark and light at phone and desktop widths, with no overflow", async ({
  browser,
}) => {
  const noOverflow = async (page: Page) =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  for (const theme of ["light", "dark"] as const) {
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: theme });
      const page = await context.newPage();
      await page.goto(B);
      await expect(page.getByTestId("demo-banner")).toBeVisible();
      await noOverflow(page);
      await page.screenshot({ path: join(OUT, `demo-banner-${width}-${theme}.png`) });

      await page
        .getByRole("link", { name: /Catraca Showcase #\d+/ })
        .first()
        .click();
      await expect(page.getByTestId("countdown")).toBeVisible();
      await noOverflow(page);
      await page.screenshot({ path: join(OUT, `demo-countdown-${width}-${theme}.png`) });

      await addVirtualAuthenticator(context, page);
      await signUp(page);
      await page.goto(`${B}organizer`);
      await page.getByRole("button", { name: "Become an organizer" }).click();
      await page.getByRole("link", { name: "Create event" }).click();
      await page.getByRole("button", { name: /^Showcase: / }).click();
      await noOverflow(page);
      await page.screenshot({ path: join(OUT, `demo-presets-${width}-${theme}.png`), fullPage: true });
      await context.close();
    }
  }
});
