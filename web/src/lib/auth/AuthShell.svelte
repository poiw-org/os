<script lang="ts">
	import type { Snippet } from 'svelte';
	import { swapIn, swapOut } from '#lib/motion.ts';

	// One screen of the sign-in panel: its title and what goes under it. The (auth) layout supplies the
	// scene and the panel around it. `wide` is for screens with more to show, like sign-up.
	let {
		title,
		subtitle,
		wide = false,
		children
	}: { title: string; subtitle?: string; wide?: boolean; children: Snippet } = $props();
</script>

<div
	class="stagger flex flex-col gap-6 {wide
		? 'w-[min(36rem,calc(100vw-7rem))]'
		: 'w-[min(20rem,calc(100vw-7rem))]'}"
	style="--d: 80ms"
>
	<header class="grid">
		{#key title}
			<div class="flex flex-col gap-3 [grid-area:1/1]" in:swapIn out:swapOut>
				<h1 class="text-xl font-bold">{title}</h1>
				{#if subtitle}<p class="text-gray-400">{subtitle}</p>{/if}
			</div>
		{/key}
	</header>
	{@render children()}
</div>
