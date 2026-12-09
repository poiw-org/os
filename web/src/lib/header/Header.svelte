<script lang="ts">
	import type { CurrentUser } from '#lib/types.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { resolve } from '$app/paths';
	import OsLabel from '#lib/ui/OsLabel.svelte';
	import BluetoothApproval from './BluetoothApproval.svelte';
	import DoorConsole from './DoorConsole.svelte';
	import DevicesMenu from './DevicesMenu.svelte';
	import ForceOpenModal from './ForceOpenModal.svelte';
	import MobileMenu from './MobileMenu.svelte';
	import SettingsModal from './SettingsModal.svelte';
	import IssueKeyMenu from '#lib/ui/IssueKeyMenu.svelte';
	import LocaleSwitch from '#lib/ui/LocaleSwitch.svelte';
	import { t } from '#lib/i18n.svelte.ts';

	let { user }: { user: CurrentUser | null } = $props();

	let settingsOpen = $state(false);
	let consoleOpen = $state(false);
	let doorLabel = $state('');
	let forceOpenOpen = $state(false);
	let menu = $state<MobileMenu>();

	// A dialog opened from the phone menu returns focus to "Menu": the row that opened it is gone.
	let fromMenu = false;
	const refocus = () => {
		if (fromMenu) menu?.focus();
		fromMenu = false;
	};
</script>

{#snippet brand()}
	<a href={resolve('/os')} class="label"
		><OsLabel />{#if user?.isAdmin}<span class="admin-mark">{t('Admin')}</span>{/if}</a
	>
{/snippet}

<header id="menu" class="bar full app-bar print:hidden">
	{@render brand()}
	{#if user?.isAdmin}
		<a href={resolve('/os/firmware')} class="label only-md">{t('Firmware')}</a>
		<a href={resolve('/os/oauth')} class="label only-md">{t('Apps')}</a>
	{/if}
	{#if user}
		<a href={resolve('/os/keys')} class="label only-md">{t('My keys')}</a>
		<a href={resolve('/os/events')} class="label only-md">{t('Events')}</a>
	{/if}
	<div class="grow"></div>
	<LocaleSwitch />
	{#if user?.isAdmin}
		<span class="key-cell">
			<DevicesMenu bind:label={doorLabel} onopen={() => (consoleOpen = true)} />
		</span>
	{/if}
	{#if user}
		<span class="only-sm">
			<MobileMenu
				bind:this={menu}
				{user}
				{brand}
				onunlock={() => (fromMenu = forceOpenOpen = true)}
				onsettings={() => (fromMenu = settingsOpen = true)}
			/>
		</span>
		<span class="only-md">
			{#if user.canUnlock}
				<button type="button" onclick={() => (forceOpenOpen = true)} class="key"
					>{t('Remote unlock')}</button
				>
			{/if}
			{#if user.isAdmin}
				<IssueKeyMenu trigger="key key-signal" align="right" />
			{/if}
			<button
				type="button"
				onclick={() => (settingsOpen = true)}
				aria-label={t('Settings')}
				class="ml-1 rounded-full hover:opacity-80"><Avatar email={user.email} size={28} /></button
			>
		</span>
	{/if}
</header>

{#if user && forceOpenOpen}
	<ForceOpenModal
		admin={user.isAdmin}
		onclose={() => {
			forceOpenOpen = false;
			refocus();
		}}
	/>
{/if}

{#if user?.isAdmin}
	<BluetoothApproval />
{/if}

{#if user?.isAdmin && consoleOpen}
	<DoorConsole label={doorLabel} onclose={() => (consoleOpen = false)} />
{/if}

{#if user && settingsOpen}
	<SettingsModal
		{user}
		onclose={() => {
			settingsOpen = false;
			refocus();
		}}
	/>
{/if}

<style>
	/* Y2K chrome plate: skewed, glossy, with a hard extruded edge for depth. */
	.admin-mark {
		display: none;
		padding: 0.2em 0.55em 0.15em;
		transform: skewX(-14deg);
		font: italic 800 0.75rem/1 var(--font-sans);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: oklch(98% 0.01 295);
		text-shadow: 0 1px 0 oklch(30% 0.15 295);
		background:
			linear-gradient(180deg, oklch(100% 0 0 / 0.55) 0 45%, transparent 50%),
			linear-gradient(180deg, var(--color-brand-hover), var(--color-brand) 55%, oklch(36% 0.16 295));
		border: 1px solid oklch(85% 0.08 295);
		box-shadow:
			1px 1px 0 oklch(38% 0.16 295),
			2px 2px 0 oklch(32% 0.15 295),
			3px 3px 0 oklch(26% 0.12 295),
			4px 5px 6px oklch(0% 0 0 / 0.45);
	}
	/* Desktop only, matching the bar's .only-md breakpoint. */
	@media (min-width: 768px) {
		.admin-mark {
			display: inline-block;
		}
	}
</style>
