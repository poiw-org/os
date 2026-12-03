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
	import { eventWhere, formatSpan } from '#lib/format.ts';
	import Loading from '#lib/loading.svelte';
	import { reduced, springDriver } from '#lib/motion.ts';
	import { ask, toast } from '#lib/notify.svelte.ts';
	import { dateLocale, t, tn } from '#lib/i18n.svelte.ts';
	import type { CurrentUser, LabEvent } from '#lib/types.ts';
	import DatePlate from '#lib/ui/DatePlate.svelte';

	const user = page.data.user as CurrentUser;
	const PAST_SHOWN = 20;

	let events = $state<LabEvent[]>();
	let busy = $state(false);
	let editing = $state<LabEvent>();
	let title = $state('');
	let description = $state('');
	let startsAt = $state<Date | null>(null);
	let endsAt = $state<Date | null>(null);
	let location = $state<LabEvent['location']>('lab');
	let place = $state('');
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
	let dragging = $state(false);

	const now = Date.now();
	const upcoming = $derived(events?.filter((e) => e.endsAt.getTime() > now) ?? []);
	const past = $derived(
		events
			?.filter((e) => e.endsAt.getTime() <= now)
			.reverse()
			.slice(0, PAST_SHOWN) ?? []
	);
	// The coming events under a heading per month.
	const months = $derived.by(() => {
		const groups: { label: string; items: LabEvent[] }[] = [];
		for (const event of upcoming) {
			const label = event.startsAt.toLocaleDateString(dateLocale(), {
				month: 'long',
				year: 'numeric'
			});
			if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
			groups.at(-1)!.items.push(event);
		}
		return groups;
	});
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

	// ---- the form, in a sheet from the right edge (the bottom on phones) that leaves the same way

	let dialog = $state<HTMLDialogElement>();
	let surface = $state<HTMLElement>();
	let bottom = false;
	const sheet = springDriver(
		(p) => {
			if (!dialog || !surface) return;
			const shown = Math.min(Math.max(p, 0), 1);
			dialog.style.setProperty('--scrim', String(shown));
			if (reduced()) surface.style.opacity = String(shown);
			else
				surface.style.transform = bottom
					? `translateY(${(1 - p) * 100}%)`
					: `translateX(${(1 - p) * 100}%)`;
		},
		{ response: 0.36, damping: 1 }
	);

	// A new event starts on the next full hour and lasts two hours.
	const nextHour = (hours = 1) =>
		new Date((Math.floor(Date.now() / 3_600_000) + hours) * 3_600_000);

	const openForm = (event?: LabEvent) => {
		editing = event;
		title = event?.title ?? '';
		description = event?.description ?? '';
		startsAt = event?.startsAt ?? nextHour();
		endsAt = event?.endsAt ?? nextHour(3);
		location = event?.location ?? 'lab';
		place = event?.place ?? '';
		link = event?.link ?? '';
		isPrivate = event?.private ?? false;
		everyWeeks = 0;
		until = null;
		later = false;
		image = undefined;
		if (!dialog) return;
		if (!dialog.open) dialog.showModal();
		bottom = matchMedia('(max-width: 639px)').matches;
		sheet.to(1);
	};
	const closeForm = () => sheet.to(0, { onsettle: () => dialog?.close() });

	const pick = (file: File | undefined) => {
		if (!file) return;
		if (!file.type.startsWith('image/')) return toast.error(t('That is not an image.'));
		if (file.size > MAX_EVENT_IMAGE_BYTES) {
			toast.error(t('The image is larger than 5 MB.'));
			if (fileInput) fileInput.value = '';
			return;
		}
		image = file;
	};

	const save = (submit: SubmitEvent) => {
		submit.preventDefault();
		if (!startsAt || !endsAt) return toast.error(t('Pick when it starts and ends.'));
		if (endsAt <= startsAt) return toast.error(t('It has to end after it starts.'));
		if (everyWeeks && !until) return toast.error(t('Pick until when it repeats.'));
		const fields = {
			title,
			description,
			startsAt,
			endsAt,
			location,
			place,
			link,
			private: isPrivate
		};
		const repeat = everyWeeks && until ? { everyWeeks, until } : undefined;
		run(
			async () => {
				await saveEvent(user.id, fields, image, { previous: editing, repeat, later });
				closeForm();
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

{#snippet actions(event: LabEvent)}
	<!-- eslint-disable svelte/no-navigation-without-resolve -- outside pages -->
	{#if event.discordEventId}
		<a href={discordEventUrl(event.discordEventId)} target="_blank" rel="noreferrer" class="btn"
			>{t('On Discord')}</a
		>
	{/if}
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{#if mayChange(event)}
		<button type="button" class="btn" disabled={busy} onclick={() => openForm(event)}
			>{t('Edit')}</button
		>
		<button type="button" class="btn tone-red" disabled={busy} onclick={() => remove(event)}
			>{t('Delete')}</button
		>
		{#if event.seriesId}
			<button type="button" class="btn tone-red" disabled={busy} onclick={() => remove(event, true)}
				>{t('Delete this and later')}</button
			>
		{/if}
	{/if}
{/snippet}

{#snippet where(event: LabEvent)}
	{eventWhere(event)}
	{#if event.link && event.location !== 'online'}
		·
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an outside page -->
		<a href={event.link} target="_blank" rel="noreferrer" class="underline">{t('Link')}</a>
	{:else if event.link}
		·
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an outside page -->
		<a href={event.link} target="_blank" rel="noreferrer" class="underline">{event.link}</a>
	{/if}
{/snippet}

<div class="stagger flex max-w-6xl flex-col gap-8 px-4 py-6 md:px-8 md:py-10">
	<div class="flex flex-wrap items-end justify-between gap-4">
		<div class="flex max-w-2xl flex-col gap-2">
			<h1 class="text-2xl">{t('Events')}</h1>
			<p class="text-gray-400">
				{user.canUnlock
					? t(
							'Events show on the homepage calendar and on the po/iw Discord server. You can change the ones you added.'
						)
					: t('Only admins and members with an active key can add events.')}
			</p>
		</div>
		{#if user.canUnlock}
			<button type="button" class="btn btn-primary" onclick={() => openForm()}
				>{t('+ Add an event')}</button
			>
		{/if}
	</div>

	{#if !events}
		<Loading />
	{:else}
		{#each months as month (month.label)}
			<section class="flex flex-col gap-3">
				<h2 class="eyebrow first-letter:uppercase">{month.label}</h2>
				<ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
					{#each month.items as event (event.id)}
						<li class="card panel flex flex-col">
							<div class="cover">
								{#if event.imagePath}
									<img src={eventImageUrl(event.imagePath)} alt="" loading="lazy" />
								{:else}
									<DatePlate date={event.startsAt} size="lg" />
								{/if}
							</div>
							<div class="flex flex-1 flex-col gap-1.5 p-4">
								{#if event.private || event.seriesId}
									<p class="flex flex-wrap gap-1.5">
										{#if event.private}<span class="chip">{t('Private')}</span>{/if}
										{#if event.seriesId}<span class="chip">{t('Repeats')}</span>{/if}
									</p>
								{/if}
								<h3 class="text-lg font-bold">{event.title}</h3>
								<p class="text-sm">{formatSpan(event.startsAt, event.endsAt)}</p>
								<p class="text-sm text-gray-400">{@render where(event)}</p>
								<div class="mt-auto flex flex-wrap gap-2 pt-3">{@render actions(event)}</div>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{:else}
			<div class="panel flex flex-col items-center gap-4 px-6 py-12 text-center">
				<DatePlate date={new Date(now)} />
				<p class="text-gray-400">{t('No upcoming events.')}</p>
				{#if user.canUnlock}
					<button type="button" class="btn btn-primary" onclick={() => openForm()}
						>{t('+ Add an event')}</button
					>
				{/if}
			</div>
		{/each}

		{#if past.length}
			<details class="panel past">
				<summary class="row cursor-pointer font-bold">{t('Past')} · {past.length}</summary>
				<ul>
					{#each past as event (event.id)}
						<li class="row flex-wrap items-center gap-3 py-3">
							<DatePlate date={event.startsAt} size="sm" />
							<div class="flex min-w-0 flex-1 flex-col">
								<span class="truncate font-bold">{event.title}</span>
								<span class="text-sm text-gray-400">{@render where(event)}</span>
							</div>
							<div class="flex flex-wrap gap-2">{@render actions(event)}</div>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	{/if}
</div>

<dialog
	bind:this={dialog}
	class="form-sheet"
	aria-labelledby="event-form-title"
	oncancel={(e) => {
		e.preventDefault();
		closeForm();
	}}
	onclose={() => sheet.set(0)}
	onclick={(e) => e.target === dialog && closeForm()}
>
	<form bind:this={surface} onsubmit={save} class="surface light">
		<header class="flex items-center justify-between gap-3 border-b px-5 py-3">
			<h2 id="event-form-title" class="font-bold">{editing ? t('Edit event') : t('New event')}</h2>
			<button type="button" class="btn" onclick={closeForm}>{t('Close')}</button>
		</header>

		<div class="body">
			<fieldset>
				<legend class="eyebrow">{t('What')}</legend>
				<label class="field">
					<span>{t('Title')}</span>
					<input required maxlength="100" bind:value={title} class="px-3 py-2" />
				</label>
				<label class="field">
					<span>{t('Description')}</span>
					<textarea maxlength="1000" rows="4" bind:value={description} class="px-3 py-2"></textarea>
				</label>
			</fieldset>

			<fieldset>
				<legend class="eyebrow">{t('When')}</legend>
				<div class="grid gap-4 sm:grid-cols-2">
					<div class="field">
						<span>{t('Starts')}</span>
						<DateInput
							format="yyyy-MM-dd HH:mm"
							timePrecision="minute"
							min={new Date('2020')}
							max={new Date('2100')}
							bind:value={startsAt}
						/>
					</div>
					<div class="field">
						<span>{t('Ends')}</span>
						<DateInput
							format="yyyy-MM-dd HH:mm"
							timePrecision="minute"
							min={startsAt ?? new Date('2020')}
							max={new Date('2100')}
							bind:value={endsAt}
						/>
					</div>
				</div>
				{#if !editing}
					<div class="grid gap-4 sm:grid-cols-2">
						<label class="field">
							<span>{t('Repeats')}</span>
							<select bind:value={everyWeeks} class="px-3 py-2">
								<option value={0}>{t('Does not repeat')}</option>
								<option value={1}>{t('Every week')}</option>
								<option value={2}>{t('Every 2 weeks')}</option>
							</select>
						</label>
						{#if everyWeeks}
							<div class="field">
								<span>{t('Until')}</span>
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
			</fieldset>

			<fieldset>
				<legend class="eyebrow">{t('Where')}</legend>
				<div class="segments" role="radiogroup" aria-label={t('Where')}>
					<label><input type="radio" value="lab" bind:group={location} />{t('At the lab')}</label>
					<label><input type="radio" value="online" bind:group={location} />{t('Online')}</label>
					<label
						><input type="radio" value="place" bind:group={location} />{t('Somewhere else')}</label
					>
				</div>
				{#if location === 'place'}
					<label class="field">
						<span>{t('Place name')}</span>
						<input
							required
							maxlength="100"
							bind:value={place}
							placeholder={t('e.g. Heraklion Port, pier 2')}
							class="px-3 py-2"
						/>
					</label>
				{/if}
				<label class="field">
					<span
						>{location === 'online'
							? t('Where to join (https://…)')
							: location === 'place'
								? t('A map or page for it (optional, https://…)')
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
			</fieldset>

			<fieldset>
				<legend class="eyebrow">{t('Cover')}</legend>
				<label
					class="drop"
					class:dragging
					ondragover={(e) => {
						e.preventDefault();
						dragging = true;
					}}
					ondragleave={() => (dragging = false)}
					ondrop={(e) => {
						e.preventDefault();
						dragging = false;
						pick(e.dataTransfer?.files[0]);
					}}
				>
					<input
						bind:this={fileInput}
						type="file"
						accept="image/jpeg,image/png,image/webp,image/gif"
						class="sr-only"
						onchange={(e) => pick(e.currentTarget.files?.[0])}
					/>
					{#if preview}
						<img src={preview} alt="" />
					{:else}
						<span class="text-sm text-gray-400"
							>{t('Drop an image here, or choose one. Up to 5 MB, shown wide.')}</span
						>
					{/if}
				</label>
				{#if preview}
					<div class="flex flex-wrap gap-2">
						<button type="button" class="btn" onclick={() => fileInput?.click()}
							>{t('Change image')}</button
						>
						<button
							type="button"
							class="btn"
							onclick={() => {
								image = null;
								if (fileInput) fileInput.value = '';
							}}>{t('Remove image')}</button
						>
					</div>
				{/if}
			</fieldset>

			<fieldset>
				<legend class="eyebrow">{t('Who sees it')}</legend>
				<div class="segments">
					<label><input type="radio" value={false} bind:group={isPrivate} />{t('Everyone')}</label>
					<label
						><input type="radio" value={true} bind:group={isPrivate} />{t(
							'Key holders only'
						)}</label
					>
				</div>
				<p class="text-sm text-gray-400">
					{isPrivate
						? t(
								'Only admins and members with an active key see it. It is not posted to Discord or the public calendar feed.'
							)
						: t('On the homepage, the calendar feed and the Discord server.')}
				</p>
			</fieldset>
		</div>

		<footer class="flex justify-end gap-2 border-t px-5 py-3">
			<button type="button" class="btn" disabled={busy} onclick={closeForm}>{t('Cancel')}</button>
			<button type="submit" class="btn btn-primary" disabled={busy}
				>{editing ? t('Save') : t('Add event')}</button
			>
		</footer>
	</form>
</dialog>

<style>
	.card {
		overflow: hidden;
	}
	.cover {
		aspect-ratio: 5 / 2;
		border-bottom: 1px solid var(--color-gray-200);
	}
	.cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.past summary {
		list-style: none;
	}
	.past summary::after {
		content: '+';
		margin-left: auto;
		font-family: var(--font-mono);
	}
	.past[open] summary::after {
		content: '−';
	}

	/* The sheet: the dialog is the whole screen and paints its own scrim, which follows the spring. */
	.form-sheet {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: oklch(10% 0.01 260 / calc(var(--scrim, 0) * 0.7));
	}
	.form-sheet::backdrop {
		background: transparent;
	}
	.surface {
		position: absolute;
		inset: 0 0 0 auto;
		display: flex;
		flex-direction: column;
		width: min(36rem, 100%);
		border-left: 1px solid var(--color-gray-200);
		transform: translateX(100%);
		will-change: transform;
	}
	.body {
		flex: 1;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0.5rem 1.25rem 1.5rem;
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding: 1.25rem 0;
	}
	fieldset + fieldset {
		border-top: 1px solid var(--color-gray-200);
	}
	legend {
		float: left;
		margin-bottom: 0.25rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}
	.field > span:first-child {
		font-size: 0.875rem;
		color: var(--color-gray-400);
	}

	/* A row of choices that reads as one control; the picked one takes the brand colour. */
	.segments {
		display: grid;
		grid-auto-columns: 1fr;
		grid-auto-flow: column;
		border: 1px solid var(--color-gray-200);
	}
	.segments > label {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 2.75rem;
		padding: 0.5rem;
		background: var(--color-paper-2);
		font-size: 0.875rem;
		text-align: center;
		cursor: pointer;
		transition: background-color 120ms var(--ease-out);
	}
	.segments > label + label {
		border-left: 1px solid var(--color-gray-200);
	}
	.segments > label:hover {
		background: var(--color-backing);
	}
	.segments > label:has(:checked) {
		background: var(--color-brand);
		color: oklch(99% 0 0);
		font-weight: 700;
	}
	.segments > label:has(:focus-visible) {
		outline: 2px solid var(--color-brand-text);
		outline-offset: -2px;
	}
	/* The radio covers its whole segment, invisibly, so a tap anywhere picks it. */
	.segments input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}

	.drop {
		display: grid;
		place-items: center;
		aspect-ratio: 5 / 2;
		overflow: hidden;
		border: 1px dashed var(--color-gray-300);
		background: var(--color-paper-2);
		padding: 1rem;
		text-align: center;
		cursor: pointer;
	}
	.drop:has(img) {
		padding: 0;
		border-style: solid;
	}
	.drop img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.drop.dragging,
	.drop:hover {
		border-color: var(--color-brand-text);
		background: var(--color-backing);
	}
	.drop:has(:focus-visible) {
		outline: 2px solid var(--color-brand-text);
		outline-offset: 2px;
	}

	@media (max-width: 639px) {
		.surface {
			inset: 2.5rem 0 0;
			width: 100%;
			border-left: 0;
			border-top: 1px solid var(--color-gray-200);
			transform: translateY(100%);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.surface {
			transform: none;
			opacity: 0;
		}
		.segments > label {
			transition: none;
		}
	}
</style>
