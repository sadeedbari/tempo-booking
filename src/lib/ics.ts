/**
 * Calendar invite files (.ics, RFC 5545) for the emails Tempo sends about a booking.
 * Pure functions (no database, no email): easy to test. The same UID is used for a booking's whole life, so a
 * "rescheduled" invite updates the event already on the person's calendar and a "cancelled" one removes it.
 */

export interface InviteInput {
  /** One per booking, never changes: the calendar matches updates and cancellations to the event by this. */
  uid: string;
  /** REQUEST = add or update the event; CANCEL = remove it. */
  method: "REQUEST" | "CANCEL";
  /** Must go up with every update or calendars ignore it as stale. */
  sequence: number;
  start: Date | string;
  end: Date | string;
  summary: string;
  description?: string;
  location?: string;
  organizer: { name: string; email: string };
  attendee: { name: string; email: string };
  /** The moment the file was made. Defaults to now. */
  stamp?: Date;
}

const utc = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Escapes a TEXT value. */
export function icsText(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** A parameter value (such as a name) in double quotes, with anything that could break the line removed. */
const param = (s: string) => `"${s.replace(/["\r\n]/g, "").trim()}"`;

/** Lines may be at most 75 bytes; longer ones continue on the next line starting with a space. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, "utf8");
    if (bytes + n > (out.length === 0 ? 75 : 74)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildInvite(i: InviteInput): string {
  const cancel = i.method === "CANCEL";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tempo//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${i.method}`,
    "BEGIN:VEVENT",
    `UID:${i.uid}`,
    `SEQUENCE:${Math.max(0, Math.floor(i.sequence))}`,
    `DTSTAMP:${utc(i.stamp ?? new Date())}`,
    `DTSTART:${utc(i.start)}`,
    `DTEND:${utc(i.end)}`,
    `SUMMARY:${icsText(i.summary)}`,
    ...(i.description ? [`DESCRIPTION:${icsText(i.description)}`] : []),
    ...(i.location ? [`LOCATION:${icsText(i.location)}`] : []),
    `ORGANIZER;CN=${param(i.organizer.name)}:mailto:${i.organizer.email}`,
    // Already accepted and no reply wanted: nobody gets "X accepted" emails back, and the event is simply added.
    `ATTENDEE;CN=${param(i.attendee.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:${i.attendee.email}`,
    `STATUS:${cancel ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    ...(cancel ? [] : ["BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY", "DESCRIPTION:Reminder", "END:VALARM"]),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}
