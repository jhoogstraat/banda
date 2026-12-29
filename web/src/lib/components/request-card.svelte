<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import XIcon from '@lucide/svelte/icons/x';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import Chevron from '#lib/ui/chevron.svelte';
	import Fold from '#lib/ui/fold.svelte';

	// A card that asks a person for something, inline in the chat: its title is on the marker while it waits (`waits`), behind an
	// icon or the face of who asks. `waitsFor`: what it waits for where that isn't me. With an `outcome` it is one line that says how it ended, and opens to what it was about.
	let {
		label,
		icon: Icon,
		who = '',
		waits = true,
		waitsFor = '',
		outcome = '',
		good = false,
		title,
		end,
		children
	}: { label: string; icon?: Component<{ class?: string }>; who?: string; waits?: boolean; waitsFor?: string; outcome?: string; good?: boolean; title: Snippet; end?: Snippet; children: Snippet } = $props();
</script>

{#if outcome}
	<div role="group" aria-label={label}>
		<Fold body="mb-1 ml-4 space-y-2 border-l pl-3 text-sm">
			{#snippet head(open)}
				{#if good}<CheckIcon class="size-3.5 shrink-0 text-success-foreground" />{:else}<XIcon class="size-3.5 shrink-0 text-muted-foreground" />{/if}
				<span class="min-w-0 flex-1 text-muted-foreground">{outcome}</span>
				<Chevron {open} class="text-muted-foreground" />
			{/snippet}
			{@render children()}
		</Fold>
	</div>
{:else}
	<div role="group" aria-label={label} class="space-y-2 rounded-lg border px-4 py-3 text-sm {waits ? 'border-attention/40 bg-attention/5 highlighter:border-border highlighter:bg-card' : 'bg-muted/30'}">
		<div class="flex items-start gap-2">
			{#if Icon}<Icon class="mt-0.5 size-4 shrink-0 {waits ? 'text-attention-text' : 'text-muted-foreground'}" />{:else}<UserAvatar name={who} class="size-5" />{/if}
			<span class="min-w-0 flex-1 font-medium"><span class={waits ? 'marker' : ''}>{@render title()}</span></span>
			{@render end?.()}
		</div>
		{@render children()}
		{#if waitsFor}<p class="flex items-center gap-2 text-xs text-muted-foreground"><LoaderIcon class="size-3 shrink-0 animate-spin" /> Waiting for {waitsFor}</p>{/if}
	</div>
{/if}
