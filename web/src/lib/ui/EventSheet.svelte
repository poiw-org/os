<script lang="ts">
	import { tick } from 'svelte';
	import { discordEventUrl, eventIcs, eventImageUrl } from '#lib/api.ts';
	import { eventWhere, formatSpan } from '#lib/format.ts';
	import { t } from '#lib/i18n.svelte.ts';
	import { project, reduced, rubberband, springDriver } from '#lib/motion.ts';
	import type { LabEvent } from '#lib/types.ts';
	import DatePlate from './DatePlate.svelte';

	// One event, or a day's, in a sheet that grows out of whatever was tapped and shrinks back into
	// it. On a phone it is a bottom sheet you can swipe away. Springs in Apple's terms, started from
	// the live value, so a close can be caught and reopened mid-flight.

	let dialog = $state<HTMLDialogElement>();
	let panel = $state<HTMLElement>();
	let events = $state<LabEvent[]>([]);
	let heading = $state('');
	let bottom = false;
	// Where the panel comes from: the offset and scale that put it over the tapped element.
	let from = { x: 0, y: 24, scale: 0.96 };

	const paint = (p: number) => {
		if (!dialog || !panel) return;
		dialog.style.setProperty('--scrim', String(Math.min(Math.max(p, 0), 1)));
		if (reduced()) {
			// No travel or scaling, just the surface fading in and out.
			panel.style.opacity = String(Math.min(Math.max(p, 0), 1));
			return;
		}
		if (bottom) {
			panel.style.transform = `translateY(${(1 - p) * panel.offsetHeight}px)`;
			return;
		}
		const q = 1 - p;
		panel.style.opacity = String(Math.min(1, p * 2));
		panel.style.transform = `translate(${from.x * q}px, ${from.y * q}px) scale(${from.scale + (1 - from.scale) * p})`;
	};
	const sheet = springDriver(paint, { response: 0.36, damping: 1 });

	/** Shows `list` (one event, or a day's), growing out of `origin`. */
	export async function open(list: LabEvent[], origin?: Element | null, title = '') {
		events = list;
		heading = title;
		await tick();
		if (!dialog || !panel) return;
		if (!dialog.open) dialog.showModal();
		bottom = matchMedia('(max-width: 639px)').matches;
		// Measure the resting layout, not wherever a running animation has it.
		panel.style.transform = '';
		const box = panel.getBoundingClientRect();
		const source = origin?.getBoundingClientRect();
		from = source
			? {
					x: source.left + source.width / 2 - (box.left + box.width / 2),
					y: source.top + source.height / 2 - (box.top + box.height / 2),
					scale: Math.min(Math.max(source.width / box.width, 0.25), 1)
				}
			: { x: 0, y: 24, scale: 0.96 };
		paint(sheet.value);
		sheet.to(1);
	}

	const close = (velocity?: number) => sheet.to(0, { velocity, onsettle: () => dialog?.close() });

	// ---- phone: swipe the sheet down to dismiss

	let pointer: number | undefined;
	let startY = 0;
	let startP = 1;
	let history: { y: number; t: number }[] = [];

	const onpointerdown = (e: PointerEvent) => {
		// The Close button keeps its click; capturing here would steal it.
		if (!bottom || !panel || (e.target as Element).closest('button')) return;
		pointer = e.pointerId;
		panel.setPointerCapture(e.pointerId);
		// Grabbed wherever it is, even mid-flight.
		startY = e.clientY;
		startP = sheet.value;
		history = [{ y: e.clientY, t: e.timeStamp }];
	};
	const onpointermove = (e: PointerEvent) => {
		if (e.pointerId !== pointer || !panel) return;
		const height = panel.offsetHeight;
		const raw = startP - (e.clientY - startY) / height;
		sheet.set(raw > 1 ? 1 + rubberband((raw - 1) * height, height) / height : raw);
		history.push({ y: e.clientY, t: e.timeStamp });
		while (history.length > 2 && e.timeStamp - history[0].t > 100) history.shift();
	};
	const onpointerup = (e: PointerEvent) => {
		if (e.pointerId !== pointer || !panel) return;
		pointer = undefined;
		const first = history[0];
		const last = history.at(-1)!;
		const dt = (last.t - first.t) / 1000;
		const velocity = dt > 0 ? (last.y - first.y) / dt : 0; // px/s, positive is down
		const height = panel.offsetHeight;
		// Decide from where the flick is going, then carry its speed into the spring.
		if (sheet.value - project(velocity) / height < 0.5) close(-velocity / height);
		else sheet.to(1, { velocity: -velocity / height });
	};

	const addToCalendar = (event: LabEvent) => {
		const url = URL.createObjectURL(eventIcs(event));
		const a = document.createElement('a');
		a.href = url;
		a.download = 'poiw-event.ics';
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	};
</script>

