-- Admins can block (disable) and unblock a user from the portal. A block is a Supabase ban, so Auth
-- refuses every sign-in and token refresh; private.sync_profile mirrors it to profiles.blocked.
-- While blocked:
--   * every live key is disabled, so it reaches the door's blacklist. Its suspended_at is cleared, so
--     registering a second factor (restore_suspended_keys) can never bring it back;
--   * no key of theirs can be enabled or issued, whoever tries;
--   * they are not an admin, even with a session that is still valid.
-- Unblocking only lets them sign in again: their keys stay disabled until an admin enables them.

create or replace function private.is_admin() returns boolean
	language sql stable security definer set search_path = ''
as $$
	select exists (select 1 from public.admins a
	               join public.profiles p on p.id = a.user_id
	               where a.user_id = (select auth.uid()) and not p.blocked)
		and private.has_second_factor((select auth.uid()))
		and private.session_passed_second_factor()
$$;

-- ---------------------------------------------------------------- the block takes the keys

create function private.disable_blocked_keys() returns trigger
	language plpgsql security definer set search_path = ''
as $$
begin
	update public.keys set disabled = true, suspended_at = null
	where user_id = new.id and expires_at > now() and (not disabled or suspended_at is not null);
	return null;
end
$$;
create trigger disable_blocked_keys
	after update of blocked on public.profiles
	for each row when (new.blocked and not old.blocked)
	execute function private.disable_blocked_keys();

create function private.guard_blocked_key() returns trigger
	language plpgsql security definer set search_path = ''
as $$
begin
	if not new.disabled and exists (select 1 from public.profiles p where p.id = new.user_id and p.blocked) then
		raise exception 'This user is blocked; unblock them first' using errcode = 'P0001';
	end if;
	return new;
end
$$;
create trigger guard_blocked_key
	before insert or update of disabled, user_id on public.keys
	for each row execute function private.guard_blocked_key();

-- Accounts blocked before this migration.
update public.keys k set disabled = true, suspended_at = null
from public.profiles p
where p.id = k.user_id and p.blocked and k.expires_at > now()
  and (not k.disabled or k.suspended_at is not null);

-- ---------------------------------------------------------------- what the portal calls

create function public.set_blocked(target uuid, blocked boolean) returns void
	language plpgsql security definer set search_path = ''
as $$
begin
	if not (select private.is_admin()) then
		raise exception 'only admins block users' using errcode = '42501';
	end if;
	if target = (select auth.uid()) then
		raise exception 'ask another admin to block your account' using errcode = 'P0001';
	end if;
	-- Written here rather than through the Auth admin API so the activity log credits this admin.
	update auth.users
	set banned_until = case when blocked then timestamptz '2099-12-31 00:00:00+00' end
	where id = target;
	if not found then
		raise exception 'unknown user' using errcode = '22023';
	end if;
	-- Ends their refresh tokens now instead of waiting for them to be refused one by one.
	if blocked then
		delete from auth.sessions where user_id = target;
	end if;
end
$$;
revoke execute on function public.set_blocked(uuid, boolean) from public, anon;
grant execute on function public.set_blocked(uuid, boolean) to authenticated;
