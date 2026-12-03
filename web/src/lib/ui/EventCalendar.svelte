<script lang="ts">
	import { EVENTS_FEED_URL, eventImageUrl, listEvents } from '#lib/api.ts';
	import { eventWhere, formatSpan, timeAgo } from '#lib/format.ts';
	import { dateLocale, t, tn } from '#lib/i18n.svelte.ts';
	import { toast } from '#lib/notify.svelte.ts';
	import type { LabEvent } from '#lib/types.ts';
	import DatePlate from './DatePlate.svelte';
	import EventSheet from './EventSheet.svelte';

	// What is coming up as a rail of cards, then the month as one full-width grid whose days carry
	// their events. Tapping a card, an event or a day opens it in a sheet grown out of what was tapped.
	let { month = $bindable(), upcoming }: { month: Date; upcoming: LabEvent[] } = $props();

	const addDays = (date: Date, days: number) =>
		new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
	const firstOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
	const today = new Date();
	const thisMonth = firstOf(today);
	const CHIPS = 3;

	const nextMonth = $derived(new Date(month.getFullYear(), month.getMonth() + 1, 1));
	// Whole weeks, Monday first, covering the month.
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
	const inMonth = $derived(events.filter((e) => e.endsAt > month && e.startsAt < nextMonth));

	let sheet = $state<EventSheet>();
	/** Opens `event` from `origin` and turns the calendar to its month behind the sheet. */
	export function show(event: LabEvent, origin?: Element | null) {
		month = firstOf(event.startsAt);
		sheet?.open([event], origin);
	}

	const time = (date: Date) =>
		date.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
	const longDate = (date: Date) =>
		date.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
	const when = (event: LabEvent) =>
		event.startsAt <= new Date() ? t('happening now') : timeAgo(event.startsAt);

	const copyFeed = async () => {
		try {
			await navigator.clipboard.writeText(EVENTS_FEED_URL);
			toast.success(t('Link copied.'));
		} catch {
			toast.error(t('Could not copy. The link is {url}', { url: EVENTS_FEED_URL }));
		}
	};
</script>

