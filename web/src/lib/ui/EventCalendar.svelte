<script lang="ts">
	import {
		discordEventUrl,
		eventIcs,
		eventImageUrl,
		EVENTS_FEED_URL,
		listEvents
	} from '#lib/api.ts';
	import { toast } from '#lib/notify.svelte.ts';
	import { formatSpan } from '#lib/format.ts';
	import { dateLocale, t, tn } from '#lib/i18n.svelte.ts';
	import type { LabEvent } from '#lib/types.ts';

	// The month on show (its first day) and the day picked in it, if any. The homepage sets both to
	// jump to an event.
	let { month = $bindable(), day = $bindable(null) }: { month: Date; day?: Date | null } = $props();

	const addDays = (date: Date, days: number) =>
		new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
	const sameDay = (a: Date | null, b: Date) => a?.toDateString() === b.toDateString();
	const today = new Date();

	// Whole weeks, Monday first, covering the month.
	const nextMonth = $derived(new Date(month.getFullYear(), month.getMonth() + 1, 1));
	const days = $derived.by(() => {
		const before = (month.getDay() + 6) % 7;
		const count = before + addDays(nextMonth, -1).getDate();
		return Array.from({ length: Math.ceil(count / 7) * 7 }, (_, i) => addDays(month, i - before));
	});
	const weekdays = $derived(
		Array.from({ length: 7 }, (_, i) =>
			// 1 January 2024 was a Monday.
			new Date(2024, 0, 1 + i).toLocaleDateString(dateLocale(), { weekday: 'short' })
		)
	);

	let events = $state<LabEvent[]>([]);
	let failed = $state(false);
	$effect(() => {
		const from = days[0];
		const to = addDays(days[days.length - 1], 1);
		let stale = false;
		listEvents(from, to)
			.then((list) => {
				if (!stale) [events, failed] = [list, false];
			})
			.catch(() => {
				if (!stale) [events, failed] = [[], true];
			});
		return () => (stale = true);
	});

	const on = (date: Date) => events.filter((e) => e.startsAt < addDays(date, 1) && e.endsAt > date);
	const shown = $derived(
		day ? on(day) : events.filter((e) => e.endsAt > month && e.startsAt < nextMonth)
	);

	const step = (months: number) => {
		month = new Date(month.getFullYear(), month.getMonth() + months, 1);
		day = null;
	};
	const addToCalendar = (event: LabEvent) => {
		const url = URL.createObjectURL(eventIcs(event));
		const a = document.createElement('a');
		a.href = url;
		a.download = 'poiw-event.ics';
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	};
	const copyFeed = async () => {
		try {
			await navigator.clipboard.writeText(EVENTS_FEED_URL);
			toast.success(t('Link copied.'));
		} catch {
			toast.error(t('Could not copy. The link is {url}', { url: EVENTS_FEED_URL }));
		}
	};

	const longDate = (date: Date) =>
		date.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
</script>

