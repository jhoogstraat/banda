<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import BrainIcon from '@lucide/svelte/icons/brain';
	import CpuIcon from '@lucide/svelte/icons/cpu';
	import SplitIcon from '@lucide/svelte/icons/split';
	import { api } from '#lib/api.js';
	import { draftOf } from '#lib/chat/draft.svelte.js';
	import OptionMenu from '#lib/components/option-menu.svelte';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import type { Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { efforts, models, raceTries, tryOptions } from '#lib/options.js';
	import FormDialog from '#lib/ui/form-dialog.svelte';

	// Forks a thread (anyone's) into new threads of the caller: same changes and conversation,
	// optionally another model or effort, a new instruction, several tries.
	let { thread, onclose }: { thread: Thread; onclose: () => void } = $props();

	// What was picked stays when the thread refreshes.
	const draft = untrack(() => draftOf(`fork-${thread.id}`));
	let model = $state(untrack(() => thread.model));
	let effort = $state(untrack(() => thread.effort));
	let tries = $state(tryOptions[0]);

	async function fork() {
		const { threads } = await api.fork({ threadId: thread.id, prompt: draft.text, tries: raceTries(tries, model, effort) });
		draft.text = '';
		goto(threads.length > 1 ? `/compare?race=${threads[0].raceId}` : `/t/${threads[0].id}`);
	}
</script>

<FormDialog
	title="Fork this thread"
	note="{thread.repoUrl
		? 'New threads of yours that start from its changes and know its conversation.'
		: 'New threads of yours that know its conversation. Without a repository its files stay here.'} This thread stays as it is."
	action="Fork"
	run={fork}
	{onclose}
>
	<Textarea bind:value={draft.text} placeholder="What should the fork do differently? Leave empty to have it sum up where things stand." rows={4} />
	{#snippet more()}
		<div class="flex flex-1 flex-wrap items-center gap-1">
			<OptionMenu label="Model" icon={CpuIcon} bind:value={model} options={models} />
			<OptionMenu label="Effort" icon={BrainIcon} bind:value={effort} options={efforts} />
			<OptionMenu label="Try N ways" icon={SplitIcon} bind:value={tries} options={tryOptions} />
		</div>
	{/snippet}
</FormDialog>
