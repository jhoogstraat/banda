<script lang="ts">
	import { untrack } from 'svelte';
	import { api } from '#lib/api.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import type { Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import FormDialog from '#lib/ui/form-dialog.svelte';

	// The owner gives the thread a better title than its first prompt.
	let { thread, onclose }: { thread: Thread; onclose: () => void } = $props();

	let title = $state(untrack(() => thread.title));
</script>

<FormDialog title="Rename this thread" note="Everyone sees the new title." action="Rename" ready={!!title.trim()} run={() => api.updateThread({ threadId: thread.id, title })} {onclose} class="sm:max-w-md">
	<Input bind:value={title} maxlength={60} aria-label="Title" />
</FormDialog>
