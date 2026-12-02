<script lang="ts">
	import { keyPath } from '#lib/routes.ts';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import {
		changeUserEmail,
		getAnswers,
		getUser,
		isAdmin,
		listAllKeys,
		listActivity,
		listAllUsers,
		listEntries,
		resetSecondFactors,
		saveAnswers,
		setAdmin,
		setBlocked,
		toActivity,
		toEntry,
		toKeySummary
	} from '#lib/api.ts';
	import { formatDate, shortId, withName } from '#lib/format.ts';
	import { liveRows } from '#lib/live.svelte.ts';
	import { ask, toast } from '#lib/notify.svelte.ts';
	import { arrive } from '#lib/motion.ts';
	import { keyStatus } from '#lib/status.ts';
	import Loading from '#lib/loading.svelte';
	import { EXISTING_MEMBER_SOURCE, type OnboardingAnswers } from '#lib/auth.ts';
	import type { UserSummary } from '#lib/types.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Breadcrumb from '#lib/ui/Breadcrumb.svelte';
	import KeyStatusBadge from '#lib/ui/KeyStatusBadge.svelte';
	import Timeline from '#lib/ui/Timeline.svelte';
	import V1Badge from '#lib/ui/V1Badge.svelte';
	import VirtualBadge from '#lib/ui/VirtualBadge.svelte';
	import IssueKeyMenu from '#lib/ui/IssueKeyMenu.svelte';
	import { t, tn } from '#lib/i18n.svelte.ts';

	const userId = page.params.id ?? '';

	let user = $state.raw<UserSummary>();
	let admin = $state(false);
	let changingRole = $state(false);
	let changingBlock = $state(false);
	let loadError = $state('');
	// The database refuses changes to your own role, so the control is hidden for yourself.
	const self = userId === page.data.user.id;

	// The stream is scoped by RLS to admins and filtered to this user's keys on the server.
	const keys = liveRows({
		table: 'keys',
		filter: `user_id=eq.${userId}`,
		load: () => listAllKeys(userId),
		map: toKeySummary,
		sort: (a, b) => b.expiresAt.getTime() - a.expiresAt.getTime()
	});
	// Entries reference keys by text id with no FK, so the stream is not filterable by user;
	// the client keeps only rows for this user's keys.
	const entries = liveRows({
		table: 'entries',
		load: async () => {
			const ids = (await listAllKeys(userId)).map((key) => key.id);
			return listEntries({ keyIds: ids, openedBy: [userId], limit: 25 });
		},
		map: toEntry,
		accept: (entry) =>
			entry.openedBy === userId || (keys.items ?? []).some((key) => key.id === entry.keyId),
		sort: (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
		limit: 25
	});

	// Changes made to this member, written by database triggers; admins only (RLS).
	const activity = liveRows({
		table: 'activity',
		filter: `user_id=eq.${userId}`,
		load: () => listActivity(userId),
		map: toActivity,
		sort: (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
		limit: 50
	});
	// Names for the people behind the changes.
	let people = $state.raw(new Map<string, string>());
	const actorName = (id: string) => people.get(id) ?? t('Unknown user');

	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	const serialByKey = $derived(
		new Map((keys.items ?? []).map((key) => [key.id, key.serialNumber]))
	);

	const REFERRALS: [OnboardingAnswers['referralSource'], string][] = [
		['friend', 'A friend'],
		['welcome_day', 'Freshmen welcome day'],
		['newsletter', 'Newsletter'],
		['campaign', 'Promotional campaign'],
		[EXISTING_MEMBER_SOURCE, 'Existing member before questionnaire']
	];
	// The member's questionnaire answers: undefined while loading, null when not yet completed.
	let answers = $state<OnboardingAnswers | null>();
	let draft = $state<OnboardingAnswers>();
	let savingAnswers = $state(false);
	const answersChanged = $derived(
		Boolean(answers && draft && JSON.stringify(answers) !== JSON.stringify(draft))
	);

	let resetting = $state(false);
	const resetFactors = async () => {
		if (!confirm(t('Remove all of this user’s passkeys and authenticator apps?'))) return;
		resetting = true;
		try {
			const { removed } = await resetSecondFactors(userId);
			toast.success(tn(removed, 'Removed {n} sign-in factor.', 'Removed {n} sign-in factors.'));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('Could not reset the factors.'));
		}
		resetting = false;
	};

	let newEmail = $state('');
	let changingEmail = $state(false);
	const changeEmail = async (event: SubmitEvent) => {
		event.preventDefault();
		if (!user) return;
		const accepted = await ask({
			title: t('Change email?'),
			message: t(
				'{who} will sign in with {email} from now on. It takes effect immediately, with no confirmation email.',
				{ who: withName(user), email: newEmail.trim() }
			),
			confirmLabel: t('Change email')
		});
		if (!accepted) return;
		changingEmail = true;
		try {
			const { email } = await changeUserEmail(user.id, newEmail);
			user = { ...user, email };
			newEmail = '';
			toast.success(t('Email changed.'));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('Could not change the email.'));
		}
		changingEmail = false;
	};

	const saveDraft = async (event: SubmitEvent) => {
		event.preventDefault();
		if (!draft || !user) return;
		savingAnswers = true;
		try {
			await saveAnswers(userId, draft);
			answers = { ...draft };
			user = { ...user, fullName: `${draft.firstName} ${draft.lastName}`.trim() };
			toast.success(t('Answers saved.'));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('Could not save the answers.'));
		}
		savingAnswers = false;
	};

	onMount(async () => {
		listAllUsers()
			.then((all) => (people = new Map(all.map((u) => [u.id, withName(u)]))))
			.catch(() => {});
		getAnswers(userId)
			.then((loaded) => {
				answers = loaded;
				draft = loaded ? { ...loaded } : undefined;
			})
			.catch(() => (answers = null));
		try {
			[user, admin] = userId
				? await Promise.all([getUser(userId), isAdmin(userId)])
				: [undefined, false];
			if (!user) loadError = t('User not found.');
		} catch (e) {
			loadError = e instanceof Error ? e.message : t('Could not load the user.');
		}
	});

	const toggleAdmin = async () => {
		if (!user) return;
		const accepted = await ask(
			admin
				? {
						title: t('Remove admin?'),
						message: t(
							'{who} will no longer manage users, keys or the door. Their own keys keep working.',
							{ who: withName(user) }
						),
						confirmLabel: t('Remove admin'),
						tone: 'danger'
					}
				: {
						title: t('Make admin?'),
						message: t(
							'{who} will be able to manage every user, key and the door, including other admins.',
							{ who: withName(user) }
						),
						confirmLabel: t('Make admin')
					}
		);
		if (!accepted) return;
		changingRole = true;
		try {
			await setAdmin(user.id, !admin);
			admin = !admin;
			toast.success(
				admin
					? t('{who} is now an admin.', { who: withName(user) })
					: t('{who} is no longer an admin.', { who: withName(user) })
			);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('Could not change the role.'));
		} finally {
			changingRole = false;
		}
	};

	const toggleBlocked = async () => {
		if (!user) return;
		const blocked = !user.blocked;
		const accepted = await ask(
			blocked
				? {
						title: t('Block user?'),
						message: t(
							'{who} will be signed out and unable to sign in. Their keys are disabled and no key can be issued to them until they are unblocked.',
							{ who: withName(user) }
						),
						confirmLabel: t('Block user'),
						tone: 'danger'
					}
				: {
						title: t('Unblock user?'),
						message: t(
							'{who} will be able to sign in again. Their keys stay disabled until you enable them.',
							{ who: withName(user) }
						),
						confirmLabel: t('Unblock user')
					}
		);
		if (!accepted) return;
		changingBlock = true;
		try {
			await setBlocked(user.id, blocked);
			user = { ...user, blocked };
			toast.success(
				blocked
					? t('{who} is blocked.', { who: withName(user) })
					: t('{who} is unblocked.', { who: withName(user) })
			);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('Could not change the block.'));
		} finally {
			changingBlock = false;
		}
	};
