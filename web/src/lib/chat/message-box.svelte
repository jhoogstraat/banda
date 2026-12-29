<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { create } from '@bufbuild/protobuf';
	import type { HTMLFormAttributes } from 'svelte/elements';
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import PaperclipIcon from '@lucide/svelte/icons/paperclip';
	import SendIcon from '@lucide/svelte/icons/send';
	import IconButton from '#lib/components/icon-button.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { upload } from '#lib/api.js';
	import type { Suggestion } from '#lib/compose.js';
	import { AttachmentSchema, type Attachment } from '#lib/gen/banda/v1/banda_pb.js';
	import type { Draft } from './draft.svelte.js';
	import Files from './files.svelte';
	import SuggestInput from './suggest-input.svelte';

	// Where a message is written: text, files (picked, pasted or dropped) and the chips under it.
	// The text and files stay until `send` is done, so a message that fails is still there to send again.
	let {
		draft,
		send,
		error = $bindable(),
		busy = $bindable(false),
		disabled = false,
		wants = 'something',
		submit,
		placeholder,
		suggest,
		inputClass = '',
		above,
		chips,
		actions,
		...rest
	}: {
		draft: Draft;
		send: (text: string, attachments: Attachment[]) => Promise<unknown>;
		error: string;
		busy?: boolean;
		disabled?: boolean;
		/** What there must be before it can go: text, text or a file, or nothing (something else goes along). */
		wants?: 'text' | 'something' | 'nothing';
		/** The send button's text, instead of an icon. */
		submit?: string;
		placeholder: string;
		suggest?: (before: string) => Suggestion[];
		inputClass?: string;
		above?: Snippet;
		chips?: Snippet;
		actions?: Snippet;
	} & HTMLFormAttributes = $props();

	let input = $state<HTMLTextAreaElement | null>(null);
	let picker: HTMLInputElement;
	const empty = $derived(wants !== 'nothing' && !draft.text.trim() && (wants === 'text' || !draft.files.length));

	export async function focus() {
		await tick();
		input?.focus();
		input?.setSelectionRange(draft.text.length, draft.text.length);
	}

	// What the API takes (internal/api/attachments.go); it says so itself of a text that is too long.
	const most = { files: 5, bytes: 5 << 20 };
	function add(list?: FileList | null) {
		const picked = [...(list ?? [])];
		if (!picked.length) return;
		const large = picked.filter((f) => f.size > most.bytes);
		const fit = picked.filter((f) => f.size <= most.bytes);
		const room = most.files - draft.files.length;
		error = [
			large.length && `${large.map((f) => f.name).join(', ')}: files can be at most 5 MB.`,
			fit.length > room && 'Too many files. Some were not added.'
		]
			.filter(Boolean)
			.join(' ');
		draft.files = [...draft.files, ...fit.slice(0, room).map((file) => ({ file, name: file.name, type: file.type, url: URL.createObjectURL(file) }))];
	}

	// Enter while a message is still going: what was written since goes after it, in order. A second Enter on the
	// message itself asks for nothing, or what is typed next would go out half written.
	let again = false;
	let going: { text: string; files: unknown[] } = { text: '', files: [] };
	async function go() {
		again = busy && (draft.text !== going.text || draft.files !== going.files);
		if (busy || empty) return;
		const { text, files } = draft;
		going = { text, files };
		busy = true;
		error = '';
		try {
			await send(text, await Promise.all(files.map((f) => (f.file ? upload(f.file) : create(AttachmentSchema, { id: f.id })))));
			draft.sent(text, files);
		} catch (e) {
			error = (e as Error).message;
			again = false;
		}
		busy = false;
		await tick();
		if (again && input) go();
		else if (document.activeElement === document.body) input?.focus(); // a box disabled while sending lost it
	}
</script>

<form
	{...rest}
	class="w-full overflow-hidden rounded-xl border bg-background shadow-sm"
	onsubmit={(e) => {
		e.preventDefault();
		go();
	}}
	ondragover={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
	ondrop={(e) => {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		add(e.dataTransfer.files);
	}}
	onpaste={(e) => {
		if (!e.clipboardData?.files.length) return;
		e.preventDefault();
		add(e.clipboardData.files);
	}}
>
	<fieldset {disabled} class="contents">
		<div aria-live="polite" class={draft.files.length ? 'px-3 pt-2' : ''}>
			<Files files={draft.files} remove={(at) => draft.remove([draft.files[at]])} />
		</div>
		{@render above?.()}
		<SuggestInput bind:value={draft.text} bind:ref={input} {suggest} {placeholder} class={inputClass} />
		<div class="flex items-end justify-between p-1">
			<!-- The chips scroll sideways on a phone, so the box stays small. -->
			<div class="flex min-w-0 items-center gap-1.5 py-0.5 pl-1 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] sm:flex-wrap">
				<input
					bind:this={picker}
					type="file"
					multiple
					class="hidden"
					onchange={() => {
						add(picker.files);
						picker.value = '';
					}}
				/>
				<IconButton icon={PaperclipIcon} label="Attach images or text files" onclick={() => picker.click()} />
				{@render chips?.()}
			</div>
			{@render actions?.()}
			{#if submit}
				<Button type="submit" size="sm" disabled={empty || busy}>{submit}</Button>
			{:else}
				<Button type="submit" size="icon" aria-label="Submit" aria-busy={busy} class="common-room:rounded-full">
					{#if busy}<LoaderIcon class="animate-spin" />{:else}<SendIcon />{/if}
				</Button>
			{/if}
		</div>
	</fieldset>
</form>
