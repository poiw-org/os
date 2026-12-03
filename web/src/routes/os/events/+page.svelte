<script lang="ts">
	import { onMount } from 'svelte';
	import { DateInput } from 'date-picker-svelte';
	import { page } from '$app/state';
	import {
		deleteEvent,
		discordEventUrl,
		eventImageUrl,
		listEvents,
		MAX_EVENT_IMAGE_BYTES,
		MAX_OCCURRENCES,
		occurrences,
		saveEvent
	} from '#lib/api.ts';
	import { formatSpan } from '#lib/format.ts';
	import Loading from '#lib/loading.svelte';
	import { ask, toast } from '#lib/notify.svelte.ts';
	import { t, tn } from '#lib/i18n.svelte.ts';
	import type { CurrentUser, LabEvent } from '#lib/types.ts';

	const user = page.data.user as CurrentUser;
	const PAST_SHOWN = 20;

	let events = $state<LabEvent[]>();
	let busy = $state(false);
	let formOpen = $state(false);
	let editing = $state<LabEvent>();
	let title = $state('');
	let description = $state('');
	let startsAt = $state<Date | null>(null);
	let endsAt = $state<Date | null>(null);
	let location = $state<'lab' | 'online'>('lab');
	let link = $state('');
	let isPrivate = $state(false);
	// 0 is a one-off; otherwise the weeks between dates. Only when adding.
	let everyWeeks = $state(0);
	let until = $state<Date | null>(null);
	// Editing a date of a series: give the later dates the same details too.
	let later = $state(false);
	// undefined keeps the saved picture, null takes it away, a File replaces it.
	let image = $state<File | null>();
	let fileInput = $state<HTMLInputElement>();

	const now = Date.now();
	const upcoming = $derived(events?.filter((e) => e.endsAt.getTime() > now) ?? []);
	const past = $derived(
		events
			?.filter((e) => e.endsAt.getTime() <= now)
			.reverse()
			.slice(0, PAST_SHOWN) ?? []
	);
	const preview = $derived(
		image
			? URL.createObjectURL(image)
			: image === undefined && editing?.imagePath
				? eventImageUrl(editing.imagePath)
				: null
	);
	$effect(() => {
		const url = preview;
		return () => {
			if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
		};
	});

	const dates = $derived(
		everyWeeks && startsAt && until ? occurrences(startsAt, everyWeeks, until).length : 1
	);

	const mayChange = (event: LabEvent) =>
		user.canUnlock && (user.isAdmin || event.createdBy === user.id);

	const refresh = async () => {
		try {
			events = await listEvents(new Date(0));
		} catch (e) {
			events = [];
			toast.error(e instanceof Error ? e.message : t('Could not load the events.'));
		}
	};
	onMount(refresh);

	const run = async (action: () => Promise<unknown>, done: string) => {
		busy = true;
		try {
			await action();
			toast.success(done);
			await refresh();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('That did not work.'));
		}
		busy = false;
	};

	// A new event starts on the next full hour and lasts two hours.
	const nextHour = (hours = 1) =>
		new Date((Math.floor(Date.now() / 3_600_000) + hours) * 3_600_000);

	const openForm = (event?: LabEvent) => {
		formOpen = true;
		editing = event;
		title = event?.title ?? '';
		description = event?.description ?? '';
		startsAt = event?.startsAt ?? nextHour();
		endsAt = event?.endsAt ?? nextHour(3);
		location = event?.location ?? 'lab';
		link = event?.link ?? '';
		isPrivate = event?.private ?? false;
		everyWeeks = 0;
		until = null;
		later = false;
		image = undefined;
		scrollTo({ top: 0 });
	};

	const pick = (input: HTMLInputElement) => {
		const file = input.files?.[0];
		if (!file) return;
		if (file.size > MAX_EVENT_IMAGE_BYTES) {
			toast.error(t('The image is larger than 5 MB.'));
			input.value = '';
			return;
		}
		image = file;
	};

	const save = (submit: SubmitEvent) => {
		submit.preventDefault();
		if (!startsAt || !endsAt) return toast.error(t('Pick when it starts and ends.'));
		if (endsAt <= startsAt) return toast.error(t('It has to end after it starts.'));
		if (everyWeeks && !until) return toast.error(t('Pick until when it repeats.'));
		const fields = { title, description, startsAt, endsAt, location, link, private: isPrivate };
		const repeat = everyWeeks && until ? { everyWeeks, until } : undefined;
		run(
			async () => {
				await saveEvent(user.id, fields, image, { previous: editing, repeat, later });
				formOpen = false;
			},
			editing ? t('Saved.') : t('Event added.')
		);
	};

	const remove = async (event: LabEvent, withLater = false) => {
		const accepted = await ask({
			title: withLater
				? t('Delete {name} on this and every later date?', { name: event.title })
				: t('Delete {name}?', { name: event.title }),
			message: t('It also comes off the calendar and the Discord server.'),
			confirmLabel: t('Delete'),
			tone: 'danger'
		});
		if (accepted)
			run(() => deleteEvent(event, withLater), t('{name} deleted.', { name: event.title }));
	};
