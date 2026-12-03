-- Besides the lab and online, an event can be somewhere else: location 'place', named by `place`
-- (shown on the calendar and as the Discord location), with an optional link like the others.
-- Additive: existing rows and the deployed function keep working; until discord-events is
-- redeployed it shows a place as the lab.

alter table public.events
	add column place text check (char_length(btrim(place)) between 1 and 100),
	drop constraint events_location_check,
	add constraint events_location_check check (location in ('lab', 'online', 'place')),
	add constraint events_place_named check ((location = 'place') = (place is not null));

grant insert (place), update (place) on public.events to authenticated;

-- The trigger also fires when the place changes.
drop trigger sync_event_to_discord on public.events;
create trigger sync_event_to_discord
	after insert or delete
	or update of title, description, starts_at, ends_at, location, place, link, image_path, private
	on public.events
	for each row execute function private.sync_event_to_discord();
