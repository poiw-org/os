-- Supabase Auth's Custom Access Token hook: refuses every token (sign-in and each refresh) that an
-- app in public.lab_access_apps asks for on behalf of someone without lab-access. The consent screen
-- and the `oidc` function already turn them away; this covers an app that calls Supabase's token
-- endpoint directly. Enable it in Dashboard > Authentication > Hooks > Customize Access Token,
-- pointing at public.lab_access_token_hook.
-- security definer: it runs as supabase_auth_admin, which cannot read these tables through their RLS.
create function public.lab_access_token_hook(event jsonb) returns jsonb
	language plpgsql stable security definer set search_path = ''
as $$
declare
	client text := event->'claims'->>'client_id';
begin
	-- Compared as text: a non-OAuth token has no client_id, and a malformed one must not throw.
	if client is not null
		and exists (select 1 from public.lab_access_apps a where a.client_id::text = client)
		and not exists (select 1 from public.user_roles
		                where user_id = (event->>'user_id')::uuid and role = 'lab-access')
	then
		return jsonb_build_object('error', jsonb_build_object(
			'http_code', 403,
			'message', 'Only active members with lab access have access to this app.'));
	end if;
	return event;
end
$$;

revoke execute on function public.lab_access_token_hook from public, anon, authenticated;
grant execute on function public.lab_access_token_hook to supabase_auth_admin;
