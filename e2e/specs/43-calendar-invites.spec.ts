import { createClient } from "@supabase/supabase-js";
import { test, expect } from "./fixtures";
import { buildInvite, fold } from "../../src/lib/ics";
import { customerEmail, fillDetails, mock, pickDay, S } from "./helpers";

/** Confirmation, reschedule and cancellation emails carry a calendar invite (customer and staff), so bookings land on phone calendars by themselves. */
const slug = S.orgA.slug;
const sb = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const toOf = (m: any) => (Array.isArray(m.to) ? m.to[0] : m.to) as string;
const mails = async () => (await mock.sent()).emails;
/** The text of the invite attached to an email, or null when there is none. */
function invite(m: any): string | null {
  const a = (m.attachments ?? []).find((x: any) => /\.ics$/.test(x.filename));
  if (!a) return null;
  return Buffer.from(a.content, "base64").toString("utf8");
}
const field = (ics: string, name: string) => ics.replace(/\r\n[ \t]/g, "").match(new RegExp(`^${name}[;:](.*)$`, "m"))?.[1] ?? "";

test.beforeEach(async () => { await mock.clear(); });

/** The first time that is free on the chosen day (a fixed time can already be taken by another spec's booking). */
async function pickFirstTime(page: import("@playwright/test").Page) {
  const slot = page.getByRole("button", { name: /^\d{1,2}:\d{2} (AM|PM)$/ }).first();
  await expect(slot).toBeVisible({ timeout: 15_000 });
  await slot.click();
}

