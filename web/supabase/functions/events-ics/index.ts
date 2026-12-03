// The public events as an iCalendar feed, for subscribing from Google Calendar, Apple Calendar or
// Outlook. Private events are never in it. Anyone may read it, like the homepage calendar.
//
// GET -> text/calendar
//
// Deploys with --no-verify-jwt: calendar apps fetch it without a token.
import { serviceClient } from "../_shared/http.ts";
import { calendar } from "../_shared/events.ts";

// Events that ended this long ago drop out of the feed.
const KEEP_PAST_MS = 90 * 86_400_000;

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const { data, error } = await serviceClient()
    .from("events")
    .select("id, title, description, starts_at, ends_at, location, place, link")
    .eq("private", false)
    .gt("ends_at", new Date(Date.now() - KEEP_PAST_MS).toISOString())
    .order("starts_at");
  if (error) {
    console.error(error);
    return new Response("Could not load the events", { status: 500 });
  }
  return new Response(calendar(data, "po/iw"), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="poiw-events.ics"',
      // Calendar apps poll on their own schedule; a short cache spares the database bursts.
      "Cache-Control": "public, max-age=900",
    },
  });
});
