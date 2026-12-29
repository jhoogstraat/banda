<script lang="ts" module>
	/** `safe`: the action does no harm. `code`: shown under the body as it is, e.g. an address. */
	type Ask = { title: string; body: string; action: string; safe?: boolean; code?: string };
	let asked = $state<Ask & { answer: (yes: boolean) => void }>();

	/** Asks before something that can't be undone; the button names the action. */
	export const confirmAction = (ask: Ask) => new Promise<boolean>((answer) => (asked = { ...ask, answer }));

	/** Opens a link an agent wrote once the person has seen where it leads: its text may say something else. */
	export async function openExternal(e: Event, url: string) {
		e.preventDefault();
		const ask = { title: 'Open external link?', body: "You're about to visit an external website.", action: 'Open link', safe: true, code: url };
		if (await confirmAction(ask)) window.open(url, '_blank', 'noopener,noreferrer');
	}
</script>

<script lang="ts">
	import CopyText from '#lib/components/copy-text.svelte';
	import Button from '#lib/ui/button.svelte';
	import Dialog from '#lib/ui/dialog.svelte';

	function answer(yes: boolean) {
		asked?.answer(yes);
		asked = undefined;
	}
</script>

{#if asked}
	<Dialog title={asked.title} note={asked.body} onclose={() => answer(false)} class="sm:max-w-md">
		{#if asked.code}
			<div class="flex items-start gap-2 rounded-md border bg-muted/50 p-3 font-mono text-xs"><span class="max-h-32 min-w-0 flex-1 overflow-y-auto break-all">{asked.code}</span><CopyText text={asked.code} label="Copy link" /></div>
		{/if}
		{#snippet footer()}
			<Button variant="outline" onclick={() => answer(false)}>Cancel</Button>
			<Button variant={asked?.safe ? 'default' : 'destructive'} onclick={() => answer(true)}>{asked?.action}</Button>
		{/snippet}
	</Dialog>
{/if}