test.describe("the invite file", () => {
  const base = { uid: "abc@tempo", sequence: 1, start: "2026-12-01T15:00:00Z", end: "2026-12-01T15:30:00Z", summary: "Haircut, Cut & Style; with Sara", organizer: { name: "E2E Salon", email: "bookings@example.com" }, attendee: { name: 'Pat "Q" Lee', email: "pat@example.com" } };

  test("a request adds the event; a cancel removes it, with the same id and a higher sequence", () => {
    const req = buildInvite({ ...base, method: "REQUEST", description: "Line one\nLine two" });
    const can = buildInvite({ ...base, method: "CANCEL", sequence: 2 });
    expect(req).toContain("METHOD:REQUEST");
    expect(req).toContain("STATUS:CONFIRMED");
    expect(req).toContain("DTSTART:20261201T150000Z");
    expect(req).toContain("SUMMARY:Haircut\\, Cut & Style\\; with Sara"); // commas and semicolons escaped
    expect(req).toContain("DESCRIPTION:Line one\\nLine two");
    const flat = req.replace(/\r\n[ \t]/g, ""); // the attendee line is longer than 75 bytes, so it is folded in the file
    expect(flat).toMatch(/ATTENDEE;CN="Pat Q Lee";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:pat@example.com/); // a quote in a name cannot break the line
    expect(req).toContain("BEGIN:VALARM");
    expect(can).toContain("METHOD:CANCEL");
    expect(can).toContain("STATUS:CANCELLED");
    expect(can).not.toContain("VALARM");
    expect(field(can, "UID")).toBe(field(req, "UID"));
    expect(Number(field(can, "SEQUENCE"))).toBeGreaterThan(Number(field(req, "SEQUENCE")));
    expect(req.endsWith("\r\n")).toBe(true);
  });

  test("long lines are folded at 75 bytes without splitting a character", () => {
    const long = "SUMMARY:" + "é".repeat(120);
    const folded = fold(long);
    for (const line of folded.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
  });
});

test.describe("emails to the customer and the staff member", () => {
  test("booking online: the customer's confirmation and the staff member's notice both carry an invite; cancelling sends a cancel to both", async ({ page }) => {
    await page.goto(`/${slug}?service=haircut`);
    await page.getByRole("button", { name: /Queen West/ }).click();
    await page.getByRole("button", { name: /Olivia Owner/ }).click();
    await pickDay(page, 6);
    await pickFirstTime(page);
    const email = customerEmail("invite");
    await fillDetails(page, { name: "Invite Ivy", email });
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await page.waitForURL(/\/booking\/[a-f0-9]{48}/);
    const token = page.url().match(/\/booking\/([a-f0-9]{48})/)![1];

    // customer: the confirmation has the invite
    await expect.poll(async () => (await mails()).filter((m) => toOf(m) === email && invite(m)).length, { timeout: 20_000 }).toBe(1);
    const mine = (await mails()).find((m) => toOf(m) === email && invite(m))!;
    const ics = invite(mine)!;
    expect(mine.attachments[0].filename).toBe("invite.ics");
    expect(field(ics, "METHOD")).toBe("REQUEST");
    expect(field(ics, "SUMMARY")).toContain("Haircut");
    expect(ics).toContain(`mailto:${email}`);
    const uid = field(ics, "UID");
    expect(uid).toMatch(/^[0-9a-f-]{36}@tempo$/);

    // staff: Olivia gets her own notice with the same event
    await expect.poll(async () => (await mails()).filter((m) => toOf(m) !== email && /^New booking:/.test(m.subject) && invite(m)).length, { timeout: 20_000 }).toBeGreaterThan(0);
    const staff = (await mails()).find((m) => toOf(m) !== email && /^New booking:/.test(m.subject))!;
    expect(toOf(staff)).toBe(S.people.ownerA.email);
    expect(staff.subject).toContain("Invite Ivy");
    expect(field(invite(staff)!, "UID")).toBe(uid);
    expect(field(invite(staff)!, "METHOD")).toBe("REQUEST");

    // cancel from the manage page: both get a CANCEL for the same event, with a later sequence
    await mock.clear();
    await page.goto(`/booking/${token}`);
    await page.getByRole("button", { name: "Cancel booking" }).click();
    await page.getByRole("button", { name: "Yes, cancel" }).click();
    await expect.poll(async () => (await mails()).filter((m) => toOf(m) === email && invite(m)).length, { timeout: 20_000 }).toBe(1);
    const cust = invite((await mails()).find((m) => toOf(m) === email && invite(m))!)!;
    expect(field(cust, "METHOD")).toBe("CANCEL");
    expect(field(cust, "UID")).toBe(uid);
    expect(Number(field(cust, "SEQUENCE"))).toBeGreaterThan(Number(field(ics, "SEQUENCE")));
    await expect.poll(async () => (await mails()).filter((m) => toOf(m) === S.people.ownerA.email && /^Cancelled:/.test(m.subject) && invite(m)).length, { timeout: 20_000 }).toBe(1);
    const sCancel = (await mails()).find((m) => toOf(m) === S.people.ownerA.email && /^Cancelled:/.test(m.subject))!;
    expect(field(invite(sCancel)!, "METHOD")).toBe("CANCEL");
    expect(field(invite(sCancel)!, "UID")).toBe(uid);
  });

  test("a staff member with a connected calendar is not emailed a second copy (Tempo already puts the event there); the customer still gets theirs", async ({ page }) => {
    const db = sb();
    const { data: conn, error } = await db.from("calendar_connections").insert({
      org_id: S.orgA.id, member_id: S.orgA.members.sara, provider: "google", status: "active", calendar_id: "primary", external_email: "sara@example.test", refresh_token_enc: "x",
    }).select("id").single();
    expect(error, error?.message).toBeNull();
    try {
      await page.goto(`/${slug}?service=haircut`);
      await page.getByRole("button", { name: /Queen West/ }).click();
      await page.getByRole("button", { name: /Sara Stylist/ }).click();
      await pickDay(page, 7);
      await pickFirstTime(page);
      const email = customerEmail("nodup");
      await fillDetails(page, { name: "No Dup", email });
      await page.getByRole("button", { name: "Confirm booking" }).click();
      await page.waitForURL(/\/booking\/[a-f0-9]{48}/);
      await expect.poll(async () => (await mails()).filter((m) => toOf(m) === email && invite(m)).length, { timeout: 20_000 }).toBe(1);
      await page.waitForTimeout(2500);
      expect((await mails()).filter((m) => /^New booking:/.test(m.subject)), "no second copy for Sara").toHaveLength(0);
    } finally {
      await db.from("calendar_connections").delete().eq("id", conn!.id);
    }
  });
});
