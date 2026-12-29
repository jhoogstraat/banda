<script lang="ts">
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import XIcon from '@lucide/svelte/icons/x';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { fileSize } from '#lib/chat-text.js';

	type Shown = { url: string; name: string; type: string; size?: bigint };

	// A message's files: images as thumbnails that open full size, others as chips. With `remove` they are a draft's.
	let { files, remove }: { files: Shown[]; remove?: (at: number) => void } = $props();

	const images = $derived(files.filter((f) => f.type.startsWith('image/')));
	let shown = $state<Shown>();

	function step(e: KeyboardEvent) {
		const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
		if (!by || !shown) return;
		e.preventDefault();
		shown = images.at((images.indexOf(shown) + by) % images.length);
	}
</script>

{#snippet chip(f: Shown)}
	<FileTextIcon class="size-3.5 shrink-0 text-muted-foreground" />
	<span class="max-w-48 truncate">{f.name}</span>
	{#if f.size !== undefined}<span class="text-muted-foreground">{fileSize(f.size)}</span>{/if}
{/snippet}

<div class="flex flex-wrap gap-2">
	{#each files as f, i (f.url)}
		{@const image = f.type.startsWith('image/')}
		<div class="group relative">
			{#if image}
				<button type="button" class="block overflow-hidden rounded-md border hover:opacity-90" title={f.name} aria-label={remove && `Preview ${f.name}`} onclick={() => (shown = f)}>
					<img src={f.url} alt={f.name} loading="lazy" class="object-cover {remove ? 'size-16' : 'size-24'}" />
				</button>
			{:else if remove}
				<!-- Not a link: a page someone picked would open as one of Banda's own. -->
				<div class="flex h-8 items-center gap-1.5 rounded-md border pr-7 pl-2 text-xs" title={f.name}>{@render chip(f)}</div>
			{:else}
				<a href={f.url} target="_blank" rel="noopener" class="flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs hover:bg-muted/50">{@render chip(f)}</a>
			{/if}
			{#if remove}
				<button
					type="button"
					class="absolute top-1.5 right-1 flex size-5 items-center justify-center rounded-full bg-secondary opacity-0 before:absolute before:-inset-2 group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100 pointer-coarse:opacity-100"
					aria-label={image ? 'Remove image' : 'Remove file'}
					title={image ? 'Remove image' : 'Remove file'}
					onclick={() => remove(i)}><XIcon class="size-3" /></button
				>
			{/if}
		</div>
	{/each}
</div>

<Dialog.Root bind:open={() => !!shown, (o) => !o && (shown = undefined)}>
	<Dialog.Content class="max-h-[90dvh] w-auto max-w-[min(90vw,80rem)] sm:max-w-[min(90vw,80rem)]" onkeydown={step}>
		{#if shown}
			<Dialog.Header>
				<Dialog.Title class="truncate pr-6 text-sm">
					{#if remove}{shown.name}{:else}<a href={shown.url} target="_blank" rel="noopener" class="hover:underline">{shown.name}</a>{/if}
				</Dialog.Title>
			</Dialog.Header>
			<img src={shown.url} alt={shown.name} class="max-h-[75dvh] min-h-0 w-auto object-contain" />
		{/if}
	</Dialog.Content>
</Dialog.Root>
