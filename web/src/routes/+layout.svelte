<script lang="ts">
	import '../app.css';
	import '#lib/console.css';
	import { page, navigating } from '$app/state';
	import { afterNavigate, onNavigate } from '$app/navigation';
	import Dither from '#lib/auth/Dither.svelte';
	import { reduced } from '#lib/motion.ts';
	import { ready, setNavigating } from '#lib/busy.ts';
	import Header from '#lib/header/Header.svelte';
	import Notifications from '#lib/ui/Notifications.svelte';
	import SecondFactorPrompt from '#lib/auth/SecondFactorPrompt.svelte';
	import type { LayoutProps } from './$types';
	import { onMount } from 'svelte';
	import { t } from '#lib/i18n.svelte.ts';

	let { children, data }: LayoutProps = $props();

	onMount(ready);
	$effect(() => setNavigating(navigating.to !== null));

	// Leaving a page fades it out while the next one rises in on its own (.rise/.stagger). Same-page
	// navigations (a ?type= change) and reduced motion skip it.
	// The sign-in screens and the OS sit in one vapor scene; the home page and the consent screen bring
	// their own full-bleed layout.
	const inAuth = (id: string | null | undefined) => id?.startsWith('/(auth)') ?? false;
	const isBare = (path: string) => ['/', '/oauth/consent'].includes(path);
	type Place = { route: { id: string | null }; url: URL } | null;
	const sceneOf = (to: Place) =>
		!to || isBare(to.url.pathname) ? 'bare' : inAuth(to.route.id) ? 'auth' : 'os';

	// The box the move between sign-in and the OS starts or ends at: the sign-in panel, or the top of
	// the OS sheet.
	const panelBox = () => {
		const panel = document.querySelector('.os-surface') ?? document.querySelector('.scene-panel');
		// The whole panel, which its snapshot is taken of (the sheet runs off the screen).
		const whole = document.querySelector('.scene-panel') ?? panel;
		return (
			panel &&
			whole && {
				box: panel.getBoundingClientRect(),
				whole: whole.getBoundingClientRect(),
				sheet: panel.matches('.os-surface')
			}
		);
	};
	type PanelBox = ReturnType<typeof panelBox>;

	// Moves the sheet's surface between the two panels' boxes as a transform: the view transition's own
	// resize would animate width and height on the main thread, which the OS page starting up stalls.
	const grow = (from: PanelBox, to: PanelBox) => {
		const sheet = from?.sheet ? from.box : to?.sheet ? to.box : undefined;
		if (!from || !to || !sheet) return;
		const at = (box: DOMRect) =>
			`translate(${box.x}px, ${box.y}px) scale(${box.width / sheet.width}, ${box.height / sheet.height})`;
		return document.documentElement.animate(
			{ transform: [at(from.box), at(to.box)] },
			{
				duration: 680,
				easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
				fill: 'both',
				pseudoElement: '::view-transition-group(scene-surface)'
			}
		);
	};

	// A critically damped spring: how far it has got after `ms`, taking roughly `response` seconds.
	const spring = (ms: number, response: number) => {
		const x = (2 * Math.PI * ms) / 1000 / response;
		return 1 - (1 + x) * Math.exp(-x);
	};

	// The home page shrinks into the panel, or grows out of it, on the compositor alone, so the
	// pages starting up (the home page's 3D printer, the vapor) cannot stall it. A plain surface the
	// colour of the panel (.scene-fill) changes shape between the screen and the panel's box, the two
	// sides a beat apart; the page rides inside it at whatever even scale still fits, so nothing on it
	// stretches. Inside it, what is on the home page slides off to the left as the form slides in
	// from the right (and back the other way), each clipped to its own box.
	const foldFrames = (opening: boolean, panel: NonNullable<PanelBox>) => {
		const width = window.innerWidth;
		const height = window.innerHeight;
		const left = Math.max(panel.box.left, 0);
		const top = Math.max(panel.box.top, 0);
		const w = Math.min(panel.box.right, width) - left;
		const h = Math.min(panel.box.bottom, height) - top;
		// Shrinking, it narrows a beat before it shortens; growing, it lengthens a beat first.
		const [across, down] = opening ? [0.5, 0.42] : [0.42, 0.5];
		// Until the slower spring is within a pixel of rest: no still tail while the page is locked.
		const duration = Math.round(1500 * Math.max(across, down));
		const steps = 48;
		const { whole } = panel;
		const smooth = (value: number, from: number, to: number) => {
			const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
			return t * t * (3 - 2 * t);
		};
		const surface: Keyframe[] = [];
		const frame: Keyframe[] = [];
		const page: Keyframe[] = [];
		const contents: Keyframe[] = [];
		const ride: Keyframe[] = [];
		for (let i = 0; i <= steps; i++) {
			// How far toward the panel's box: 0 is the whole screen, 1 the panel.
			const toward = (response: number) => {
				const done = i === steps ? 1 : spring((duration * i) / steps, response);
				return opening ? 1 - done : done;
			};
			const wide = toward(across);
			const tall = toward(down);
			const boxWidth = width + (w - width) * wide;
			const boxHeight = height + (h - height) * tall;
			const x = left * wide;
			const y = top * tall;
			surface.push({
				transform: `translate(${x}px, ${y}px) scale(${boxWidth / width}, ${boxHeight / height})`
			});
			const scale = Math.min(boxWidth / width, boxHeight / height);
			const near = (wide + tall) / 2;
			frame.push({
				transform: `translate(${x + (boxWidth - width * scale) / 2}px, ${y + (boxHeight - height * scale) / 2}px) scale(${scale})`
			});
			page.push({
				transform: `translateX(${-0.4 * width * smooth(near, 0.1, 0.8)}px)`,
				opacity: 1 - smooth(near, 0.3, 0.78)
			});
			// The panel rides in the box too, centred and as large as fits, so its edges meet the box's
			// as it lands instead of a small panel showing inside a large box.
			const fit = Math.min(boxWidth / w, boxHeight / h);
			const middleX = left - whole.left + w / 2;
			const middleY = top - whole.top + h / 2;
			ride.push({
				transform: `translate(${x + boxWidth / 2 - fit * middleX}px, ${y + boxHeight / 2 - fit * middleY}px) scale(${fit})`
			});
			contents.push({
				transform: `translateX(${0.25 * w * (1 - smooth(near, 0.62, 1))}px)`,
				opacity: smooth(near, 0.62, 0.96)
			});
		}
		return {
			duration,
			parts: [
				[surface, '::view-transition-group(scene-surface)'],
				[frame, '::view-transition-group(root)'],
				[page, `::view-transition-${opening ? 'new' : 'old'}(root)`],
				[ride, '::view-transition-group(scene-panel)'],
				[contents, `::view-transition-${opening ? 'old' : 'new'}(scene-panel)`]
			] as const
		};
	};
	const fold = (opening: boolean, panel: PanelBox) => {
		if (!panel) return [];
		const { duration, parts } = foldFrames(opening, panel);
		return parts.map(([frames, pseudoElement]) =>
			document.documentElement.animate(frames, { duration, fill: 'both', pseudoElement })
		);
	};
	// The panel can still change size just after it arrives (a button for passkeys, say): the fold
	// heads for where it is now, carrying on from the same moment.
	const refold = (animations: (Animation | undefined)[], panel: PanelBox) => {
		if (!panel) return;
		foldFrames(false, panel).parts.forEach(([frames], i) =>
			(animations[i]?.effect as KeyframeEffect | undefined)?.setKeyframes(frames)
		);
	};

	onNavigate((nav) => {
		if (!document.startViewTransition || reduced()) return;
		if (nav.from?.url.pathname === nav.to?.url.pathname) return;
		const from = sceneOf(nav.from);
		const to = sceneOf(nav.to);
		// The sign-in panel animates between its own screens.
		if (from === 'auth' && to === 'auth') return;
		// Into or out of the vapor, or between the sign-in panel and the OS sheet, app.css
		// choreographs the pages piece by piece.
		const root = document.documentElement;
		const scene =
			from === to ? undefined : from === 'bare' ? 'enter' : to === 'bare' ? 'leave' : 'morph';
		if (scene) root.dataset.scene = scene;
		const before = panelBox();
		// The surface the fold is made of, for this one move.
		const fill = scene === 'enter' || scene === 'leave' ? document.createElement('div') : undefined;
		if (fill) {
			fill.className = 'scene-fill';
			document.body.append(fill);
		}
		return new Promise((resolve) => {
			const transition = document.startViewTransition(async () => {
				resolve();
				await nav.complete;
			});
			let moving: (Animation | undefined)[] = [];
			let resized: ResizeObserver | undefined;
			if (scene)
				transition.ready.then(() => {
					if (scene === 'morph') moving = [grow(before, panelBox())];
					else if (scene === 'enter') {
						moving = fold(false, panelBox());
						const panel = document.querySelector('.scene-panel');
						resized = new ResizeObserver(() => refold(moving, panelBox()));
						if (panel) resized.observe(panel);
					} else moving = fold(true, before);
				});
			transition.finished.finally(() => {
				// Their held last frames would otherwise apply to the next transition's snapshots too.
				resized?.disconnect();
				moving.forEach((animation) => animation?.cancel());
				fill?.remove();
				delete root.dataset.scene;
			});
		});
	});

	const bare = $derived(isBare(page.url.pathname));
	// The vapor flows around whichever panel the scene shows: the sign-in panel or the OS sheet.
	let panel = $state<HTMLElement>();
	afterNavigate(() => (panel = document.querySelector<HTMLElement>('.scene-panel') ?? undefined));
