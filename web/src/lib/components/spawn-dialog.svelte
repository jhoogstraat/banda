<script lang="ts">
	import { goto } from '$app/navigation';
	import ContactRoundIcon from '@lucide/svelte/icons/contact-round';
	import { Draft } from '#lib/chat/draft.svelte.js';
	import MessageBox from '#lib/chat/message-box.svelte';
	import OptionMenu from '#lib/components/option-menu.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { api } from '#lib/api.js';
	import type { Attachment, Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { profileLabel, profileLabels, profileName } from '#lib/profiles.js';
	import { threads } from '#lib/threads.svelte.js';

	let { open = $bindable(false), thread }: { open: boolean; thread: Thread } = $props();

	const draft = new Draft();
	// Starts at the parent's, as in the API.
	let profile = $derived(thread.profile);
	let error = $state('');
	let busy = $state(false);

	// Attachments go with the first message and prompt, as on the new-thread page.
	async function spawn(prompt: string, attachments: Attachment[]) {
		const { threads: [child] } = await api.createThreads({ parentId: thread.id, prompt, profile, attachments });
		open = false;
		goto(`/t/${child.id}`);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Spawn a sub-thread</Dialog.Title>
			<Dialog.Description>
				{#if thread.repoUrl}
					A new agent in its own sandbox. It starts from <code>{thread.branch}</code> if that was pushed, else from
					<code>{thread.baseBranch}</code>, and reports back here when it finishes.
				{:else}
					A new agent in its own sandbox, without a repository like this thread. It reports back here when it finishes.
				{/if}
				{#if threads.me?.id !== thread.ownerId}It is yours and runs on your Claude subscription.{/if}
			</Dialog.Description>
		</Dialog.Header>
		{#if error}<p class="text-sm text-destructive">{error}</p>{/if}
		<MessageBox {draft} send={spawn} bind:error bind:busy disabled={busy} wants="text" submit="Spawn" placeholder="What should it work on?" inputClass="min-h-28">
			{#snippet chips()}
				<OptionMenu label="Profile" icon={ContactRoundIcon} bind:value={() => profileLabel(profile), (v) => (profile = profileName(v))} options={profileLabels} />
			{/snippet}
		</MessageBox>
	</Dialog.Content>
</Dialog.Root>
