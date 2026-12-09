<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { confirmEmailCode, sendEmailCode, signOut, verifyTotp } from '#lib/auth.ts';
	import { t } from '#lib/i18n.svelte.ts';
	import AuthShell from '#lib/auth/AuthShell.svelte';

	let { data } = $props();

	const email = $derived(data.user?.needsEmailCode ? data.user.email : '');

	let code = $state('');
	let message = $state('');
	let busy = $state(false);

	const send = async () => {
		busy = true;
		message = '';
		try {
			await sendEmailCode(email);
		} catch (e) {
			message = e instanceof Error ? e.message : t('Could not send the code.');
		}
		busy = false;
	};

	onMount(() => {
		if (!email) return;
		if (data.user?.usedPassword) send();
		// An email link or password reset proves only the inbox: no code could complete it.
		else signOut().then(() => (window.location.href = '/login?password=required'));
	});

	const submit = async (event: SubmitEvent) => {
		event.preventDefault();
		busy = true;
		message = '';
		try {
			await (email ? confirmEmailCode(code.trim()) : verifyTotp(code.trim()));
			// Client-side, so the sign-in panel grows into the OS. The root layout reloads the user.
			await goto(resolve('/os'));
		} catch (e) {
			message = e instanceof Error ? e.message : t('Could not verify the code.');
			code = '';
			busy = false;
		}
	};

	const leave = async () => {
		await signOut();
		window.location.href = '/login';
	};
</script>

<svelte:head>
	<title>{t('Verify')} · doora</title>
</svelte:head>

<AuthShell
	title={t('Enter your code')}
	subtitle={email ? t('We emailed it to {email}.', { email }) : t('From your authenticator app.')}
>
	<form onsubmit={submit} class="flex flex-col gap-4">
		<input
			required
			inputmode="numeric"
			autocomplete="one-time-code"
			minlength="6"
			maxlength="10"
			aria-label={t('Verification code')}
			placeholder="123456"
			bind:value={code}
			class="px-3.5 py-2.5 font-mono"
		/>
		{#if message}<p role="alert" class="text-red-400">{message}</p>{/if}
		<button type="submit" disabled={busy} class="btn btn-primary py-2.5">
			{busy ? t('One moment…') : t('Verify')}
		</button>
	</form>
	{#if email}
		<button type="button" onclick={send} disabled={busy} class="btn py-2.5"
			>{t('Send a new code')}</button
		>
	{/if}
	<button type="button" onclick={leave} class="text-brand-text underline">{t('Sign out')}</button>
</AuthShell>
