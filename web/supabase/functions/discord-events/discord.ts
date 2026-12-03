// What Discord is told about one row of public.events: a guild scheduled event of type EXTERNAL,
// which takes a free-text location instead of a voice channel.
import { type EventRow, LAB } from "../_shared/events.ts";

export { LAB };

/** The body for creating or changing the scheduled event; `image` is a data: URI. */
export function scheduledEvent(row: Omit<EventRow, "id">, image?: string) {
  const online = row.location === "online";
  // An online event's link is its location; a lab event's link goes under its description.
  const description = [row.description.trim(), !online && row.link]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 1000);
  return {
    name: row.title.trim(),
    // null, not empty, so an edit that clears the description clears it on Discord too.
    description: description || null,
    privacy_level: 2, // GUILD_ONLY, the only level Discord has
    entity_type: 3, // EXTERNAL
    entity_metadata: { location: online ? (row.link ?? "Online") : LAB },
    scheduled_start_time: new Date(row.starts_at).toISOString(),
    scheduled_end_time: new Date(row.ends_at).toISOString(),
    ...(image && { image }),
  };
}

/** How far ahead a series' occurrences go up to Discord. Keep in step with the sweep's query. */
export const SERIES_AHEAD_MS = 7 * 86_400_000;

/**
 * Whether Discord should get an event it does not have yet. Never a private one, nor one that has
 * started (Discord refuses those). A series shows only its coming week there, which keeps the
 * server under Discord's 100 scheduled events; the hourly sweep adds each occurrence in turn.
 */
export function due(
  row: { private: boolean; series_id: string | null; starts_at: string },
  now = new Date(),
) {
  const wait = new Date(row.starts_at).getTime() - now.getTime();
  return !row.private && wait > 0 && (!row.series_id || wait <= SERIES_AHEAD_MS);
}
