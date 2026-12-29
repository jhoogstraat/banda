<script lang="ts">
	// The button for what a forge error asks of the person (connect GitHub, install the app, add a secret): errors
	// name the action, this makes it one click. On a thread, connecting comes back to it; once connected (here or
	// elsewhere), the button says so instead of asking again.
	import CheckIcon from '@lucide/svelte/icons/check';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import { Button } from '#lib/components/ui/button/index.js';
	import { forgeAction } from '#lib/forge.js';
	import { forges, loadForges } from '#lib/forges.svelte.js';

	let { message, thread, size = 'xs' }: { message: string; thread?: { id: string; repoUrl: string }; size?: 'xs' | 'sm' } = $props();
	const action = $derived(forgeAction(message, thread));
	$effect(() => {
		if (action?.connects) loadForges();
	});
	const conn = $derived(forges.res?.forges.find((f) => f.kind === action?.connects && (f.kind === 'github' || f.host === action.host))?.connection);
</script>

{#if conn && !conn.broken}
	<span class="inline-flex items-center gap-1 text-xs text-muted-foreground"><CheckIcon class="size-3.5" /> Connected as @{conn.login}</span>
{:else if action}
	<Button {size} variant="outline" href={action.href} target={action.external ? '_blank' : undefined} rel={action.external ? 'noreferrer' : undefined}
		data-sveltekit-reload={/^\/git(hub|lab)\//.test(action.href) ? true : undefined}>
		{action.label}
		{#if action.external}<ExternalLinkIcon />{/if}
	</Button>
{/if}
