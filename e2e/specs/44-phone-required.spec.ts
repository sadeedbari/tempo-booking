import { createClient } from "@supabase/supabase-js";
import { test, expect } from "./fixtures";
import { customerEmail, pickDay, S } from "./helpers";

/** A phone-call service needs a number to call: the booking form requires it, and so does the server. */
const slug = S.orgA.slug;
const sb = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

test.describe("phone-call services", () => {
  let serviceId = "";
  test.beforeAll(async () => {
    const { data, error } = await sb().from("services").insert({
      org_id: S.orgA.id, name: "E2E Phone Call", slug: "e2e-phone-call", kind: "meeting", location_type: "phone", duration_minutes: 15, price_cents: 0, color: "#34C759", position: 90,
    }).select("id").single();
    expect(error, error?.message).toBeNull();
    serviceId = data!.id;
  });
  test.afterAll(async () => { if (serviceId) await sb().from("services").delete().eq("id", serviceId); });

  test("the form marks the phone number required for a phone call and optional for everything else", async ({ page }) => {
    const toDetails = async (service: string) => {
      await page.goto(`/${slug}?service=${service}`);
      const loc = page.getByRole("button", { name: /Queen West/ });
      if (await loc.count()) await loc.click();
      const who = page.getByRole("button", { name: /Any available|Olivia Owner|Sara Stylist/ }).first();
      if (await who.isVisible({ timeout: 3000 }).catch(() => false)) await who.click();
      await pickDay(page, 5);
      await page.getByRole("button", { name: /^\d{1,2}:\d{2} (AM|PM)$/ }).first().click();
    };
    await toDetails("e2e-phone-call");
    const phone = page.getByLabel("Phone");
    await expect(phone).toHaveAttribute("required", "");
    await expect(page.getByText("Required: we will call you on this number.")).toBeVisible();
    // submitting without it is stopped by the browser: we are still on the details step
    await page.getByLabel("Full name").fill("Phone Pat");
    await page.getByLabel("Email").fill(customerEmail("phonereq"));
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page).not.toHaveURL(/\/booking\/[a-f0-9]{48}/);
    await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();

    await toDetails("haircut");
    await expect(page.getByLabel("Phone")).not.toHaveAttribute("required", "");
    await expect(page.getByText("Optional.").first()).toBeVisible();
  });

  test("the server refuses a phone-call booking without a number, even if the browser's check is bypassed", async ({ page }) => {
    await page.goto(`/${slug}?service=e2e-phone-call`);
    const loc = page.getByRole("button", { name: /Queen West/ });
    if (await loc.count()) await loc.click();
    const who = page.getByRole("button", { name: /Any available|Olivia Owner|Sara Stylist/ }).first();
    if (await who.isVisible({ timeout: 3000 }).catch(() => false)) await who.click();
    await pickDay(page, 6);
    await page.getByRole("button", { name: /^\d{1,2}:\d{2} (AM|PM)$/ }).first().click();
    await page.getByLabel("Full name").fill("No Number");
    await page.getByLabel("Email").fill(customerEmail("nonum"));
    await page.getByLabel("Phone").evaluate((el) => el.removeAttribute("required")); // skip the browser's own check
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByText(/Please enter your phone number/)).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/booking\/[a-f0-9]{48}/);
  });
});
