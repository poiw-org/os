<script lang="ts">
	import { resolve } from '$app/paths';
	import { fade, fly } from 'svelte/transition';
	import {
		completeOnboarding,
		EXISTING_MEMBER_SOURCE,
		signOut,
		signUp,
		type OnboardingAnswers
	} from '#lib/auth.ts';
	import { goto } from '$app/navigation';
	import AuthShell from '#lib/auth/AuthShell.svelte';
	import OnboardingStage from '#lib/auth/OnboardingStage.svelte';
	import { t } from '#lib/i18n.svelte.ts';
	import { easeOut, reduced } from '#lib/motion.ts';
	import { PASSWORD_RULES, passwordIsStrong } from '#lib/password.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const sources: [OnboardingAnswers['referralSource'], string][] = [
		['friend', 'Through a friend'],
		['welcome_day', 'First-year welcome day'],
		['newsletter', 'Newsletter'],
		['campaign', 'Advertising campaign']
	];

	type Step = 'name' | 'studies' | 'source' | 'diy' | 'account';

	// New members answer before an account exists, so a signed-in visitor here is an older member.
	const existing = $derived(Boolean(data.user));
	const steps = $derived<Step[]>(
		existing ? ['name', 'studies', 'diy'] : ['name', 'studies', 'source', 'diy', 'account']
	);

	let index = $state(0);
	let direction = $state(1);
	let firstName = $state('');
	let lastName = $state('');
	let studies = $state<boolean>();
	let department = $state('');
	let referralSource = $state<OnboardingAnswers['referralSource']>();
	// svelte-ignore state_referenced_locally
	let diyFamiliar = $state<boolean | undefined>(data.user ? true : undefined);
	let email = $state('');
	let password = $state('');
	let confirm = $state('');
	let error = $state('');
	let busy = $state(false);
	let waitingForEmail = $state(false);
	let knock = $state(0);

	const step = $derived(steps[index]);
	const last = $derived(index === steps.length - 1);
	const SCENES: Record<Step, 0 | 1 | 2 | 3 | 4> = {
		name: 0,
		studies: 1,
		source: 2,
		diy: 3,
		account: 4
	};
	const scene = $derived(SCENES[step]);
	const HEADINGS: Record<Step, string> = {
		name: 'Welcome. What should we call you?',
		studies: 'Are you studying?',
		source: 'How did you find us?',
		diy: 'Are you familiar with DIY hardware?',
		account: 'Create your account.'
	};

	const stepIn = (node: Element) =>
		fly(node, {
			x: reduced() ? 0 : direction * 36,
			duration: reduced() ? 0 : 340,
			easing: easeOut
		});
	const stepOut = (node: Element) => fade(node, { duration: reduced() ? 0 : 110 });

	const move = (by: number) => {
		error = '';
		direction = by;
		index += by;
	};

	const fail = (message: string) => {
		error = message;
		knock++;
		busy = false;
	};

	const answers = (): OnboardingAnswers => ({
		firstName,
		lastName,
		studies: studies as boolean,
		department,
		referralSource: existing
			? EXISTING_MEMBER_SOURCE
			: (referralSource as OnboardingAnswers['referralSource']),
		diyFamiliar: diyFamiliar as boolean
	});

	const submit = async (event: SubmitEvent) => {
		event.preventDefault();
		error = '';
		if (!last) return move(1);
		if (!existing && !passwordIsStrong(password))
			return fail(t('Your password doesn’t meet all the requirements.'));
		if (!existing && password !== confirm) return fail(t('The passwords don’t match.'));
		busy = true;
		try {
			if (data.user) {
				await completeOnboarding(data.user.id, answers());
				return goto(resolve('/(auth)/security'));
			}
			if (await signUp(email, password, answers())) return goto(resolve('/(auth)/security'));
			else {
				waitingForEmail = true;
				busy = false;
			}
		} catch (e) {
			fail(e instanceof Error ? e.message : t('Something went wrong.'));
		}
	};

	const leave = async () => {
		await signOut();
		window.location.href = '/';
	};
</script>

<svelte:head>
	<title>{t('Welcome · po/iw')}</title>
</svelte:head>

<AuthShell
	wide
	title={waitingForEmail ? t('Check your email.') : t(HEADINGS[step])}
	subtitle={waitingForEmail
		? t('We sent a link to {email}. Open it to finish signing up.', { email })
		: undefined}
