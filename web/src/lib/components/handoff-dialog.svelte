<script lang="ts">
	import { untrack } from 'svelte';
	import { api } from '#lib/api.js';
	import { draftOf } from '#lib/chat/draft.svelte.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import { Status, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { threads } from '#lib/threads.svelte.js';
	import FormDialog from '#lib/ui/form-dialog.svelte';

	// Offers the owner's thread to a teammate, who accepts it in the chat.
	let { thread, onclose }: { thread: Thread; onclose: () => void } = $props();

	let to = $state('');
	const note = untrack(() => draftOf(`handoff-${thread.id}`));
	const teammates = $derived(threads.users.filter((u) => u.id !== threads.me?.id));

	async function offer() {
		await api.handoffOffer({ threadId: thread.id, toUserId: to, note: note.text });
		note.text = '';
	}
</script>

<FormDialog
	title="Hand off this thread"
	note="Once they accept, it is theirs: the agent runs on their Claude subscription with their secrets, on the same branch and checkout. {thread.status === Status.AWAITING_INPUT
		? 'The agent first writes them a briefing.'
		: "The agent isn't idle, so it writes no briefing."}"
	action="Hand off"
	ready={!!to}
	run={offer}
	{onclose}
>
	<NativeSelect bind:value={to} class="w-full" aria-label="Teammate">
		<NativeSelectOption value="" disabled>Choose a teammate</NativeSelectOption>
		{#each teammates as u (u.id)}<NativeSelectOption value={u.id}>{u.name}</NativeSelectOption>{/each}
	</NativeSelect>
	<Textarea bind:value={note.text} rows={3} placeholder="A note for them (optional)" aria-label="Note" />
</FormDialog>
