<script lang="ts">
	import { goto } from '$app/navigation';
	import { timestampMs } from '@bufbuild/protobuf/wkt';
	import InboxIcon from '@lucide/svelte/icons/inbox';
	import KeyboardIcon from '@lucide/svelte/icons/keyboard';
	import SearchIcon from '@lucide/svelte/icons/search';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import SquarePenIcon from '@lucide/svelte/icons/square-pen';
	import UsersIcon from '@lucide/svelte/icons/users';
	import SearchHit from '#lib/components/search-hit.svelte';
	import StatusDot from '#lib/components/status-dot.svelte';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import { api } from '#lib/api.js';
	import type { SearchResult, Thread, User } from '#lib/gen/banda/v1/banda_pb.js';
	import { newThread, recent, ui, type Command } from '#lib/shortcuts.svelte.js';
	import { threads, userName, waiting } from '#lib/threads.svelte.js';
	import Picker, { type Line } from '#lib/ui/picker.svelte';
	import { projectName, titleOf } from '#lib/projects.js';

	let { onclose }: { onclose: () => void } = $props();

	let query = $state('');
	const asked = $derived(query.trim());

	// Everyone's recent threads, loaded as the palette opens.
	let others = $state<Thread[]>([]);
	api.listThreads({ recent: true }).then((r) => (others = r.threads), () => {});

	// From 3 characters on, the best few messages matching the query follow the threads.
	let hits = $state<SearchResult[]>([]);
	let searchFailed = $state(false);
	$effect(() => {
		const q = asked;
		if (q.length < 3) return void (hits = []);
		let stale = false;
		const timer = setTimeout(async () => {
			const found = await api.search({ query: q, limit: 5 }).catch(() => undefined);
			if (!stale) [hits, searchFailed] = [found?.results ?? hits, !found];
		}, 150);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	// Recently opened first, then recently active.
	const all = $derived.by(() => {
		const byId = new Map([...others, ...threads.list, ...threads.mentioned].map((t) => [t.id, t]));
		const r = recent();
		const rank = (t: Thread) => (r.includes(t.id) ? r.indexOf(t.id) : r.length);
		const age = (t: Thread) => -(t.updatedAt ? timestampMs(t.updatedAt) : 0);
		return [...byId.values()].sort((a, b) => rank(a) - rank(b) || age(a) - age(b));
	});

	const general: Command[] = [
		{ label: 'New thread', icon: SquarePenIcon, keys: 'C', run: newThread },
		{ label: 'Go to Decisions', icon: InboxIcon, keys: 'G D', run: () => goto('/decisions') },
		{ label: 'Go to Team', icon: UsersIcon, keys: 'G T', run: () => goto('/team') },
		{ label: 'Search messages', icon: SearchIcon, run: () => goto('/search') },
		{ label: 'Go to Settings', icon: SettingsIcon, keys: 'G S', run: () => goto('/settings') },
		{ label: 'Keyboard shortcuts', icon: KeyboardIcon, keys: '?', run: () => (ui.help = true) }
	];

	type Row = Line & { command?: Command; user?: User; thread?: Thread; hit?: SearchResult };
	const commands = (list: Command[]): Row[] => list.map((command) => ({ key: command.label, text: command.label, run: command.run, command }));

	// While searching, actions come first so they aren't buried under threads.
	const groups = $derived.by(() => {
		const actions = [
			{ heading: 'This thread', lines: commands(ui.commands) },
			{ heading: 'General', lines: commands(general) }
		];
		const found = (asked ? all : all.slice(0, 8)).map((t): Row => {
			return { key: t.id, text: `${t.title} ${projectName(t.repoUrl)} ${userName(t.ownerId)} ${t.id} ${t.parentTitle}`, run: () => goto(`/t/${t.id}`), thread: t };
		});
		if (!asked) return [{ heading: 'Recent', lines: found }, ...actions];
		// Teammates' pages only while searching ("go to bob"), so the list stays short.
		const people = threads.users.map((u): Row => {
			return { key: u.id, text: `Go to ${u.name} ${u.email}${u.id === threads.me?.id ? ' your profile' : ''}`, run: () => goto(`/u/${u.id}`), user: u };
		});
		const messages = hits.map((hit): Row => ({ key: `${hit.threadId}#${hit.seq}`, run: () => goto(`/t/${hit.threadId}#${hit.seq}`), hit }));
		return [
			...actions,
			{ heading: 'People', lines: people },
			{ heading: 'Threads', lines: found },
			...(asked.length < 3
				? []
				: [{ heading: 'Messages', lines: [...messages, { key: 'search', run: () => goto(`/search?q=${encodeURIComponent(asked)}`) }], error: searchFailed ? "Couldn't search messages." : undefined }])
		];
	});
</script>

<Picker title="Command palette" placeholder="Search threads, teammates and actions" bind:query {groups} empty="Nothing found." {onclose}>
	{#snippet line({ command: c, user, thread: t, hit }: Row)}
		{#if c}
			<c.icon />{c.label}
			{#if c.keys}<span class="ml-auto text-xs tracking-widest text-muted-foreground">{c.keys}</span>{/if}
		{:else if user}
			<UserAvatar name={user.name} class="size-4" />Go to {user.id === threads.me?.id ? 'your profile' : user.name}
		{:else if t}
			<StatusDot status={t.status} waiting={waiting(t)} />
			<span class="truncate">{titleOf(t)}</span>
			{#if t.parentId}<span class="min-w-0 shrink truncate text-xs text-muted-foreground">↖ {t.parentTitle}</span>{/if}
			<span class="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
				{projectName(t.repoUrl)}
				{#if t.ownerId !== threads.me?.id}<UserAvatar name={userName(t.ownerId)} class="size-4" />{/if}
			</span>
		{:else if hit}
			<SearchHit {hit} compact />
		{:else}
			<SearchIcon /><span class="truncate">See all results for “{asked}”</span>
		{/if}
	{/snippet}
</Picker>
