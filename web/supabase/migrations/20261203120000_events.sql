-- Events in the lab or online, shown on the homepage calendar. People who may unlock the door
-- (private.can_unlock: an admin, or lab-access with a session that passed its second factor) add
-- them; the author or an admin changes or deletes them.
--
-- Public events are for everyone, signed in or not. A private one is only for admins and lab-access
-- (an active key): row level security hides it from everyone else, and it never goes to Discord or
-- the public calendar feed.
--
-- A repeating event is one row per occurrence, sharing a series_id, so each can be changed or
-- cancelled on its own.
--
-- Public events are mirrored to the po/iw Discord server as scheduled events by the `discord-events`
-- edge function: the trigger below calls it through pg_net after every change, and an hourly job
-- adds what is not there yet (a series' next occurrence, or a change Discord missed). Both need the
-- Vault secrets project_url (already there for security-reminders) and discord_events_secret (the
-- function's DISCORD_EVENTS_SECRET). Without them events still save; they just do not reach Discord.

create table public.events (
	id uuid primary key default gen_random_uuid(),
	-- Discord's limits for a scheduled event's name and description.
	title text not null check (char_length(btrim(title)) between 1 and 100),
	description text not null default '' check (char_length(description) <= 1000),
	starts_at timestamptz not null,
	ends_at timestamptz not null,
	location text not null default 'lab' check (location in ('lab', 'online')),
	-- Where to join an online event, or a page about it.
	link text check (link ~ '^https://\S+$' and char_length(link) <= 100),
	-- An object in the event-images bucket: <uploader id>/<uuid>.<ext>. Occurrences of a series share it.
	image_path text check (image_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|gif)$'),
	private boolean not null default false,
	series_id uuid,
	created_by uuid default auth.uid() references public.profiles (id) on delete set null,
	created_at timestamptz not null default now(),
	-- Written by the edge function: the scheduled event, and the message that announced it.
	discord_event_id text,
	discord_message_id text,
	check (ends_at > starts_at)
);
create index events_ends_at on public.events (ends_at);
create index events_series on public.events (series_id) where series_id is not null;

-- Admins and lab-access, whatever their session: the same people who hold the lab-access role.
create function private.sees_private_events() returns boolean
	language sql stable security definer set search_path = ''
as $$ select private.can_unlock_as((select auth.uid())) $$;
revoke execute on function private.sees_private_events() from public, anon;
grant execute on function private.sees_private_events() to authenticated;

alter table public.events enable row level security;

create policy "anyone reads public events" on public.events
	for select to anon using (not private);
create policy "lab-access also reads private events" on public.events
	for select to authenticated using (not private or (select private.sees_private_events()));
create policy "key holders add events" on public.events
	for insert to authenticated
	with check ((select private.can_unlock()) and created_by = (select auth.uid()));
create policy "authors and admins change events" on public.events
	for update to authenticated
	using ((select private.can_unlock()) and (created_by = (select auth.uid()) or (select private.is_admin())))
	with check (true);
create policy "authors and admins delete events" on public.events
	for delete to authenticated
	using ((select private.can_unlock()) and (created_by = (select auth.uid()) or (select private.is_admin())));

revoke all on public.events from public, anon, authenticated;
grant select on public.events to anon, authenticated;
-- Never the author or the Discord ids.
grant insert (title, description, starts_at, ends_at, location, link, image_path, private, series_id)
	on public.events to authenticated;
grant update (title, description, starts_at, ends_at, location, link, image_path, private)
	on public.events to authenticated;
grant delete on public.events to authenticated;
grant all on public.events to service_role;

-- ---------------------------------------------------------------- images

-- shortcut: the bucket is public, so a private event's picture is readable by anyone who has its
-- (random) URL; serve it through signed URLs if a picture itself must stay private.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-images', 'event-images', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

-- Reading by URL needs no policy. Removing a file through the API needs select as well as delete;
-- limited to the uploader so nobody can list other people's (private events') pictures.
create policy "uploaders and admins see their event images" on storage.objects
	for select to authenticated
	using (bucket_id = 'event-images'
	       and (owner_id = (select auth.uid())::text or (select private.is_admin())));
create policy "key holders upload event images" on storage.objects
	for insert to authenticated
	with check (bucket_id = 'event-images'
	            and (storage.foldername(name))[1] = (select auth.uid())::text
	            and (select private.can_unlock()));
create policy "uploaders and admins remove event images" on storage.objects
	for delete to authenticated
	using (bucket_id = 'event-images'
	       and (owner_id = (select auth.uid())::text or (select private.is_admin())));

-- ---------------------------------------------------------------- Discord

create function private.call_discord_events(body jsonb) returns void
	language plpgsql security definer set search_path = ''
as $$
declare
	base text := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url');
	secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'discord_events_secret');
begin
	if base is null or secret is null then
		return;
	end if;
	perform net.http_post(
		url := base || '/functions/v1/discord-events',
		headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-secret', secret),
		body := body,
		-- Cover images go up with the events; the 5 s default can cut that call short.
		timeout_milliseconds := 60000
	);
end
$$;
revoke execute on function private.call_discord_events(jsonb) from public, anon, authenticated;

create function private.sync_event_to_discord() returns trigger
	language plpgsql security definer set search_path = ''
as $$
begin
	-- The function reads the row as it is when the call arrives; a deleted row's Discord ids only
	-- survive in this message.
	perform private.call_discord_events(jsonb_build_object(
		'id', coalesce(new.id, old.id),
		'discord_event_id', case when tg_op = 'DELETE' then old.discord_event_id end,
		'discord_message_id', case when tg_op = 'DELETE' then old.discord_message_id end
	));
	return null;
end
$$;
revoke execute on function private.sync_event_to_discord() from public, anon, authenticated;

-- Not on the Discord ids: the function's own writes must not call it again.
create trigger sync_event_to_discord
	after insert or delete or update of title, description, starts_at, ends_at, location, link, image_path, private
	on public.events
	for each row execute function private.sync_event_to_discord();

select cron.schedule('discord-events-sweep', '17 * * * *',
	$job$ select private.call_discord_events('{"sweep": true}'::jsonb) $job$);
