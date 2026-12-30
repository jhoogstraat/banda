<script lang="ts">
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import BrainIcon from '@lucide/svelte/icons/brain';
	import ContactRoundIcon from '@lucide/svelte/icons/contact-round';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import CpuIcon from '@lucide/svelte/icons/cpu';
	import HandIcon from '@lucide/svelte/icons/hand';
	import MessagesSquareIcon from '@lucide/svelte/icons/messages-square';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import SquareIcon from '@lucide/svelte/icons/square';
	import XIcon from '@lucide/svelte/icons/x';
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import Chip from '#lib/chat/chip.svelte';
	import { draftOf } from '#lib/chat/draft.svelte.js';
	import MessageBox from '#lib/chat/message-box.svelte';
	import IconButton from '#lib/ui/icon-button.svelte';
	import OptionMenu from '#lib/components/option-menu.svelte';
	import { efforts, models, shortModel } from '#lib/options.js';
	import Plan from '#lib/components/plan.svelte';
	import Textarea from '#lib/ui/textarea.svelte';
	import { switchMode } from '#lib/actions.js';
	import { api } from '#lib/api.js';
	import Button from '#lib/ui/button.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';
	import { message, outcome, placeholder, retryText, reviewText, suggest, teamOnly, typingText } from '#lib/compose.js';
	import { where, type Comment } from '#lib/diff.js';
	import type { Chat } from '#lib/events.js';
	import { Mode, Status, type Attachment, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { permissionLabel, permissionModes, ruleLabel } from '#lib/permissions.js';
	import { profileLabel, profileOptions, profiles } from '#lib/profiles.js';
	import { threads, userName } from '#lib/threads.svelte.js';

	// The bottom of a thread: the context line (activity, typing, mode), the error, banners, the plan and the prompt box.
	// typing: the names of the others typing. typed reports typing.
	// pending and ask are the review being written: send sends it along, so it shows here, each comment editable and removable.
	let {
		id,
		thread,
		owner,
		chat,
		typing,
		error = $bindable(),
		act,
		send,
		typed,
		setAgent,
		pending = $bindable(),
		ask = $bindable()
	}: {
		id: string;
		thread?: Thread;
		owner: boolean;
		chat: Chat;
		typing: string[];
		error: string;
		act: (call: Promise<unknown>) => Promise<boolean>;
		send: (text: string, attachments: Attachment[]) => Promise<void>;
		typed: () => void;
		setAgent: (change: { model?: string; effort?: string; profile?: string }) => void;
		pending: Comment[];
		ask: boolean;
	} = $props();

	const chatMode = $derived(thread?.mode === Mode.CHAT);
	const commands = $derived(owner ? chat.commands : []);
	const others = $derived(threads.users.filter((u) => u.id !== threads.me?.id));

	// What the message being written will do, said above it: most of all that the agent won't see it.
	const writing = $derived.by(() => {
		const { text, files } = draftOf(id);
		const post = message(pending.length ? reviewText(text, ask) : text, pending, threads.users, threads.me?.id);
		return { text: post.text, owner, chat: chatMode, person: post.mentionedUserIds.length > 0, review: pending.length > 0, files: files.length > 0, theirs: userName(thread?.ownerId ?? '') };
	});
	const does = $derived(thread ? outcome(thread, writing) : '');
	const hidden = $derived(teamOnly(writing));

	let box: MessageBox;
	/** Puts a teammate's proposal into the box, after what is there, and focuses it: the owner edits it and sends it as their own.
	 *  Its files stay the uploads they are: the API lets the owner post a proposal's files. */
	export function useAsDraft(text: string, attachments: Attachment[]) {
		const draft = draftOf(id);
		if (text) draft.text = draft.text.trim() ? `${draft.text.trimEnd()}\n${text}` : text;
		const added = attachments.filter((a) => !draft.files.some((f) => f.id === a.id));
		draft.files = [...draft.files, ...added.map((a) => ({ id: a.id, name: a.name, type: a.mediaType, url: `/files/${a.id}` }))];
		box.focus();
	}
</script>

{#snippet fixed(Icon: typeof CpuIcon, text: string)}
	<span class="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs whitespace-nowrap text-muted-foreground"><Icon class="size-3" /> {text}</span>
{/snippet}

<!-- As wide as the messages above: their max-w-3xl and this padding. -->
<div class="mx-auto w-full max-w-200 shrink-0 px-4 pb-4">
	<!-- One line of context: who is producing something right now (the agent while it works, people typing) and the mode.
	     Always takes its line, so the composer doesn't jump. -->
	<div class="flex h-7 pointer-coarse:h-9 items-center gap-2 text-xs text-muted-foreground">
		<div class="flex min-w-0 flex-1 items-center gap-2" aria-live="polite">
			{#if thread?.permissionPending}
				<HandIcon class="size-3 text-attention-text" /><span>Agent is waiting for an answer</span>
			{:else if thread?.status === Status.WORKING && chat.retry}
				<LoaderIcon class="size-3 shrink-0 animate-spin" /><span>{retryText(chat.retry)}</span>
			{:else if thread?.status === Status.WORKING}
				<LoaderIcon class="size-3 shrink-0 animate-spin" /><span>Agent is {chat.streaming ? 'writing' : 'working'}…</span>
			{/if}
			{#if typing.length}
				{#if thread?.status === Status.WORKING}<span>·</span>{/if}
				<span class="flex gap-0.5"><span class="size-1 animate-bounce rounded-full bg-current"></span><span class="size-1 animate-bounce rounded-full bg-current [animation-delay:150ms]"></span><span class="size-1 animate-bounce rounded-full bg-current [animation-delay:300ms]"></span></span>
				<span class="truncate">{typingText(typing)}</span>
			{/if}
		</div>
		{#if thread}
			{@const label = chatMode ? 'Chat · hidden from agent' : 'Agent'}
			<!-- The owner switches the mode here; for everyone else it only says what a post does. -->
			<button
				class="flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 pointer-coarse:py-1.5 enabled:hover:bg-muted enabled:hover:text-foreground {chatMode ? 'border-info/30 bg-info/10 text-info-foreground' : ''}"
				disabled={!owner}
				aria-label={owner ? `${chatMode ? 'Chat mode' : 'Agent mode'}: switch to ${chatMode ? 'agent' : 'chat'} mode` : `${chatMode ? 'Chat mode' : 'Agent mode'}`}
				title={owner
					? `Switch to ${chatMode ? 'agent mode: your messages go to the agent' : 'chat mode: the agent only sees @agent messages'}`
					: 'The agent only sees your @agent messages'}
				onclick={() => act(switchMode(thread))}
			>
				{#if chatMode}<MessagesSquareIcon class="size-3" />{:else}<SparklesIcon class="size-3" />{/if}
				{label}
			</button>
		{/if}
	</div>
	{#if error}<p role="alert" class="mb-2 text-sm text-destructive">{error}</p>{/if}
	<Plan plan={chat.plan} />
	<MessageBox
		bind:this={box}
		bind:error
		draft={draftOf(id)}
		{send}
		disabled={thread?.status === Status.STARTING}
		wants={pending.length ? 'nothing' : 'something'}
		placeholder={placeholder(thread, owner, userName)}
		suggest={(before) => suggest(before, commands, others)}
		oninput={typed}
	>
		{#snippet above()}
			<div aria-live="polite">
				{#if does}
					<p class="flex items-center gap-1.5 border-b px-3 py-1.5 text-xs {hidden ? 'border-info/30 bg-info/10 text-info-foreground' : 'text-muted-foreground'}">
						{#if hidden}<EyeOffIcon class="size-3 shrink-0" />{:else}<SparklesIcon class="size-3 shrink-0" />{/if}
						<span class="min-w-0">{does}</span>
					</p>
				{/if}
			</div>
			{#if pending.length}
				<div class="max-h-64 space-y-1.5 overflow-y-auto px-3 pt-2" role="group" aria-label="Pending review comments">
					<div class="flex items-center gap-2 text-xs">
						<span class="font-medium">{pending.length} pending comment{pending.length > 1 ? 's' : ''}</span>
						<label class="ml-auto flex items-center gap-1.5 text-muted-foreground"><input type="checkbox" bind:checked={ask} class="accent-primary" /> Ask @agent</label>
					</div>
					{#each pending as c, i (i)}
						<div class="overflow-hidden rounded-md border text-xs">
							<div class="flex items-center gap-1 bg-muted/40 px-2 py-0.5">
								<span class="min-w-0 flex-1 truncate font-mono">{where(c)}</span>
								<IconButton icon={XIcon} label="Remove the comment on {where(c)}" class="size-5" onclick={() => (pending = pending.filter((_, j) => j !== i))} />
							</div>
							{#if c.code}<pre class="max-h-24 overflow-auto border-t px-2 py-1 font-mono leading-5">{c.code}</pre>{/if}
							<Textarea bind:value={c.body} aria-label="Comment on {where(c)}" class="min-h-0 rounded-none border-0 border-t shadow-none focus-visible:ring-0" rows={2} />
						</div>
					{/each}
				</div>
			{/if}
		{/snippet}
		{#snippet chips()}
			{#if thread && owner}
				<!-- A running agent switches model, effort and profile once its turns have ended, permissions at once. -->
				<OptionMenu label="Model" icon={CpuIcon} bind:value={() => thread!.model, (model) => setAgent({ model })} options={models} short={shortModel} />
				<OptionMenu label="Effort" icon={BrainIcon} bind:value={() => thread!.effort, (effort) => setAgent({ effort })} options={efforts} />
				<OptionMenu label="Profile" icon={ContactRoundIcon} bind:value={() => thread!.profile || profiles[0].name, (profile) => setAgent({ profile })} options={profileOptions} />
				<OptionMenu
					label="Permissions"
					icon={ShieldIcon}
					options={Object.keys(permissionModes)}
					bind:value={() => permissionLabel(thread!.permissionMode), (v) => act(api.updateThread({ threadId: thread!.id, permissionMode: permissionModes[v] }))}
				/>
			{:else if thread}
				{@render fixed(CpuIcon, shortModel(thread.model))}
				{@render fixed(BrainIcon, thread.effort)}
				{@render fixed(ContactRoundIcon, profileLabel(thread.profile))}
				{@render fixed(ShieldIcon, permissionLabel(thread.permissionMode))}
			{/if}
			{#if thread?.allowedTools.length}
				<!-- What the agent does without asking in this thread; whoever answers its requests can take it back. -->
				<Menu class="w-64">
					{#snippet button(opener)}<Chip {...opener} aria-label="Allowed: {thread.allowedTools.length}"><ShieldCheckIcon /> Allowed · {thread.allowedTools.length}</Chip>{/snippet}
					<p class="px-1.5 py-1 text-xs font-medium text-muted-foreground">Runs without asking</p>
					{#each thread.allowedTools as rule (rule)}
						<MenuItem
							disabled={!owner && !thread.trusted}
							onclick={() => act(api.permissionRevoke({ threadId: id, rule }))}
							aria-label="Stop allowing {ruleLabel(rule)}"
							class="font-mono text-xs"
						>
							<span class="min-w-0 flex-1 truncate">{ruleLabel(rule)}</span>
							{#if owner || thread.trusted}<XIcon class="text-muted-foreground" />{/if}
						</MenuItem>
					{/each}
				</Menu>
			{/if}
		{/snippet}
		{#snippet actions()}
			{#if owner && thread?.status === Status.WORKING}
				<Button variant="destructive" size="sm" class="shrink-0" onclick={() => act(api.interrupt({ threadId: id }))}><SquareIcon class="fill-current" /> Stop</Button>
			{/if}
		{/snippet}
	</MessageBox>
</div>
