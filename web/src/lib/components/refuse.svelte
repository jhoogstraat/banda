<script lang="ts">
	import type { Snippet } from 'svelte';
	import XIcon from '@lucide/svelte/icons/x';
	import Button from '#lib/ui/button.svelte';
	import Input from '#lib/ui/input.svelte';

	// The no of a card that waits on me, among its buttons: in one tap, or with a note (`hint` says what for).
	let { no, hint, busy = false, onno, children }: { no: string; hint: string; busy?: boolean; onno: (note: string) => void; children?: Snippet } = $props();
	let note = $state<string>();
	const refuse = () => busy || onno(note?.trim() ?? '');
</script>

{#if note !== undefined}
	<!-- svelte-ignore a11y_autofocus -->
	<Input bind:value={note} autofocus placeholder={hint} aria-label="Reason" class="basis-full" onkeydown={(e) => e.key === 'Enter' && refuse()} />
{/if}
<Button size="sm" variant="outline" disabled={busy} onclick={refuse}><XIcon /> {no}</Button>
{#if note === undefined}<Button size="sm" variant="ghost" disabled={busy} aria-label="Add a note: {hint}" onclick={() => (note = '')}>Add a note</Button>{/if}
{@render children?.()}
