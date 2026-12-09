<script lang="ts">
	import '../app.css';
	import '#lib/console.css';
	import { page, navigating } from '$app/state';
	import { onNavigate } from '$app/navigation';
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
	// The sign-in screens share one scene, which animates between them itself.
	const inAuth = (id: string | null | undefined) => id?.startsWith('/(auth)') ?? false;

	onNavigate((nav) => {
		if (!document.startViewTransition || reduced()) return;
		if (nav.from?.url.pathname === nav.to?.url.pathname) return;
		const from = inAuth(nav.from?.route.id);
		const to = inAuth(nav.to?.route.id);
		if (from && to) return;
		// Into or out of the sign-in scene, app.css choreographs the pages piece by piece.
		const root = document.documentElement;
		if (from !== to) root.dataset.scene = to ? 'enter' : 'leave';
		return new Promise((resolve) => {
			const transition = document.startViewTransition(async () => {
				resolve();
				await nav.complete;
			});
			transition.finished.finally(() => delete root.dataset.scene);
		});
	});

	// The home page and the consent screen bring their own full-bleed layout.
	const bare = $derived(['/', '/oauth/consent'].includes(page.url.pathname));
</script>

{#if inAuth(page.route.id)}
	<!-- Not keyed: the (auth) layout's scene stays mounted from one screen to the next. -->
	{@render children()}
{:else if bare}
	{#key page.url.pathname}{@render children()}{/key}
{:else}
	<div class="console flex min-h-screen w-full flex-col">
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
{/if}
<Notifications />