</script>

<svelte:head><title>{t('Events')}</title></svelte:head>

{#snippet list(items: LabEvent[], empty: string)}
	{#if items.length === 0}
		<p class="panel px-4 py-8 text-center text-gray-400">{t(empty)}</p>
	{:else}
		<ul class="panel">
			{#each items as event (event.id)}
				<li class="row flex-col items-stretch gap-3 py-4 md:flex-row md:items-start">
					{#if event.imagePath}
						<img
							src={eventImageUrl(event.imagePath)}
							alt=""
							class="aspect-[5/2] w-full object-cover md:w-40"
							loading="lazy"
						/>
					{/if}
					<div class="flex min-w-0 flex-1 flex-col gap-1">
						<p class="flex flex-wrap items-center gap-2">
							<span class="font-bold">{event.title}</span>
							{#if event.private}<span class="chip">{t('Private')}</span>{/if}
							{#if event.seriesId}<span class="chip">{t('Repeats')}</span>{/if}
						</p>
						<p class="text-sm">{formatSpan(event.startsAt, event.endsAt)}</p>
						<p class="text-sm text-gray-400">
							{event.location === 'online' ? t('Online') : t('At the lab')}
							{#if event.link}
								·
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an outside page -->
								<a href={event.link} target="_blank" rel="noreferrer" class="underline"
									>{event.link}</a
								>
							{/if}
							{#if event.discordEventId}
								·
								<!-- eslint-disable svelte/no-navigation-without-resolve -- an outside page -->
								<a
									href={discordEventUrl(event.discordEventId)}
									target="_blank"
									rel="noreferrer"
									class="underline">Discord</a
								>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							{/if}
						</p>
					</div>
					{#if mayChange(event)}
						<div class="flex shrink-0 flex-wrap gap-2">
							<button type="button" class="btn" disabled={busy} onclick={() => openForm(event)}
								>{t('Edit')}</button
							>
							<button
								type="button"
								class="btn tone-red"
								disabled={busy}
								onclick={() => remove(event)}>{t('Delete')}</button
							>
							{#if event.seriesId}
								<button
									type="button"
									class="btn tone-red"
									disabled={busy}
									onclick={() => remove(event, true)}>{t('Delete this and later')}</button
								>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<div class="stagger flex max-w-4xl flex-col gap-6 px-4 py-6 md:px-8 md:py-10">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="text-2xl">{t('Events')}</h1>
		{#if user.canUnlock && !formOpen}
			<button type="button" class="btn btn-primary" onclick={() => openForm()}
				>{t('+ Add an event')}</button
			>
		{/if}
	</div>
	<p class="text-gray-400">
		{user.canUnlock
			? t(
					'Events show on the homepage calendar and on the po/iw Discord server. You can change the ones you added.'
				)
			: t('Only admins and members with an active key can add events.')}
	</p>

	{#if formOpen}
		<form onsubmit={save} class="panel grid gap-4 p-4">
			<h2 class="font-bold">{editing ? t('Edit event') : t('New event')}</h2>
			<label class="flex flex-col gap-1.5">
				<span class="eyebrow">{t('Title')}</span>
				<input required maxlength="100" bind:value={title} class="px-3 py-2" />
			</label>
			<label class="flex flex-col gap-1.5">
				<span class="eyebrow">{t('Description')}</span>
				<textarea maxlength="1000" rows="4" bind:value={description} class="px-3 py-2"></textarea>
			</label>
			<div class="grid gap-4 sm:grid-cols-2">
				<div class="flex flex-col gap-1.5">
					<span class="eyebrow">{t('Starts')}</span>
					<DateInput
						format="yyyy-MM-dd HH:mm"
						timePrecision="minute"
						min={new Date('2020')}
						max={new Date('2100')}
						bind:value={startsAt}
					/>
				</div>
				<div class="flex flex-col gap-1.5">
					<span class="eyebrow">{t('Ends')}</span>
					<DateInput
						format="yyyy-MM-dd HH:mm"
						timePrecision="minute"
						min={startsAt ?? new Date('2020')}
						max={new Date('2100')}
						bind:value={endsAt}
					/>
				</div>
			</div>
			<fieldset class="flex flex-col gap-1.5">
				<legend class="eyebrow mb-1.5">{t('Where')}</legend>
				<div class="flex flex-wrap gap-4">
					<label class="flex items-center gap-2">
						<input type="radio" value="lab" bind:group={location} />{t('At the lab')}
					</label>
					<label class="flex items-center gap-2">
						<input type="radio" value="online" bind:group={location} />{t('Online')}
					</label>
				</div>
			</fieldset>
			<label class="flex flex-col gap-1.5">
				<span class="eyebrow"
					>{location === 'online'
						? t('Where to join (https://…)')
						: t('A page about it (optional, https://…)')}</span
				>
				<input
					type="url"
					required={location === 'online'}
					pattern="https://\S+"
					maxlength="100"
					bind:value={link}
					class="px-3 py-2"
				/>
			</label>
			{#if !editing}
				<div class="grid gap-4 sm:grid-cols-2">
					<label class="flex flex-col gap-1.5">
						<span class="eyebrow">{t('Repeats')}</span>
						<select bind:value={everyWeeks} class="px-3 py-2">
							<option value={0}>{t('Does not repeat')}</option>
							<option value={1}>{t('Every week')}</option>
							<option value={2}>{t('Every 2 weeks')}</option>
						</select>
					</label>
					{#if everyWeeks}
						<div class="flex flex-col gap-1.5">
							<span class="eyebrow">{t('Until')}</span>
							<DateInput
								format="yyyy-MM-dd"
								closeOnSelection
								min={startsAt ?? new Date()}
								max={new Date('2100')}
								bind:value={until}
							/>
							{#if until}
								<span class="text-sm text-gray-400"
									>{dates >= MAX_OCCURRENCES
										? t('{n} dates, the most one event can have', { n: dates })
										: tn(dates, '{n} date', '{n} dates')}</span
								>
							{/if}
						</div>
					{/if}
				</div>
			{:else if editing.seriesId}
				<label class="flex items-start gap-2">
					<input type="checkbox" bind:checked={later} class="mt-1" />
					<span>
						{t('Also change the later dates of this series')}
						<span class="block text-sm text-gray-400"
							>{t('Everything but the time; each date keeps its own.')}</span
						>
					</span>
				</label>
			{/if}
			<label class="flex items-start gap-2">
				<input type="checkbox" bind:checked={isPrivate} class="mt-1" />
				<span>
					{t('Private')}
					<span class="block text-sm text-gray-400"
						>{t(
							'Only admins and members with an active key see it. It is not posted to Discord or the public calendar feed.'
						)}</span
					>
				</span>
			</label>
			<div class="flex flex-col gap-1.5">
				<span class="eyebrow">{t('Image (optional, up to 5 MB)')}</span>
				{#if preview}
					<img src={preview} alt="" class="aspect-[5/2] w-full max-w-md object-cover" />
				{/if}
				<div class="flex flex-wrap gap-2">
					<input
						bind:this={fileInput}
						type="file"
						accept="image/jpeg,image/png,image/webp,image/gif"
						class="sr-only"
						onchange={(e) => pick(e.currentTarget)}
					/>
					<button type="button" class="btn" onclick={() => fileInput?.click()}
						>{preview ? t('Change image') : t('Choose image')}</button
					>
					{#if preview}
						<button
							type="button"
							class="btn"
							onclick={() => {
								image = null;
								if (fileInput) fileInput.value = '';
							}}>{t('Remove image')}</button
						>
					{/if}
				</div>
			</div>
			<div class="flex justify-end gap-2">
				<button type="button" class="btn" disabled={busy} onclick={() => (formOpen = false)}
					>{t('Cancel')}</button
				>
				<button type="submit" class="btn btn-primary" disabled={busy}
					>{editing ? t('Save') : t('Add event')}</button
				>
			</div>
		</form>
	{/if}

	{#if !events}
		<Loading />
	{:else}
		<section class="flex flex-col gap-3">
			<h2 class="eyebrow">{t('Upcoming')}</h2>
			{@render list(upcoming, 'No upcoming events.')}
		</section>
		{#if past.length}
			<section class="flex flex-col gap-3">
				<h2 class="eyebrow">{t('Past')}</h2>
				{@render list(past, '')}
			</section>
		{/if}
	{/if}
</div>