<div class="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
	<div class="plate space-y-4 p-4 md:p-6">
		<div class="flex items-center justify-between gap-3">
			<button
				type="button"
				class="key px-3"
				aria-label={t('Previous month')}
				onclick={() => step(-1)}>‹</button
			>
			<h3 class="text-xl first-letter:uppercase" aria-live="polite">
				{month.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' })}
			</h3>
			<button type="button" class="key px-3" aria-label={t('Next month')} onclick={() => step(1)}
				>›</button
			>
		</div>
		<div class="grid grid-cols-7 text-center">
			{#each weekdays as name (name)}<span class="label mute py-1">{name}</span>{/each}
		</div>
		<div class="cells grid grid-cols-7 gap-px">
			{#each days as date (date.getTime())}
				{@const items = on(date)}
				<button
					type="button"
					class="cell"
					class:other={date.getMonth() !== month.getMonth()}
					class:today={sameDay(today, date)}
					aria-pressed={sameDay(day, date)}
					aria-label={`${longDate(date)}${items.length ? `, ${tn(items.length, '{n} event', '{n} events')}` : ''}`}
					onclick={() => (day = sameDay(day, date) ? null : date)}
				>
					<span class="font-mono text-xs">{date.getDate()}</span>
					{#each items.slice(0, 2) as event (event.id)}
						<span class="title hidden md:block">{event.title}</span>
					{/each}
					{#if items.length > 2}<span class="label hidden md:block">+{items.length - 2}</span>{/if}
					{#if items.length}<span class="lamp lamp-signal md:hidden" aria-hidden="true"></span>{/if}
				</button>
			{/each}
		</div>
	</div>

	<div class="flex min-w-0 flex-col gap-4">
		<div class="flex min-h-11 flex-wrap items-center justify-between gap-3">
			<p class="label text-[var(--c-mute)]">
				{day ? longDate(day) : t('This month')}
			</p>
			{#if day}
				<button type="button" class="key" onclick={() => (day = null)}>{t('Whole month')}</button>
			{/if}
		</div>
		{#each shown as event (event.id)}
			<article class="plate overflow-hidden">
				{#if event.imagePath}
					<img
						src={eventImageUrl(event.imagePath)}
						alt=""
						loading="lazy"
						class="aspect-[5/2] w-full border-b object-cover"
					/>
				{/if}
				<div class="space-y-2 p-5">
					<p class="label mute">{formatSpan(event.startsAt, event.endsAt)}</p>
					<h3 class="text-lg">
						{event.title}
						{#if event.private}
							<span class="label mute ml-1 border px-1.5 align-middle">{t('Private')}</span>
						{/if}
					</h3>
					<p class="label mute">
						{event.location === 'online' ? t('Online') : t('At the lab')}
					</p>
					{#if event.description}<p class="whitespace-pre-line">{event.description}</p>{/if}
					<div class="flex flex-wrap gap-2 pt-2">
						{#if event.link}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an outside page -->
							<a href={event.link} target="_blank" rel="noreferrer" class="key key-signal"
								>{event.location === 'online' ? t('Join online') : t('More about it')}</a
							>
						{/if}
						<button type="button" class="key" onclick={() => addToCalendar(event)}
							>{t('Add to calendar')}</button
						>
						{#if event.discordEventId}
							<!-- eslint-disable svelte/no-navigation-without-resolve -- an outside page -->
							<a
								href={discordEventUrl(event.discordEventId)}
								target="_blank"
								rel="noreferrer"
								class="key">{t('On Discord')}</a
							>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
						{/if}
					</div>
				</div>
			</article>
		{:else}
			<p class="plate mute p-6">
				{failed
					? t('Could not load the events.')
					: day
						? t('Nothing on this day.')
						: t('Nothing planned this month yet.')}
			</p>
		{/each}
		<div class="mt-auto flex flex-wrap items-center gap-2 pt-2">
			<span class="label w-full text-[var(--c-mute)]">{t('All events in your calendar')}</span>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- opens the calendar app -->
			<a href={EVENTS_FEED_URL.replace(/^https:/, 'webcal:')} class="key">{t('Subscribe')}</a>
			<button type="button" class="key" onclick={copyFeed}>{t('Copy link')}</button>
		</div>
	</div>
</div>

<style>
	.cells {
		background: var(--c-seam);
		border: 1px solid var(--c-seam);
	}
	.cell {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.25rem;
		min-width: 0;
		min-height: 3.25rem;
		padding: 0.375rem;
		background: var(--c-plate-2);
		color: var(--c-plate-ink);
		text-align: left;
	}
	.cell:hover {
		background: var(--c-plate-hover);
	}
	.cell.other {
		color: var(--c-plate-mute);
		background: var(--c-plate);
	}
	.cell.today > :first-child {
		color: var(--c-signal);
		font-weight: 700;
	}
	.cell[aria-pressed='true'] {
		box-shadow: inset 0 0 0 2px var(--c-signal);
	}
	.cell .title {
		width: 100%;
		overflow: hidden;
		padding: 0 0.25rem;
		background: var(--c-signal);
		color: var(--c-signal-ink);
		font-size: 0.6875rem;
		line-height: 1.4;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@media (min-width: 768px) {
		.cell {
			min-height: 5.5rem;
		}
	}
</style>
