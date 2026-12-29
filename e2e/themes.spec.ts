import { join } from "node:path";
import { createEvent, expect, signUp, test } from "./fixtures";

// Screenshots go to test-results/ on normal runs; set UPDATE_SCREENSHOTS=1 to refresh the ones in docs/.
const OUT = process.env.UPDATE_SCREENSHOTS
  ? join(import.meta.dirname, "..", "docs", "screenshots")
  : join(import.meta.dirname, "..", "test-results", "screenshots");
const WIDTHS = [390, 1280];

test("key screens in dark and light at 390 px and 1280 px, with no horizontal overflow", async ({
  browser,
  passkeyPage: org,
}) => {
  await signUp(org, "Olga Organizer");
  const id = await createEvent(org, { name: "Theme Test Night", venue: "Teatro Municipal" });
  const screens: [string, string][] = [
    ["events", "/"],
    ["event", `/events/${id}`],
    ["public", `/e/${id}`],
    ["signin", "/signin"],
    ["gate", "/gate"],
  ];
  for (const theme of ["light", "dark"] as const) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
      for (const [name, path] of screens) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
        expect(isDark).toBe(theme === "dark");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${name} overflows at ${width}px`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: join(OUT, `${name}-${width}-${theme}.png`), fullPage: true });
      }
      await page.close();
    }
  }
  // The toggle switches and remembers the choice.
  await org.goto("/");
  const dark = await org.evaluate(() => document.documentElement.classList.contains("dark"));
  await org.getByRole("button", { name: dark ? "Switch to light theme" : "Switch to dark theme" }).click();
  await org.reload();
  expect(await org.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(!dark);
});
