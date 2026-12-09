<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { fade } from 'svelte/transition';
	import Dither from '#lib/auth/Dither.svelte';
	import { t } from '#lib/i18n.svelte.ts';
	import { reduced } from '#lib/motion.ts';
	import LocaleSwitch from '#lib/ui/LocaleSwitch.svelte';

	// Sign in, sign up, the second factor and a new password all happen in one scene: the vapor keeps
	// running between them and the panel grows or shrinks to the next screen's content.
	let { children } = $props();

	let panel = $state<HTMLElement>();
	let content = $state<HTMLElement>();
	let size = $state<{ width: number; height: number }>();
	// The first size is set, not animated to.
	let settled = $state(false);

	$effect(() => {
		if (!content) return;
		const observer = new ResizeObserver(() => {
			size = { width: content!.offsetWidth, height: content!.offsetHeight };
			if (!settled) requestAnimationFrame(() => (settled = true));
		});
		observer.observe(content);
		return () => observer.disconnect();
	});

	const swapIn = (node: Element) => fade(node, { duration: reduced() ? 0 : 260, delay: 120 });
	const swapOut = (node: Element) => fade(node, { duration: reduced() ? 0 : 120 });
</script>

<div class="console">
	<!-- The large viewport height: a phone's address bar showing or hiding while scrolling must not
	     resize the vapor, which would restart it. -->
	<div class="fixed inset-x-0 top-0 h-lvh">
		<Dither
			waveColor="var(--color-brand-text)"
			backgroundColor="var(--color-backing)"
			ditherMode="bayer"
			colorNum={4}
			pixelSize={3}
			waveSpeed={0.08}
			waveFrequency={2.4}
			waveAmplitude={0.35}
			brightness={-0.12}
			avoid={panel}
		/>
	</div>
	<div class="relative flex min-h-screen flex-col px-6 py-8 sm:px-12">
		<main class="flex flex-1 items-center justify-center py-10 lg:justify-start lg:pl-[4vw]">
			<div
				bind:this={panel}
				class="scene-panel panel rise sizer max-w-full"
				class:settled
				style:width={size && `${size.width}px`}
				style:height={size && `${size.height}px`}
			>
				<!-- The panel clips to its animated size; the content inside is already at its new size. -->
				<div bind:this={content} class="flex w-max max-w-[calc(100vw-3rem)] flex-col">
					<header class="bar">
						<!-- A house that spells out where it goes when pointed at. -->
						<a href={resolve('/')} class="home label gap-0!" aria-label={t('Homepage')}>
							<svg
								viewBox="0 0 24 24"
								class="h-4 w-4 shrink-0"
								fill="none"
								stroke="currentColor"
								stroke-width="1.75"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
								<path
									d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
								/>
							</svg>
							<span class="fold">{t('Homepage')}</span>
						</a>
						<div class="grow"></div>
						<!-- The panel's own border closes the bar on the right. -->
						<span class="border-r-0!"><LocaleSwitch /></span>
					</header>
					<div class="grid p-8">
						{#key page.url.pathname}
							<div class="min-w-0 [grid-area:1/1]" in:swapIn out:swapOut>
								{@render children()}
							</div>
						{/key}
					</div>
				</div>
			</div>
		</main>
	</div>
</div>

<style>
	.sizer.settled {
		transition:
			width 420ms var(--ease-out),
			height 420ms var(--ease-out);
	}
	.home .fold {
		display: inline-block;
		max-width: 0;
		margin-left: 0;
		overflow: hidden;
		opacity: 0;
		white-space: nowrap;
		transition:
			max-width 320ms var(--ease-out),
			margin-left 320ms var(--ease-out),
			opacity 200ms ease-out;
	}
	.home:hover .fold,
	.home:focus-visible .fold {
		max-width: 12em;
		margin-left: 0.5rem;
		opacity: 1;
	}
	@media (prefers-reduced-motion: reduce) {
		.sizer.settled,
		.home .fold {
			transition: none;
		}
	}
</style>
