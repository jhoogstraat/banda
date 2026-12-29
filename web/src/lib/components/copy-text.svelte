<script lang="ts">
	// A small button that copies text and says so, for values shown in Settings.
	import CheckIcon from '@lucide/svelte/icons/check';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import Button from '#lib/ui/button.svelte';

	let { text, label, class: className = '' }: { text: string; label: string; class?: string } = $props();
	let outcome = $state('');
	let timer: ReturnType<typeof setTimeout>;

	async function copy() {
		clearTimeout(timer);
		try {
			await navigator.clipboard.writeText(text); // over plain http there is no clipboard
			outcome = 'Copied';
		} catch {
			outcome = 'Copying failed';
		}
		timer = setTimeout(() => (outcome = ''), 1500);
	}
</script>

<Button size="icon-xs" variant="ghost" class={className} aria-label={label} title={label} onclick={copy}>
	{#if outcome === 'Copied'}<CheckIcon class="text-success-foreground" />{:else}<CopyIcon />{/if}
</Button>
<span class="sr-only" aria-live="polite">{outcome}</span>
