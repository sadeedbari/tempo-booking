import { test, expect, type Page } from "@playwright/test";
import { S } from "./helpers";

/** The pop-up on another website starts loading the booking form early, so a click only has to reveal it. */
const slug = S.orgA.slug;
const origin = () => new URL(process.env.E2E_BASE_URL ?? "http://localhost:3100").origin;
// Stands in for the customer's website. It is served from the same host (the route below intercepts this made-up path), because Chrome blocks a public page from loading scripts from localhost.
const SITE = () => `${origin()}/zz-customer-site`;

async function customerSite(page: Page, body: string, scriptAttrs = `data-slug="${slug}"`, bodyStyle = "margin:0") {
  await page.route(SITE(), (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><html><body style="${bodyStyle}">${body}<div style="height:2000px"></div><script src="${origin()}/embed.js" ${scriptAttrs} async></script></body></html>` }));
  await page.goto(SITE());
  await page.waitForFunction(() => (window as any).Tempo?.__loaded);
}
const overlays = (page: Page) => page.locator(".tempo-overlay");

test.describe("pop-up pre-loading", () => {
  test("a visible Book button gets its booking form loaded in the background, hidden; clicking just reveals it", async ({ page }) => {
    await customerSite(page, `<button data-tempo-open>Book now</button>`);
    await expect(overlays(page)).toHaveCount(1, { timeout: 10_000 }); // built while idle, nobody clicked
    await expect(overlays(page)).toHaveClass(/tempo-warm/);
    await expect(overlays(page)).toBeHidden();
    const frame = page.frameLocator(".tempo-overlay iframe");
    await expect(frame.getByText(/Choose a (location|service)/).first()).toBeAttached({ timeout: 30_000 }); // the form is already loaded behind the scenes

    const before = await page.locator(".tempo-overlay iframe").elementHandle();
    const t0 = Date.now();
    await page.click("[data-tempo-open]");
    await expect(overlays(page)).toBeVisible();
    await expect(overlays(page)).not.toHaveClass(/tempo-warm/);
    await expect(frame.getByText(/Choose a (location|service)/).first()).toBeVisible({ timeout: 2000 });
    expect(Date.now() - t0, "opens immediately because it was already loaded").toBeLessThan(1500);
    expect(await page.locator(".tempo-overlay iframe").elementHandle().then((h) => h!.evaluate((a, b) => a === b, before)), "the same frame, not a reload").toBe(true);
    await expect(overlays(page)).toHaveCount(1);
  });

  test("clicking before it has loaded still works, and Escape closes it", async ({ page }) => {
    await customerSite(page, `<button data-tempo-open>Book now</button>`);
    await page.click("[data-tempo-open]");
    await expect(overlays(page)).toBeVisible();
    await expect(page.frameLocator(".tempo-overlay iframe").getByText(/Choose a (location|service)/).first()).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(page.locator(".tempo-overlay:not(.tempo-warm)")).toHaveCount(0, { timeout: 5000 });
  });

  test("after closing, the next pop-up is a fresh form (a finished booking is not shown again)", async ({ page }) => {
    await customerSite(page, `<button data-tempo-open>Book now</button>`);
    await expect(overlays(page)).toHaveCount(1, { timeout: 10_000 });
    await page.click("[data-tempo-open]");
    await expect(page.locator(".tempo-overlay:not(.tempo-warm)")).toBeVisible();
    const first = await page.locator(".tempo-overlay iframe").elementHandle();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tempo-overlay:not(.tempo-warm)")).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator(".tempo-overlay.tempo-warm")).toHaveCount(1, { timeout: 10_000 }); // the next one is being prepared
    const second = await page.locator(".tempo-overlay iframe").elementHandle();
    expect(await first!.evaluate((a, b) => a === b, second), "a different, new frame").toBe(false);
  });

  test("a button for one service pre-loads that service, on hover", async ({ page }) => {
    await customerSite(page, `<button data-tempo-service="haircut">Haircut</button><div style="height:3000px"></div>`);
    await page.locator("button[data-tempo-service]").hover();
    await expect(page.locator(".tempo-overlay.tempo-warm")).toHaveCount(1, { timeout: 5000 });
    expect(await page.locator(".tempo-overlay iframe").getAttribute("src")).toContain("service=haircut");
    await page.click("button[data-tempo-service]");
    await expect(page.locator(".tempo-overlay:not(.tempo-warm)")).toBeVisible();
    expect(await page.locator(".tempo-overlay iframe").getAttribute("src")).toContain("service=haircut");
    await expect(page.locator(".tempo-overlay")).toHaveCount(1);
  });

  test("nothing is pre-loaded while no Book button is on screen, and it starts when the button scrolls into view", async ({ page }) => {
    await customerSite(page, `<div style="height:3000px"></div><button data-tempo-open>Book now</button>`); // the button is far below the fold
    await page.waitForTimeout(2500);
    await expect(overlays(page)).toHaveCount(0);
    await page.locator("[data-tempo-open]").scrollIntoViewIfNeeded();
    await expect(page.locator(".tempo-overlay.tempo-warm")).toHaveCount(1, { timeout: 10_000 });
  });

  test("the contact button opens the contact form", async ({ page }) => {
    await customerSite(page, `<button data-tempo-contact>Ask</button>`);
    await page.locator("button[data-tempo-contact]").hover();
    await expect(page.locator(".tempo-overlay.tempo-warm")).toHaveCount(1, { timeout: 5000 });
    expect(await page.locator(".tempo-overlay iframe").getAttribute("src")).toContain(`/embed/${slug}/contact`);
    await page.click("button[data-tempo-contact]");
    await expect(page.locator(".tempo-overlay:not(.tempo-warm)")).toBeVisible();
    await expect(page.locator(".tempo-modal.tempo-contact")).toBeVisible();
  });
});

test.describe("frosted glass that follows the host page's look", () => {
  const open = async (page: Page) => {
    await page.click("[data-tempo-open]");
    await expect(page.locator(".tempo-overlay:not(.tempo-warm)")).toBeVisible();
    await expect(page.frameLocator(".tempo-overlay iframe").getByText(/Choose a (location|service)/).first()).toBeVisible({ timeout: 30_000 });
  };
  const BTN = `<button data-tempo-open>Book now</button>`;

  test("a light page gets a light glass pop-up, and the booking form inside is see-through", async ({ page }) => {
    await customerSite(page, BTN, `data-slug="${slug}"`, "margin:0;background:#ffffff;color:#111");
    await open(page);
    expect(await page.locator(".tempo-overlay iframe").getAttribute("src")).toContain("theme=light");
    const modal = page.locator(".tempo-modal");
    await expect(modal).not.toHaveClass(/tempo-dark/);
    const css = await modal.evaluate((el) => { const c = getComputedStyle(el); return { filter: c.backdropFilter || (c as any).webkitBackdropFilter, bg: c.backgroundColor }; });
    expect(css.filter, "frosted: the page behind is blurred").toContain("blur");
    const alpha = Number(css.bg.match(/rgba?\(([^)]+)\)/)![1].split(",")[3] ?? 1);
    expect(alpha, "translucent, not solid").toBeLessThan(0.95);
    // inside, the page paints no background of its own, so the glass shows through
    const inner = await page.frameLocator(".tempo-overlay iframe").locator("body").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(inner).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    expect(await page.frameLocator(".tempo-overlay iframe").locator("html").getAttribute("data-theme")).toBe("light");
  });

  for (const [name, style] of [
    ["a plain dark colour", "margin:0;background:#101015;color:#eee"],
    ["a dark gradient", "margin:0;background:linear-gradient(135deg,#0f172a,#312e81 50%,#4c1d95);color:#eee"],
    ["light text with no background set", "margin:0;color:#f2f2f2"],
  ] as const) {
    test(`a dark page (${name}) gets a dark glass pop-up with the dark theme inside`, async ({ page }) => {
      await customerSite(page, BTN, `data-slug="${slug}"`, style);
      await open(page);
      expect(await page.locator(".tempo-overlay iframe").getAttribute("src")).toContain("theme=dark");
      await expect(page.locator(".tempo-modal")).toHaveClass(/tempo-dark/);
      expect(await page.frameLocator(".tempo-overlay iframe").locator("html").getAttribute("data-theme")).toBe("dark");
    });
  }

  test("data-theme on the script tag overrides what the page looks like", async ({ page }) => {
    await customerSite(page, BTN, `data-slug="${slug}" data-theme="dark"`, "margin:0;background:#fff;color:#111");
    await open(page);
    expect(await page.locator(".tempo-overlay iframe").getAttribute("src")).toContain("theme=dark");
    await expect(page.locator(".tempo-modal")).toHaveClass(/tempo-dark/);
  });

  test("the inline contact form is glass too, in the page's look", async ({ page }) => {
    await customerSite(page, `<div data-tempo-form></div>`, `data-slug="${slug}"`, "margin:0;background:#101015;color:#eee");
    const f = page.locator("iframe.tempo-inline");
    await expect(f).toBeVisible({ timeout: 20_000 });
    await expect(f).toHaveClass(/tempo-dark/);
    expect(await f.getAttribute("src")).toContain("theme=dark");
    expect(await f.evaluate((el) => getComputedStyle(el).backdropFilter || (getComputedStyle(el) as any).webkitBackdropFilter)).toContain("blur");
  });
});
