<script lang="ts" module>
	// Pictures from other sites someone asked for on this page.
	const asked = $state<Record<string, boolean>>({});
</script>

<script lang="ts">
	import CopyIcon from '@lucide/svelte/icons/copy';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import ImageIcon from '@lucide/svelte/icons/image';
	import MaximizeIcon from '@lucide/svelte/icons/maximize-2';
	import { openExternal } from '#lib/components/confirm-dialog.svelte';
	import Button from '#lib/ui/button.svelte';
	import Dialog from '#lib/ui/dialog.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';
	import Code, { save } from './code.svelte';
	import { nest, plain, reader, safeLink, type Token, type Tokens } from './markdown.js';

	// Agent text, a pull request's description or a comment. It is untrusted: tokens become elements here, never HTML
	// strings, and a picture from another site, which would learn who looks at it (and whatever an injected prompt put
	// into its address), loads only once someone asks for it. `live`: the text is still being written.
	let { text, live = false, class: className = '' }: { text: string; live?: boolean; class?: string } = $props();

	// The only addresses of Banda's own a picture may load at once: others could do something, /auth/logout signs out.
	const ownFile = /^\/files\/\w+$/;
	const read = reader();
	const blocks = $derived(read(text, live));
	let root = $state<HTMLElement>();
	let wide = $state<Tokens.Table>();

	const cells = (t: Tokens.Table) => [t.header, ...t.rows].map((r) => r.map((c) => plain(c.text)));
	const quoted = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
	const formats: Record<string, { ext: string; of: (t: Tokens.Table) => string }> = {
		Markdown: { ext: 'md', of: (t) => t.raw.trim() + '\n' },
		CSV: { ext: 'csv', of: (t) => cells(t).map((r) => r.map(quoted).join(',')).join('\n') },
		TSV: { ext: 'tsv', of: (t) => cells(t).map((r) => r.map((v) => v.replace(/[\t\n]/g, ' ')).join('\t')).join('\n') }
	};
	const alertTone: Record<string, string> = { note: 'text-info-foreground', tip: 'text-success-foreground', important: 'text-info-foreground', warning: 'text-warning-foreground', caution: 'text-destructive' };
</script>

