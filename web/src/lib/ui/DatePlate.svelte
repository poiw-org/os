<script lang="ts">
	import { dateLocale } from '#lib/i18n.svelte.ts';

	// A tear-off calendar leaf for an event's day: month, day, weekday on the signal colour. The same
	// date is always written out beside it, so screen readers skip it.
	let { date, size = 'md' }: { date: Date; size?: 'sm' | 'md' | 'lg' } = $props();
</script>

<span class="plate-date {size}" aria-hidden="true">
	<span class="small">{date.toLocaleDateString(dateLocale(), { month: 'short' })}</span>
	<span class="day">{date.getDate()}</span>
	<span class="small">{date.toLocaleDateString(dateLocale(), { weekday: 'short' })}</span>
</span>

<style>
	.plate-date {
		display: inline-flex;
		flex-shrink: 0;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.2em;
		background: oklch(47% 0.17 295);
		color: oklch(99% 0 0);
		box-shadow:
			inset 1px 1px 0 oklch(100% 0 0 / 0.28),
			inset -1px -1px 0 oklch(0% 0 0 / 0.3);
		font-family: var(--font-mono);
		line-height: 1;
		text-transform: uppercase;
	}
	.small {
		font-size: 0.625em;
		letter-spacing: 0.16em;
		/* Tracking adds space after the last letter too; this keeps the word centred. */
		margin-right: -0.16em;
	}
	.day {
		font-family: var(--font-sans);
		font-size: 1.75em;
		font-weight: 700;
		letter-spacing: -0.03em;
	}
	.sm {
		width: 2.75rem;
		height: 3rem;
		font-size: 0.75rem;
	}
	.md {
		width: 3.75rem;
		height: 4.25rem;
		font-size: 1rem;
	}
	.lg {
		width: 100%;
		height: 100%;
		font-size: clamp(1.5rem, 4vw, 2.25rem);
	}
</style>
