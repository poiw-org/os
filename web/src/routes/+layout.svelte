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
		return panel && { box: panel.getBoundingClientRect(), sheet: panel.matches('.os-surface') };
	};
	type PanelBox = ReturnType<typeof panelBox>;

	// Moves the sheet's surface between the two panels' boxes as a transform: the view transition's own
	// resize would animate width and height on the main thread, which the OS page starting up stalls.
	const grow = (from: PanelBox, to: PanelBox) => {
		const sheet = from?.sheet ? from.box : to?.sheet ? to.box : undefined;
		if (!from || !to || !sheet) return;
		const at = (box: DOMRect) =>
			`translate(${box.x}px, ${box.y}px) scale(${box.width / sheet.width}, ${box.height / sheet.height})`;
		document.documentElement.animate(
			{ transform: [at(from.box), at(to.box)] },
			{
				duration: 680,
				easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
				fill: 'both',
				pseudoElement: '::view-transition-group(scene-surface)'
			}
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
		return new Promise((resolve) => {
			const transition = document.startViewTransition(async () => {
				resolve();
				await nav.complete;
			});
			if (scene === 'morph') transition.ready.then(() => grow(before, panelBox()));
			transition.finished.finally(() => delete root.dataset.scene);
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