>
	<OnboardingStage {scene} {knock} />

	{#if !waitingForEmail}
		<form onsubmit={submit} class="flex flex-col gap-6">
			<div class="flex items-center gap-3">
				<span class="eyebrow">{t('Step {n} of {total}', { n: index + 1, total: steps.length })}</span>
				<span class="track" aria-hidden="true">
					<span class="fill" style:transform="scaleX({(index + 1) / steps.length})"></span>
				</span>
			</div>

			<div class="slot-stack">
				{#key step}
					<div in:stepIn out:stepOut class="flex flex-col gap-5">
						{#if step === 'name'}
							<div class="grid gap-5 sm:grid-cols-2">
								<label class="flex flex-col gap-1.5">
									<span class="eyebrow">{t('First name')}</span>
									<input
										required
										autocomplete="given-name"
										bind:value={firstName}
										class="px-3.5 py-2.5"
									/>
								</label>
								<label class="flex flex-col gap-1.5">
									<span class="eyebrow">{t('Last name')}</span>
									<input
										required
										autocomplete="family-name"
										bind:value={lastName}
										class="px-3.5 py-2.5"
									/>
								</label>
							</div>
						{:else if step === 'studies'}
							<fieldset aria-label={t(HEADINGS.studies)} class="flex flex-col gap-3">
								<div class="choices">
									<label class="choice">
										<input type="radio" name="studies" required value={true} bind:group={studies} />
										<span>{t('Yes')}</span>
									</label>
									<label class="choice">
										<input type="radio" name="studies" value={false} bind:group={studies} />
										<span>{t('No')}</span>
									</label>
								</div>
								{#if studies}
									<label class="mt-2 flex flex-col gap-1.5">
										<span class="eyebrow">{t('Field of study')}</span>
										<input required bind:value={department} class="px-3.5 py-2.5" />
									</label>
								{/if}
							</fieldset>
						{:else if step === 'source'}
							<fieldset aria-label={t(HEADINGS.source)}>
								<div class="choices">
									{#each sources as [value, text] (value)}
										<label class="choice">
											<input type="radio" name="source" required {value} bind:group={referralSource} />
											<span>{t(text)}</span>
										</label>
									{/each}
								</div>
							</fieldset>
						{:else if step === 'diy'}
							<fieldset aria-label={t(HEADINGS.diy)}>
								<div class="choices">
									<label class="choice">
										<input type="radio" name="diy" required value={true} bind:group={diyFamiliar} />
										<span>{t('Yes')}</span>
									</label>
									<label class="choice">
										<input type="radio" name="diy" value={false} bind:group={diyFamiliar} />
										<span>{t('No')}</span>
									</label>
								</div>
							</fieldset>
						{:else}
							<label class="flex flex-col gap-1.5">
								<span class="eyebrow">{t('Email')}</span>
								<input
									type="email"
									required
									autocomplete="username"
									bind:value={email}
									class="px-3.5 py-2.5"
								/>
							</label>
							<label class="flex flex-col gap-1.5">
								<span class="eyebrow">{t('Password')}</span>
								<input
									type="password"
									required
									autocomplete="new-password"
									bind:value={password}
									class="px-3.5 py-2.5"
								/>
							</label>
							<ul class="rules">
								{#each PASSWORD_RULES as rule (rule.text)}
									<li class:met={rule.test(password)}>{t(rule.text)}</li>
								{/each}
							</ul>
							<label class="flex flex-col gap-1.5">
								<span class="eyebrow">{t('Confirm password')}</span>
								<input
									type="password"
									required
									autocomplete="new-password"
									bind:value={confirm}
									class="px-3.5 py-2.5"
								/>
							</label>
						{/if}
					</div>
				{/key}
			</div>

			{#if error}
				<p role="alert" class="text-red-400">{error}</p>
			{/if}

			<div class="flex gap-3">
				{#if index > 0}
					<button type="button" class="btn py-2.5" disabled={busy} onclick={() => move(-1)}
						>{t('Back')}</button
					>
				{/if}
				<button type="submit" class="btn btn-primary flex-1 py-2.5" disabled={busy}>
					{busy ? t('Saving…') : step === 'account' ? t('Create account') : t('Continue')}
				</button>
			</div>
		</form>
	{/if}

	<p class="text-gray-400">
		{#if existing}
			<button type="button" onclick={leave} class="text-brand-text underline">{t('Sign out')}</button>
		{:else}
			{t('Have an account?')}
			<a href={resolve('/(auth)/login')} class="text-brand-text underline">{t('Sign in')}</a>
		{/if}
	</p>
</AuthShell>

<style>
	.track {
		flex: 1;
		height: 2px;
		background: var(--color-gray-200);
	}
	.fill {
		display: block;
		height: 100%;
		background: var(--color-brand);
		transform-origin: left;
		transition: transform 420ms var(--ease-out);
	}
	/* The outgoing and incoming steps share one cell while they cross. */
	.slot-stack {
		display: grid;
	}
	.slot-stack > :global(*) {
		grid-area: 1 / 1;
		min-width: 0;
	}
	.rules {
		display: grid;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: 0.8125rem;
		color: var(--color-gray-400);
	}
	.rules li {
		transition: color 160ms var(--ease-out);
	}
	.rules li::before {
		content: '○ ';
	}
	.rules li.met {
		color: var(--color-ink);
	}
	.rules li.met::before {
		content: '● ';
		color: var(--color-brand-text);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.choice {
		position: relative;
		display: inline-flex;
	}
	.choice input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	.choice span {
		display: inline-flex;
		align-items: center;
		min-height: 2.75rem;
		padding: 0 1rem;
		border: 1px solid var(--color-gray-200);
		border-radius: var(--radius-lg);
		background: var(--color-paper-2);
		box-shadow: inset 1px 1px 0 oklch(100% 0 0 / 0.14);
		transition:
			transform 90ms var(--ease-out),
			background-color 120ms var(--ease-out);
	}
	.choice:hover span {
		background: oklch(37% 0.008 260);
	}
	.choice input:checked + span {
		background: var(--color-brand);
		border-color: var(--color-brand);
		color: #fff;
		transform: translateY(1px);
	}
	.choice input:focus-visible + span {
		outline: 2px solid var(--color-brand-text);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.choice span,
		.fill,
		.rules li {
			transition: none;
		}
	}
</style>
