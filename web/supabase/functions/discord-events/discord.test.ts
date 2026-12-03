// Run with: node --test supabase/functions/discord-events/discord.test.ts   (from web/)
import assert from "node:assert/strict";
import test from "node:test";
import { due, LAB, scheduledEvent } from "./discord.ts";

const row = {
  title: " Soldering night ",
  description: "",
  starts_at: "2026-12-10T18:00:00+02:00",
  ends_at: "2026-12-10T21:00:00+02:00",
  location: "lab",
  link: null,
};

test("a lab event is placed at the lab, in UTC, without an empty description", () => {
  const event = scheduledEvent(row);
  assert.equal(event.name, "Soldering night");
  assert.equal(event.description, null);
  assert.deepEqual(event.entity_metadata, { location: LAB });
  assert.equal(event.entity_type, 3);
  assert.equal(event.scheduled_start_time, "2026-12-10T16:00:00.000Z");
  assert.equal(event.scheduled_end_time, "2026-12-10T19:00:00.000Z");
  assert.equal("image" in event, false);
});

test("a lab event's link goes under its description, capped at Discord's limit", () => {
  const event = scheduledEvent({ ...row, description: "x".repeat(990), link: "https://poiw.org/a" });
  assert.equal(event.description?.length, 1000);
  assert.ok(event.description?.startsWith("x".repeat(990) + "\n\n"));
});

test("an online event's link is its location", () => {
  const link = "https://meet.example/abc";
  const event = scheduledEvent({ ...row, location: "online", link, description: "Talk" }, "data:image/png;base64,AA");
  assert.deepEqual(event.entity_metadata, { location: link });
  assert.equal(event.description, "Talk");
  assert.equal(event.image, "data:image/png;base64,AA");
  assert.deepEqual(scheduledEvent({ ...row, location: "online" }).entity_metadata, { location: "Online" });
});

test("Discord gets public events before they start, and only a series' coming week", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const at = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
  const one = { private: false, series_id: null, starts_at: at(30) };
  assert.equal(due(one, now), true);
  assert.equal(due({ ...one, private: true }, now), false);
  assert.equal(due({ ...one, starts_at: at(-0.01) }, now), false);
  assert.equal(due({ ...one, series_id: "s", starts_at: at(6.9) }, now), true);
  assert.equal(due({ ...one, series_id: "s", starts_at: at(7.1) }, now), false);
});

test("another place is named as the location, with its link under the description", () => {
  const event = scheduledEvent({ ...row, location: "place", place: "Heraklion Port, Pier 2", link: "https://maps.example/p" });
  assert.deepEqual(event.entity_metadata, { location: "Heraklion Port, Pier 2" });
  assert.equal(event.description, "https://maps.example/p");
});
