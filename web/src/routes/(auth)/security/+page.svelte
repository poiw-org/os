<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		dismissSecondFactorPrompt,
		passkeysSupported,
		registerPasskey,
		signOut
	} from '#lib/auth.ts';
	import AuthShell from '#lib/auth/AuthShell.svelte';
	import OnboardingStage from '#lib/auth/OnboardingStage.svelte';
	import TotpEnroll from '#lib/auth/TotpEnroll.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const required = $derived(Boolean(data.user?.secondFactorEnforced));
	let canUsePasskey = $state(false);
	let usingApp = $state(false);
	let finishing = $state(false);
	let knock = $state(0);
	let error = $state('');
	let busy = $state(false);

	onMount(() => (canUsePasskey = passkeysSupported()));

	// Client-side, so the sign-in panel grows into the OS. The root layout reloads the user.
	const enter = () => goto(resolve('/os'));

	// They just said no here, so the app shouldn't ask again until the next sign-in.
	const later = () => {
		if (data.user) dismissSecondFactorPrompt(data.user);
		enter();
	};

	const finish = () => {
		finishing = true;
		enter();
	};

	const passkey = async () => {
		busy = true;
		error = '';
		try {
			await registerPasskey();
			finish();
		} catch (e) {
			if (!(e instanceof Error && e.name === 'NotAllowedError')) {
				error = e instanceof Error ? e.message : 'Κάτι πήγε στραβά.';
				knock++;
			}
			busy = false;
		}
	};

	const leave = async () => {
		await signOut();
		window.location.href = '/';
	};
</script>

<svelte:head>
	<title>Ασφάλεια · po/iw</title>
</svelte:head>

<div lang="el">
	<AuthShell
		wide
		title="Ασφάλισε τον λογαριασμό σου"
		subtitle={required
			? 'Εφόσον έχεις ενεργά κλειδιά για το εργαστήριο, χρειάζεται να σετάρεις ένα passkey ή μια εφαρμογή ελέγχου ταυτότητας. Υπάρχει κύνδυνος να απενεργοποιηθούν τα κλειδιά σου μέχρι να το κάνεις αυτό, οπότε μην το παραβλέψεις. Αν τα κλειδιά σου έχουν ανασταλεί, θα ενεργοποιηθούν μόλις ολοκληρώσεις την παρούσα διαδικασία.'
			: 'Τελευταίο βήμα: με ένα passkey μπαίνεις με Face ID, Touch ID ή κλειδί ασφαλείας, χωρίς κωδικό.'}
	>
		<OnboardingStage scene={4} ended {knock} />

		{#if usingApp}
			<TotpEnroll ondone={finish} />
		{:else}
			<div class="flex flex-wrap gap-3">
				{#if canUsePasskey}
					<button
						type="button"
						class="btn btn-primary py-2.5"
						disabled={busy || finishing}
						onclick={passkey}
					>
						Δημιουργία passkey
					</button>
				{/if}
				<button
					type="button"
					class="btn py-2.5"
					disabled={busy || finishing}
					onclick={() => (usingApp = true)}
				>
					Εφαρμογή ελέγχου ταυτότητας
				</button>
			</div>
		{/if}

		{#if error}
			<p role="alert" class="text-red-400">{error}</p>
		{/if}

		<p class="flex gap-4 text-gray-400">
			{#if !required}
				<button type="button" class="underline" onclick={later}>Όχι τώρα</button>
			{/if}
			<button type="button" class="text-brand-text underline" onclick={leave}>Αποσύνδεση</button>
		</p>
	</AuthShell>
</div>
