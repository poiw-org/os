<script lang="ts">
	import AuthShell from '#lib/auth/AuthShell.svelte';
	import { departTo } from '#lib/motion.ts';

	// Plays the hand-off to an app after consent, then comes back here to play it again.
	let busy = $state(false);
	const allow = () => {
		busy = true;
		void departTo('/login-test');
	};
</script>

<svelte:head><title>Sign in to Demo app · doora</title></svelte:head>

<AuthShell title="Sign in to Demo app" subtitle="as you@example.com">
	<div class="flex flex-col gap-4">
		<p>Demo app wants to use your po/iw account to sign you in. It will be able to:</p>
		<ul class="panel">
			<li class="row">Confirm that it is you</li>
			<li class="row">See your email address</li>
		</ul>
		<div class="flex gap-2">
			<button type="button" class="key flex-1" disabled={busy}>Deny</button>
			<button type="button" class="key key-signal flex-1" disabled={busy} onclick={allow}
				>Allow</button
			>
		</div>
	</div>
</AuthShell>
