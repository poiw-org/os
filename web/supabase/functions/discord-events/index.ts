// Mirrors public.events to the po/iw Discord server as scheduled events. The table's trigger calls
// this through pg_net after every change, and an hourly job sweeps up what is still missing (see the
// events migration). It reads each row as it is now, so a late or out-of-order call still leaves
// Discord matching the database.
//
// POST { id, discord_event_id?, discord_message_id? } with x-sync-secret -> { action }
//   The Discord ids are only sent for a deleted row, whose ids are gone from the table.
// POST { sweep: true } with x-sync-secret -> { synced }
//
// Private events never go to Discord, and making an event private takes it off. A new scheduled
// event is announced with a message in DISCORD_ANNOUNCE_CHANNEL_ID, when that is set.
//
// Secrets: DISCORD_EVENTS_SECRET (the same value as the Vault secret discord_events_secret) and
// DISCORD_BOT_TOKEN, a bot in the server with the Create Events, Manage Events and (to announce)
// Send Messages permissions. Deploys with --no-verify-jwt: the secret is checked here.
import { Buffer } from "node:buffer";
import { env, HttpError, handlePost, serviceClient } from "../_shared/http.ts";
import { due, scheduledEvent, SERIES_AHEAD_MS } from "./discord.ts";

type Db = ReturnType<typeof serviceClient>;

const GUILD_ID = Deno.env.get("DISCORD_GUILD_ID") ?? "736565100399296583";
const ANNOUNCE_CHANNEL_ID = Deno.env.get("DISCORD_ANNOUNCE_CHANNEL_ID");
const EVENTS = `/guilds/${GUILD_ID}/scheduled-events`;
const SWEEP_LIMIT = 20;

/** Calls Discord; null when the thing is not there (deleted by hand, or long finished). */
async function discord(method: string, path: string, body?: unknown) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: {
      Authorization: `Bot ${env("DISCORD_BOT_TOKEN")}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Discord answered ${method} ${path} with ${response.status}: ${await response.text()}`);
  return response.status === 204 ? {} : await response.json();
}

const takeDown = async (eventId: unknown, messageId: unknown) => {
  if (typeof eventId === "string") await discord("DELETE", `${EVENTS}/${eventId}`);
  if (typeof messageId === "string" && ANNOUNCE_CHANNEL_ID)
    await discord("DELETE", `/channels/${ANNOUNCE_CHANNEL_ID}/messages/${messageId}`);
};

// shortcut: the whole file (up to the bucket's 5 MB) goes to Discord as-is; resize it here if
// Discord starts refusing large covers.
async function imageData(db: Db, path: string | null) {
  if (!path) return undefined;
  const { data, error } = await db.storage.from("event-images").download(path);
  if (error) {
    // The event still goes up, just without its picture.
    console.error(error);
    return undefined;
  }
  return `data:${data.type};base64,${Buffer.from(await data.arrayBuffer()).toString("base64")}`;
}

async function sync(db: Db, id: string, deleted: Record<string, unknown> = {}) {
  const { data: row, error } = await db
    .from("events")
    .select(
      "title, description, starts_at, ends_at, location, place, link, image_path, private, series_id, discord_event_id, discord_message_id",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;

  if (!row) {
    await takeDown(deleted.discord_event_id, deleted.discord_message_id);
    return "deleted";
  }
  if (row.private) {
    if (!row.discord_event_id) return "private";
    await takeDown(row.discord_event_id, row.discord_message_id);
    await db.from("events").update({ discord_event_id: null, discord_message_id: null })
      .eq("id", id).eq("discord_event_id", row.discord_event_id);
    return "removed";
  }

  if (row.discord_event_id) {
    const event = scheduledEvent(row, await imageData(db, row.image_path));
    if (await discord("PATCH", `${EVENTS}/${row.discord_event_id}`, event)) return "updated";
  }
  if (!due(row)) return "skipped";

  const created = await discord("POST", EVENTS, scheduledEvent(row, await imageData(db, row.image_path)));
  // A quick edit right after the insert makes two calls that both create. Only the first to save
  // its id keeps its copy; the other takes its own back.
  // shortcut: the copy that stays may miss that edit until the next change; fine for a calendar.
  const save = db.from("events").update({ discord_event_id: created.id }).eq("id", id);
  const { data: saved, error: saveError } = await (row.discord_event_id
    ? save.eq("discord_event_id", row.discord_event_id)
    : save.is("discord_event_id", null)
  ).select("id");
  if (saveError || !saved?.length) {
    await discord("DELETE", `${EVENTS}/${created.id}`);
    if (saveError) throw saveError;
    return "duplicate";
  }

  if (ANNOUNCE_CHANNEL_ID) {
    try {
      // Discord shows the link as the event's card. No mentions: a title cannot ping @everyone.
      const message = await discord("POST", `/channels/${ANNOUNCE_CHANNEL_ID}/messages`, {
        content: `https://discord.com/events/${GUILD_ID}/${created.id}`,
        allowed_mentions: { parse: [] },
      });
      if (message) await db.from("events").update({ discord_message_id: message.id }).eq("id", id);
    } catch (e) {
      // The event is up; a missed announcement is not worth undoing it for.
      console.error(e);
    }
  }
  return "created";
}

Deno.serve((req) =>
  handlePost(req, async (body) => {
    if (req.headers.get("x-sync-secret") !== env("DISCORD_EVENTS_SECRET"))
      throw new HttpError(401, "Invalid secret");
    const db = serviceClient();

    if (body.sweep === true) {
      // What due() would create: public, not started, not on Discord, and a series' coming week.
      const now = new Date();
      const { data, error } = await db
        .from("events")
        .select("id")
        .eq("private", false)
        .is("discord_event_id", null)
        .gt("starts_at", now.toISOString())
        .or(`series_id.is.null,starts_at.lte.${new Date(now.getTime() + SERIES_AHEAD_MS).toISOString()}`)
        .order("starts_at")
        .limit(SWEEP_LIMIT);
      if (error) throw error;
      let synced = 0;
      for (const { id } of data) {
        try {
          if ((await sync(db, id)) === "created") synced++;
        } catch (e) {
          // One refused event must not hold up the rest; the next sweep tries it again.
          console.error(e);
        }
      }
      return { synced };
    }

    return { action: await sync(db, String(body.id ?? ""), body) };
  })
);