</script>

<svelte:head>
	<title>{user ? user.fullName || user.email : t('User')}</title>
</svelte:head>

<div class="stagger flex flex-col gap-8 px-4 py-6 md:px-8 md:py-10 lg:flex-row lg:items-start">
	{#if loadError}
		<span class="flex w-full justify-center px-10 pt-20 text-red-500">{loadError}</span>
	{:else if !user || !keys.items}
		<Loading />
	{:else}
		<div class="relative z-10 flex max-w-4xl min-w-0 flex-1 flex-col gap-6">
			<Breadcrumb
				crumbs={[{ label: t('Users'), href: '/os' }, { label: user.fullName || user.email }]}
			/>

			<div class="flex flex-wrap items-center justify-between gap-4">
				<span class="flex items-center gap-4">
					<Avatar email={user.email} size={56} />
					<span class="flex flex-col">
						<span class="text-xl font-bold break-all">{user.fullName || user.email}</span>
						{#if user.fullName}<span class="break-all text-gray-400">{user.email}</span>{/if}
						<span class="text-gray-400"
							>{#if admin}<span class="text-ink">{t('admin')}</span> ·
							{/if}{tn(keys.items.length, '{n} key', '{n} keys')}{#if user.blocked}
								· <span class="text-red-500">{t('blocked')}</span>{/if}</span
						>
					</span>
				</span>
				<span class="flex flex-wrap gap-2">
					{#if !self}
						<button class="btn" onclick={toggleAdmin} disabled={changingRole}
							>{admin ? t('Remove admin') : t('Make admin')}</button
						>
						<button
							class="btn {user.blocked ? '' : 'text-red-500'}"
							onclick={toggleBlocked}
							disabled={changingBlock}>{user.blocked ? t('Unblock user') : t('Block user')}</button
						>
					{/if}
					<button class="btn" onclick={resetFactors} disabled={resetting}>{t('Reset 2FA')}</button>
					{#if !user.blocked}
						<IssueKeyMenu trigger="btn btn-primary" user={user.id} align="right" />
					{/if}
				</span>
			</div>

			{#if !self}
				<div class="flex flex-col gap-2">
					<h2 class="font-bold">{t('Email')}</h2>
					<form onsubmit={changeEmail} class="panel flex flex-wrap items-end gap-2 p-4">
						<label class="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
							<span class="eyebrow">{t('New email')}</span>
							<input
								required
								type="email"
								autocomplete="off"
								placeholder={user.email}
								bind:value={newEmail}
								class="px-3 py-2"
							/>
						</label>
						<button
							type="submit"
							class="btn btn-primary"
							disabled={changingEmail || !newEmail.trim()}
						>
							{changingEmail ? t('Changing…') : t('Change email')}
						</button>
					</form>
				</div>
			{/if}

			<div class="flex flex-col gap-2">
				<h2 class="font-bold">{t('Questionnaire')}</h2>
				{#if draft}
					<form onsubmit={saveDraft} class="panel grid gap-4 p-4 sm:grid-cols-2">
						<label class="flex flex-col gap-1.5">
							<span class="eyebrow">{t('First name')}</span>
							<input required bind:value={draft.firstName} class="px-3 py-2" />
						</label>
						<label class="flex flex-col gap-1.5">
							<span class="eyebrow">{t('Last name')}</span>
							<input required bind:value={draft.lastName} class="px-3 py-2" />
						</label>
						<label class="flex flex-col gap-1.5">
							<span class="eyebrow">{t('Studies')}</span>
							<select bind:value={draft.studies} class="px-3 py-2">
								<option value={true}>{t('Yes')}</option>
								<option value={false}>{t('No')}</option>
							</select>
						</label>
						{#if draft.studies}
							<label class="flex flex-col gap-1.5">
								<span class="eyebrow">{t('Department')}</span>
								<input required bind:value={draft.department} class="px-3 py-2" />
							</label>
						{/if}
						<label class="flex flex-col gap-1.5">
							<span class="eyebrow">{t('How they found the lab')}</span>
							<select bind:value={draft.referralSource} class="px-3 py-2">
								{#each REFERRALS as [value, text] (value)}
									<option {value}>{t(text)}</option>
								{/each}
							</select>
						</label>
						<label class="flex flex-col gap-1.5">
							<span class="eyebrow">{t('Familiar with DIY equipment')}</span>
							<select bind:value={draft.diyFamiliar} class="px-3 py-2">
								<option value={true}>{t('Yes')}</option>
								<option value={false}>{t('No')}</option>
							</select>
						</label>
						<div class="flex gap-2 sm:col-span-2">
							<button
								type="submit"
								class="btn btn-primary"
								disabled={!answersChanged || savingAnswers}
							>
								{savingAnswers ? t('Saving…') : t('Save answers')}
							</button>
							{#if answersChanged}
								<button
									type="button"
									class="btn"
									onclick={() => answers && (draft = { ...answers })}>{t('Reset')}</button
								>
							{/if}
						</div>
					</form>
				{:else if answers === null}
					<div class="panel">
						<span class="block p-8 text-gray-400"
							>{t('Has not completed the questionnaire yet.')}</span
						>
					</div>
				{/if}
			</div>

			<div class="flex flex-col gap-2">
				<h2 class="font-bold">{t('Keys')}</h2>
				<div class="panel">
					{#each keys.items as key, at (key.id)}
						<a href={keyPath(key.id)} in:arrive={{ index: at }} class="row">
							<span class="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5">
								<span class="font-mono text-[13px]">{shortId(key.id)}</span>
								{#if key.serialNumber}<span class="font-mono text-xs text-gray-400"
										>{key.serialNumber}</span
									>{:else}<VirtualBadge />{/if}
								{#if key.v1}<V1Badge />{/if}
							</span>
							<span class="flex shrink-0 items-center gap-4">
								<span class="hidden text-xs text-gray-400 md:inline"
									>{t('until {date}', { date: formatDate(key.expiresAt).split(',')[0] })}</span
								>
								<KeyStatusBadge status={keyStatus(key, new Date(now))} />
							</span>
						</a>
					{:else}
						<span class="block p-8 text-gray-400">{t('This user has no keys yet.')}</span>
					{/each}
				</div>
			</div>
		</div>

		<aside class="w-full lg:sticky lg:top-6 lg:w-80 lg:shrink-0 xl:w-96">
			<div class="panel flex flex-col lg:max-h-[calc(100vh-6rem)]">
				<div class="flex items-center justify-between border-b px-4 py-2.5">
					<h2 class="eyebrow">{t('Timeline')}</h2>
					<span class="eyebrow"
						>{tn(
							(activity.items?.length ?? 0) + (entries.items?.length ?? 0),
							'{n} event',
							'{n} events'
						)}</span
					>
				</div>
				<div class="overflow-y-auto p-4">
					<Timeline
						activity={activity.items ?? []}
						entries={entries.items ?? []}
						{now}
						{actorName}
						{serialByKey}
					/>
				</div>
			</div>
		</aside>
	{/if}
</div>