</script>

{#if !bare}
	<!-- Outside the branches below, so the vapor keeps running from sign-in into the OS and back. The
	     large viewport height: a phone's address bar showing or hiding while scrolling must not resize
	     the vapor, which would restart it. -->
	<div class="vapor fixed inset-x-0 top-0 h-lvh print:hidden">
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
{/if}
{#if inAuth(page.route.id)}
	<!-- Not keyed: the (auth) layout's scene stays mounted from one screen to the next. -->
	{@render children()}
{:else if bare}
	{#key page.url.pathname}{@render children()}{/key}
{:else}
	<!-- The OS is a sheet in the vapor: the vapor shows above it and at its sides, never below. -->
	<div class="console flex flex-col px-3 pt-3 sm:px-6 sm:pt-6 lg:px-10 lg:pt-10 print:p-0">
		<div class="scene-panel os-sheet relative mx-auto flex w-full max-w-[1600px] flex-1 flex-col">
			<div class="os-surface" aria-hidden="true"></div>
			<Header user={data.user} />
			{#if data.user?.secondFactorRequired && !data.user.secondFactorEnforced}
				<SecondFactorPrompt user={data.user} />
			{/if}
			<main class="mx-auto w-full max-w-[1500px] flex-1">
				<!-- A new path starts a fresh page, so /os/users/a to /os/users/b never reuses stale state. -->
				{#key page.url.pathname}{@render children()}{/key}
			</main>
			<footer id="footer" class="border-t text-xs text-gray-400 print:hidden">
				<p class="mx-auto w-full max-w-[1500px] px-4 py-4 md:px-8">
					{t('Open source project made by po/iw. Find the code on our')}
					<a href="https://github.com/poiw-org" target="_blank" rel="noreferrer" class="font-bold"
						>{t('GitHub page')}</a
					>.
				</p>
			</footer>
		</div>
	</div>
{/if}
<Notifications />