{#snippet all(tokens: Token[] | undefined, writing = false)}
	{#each nest(tokens) as t, i (i)}{@render one(t, writing && i === tokens!.length - 1)}{/each}
{/snippet}

{#snippet table(t: Tokens.Table)}
	<table>
		<thead><tr>{#each t.header as c}<th align={c.align}>{@render all(c.tokens)}</th>{/each}</tr></thead>
		<tbody>{#each t.rows as r}<tr>{#each r as c}<td align={c.align}>{@render all(c.tokens)}</td>{/each}</tr>{/each}</tbody>
	</table>
{/snippet}

{#snippet tableMenu(label: string, Icon: typeof CopyIcon, names: string[], pick: (name: string) => void)}
	<Menu align="end">
		{#snippet button(opener)}<Button {...opener} size="icon-xs" variant="ghost" title={label} aria-label={label}><Icon /></Button>{/snippet}
		{#each names as n (n)}<MenuItem onclick={() => pick(n)}>{n}</MenuItem>{/each}
	</Menu>
{/snippet}

{#snippet one(token: Token, writing: boolean)}
	{#if token.type === 'element'}
		<svelte:element this={token.tag}>{#if token.tokens?.length}{@render all(token.tokens)}{/if}</svelte:element>
	{:else if token.type === 'alert'}
		<blockquote class="alert {alertTone[token.kind]}"><strong class="capitalize">{token.kind}</strong>{@render all(token.tokens)}</blockquote>
	{:else if token.type === 'noteRef'}
		<sup><button class="underline" title="Go to the footnote" onclick={() => root?.querySelector(`[data-note="${CSS.escape(token.label)}"]`)?.scrollIntoView({ block: 'center' })}>{token.label}</button></sup>
	{:else if token.type === 'note'}
		<div class="flex gap-2 text-xs text-muted-foreground" data-note={token.label}><span>{token.label}.</span><div>{@render all(token.tokens)}</div></div>
	{:else}
		{@const t = token as Tokens.Generic}
		{#if t.type === 'paragraph'}<p>{@render all(t.tokens)}</p>
		{:else if t.type === 'heading'}<svelte:element this={`h${t.depth}`}>{@render all(t.tokens)}</svelte:element>
		{:else if t.type === 'strong' || t.type === 'em' || t.type === 'del'}<svelte:element this={t.type}>{@render all(t.tokens)}</svelte:element>
		{:else if t.type === 'codespan'}<code>{t.text}</code>
		{:else if t.type === 'code'}<Code code={t.text} name={(t.lang ?? '').split(/\s/)[0]} fence live={writing} />
		{:else if t.type === 'blockquote'}<blockquote>{@render all(t.tokens)}</blockquote>
		{:else if t.type === 'list'}
			<svelte:element this={t.ordered ? 'ol' : 'ul'} start={t.ordered ? t.start || 1 : undefined}>
				{#each (t as Tokens.List).items as item, i (i)}
					<li class={item.task ? 'task' : ''}>
						{#if item.task}<input type="checkbox" disabled checked={item.checked} aria-label={item.checked ? 'Done' : 'Open'} />{/if}
						<div>{@render all(item.tokens.filter((x) => x.type !== 'checkbox'), writing)}</div>
					</li>
				{/each}
			</svelte:element>
		{:else if t.type === 'table'}
			{@const rows = t as Tokens.Table}
			<div class="rounded-xl border bg-sidebar p-2">
				<div class="mb-1 flex h-7 items-center justify-end gap-1 text-muted-foreground">
					{@render tableMenu('Copy table', CopyIcon, ['Markdown', 'CSV', 'TSV'], (n) => void navigator.clipboard?.writeText(formats[n].of(rows)))}
					{@render tableMenu('Download table', DownloadIcon, ['Markdown', 'CSV'], (n) => save(`table.${formats[n].ext}`, formats[n].of(rows)))}
					<Button size="icon-xs" variant="ghost" title="View fullscreen" aria-label="View fullscreen" onclick={() => (wide = rows)}><MaximizeIcon /></Button>
				</div>
				<div class="overflow-x-auto rounded-md border bg-background">{@render table(rows)}</div>
			</div>
		{:else if t.type === 'link'}
			{@const to = safeLink(t.href)}
			{#if !to}
				<span class="text-muted-foreground" title="Blocked link">{@render all(t.tokens)} [blocked]</span>
			{:else if to.host}
				<a href={to.url} target="_blank" rel="noopener noreferrer" onclick={(e) => openExternal(e, to.url)} onauxclick={(e) => e.button === 1 && openExternal(e, to.url)}>{@render all(t.tokens)}</a>
			{:else}
				<a href={to.url}>{@render all(t.tokens)}</a>
			{/if}
		{:else if t.type === 'image'}
			{@const from = safeLink(t.href)}
			{#if from && (from.host ? asked[from.url] : ownFile.test(from.url))}
				<img src={from.url} alt={plain(t.text)} class="max-w-full rounded-lg" loading="lazy" referrerpolicy="no-referrer" />
			{:else if from?.host}
				<button class="inline-flex max-w-full items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-left text-xs hover:bg-muted" onclick={(e) => (e.preventDefault(), (asked[from.url] = true))}>
					<ImageIcon class="size-4 shrink-0" /><span class="min-w-0">{plain(t.text) || 'Picture'}<span class="block text-muted-foreground">Show it from {from.host}</span></span>
				</button>
			{:else}{plain(t.text)}{/if}
		{:else if t.type === 'br'}<br />
		{:else if t.type === 'hr'}<hr />
		{:else if t.type === 'def' || t.type === 'checkbox'}<!-- shows nothing -->
		{:else if t.tokens?.length}{@render all(t.tokens)}
		{:else}{plain(t.text ?? t.raw)}{/if}
	{/if}
{/snippet}

<div bind:this={root} class="markdown {className}">
	{#each blocks as t, i (i)}{@render one(t, live && i === blocks.length - 1)}{/each}
</div>

{#if wide}
	<Dialog title="Table" onclose={() => (wide = undefined)} class="w-fit max-w-[95vw]"><div class="markdown overflow-auto">{@render table(wide)}</div></Dialog>
{/if}