<dialog
	bind:this={dialog}
	class="event-sheet"
	aria-label={heading || events[0]?.title}
	oncancel={(e) => {
		e.preventDefault();
		close();
	}}
	onclose={() => sheet.set(0)}
	onclick={(e) => e.target === dialog && close()}
>
	<div bind:this={panel} class="surface plate">
		<div
			class="grip"
			role="presentation"
			{onpointerdown}
			{onpointermove}
			{onpointerup}
			onpointercancel={onpointerup}
		>
			<span class="handle" aria-hidden="true"></span>
			<p class="label mute min-w-0 truncate">{heading}</p>
			<button type="button" class="key" onclick={() => close()}>{t('Close')}</button>
		</div>
		<div class="scroll">
			{#each events as event (event.id)}
				<article class="event">
					{#if event.imagePath}
						<img src={eventImageUrl(event.imagePath)} alt="" class="cover" />
					{/if}
					<div class="flex gap-4 p-5 pb-3">
						<DatePlate date={event.startsAt} />
						<div class="min-w-0 space-y-1.5">
							<h2 class="title">{event.title}</h2>
							<p class="label mute">{formatSpan(event.startsAt, event.endsAt)}</p>
							<p class="label mute">
								{eventWhere(event)}
								{#if event.private}· {t('Private')}{/if}
							</p>
						</div>
					</div>
					{#if event.description}
						<p class="px-5 pb-3 whitespace-pre-line">{event.description}</p>
					{/if}
					<div class="flex flex-wrap gap-2 px-5 pt-2 pb-5">
						<!-- eslint-disable svelte/no-navigation-without-resolve -- outside pages -->
						{#if event.link}
							<a href={event.link} target="_blank" rel="noreferrer" class="key key-signal"
								>{event.location === 'online' ? t('Join online') : t('More about it')}</a
							>
						{/if}
						<button type="button" class="key" onclick={() => addToCalendar(event)}
							>{t('Add to calendar')}</button
						>
						{#if event.discordEventId}
							<a
								href={discordEventUrl(event.discordEventId)}
								target="_blank"
								rel="noreferrer"
								class="key">{t('On Discord')}</a
							>
						{/if}
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
					</div>
				</article>
			{/each}
		</div>
	</div>
</dialog>

<style>
	/* The dialog is the whole screen and paints its own scrim, so the scrim follows the spring. */
	.event-sheet {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 1rem;
		border: 0;
		background: oklch(10% 0.01 260 / calc(var(--scrim, 0) * 0.72));
		color: inherit;
	}
	.event-sheet[open] {
		display: grid;
		place-items: center;
	}
	.event-sheet::backdrop {
		background: transparent;
	}
	.surface {
		display: flex;
		flex-direction: column;
		width: min(34rem, 100%);
		max-height: min(46rem, calc(100dvh - 2rem));
		overflow: hidden;
		will-change: transform, opacity;
	}
	.grip {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.75rem 0.75rem 0.75rem 1.25rem;
		border-bottom: 1px solid var(--c-seam);
	}
	.handle {
		display: none;
	}
	.scroll {
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.event + .event {
		border-top: 1px solid var(--c-seam);
	}
	.cover {
		display: block;
		width: 100%;
		aspect-ratio: 5 / 2;
		object-fit: cover;
		border-bottom: 1px solid var(--c-seam);
	}
	.title {
		font-size: 1.5rem;
		line-height: 1.1;
		letter-spacing: -0.015em;
	}

	/* Phones: a sheet from the bottom edge, grabbed by its top bar. */
	@media (max-width: 639px) {
		.event-sheet {
			padding: 0.75rem 0 0;
		}
		.event-sheet[open] {
			place-items: end stretch;
		}
		.surface {
			width: 100%;
			max-height: calc(100dvh - 0.75rem);
		}
		.grip {
			position: relative;
			padding-top: 1.25rem;
			touch-action: none;
			cursor: grab;
		}
		.handle {
			display: block;
			position: absolute;
			top: 0.5rem;
			left: 50%;
			width: 2.5rem;
			height: 0.25rem;
			translate: -50% 0;
			background: var(--c-plate-mute);
			opacity: 0.5;
		}
	}
</style>
