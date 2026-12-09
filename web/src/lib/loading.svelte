<script lang="ts">
	import { t } from '#lib/i18n.svelte.ts';
</script>

<!-- Held back a moment, so a quick load never flashes it. -->
<span class="rise flex w-full justify-center px-10 pt-20 text-gray-400" style="--d: 400ms"
	>{t('Loading…')}</span
>