<div class="flex flex-col gap-8">
	{#if upcoming.length}
		<section aria-labelledby="up-next" class="flex flex-col gap-3">
			<h3 id="up-next" class="label text-[var(--c-mute)]">{t('Up next')}</h3>
			<ul class="rail">
				{#each upcoming as event (event.id)}
					<li class="flex">
						<button
							type="button"
							class="card plate @container"
							onclick={(e) => sheet?.open([event], e.currentTarget)}
						>
							<span class="flex h-full flex-col @xl:flex-row">
								<span class="cover @xl:w-[45%]">
									{#if event.imagePath}
										<img src={eventImageUrl(event.imagePath)} alt="" loading="lazy" />
									{:else}
										<DatePlate date={event.startsAt} size="lg" />
									{/if}
								</span>
								<span class="flex min-w-0 flex-1 flex-col gap-1.5 p-5">
									<span class="label signal">{when(event)}</span>
									<span class="title">{event.title}</span>
									<span class="label mute">{formatSpan(event.startsAt, event.endsAt)}</span>
									<span class="label mute">
										{eventWhere(event)}{#if event.private}&ensp;·&ensp;{t('Private')}{/if}
									</span>
									{#if event.description}
										<span class="mute mt-1 line-clamp-2 @xl:line-clamp-4">{event.description}</span>
									{/if}
								</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section class="plate" aria-labelledby="month-title">
		<div class="toolbar">
			<h3 id="month-title" class="month first-letter:uppercase" aria-live="polite">
				{month.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' })}
			</h3>
			<div class="flex gap-1.5">
				<button
					type="button"
					class="key px-3"
					aria-label={t('Previous month')}
					onclick={() => (month = new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button
				>
				<button
					type="button"
					class="key"
					disabled={month.getTime() === thisMonth.getTime()}
					onclick={() => (month = thisMonth)}>{t('Today')}</button
				>
				<button
					type="button"
					class="key px-3"
					aria-label={t('Next month')}
					onclick={() => (month = nextMonth)}>›</button
				>
			</div>
			<p class="label mute grow">
				{failed
					? t('Could not load the events.')
					: inMonth.length
						? tn(inMonth.length, '{n} event', '{n} events')
						: t('Nothing planned this month yet.')}
			</p>
			<div class="flex flex-wrap items-center gap-1.5">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- opens the calendar app -->
				<a href={EVENTS_FEED_URL.replace(/^https:/, 'webcal:')} class="key">{t('Subscribe')}</a>
				<button type="button" class="key" onclick={copyFeed}>{t('Copy link')}</button>
			</div>
		</div>

		<div class="grid grid-cols-7 border-t text-center">
			{#each weekdays as name (name)}<span class="label mute py-2">{name}</span>{/each}
		</div>
		<div class="cells grid grid-cols-7 gap-px">
			{#each days as date (date.getTime())}
				{@const items = on(date)}
				{@const isToday = date.toDateString() === today.toDateString()}
				<div class="cell" class:other={date.getMonth() !== month.getMonth()}>
					{#if items.length}
						<button
							type="button"
							class="day"
							aria-label={`${longDate(date)}, ${tn(items.length, '{n} event', '{n} events')}`}
							onclick={(e) => sheet?.open(items, e.currentTarget, longDate(date))}
						>
							<span class="num" class:today={isToday}>{date.getDate()}</span>
						</button>
					{:else}
						<span class="day"><span class="num" class:today={isToday}>{date.getDate()}</span></span>
					{/if}
					<span class="chips">
						{#each items.slice(0, CHIPS) as event (event.id)}
							<button
								type="button"
								class="chip"
								class:private={event.private}
								onclick={(e) => sheet?.open([event], e.currentTarget)}
							>
								{#if event.startsAt >= date}<span class="font-mono">{time(event.startsAt)}</span>
								{/if}{event.title}
							</button>
						{/each}
						{#if items.length > CHIPS}
							<span class="more label mute">{t('+{n} more', { n: items.length - CHIPS })}</span>
						{/if}
					</span>
					<span class="ticks" aria-hidden="true">
						{#each items.slice(0, 3) as event (event.id)}<span></span>{/each}
					</span>
				</div>
			{/each}
		</div>
	</section>
</div>

<EventSheet bind:this={sheet} />

<style>
	/* ---- up next */
	.rail {
		display: grid;
		grid-auto-flow: column;
		/* One event fills the row; more share it, and past three the rail scrolls. */
		grid-auto-columns: minmax(min(19rem, 85%), 1fr);
		gap: 1rem;
		overflow-x: auto;
		scroll-snap-type: x mandatory;
		scrollbar-width: none;
		padding-bottom: 2px;
	}
	.rail > li {
		scroll-snap-align: start;
	}
	.card {
		width: 100%;
		overflow: hidden;
		text-align: left;
		transition:
			transform 100ms var(--ease-out),
			background-color 120ms var(--ease-out);
	}
	.card:hover {
		background: var(--c-plate-hover);
	}
	/* Pressed on the way down, not on release. */
	.card:active {
		transform: scale(0.985);
	}
	.card:focus-visible {
		outline: 2px solid var(--c-signal);
		outline-offset: 2px;
	}
	.cover {
		display: block;
		aspect-ratio: 5 / 2;
		border-bottom: 1px solid var(--c-seam);
		background: var(--c-plate-2);
	}
	.cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	@container (min-width: 36rem) {
		.cover {
			aspect-ratio: auto;
			min-height: 12rem;
			border-bottom: 0;
			border-right: 1px solid var(--c-seam);
		}
	}
	.title {
		font-size: 1.375rem;
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: -0.015em;
	}
	.signal {
		color: var(--c-signal);
		font-weight: 700;
	}

	/* ---- the month */
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem 1.25rem;
		padding: 1rem 1.25rem;
	}
	.month {
		min-width: 9ch;
		font-size: 1.5rem;
		letter-spacing: -0.015em;
	}
	.cells {
		background: var(--c-seam);
		border-top: 1px solid var(--c-seam);
	}
	.cell {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-width: 0;
		min-height: 3.5rem;
		padding: 0.375rem;
		background: var(--c-plate-2);
	}
	.cell.other {
		background: var(--c-plate);
	}
	.cell.other .num {
		color: var(--c-plate-mute);
	}
	/* The whole day is its button, under the chips. */
	.day {
		position: absolute;
		inset: 0;
		/* Flex, so a button puts its number at the top instead of centring it. */
		display: flex;
		align-items: flex-start;
		padding: 0.375rem;
		text-align: left;
	}
	button.day:hover {
		background: var(--c-plate-hover);
	}
	button.day:focus-visible {
		outline: 2px solid var(--c-signal);
		outline-offset: -2px;
	}
	.num {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.6rem;
		height: 1.6rem;
		font-family: var(--font-mono);
		font-size: 0.8125rem;
	}
	.num.today {
		background: var(--c-signal);
		color: var(--c-signal-ink);
		font-weight: 700;
	}
	.chips {
		position: relative;
		display: none;
		flex-direction: column;
		gap: 0.25rem;
		margin-top: 1.85rem;
		/* Taps between chips reach the day underneath. */
		pointer-events: none;
	}
	.chip {
		display: block;
		overflow: hidden;
		padding: 0.125rem 0.375rem;
		background: var(--c-signal);
		color: var(--c-signal-ink);
		font-size: 0.75rem;
		line-height: 1.4;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
		pointer-events: auto;
		transition: transform 100ms var(--ease-out);
	}
	.chip .font-mono {
		margin-right: 0.375rem;
		opacity: 0.8;
	}
	.chip.private {
		background: transparent;
		box-shadow: inset 0 0 0 1px var(--c-signal);
		color: var(--c-signal);
	}
	.chip:hover {
		background: var(--c-signal-hi);
		color: var(--c-signal-ink);
	}
	.chip:active {
		transform: scale(0.97);
	}
	.more {
		padding-left: 0.375rem;
		font-size: 0.625rem;
	}
	.ticks {
		position: relative;
		display: flex;
		gap: 3px;
		margin-top: auto;
		pointer-events: none;
	}
	.ticks > span {
		width: 0.5rem;
		height: 0.25rem;
		background: var(--c-signal);
	}
	@media (min-width: 768px) {
		.cell {
			min-height: 7rem;
		}
		.chips {
			display: flex;
		}
		.ticks {
			display: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.card,
		.chip {
			transition: none;
		}
		.card:active,
		.chip:active {
			transform: none;
		}
	}
</style>
