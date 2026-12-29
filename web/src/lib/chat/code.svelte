<script lang="ts" module>
	// Loaded with the first code on a page.
	let loaded = $state.raw<typeof import('./highlight.js')>();
	let loading: Promise<unknown> | undefined;

	/** Saves a text as a file, from the browser itself. */
	export function save(name: string, text: string) {
		const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
		Object.assign(document.createElement('a'), { href: url, download: name }).click();
		setTimeout(() => URL.revokeObjectURL(url));
	}
</script>

<script lang="ts">
	import DownloadIcon from '@lucide/svelte/icons/download';
	import CopyText from '#lib/components/copy-text.svelte';
	import Button from '#lib/ui/button.svelte';

	// Highlighted code with a copy button. `name` is its file name or language. `fence`: a card with a bar that names the
	// language, as in Markdown. `numbers`: lines are numbered and nothing caps the height. `live`: still being written, so plain.
	let { code, name = '', fence = false, numbers = false, live = false }: { code: string; name?: string; fence?: boolean; numbers?: boolean; live?: boolean } = $props();

	$effect(() => {
		loading ??= import('./highlight.js').then((m) => (loaded = m), () => (loading = undefined)); // failed: the next code asks again
	});
	const lines = $derived(loaded && !live ? loaded.highlight(code, name) : code.split('\n').map((text) => [{ text, kind: undefined }]));
	const extensions: Record<string, string> = { typescript: 'ts', javascript: 'js', python: 'py', markdown: 'md', bash: 'sh', shell: 'sh', ruby: 'rb', rust: 'rs', csharp: 'cs', kotlin: 'kt' };
</script>

{#snippet pre()}
	<pre class="overflow-x-auto font-mono text-xs leading-5 {numbers ? '[counter-reset:line]' : 'max-h-160'}"><code class="block w-fit min-w-full">{#each lines as line}<span
					class="block min-h-5 {numbers
						? 'pr-3 before:mr-4 before:inline-block before:w-10 before:text-right before:text-muted-foreground before:select-none before:content-[counter(line)] [counter-increment:line]'
						: ''}">{#each line as s}{#if s.kind}<span class="code-{s.kind}">{s.text}</span>{:else}{s.text}{/if}{/each}</span>{/each}</code></pre>
{/snippet}

{#if fence}
	<div class="rounded-xl border bg-sidebar p-2">
		<div class="mb-1 flex h-7 items-center gap-1 pl-1 text-xs text-muted-foreground">
			<span class="flex-1 font-mono lowercase">{name}</span>
			<Button size="icon-xs" variant="ghost" title="Download file" aria-label="Download file" onclick={() => save(`file.${extensions[name] ?? (name || 'txt')}`, code)}><DownloadIcon /></Button>
			<CopyText text={code} label="Copy Code" />
		</div>
		<div class="rounded-md border bg-background p-3">{@render pre()}</div>
	</div>
{:else}
	<div class="relative {numbers ? 'py-3' : 'p-3 pr-10'}">
		{@render pre()}
		<CopyText text={code} label="Copy" class="absolute top-2 right-2" />
	</div>
{/if}
