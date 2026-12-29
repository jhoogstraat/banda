<script lang="ts">
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { Code, ConnectError } from '@connectrpc/connect';
	import ArchiveIcon from '@lucide/svelte/icons/archive';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw';
	import Scroller from '#lib/chat/scroller.svelte';
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import Markdown from '#lib/chat/markdown.svelte';
	import ChatItem from '#lib/components/chat-item.svelte';
	import { recreate, retry, threadActions, type Asked } from '#lib/actions.js';
	import Composer from '#lib/components/composer.svelte';
	import ForkDialog from '#lib/components/fork-dialog.svelte';
	import HandoffDialog from '#lib/components/handoff-dialog.svelte';
	import RenameDialog from '#lib/components/rename-dialog.svelte';
	import RepoDialog from '#lib/components/repo-dialog.svelte';
	import LoadState from '#lib/components/load-state.svelte';
	import LoginDialog from '#lib/components/login-dialog.svelte';
	import Overlaps from '#lib/components/overlaps.svelte';
	import PullRequestDialog from '#lib/components/pull-request-dialog.svelte';
	import PageHeader from '#lib/components/page-header.svelte';
	import SpawnDialog from '#lib/components/spawn-dialog.svelte';
	import SubThreads from '#lib/components/sub-threads.svelte';
	import ThreadError from '#lib/components/thread-error.svelte';
	import ThreadHeader from '#lib/components/thread-header.svelte';
	import ThreadPane from '#lib/components/thread-pane.svelte';
	import Button from '#lib/ui/button.svelte';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { api } from '#lib/api.js';
	import { message, reviewText } from '#lib/compose.js';
	import type { Comment } from '#lib/diff.js';
	import { apply, itemAt, newChat, prepend, typingNow, type Chat, type Item } from '#lib/events.js';
	import { SetupState, Status, type Attachment, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';
	import { ui, visited } from '#lib/shortcuts.svelte.js';
	import { threads, userName } from '#lib/threads.svelte.js';

	// The layout re-creates this page for every thread, so the id never changes.
	const id = page.params.id!;
	visited(id);

	let thread = $state<Thread>();
	const chat = $state<Chat>(newChat());
	// Opening replays only the last TAIL events; older ones load a page at a time when scrolling up.
	const TAIL = 500;
	const PAGE = 500;
	let oldest = $state(0n); // the oldest loaded event's seq; history starts at 1
	let loadingOlder = $state(false);
	let scroller = $state<HTMLElement | null>(null);
	// The right pane opens when asked for, or for the first port that starts listening while the page is open.
	let paneOpen = $state(false);
	let tab = $state('diff');
	let previewPort = $state<number>();
	let autoOpened = false;
	// Events after the replay: the first presence event follows it (the server sends it on joining).
	let live = $state(false);
	const mobile = new IsMobile();
	let asked = $state<Asked>(); // the dialog that is open
	// Bumped when the diff changed, for the Diff and Files tabs. Not by the replay: they load what is current.
	let diffVersion = $state(0);
	// Bumped when the thread hears its pull request changed, so the Pull request tab reloads it.
	let prVersion = $state(0);
	// Bumped by lineage events, so the sub-thread strip refetches.
	let lineage = $state(0);
	let error = $state('');
	// The reason of the latest status change, e.g. why the environment failed.
	let reason = $state('');
	let offline = $state(false);
	// GetThread said there is no such thread (or none the viewer may open).
	let missing = $state(false);
	// Why the thread couldn't be loaded yet; retried every 2 s, or now from the page.
	let loadError = $state('');
	const failed = $derived(!thread && !!loadError);
	let closed = false;
	const owner = $derived(!!threads.me && threads.me.id === thread?.ownerId);
	// The repository's checkout failed (a wrong URL or base branch): the owner may still change or remove it.
	const repoFixable = $derived.by(() => {
		if (!owner || thread?.status !== Status.ERRORED || !thread.repoUrl || !reason.startsWith('Setup failed')) return false;
		const setup = chat.items.findLast((i) => i.kind === 'setup');
		return setup?.kind === 'setup' && setup.steps.some((s) => s.id === 'checkout' && s.state === SetupState.FAILED);
	});
	// Ticks so typing expires; `others` drops the viewer from presence and typing.
	let now = $state(Date.now());
	const others = (ids: string[]) => ids.filter((u) => u !== threads.me?.id);
	const here = $derived(others(chat.present));
	const typing = $derived(others(typingNow(chat, now)).map(userName));
	// The composer reports typing at most every 2.5 s; posting resets it.
	let typedAt = 0;
	function typed() {
		if (Date.now() - typedAt < 2500) return;
		typedAt = Date.now();
		api.sendTyping({ threadId: id }).catch(() => {});
	}

	// The review being written in the Diff tab, kept in this browser until it is sent.
	const reviewKey = `banda-review-${id}`;
	let pending = $state<Comment[]>(JSON.parse(localStorage.getItem(reviewKey) ?? '[]'));
	$effect(() => localStorage.setItem(reviewKey, JSON.stringify(pending)));
	// Ask the agent to address the review: on by default for the owner. A teammate's is a turn request, or on a subscription a proposal.
	let toAgent = $state(false);
	$effect(() => {
		toAgent = owner;
	});
	let focus = $state<Comment>();
	const waiting = $derived(chat.items.filter((i) => i.kind === 'request' && !i.resolved));
	const posted = $derived(chat.items.flatMap((i) => (i.kind === 'message' || i.kind === 'request' ? i.review.map((c) => ({ ...c, by: i.actor })) : [])));
	function reveal(c: Comment) {
		show('diff');
		focus = c;
	}

	// A failed load tries again: a quiet thread sends no event that would refresh it. Before the thread
	// first loads, the page shows the failure instead of an empty thread; after, the composer's error line.
	async function load() {
		clearTimeout(timer);
		try {
			thread = await api.getThread({ threadId: id });
			if (error === loadError) error = '';
			loadError = '';
		} catch (e) {
			const code = ConnectError.from(e).code;
			if (code === Code.NotFound || code === Code.PermissionDenied) return void (missing = true);
			loadError = (e as Error).message;
			if (thread) error = loadError;
			if (!closed) timer = setTimeout(load, 2000);
		}
	}

	// Coalesces the burst of status events that a replay produces into one GetThread.
	let timer: ReturnType<typeof setTimeout>;
	const refresh = () => {
		clearTimeout(timer);
		timer = setTimeout(load, 200);
	};

	// Marks the thread read while it is on screen, after a burst of events or when the tab comes back.
	let readTimer: ReturnType<typeof setTimeout>;
	const markRead = () => {
		clearTimeout(readTimer);
		readTimer = setTimeout(() => {
			if (document.hidden) return;
			api.setView({ threadId: id, read: true }).catch(() => {});
			localStorage.setItem(seenKey, String(chat.seq));
		}, 500);
	};

	// Where the reader left off, in this browser: opening the thread again marks and shows the first item since, if it's loaded.
	const seenKey = `banda-seen-${id}`;
	const seen = Number(localStorage.getItem(seenKey));
	let newFrom = $state<number>();
	let marked = false;
	$effect(() => {
		if (!live || marked) return;
		marked = true;
		if (!seen || seen < oldest || page.url.hash) return;
		newFrom = chat.items.find((i) => i.key > seen)?.key;
		if (newFrom) setTimeout(() => document.querySelector(`[data-key="${newFrom}"]`)?.scrollIntoView({ block: 'start' }));
	});

	// /t/<id>#<seq> (from search) scrolls to that event's item and flashes it once it is loaded:
	// older history loads down to it, newer events arrive with the stream.
	let target = $state<bigint>();
	let flash = $state<number>();
	$effect(() => {
		const hash = page.url.hash;
		if (/^#\d+$/.test(hash)) target = BigInt(hash.slice(1));
	});
	// /t/<id>?file=<path> (from an overlap) opens the diff at that file once the thread is loaded.
	let shownFile = '';
	$effect(() => {
		const path = page.url.searchParams.get('file') ?? '';
		if (!path || !thread || path === shownFile) return;
		shownFile = path;
		show('diff');
		focus = { path, body: '', startLine: 0, endLine: 0, old: false, code: '' }; // no line: the file itself
	});
	$effect(() => {
		if (target === undefined || !oldest) return;
		if (target < oldest) {
			loadOlder(Math.min(1000, Number(oldest - target) + 20)); // runs again once `oldest` moved
			return;
		}
		const i = itemAt(chat, target);
		if (i < 0) return;
		const key = chat.items[i].key;
		target = undefined;
		flash = key;
		setTimeout(() => document.querySelector(`[data-key="${key}"]`)?.scrollIntoView({ block: 'center' }));
		setTimeout(() => flash === key && (flash = undefined), 2500);
	});

	async function watch(signal: AbortSignal) {
		let seq = 0n;
		while (!signal.aborted && !missing) {
			chat.streaming = ''; // deltas are not replayed, drop a half-finished bubble
			try {
				for await (const { event } of api.watchThread({ threadId: id, afterSeq: seq, tail: TAIL }, { signal })) {
					if (!event) continue;
					offline = false;
					if (event.context) {
						apply(chat, event);
						continue;
					}
					if (event.seq) {
						if (!oldest) oldest = event.seq;
						seq = event.seq;
						markRead();
					}
					apply(chat, event);
					if (event.kind.case === 'presenceChanged') live = true;
					// On phones the pane covers the chat: only the link in the chat opens it there.
					if (event.kind.case === 'portOpened' && live && !autoOpened && !paneOpen && !mobile.current) {
						autoOpened = true;
						show('browser', event.kind.value.port);
					}
					if (event.kind.case === 'diffChanged' && live) diffVersion++;
					if (event.kind.case === 'lineageUpdate') lineage++;
					if (event.kind.case === 'pullRequestChanged') {
						prVersion++;
						refresh();
					}
					if (event.kind.case === 'statusChanged') reason = event.kind.value.reason;
					if (['diffChanged', 'statusChanged', 'modeChanged', 'turnRequest', 'turnRequestResolved', 'notice', 'agentSettings', 'permissionModeChanged', 'permissionRequested', 'permissionResolved', 'forkNote', 'permissionRevoked', 'autoPush', 'overlap', 'handoffOffered', 'handoffResolved', 'repoAdded', 'threadRenamed'].includes(event.kind.case!)) refresh();
				}
			} catch {
				if (signal.aborted) return;
			}
			offline = !missing;
			await new Promise((r) => setTimeout(r, 1000));
		}
	}

	async function loadOlder(limit = PAGE) {
		if (loadingOlder || oldest <= 1n || !scroller) return;
		loadingOlder = true;
		try {
			const { events } = await api.history({ threadId: id, beforeSeq: oldest, limit });
			const el = scroller;
			const height = el.scrollHeight;
			const top = el.scrollTop;
			prepend(chat, events);
			oldest = events[0]?.seq ?? 1n;
			await tick();
			// Keep what the reader sees in place, unless the browser's scroll anchoring already did.
			if (el.scrollTop === top) el.scrollTop = top + el.scrollHeight - height;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loadingOlder = false;
		}
	}

	// Scrolling up near the top loads older history. Only upward scrolls count: the scroll to the
	// bottom on open starts at the top too.
	let lastTop = 0;
	const onScroll = () => {
		const top = scroller?.scrollTop ?? 0;
		if (top < lastTop && top < 1500) loadOlder();
		lastTop = top;
	};

	$effect(() => {
		const ctrl = new AbortController();
		load();
		watch(ctrl.signal);
		const tick = setInterval(() => (now = Date.now()), 1000);
		return () => {
			closed = true;
			ctrl.abort();
			clearTimeout(timer);
			clearTimeout(readTimer);
			clearInterval(tick);
		};
	});

	async function act(call: Promise<unknown>) {
		try {
			await call;
			error = '';
			refresh();
			return true;
		} catch (e) {
			error = (e as Error).message;
			refresh(); // drops what the page showed ahead of the call (the model chip)
			return false;
		}
	}

	function setAgent(change: { model?: string; effort?: string; profile?: string }) {
		Object.assign(thread!, change); // the chip shows the choice right away
		act(api.updateThread({ threadId: id, ...change }));
	}
	// Shared by the buttons and the command palette.
	// The agent's latest reply: a pull request's description to start from.
	const lastReply = $derived.by(() => {
		const i = chat.items.findLast((i) => i.kind === 'text');
		return i?.kind === 'text' ? i.text : '';
	});
	const show = (t: string, port?: number) => {
		tab = t;
		if (port) previewPort = port;
		paneOpen = true;
	};

	// The tab's title, so several open threads can be told apart. As with the commands below, the next thread may already have set its own.
	$effect(() => {
		ui.title = thread?.title ?? '';
		return () => {
			if (!page.params.id || page.params.id === id) ui.title = '';
		};
	});

	const togglePane = () => (paneOpen = !paneOpen);
	const ask = (dialog: Asked) => (asked = dialog);
	const close = () => (asked = undefined);
	const actions = $derived(thread ? threadActions(thread, owner, repoFixable, { act, ask, show, togglePane }) : []);
	$effect(() => {
		ui.commands = actions;
		// When the next thread page has already registered its own, leave them.
		return () => {
			if (!page.params.id || page.params.id === id) ui.commands = [];
		};
	});

	const post = (text: string, review: Comment[]) => message(text, review, threads.users, threads.me?.id);

	let composer = $state<Composer>();
	// Use as draft: the proposal's text and files go into the composer, its comments join the pending review there, as copies to edit.
	function draft({ text, review, attachments }: Extract<Item, { kind: 'message' }>) {
		const comments = review.map(({ path, startLine, endLine, old, code, body }) => ({ path, startLine, endLine, old, code, body }));
		pending = [...pending, ...comments.filter((c) => !pending.some((p) => JSON.stringify(p) === JSON.stringify(c)))];
		composer?.useAsDraft(text, attachments);
	}

	async function send(text: string, attachments: Attachment[]) {
		const review = $state.snapshot(pending);
		await api.sendMessage({ threadId: id, message: { ...post(review.length ? reviewText(text, toAgent) : text, review), attachments } });
		refresh();
		typedAt = 0;
		if (review.length) {
			pending = [];
			localStorage.removeItem(reviewKey); // by now another thread may be open, and this page's effect gone
		}
	}

	async function sendReview(summary: string) {
		const ok = await act(api.sendMessage({ threadId: id, message: post(reviewText(summary, toAgent), pending) }));
		if (ok) pending = [];
		return ok;
	}
</script>

<svelte:document onvisibilitychange={markRead} />

<div class="@container flex min-w-0 flex-1 flex-col">
	{#if missing}
		<PageHeader />
		<LoadState title="Thread not found" description="It doesn't exist, it was deleted, or the link is wrong." />
	{:else if failed}
		<PageHeader />
		<LoadState title="Couldn't load this thread" description={loadError} retry={load} />
	{:else}
		<ThreadHeader {thread} {owner} offline={offline && !missing} {here} {actions} {act} {ask} {show} {togglePane} {paneOpen} />
		<SubThreads threadId={id} version={lineage} />
		<Overlaps overlaps={thread?.overlaps ?? []} />

		<Scroller bind:ref={scroller} onscroll={onScroll}>
			{#if oldest > 1n}
				<Button variant="ghost" size="sm" class="self-center text-muted-foreground" disabled={loadingOlder} onclick={() => loadOlder()}>
					{#if loadingOlder}<LoaderIcon class="size-4 shrink-0 animate-spin" /> Loading earlier messages…{:else}Load earlier messages{/if}
				</Button>
			{/if}
			{#if !live && !chat.items.length}
				<div class="space-y-6" aria-hidden="true" data-testid="chat-skeleton">
					{#each [70, 100, 45] as width (width)}
						<div class="flex gap-3">
							<Skeleton class="size-7 shrink-0 rounded-full" />
							<div class="min-w-0 flex-1 space-y-2">
								<Skeleton class="h-4 w-24" />
								<Skeleton class="h-4" style="width: {width}%" />
							</div>
						</div>
					{/each}
				</div>
			{/if}
			{#each chat.items as item (item.key)}
				{#if item.key === newFrom}
					<div role="separator" class="flex items-center gap-3 text-xs font-medium text-info-foreground">
						<div class="h-px flex-1 bg-info/40"></div>
						New since you last looked
						<div class="h-px flex-1 bg-info/40"></div>
					</div>
				{/if}
				<!-- Off-screen items skip layout and paint; long threads stay smooth. -->
				<div
					data-key={item.key}
					class="rounded-lg transition-shadow duration-500 [contain-intrinsic-size:auto_80px] [content-visibility:auto] {flash === item.key
						? 'ring-2 ring-primary/60 ring-offset-4 ring-offset-background'
						: ''}"
				>
					<ChatItem {item} threadId={id} {thread} {owner} {act} {waiting} onreveal={reveal} onlogin={() => ask('login')} onshow={show} ondraft={draft} />
				</div>
			{/each}

			{#if chat.streaming}<Markdown text={chat.streaming} live class="font-prose text-sm" />{/if}
			{#if thread?.status === Status.STARTING}
				<!-- What Kubernetes says the start waits on (ephemeral, see EnvWaiting); a start that can't succeed turns errored. -->
				<div class="flex items-start gap-2 text-sm text-muted-foreground" aria-live="polite">
					<LoaderIcon class="size-4 shrink-0 animate-spin mt-0.5" />
					<span class="min-w-0">Starting environment…{#if chat.waiting}<span class="block text-xs break-words">{chat.waiting}</span>{/if}</span>
				</div>
			{:else if thread?.status === Status.SUSPENDED && thread.environmentDeleted}
				<div class="flex items-center gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
					<ArchiveIcon class="size-4 shrink-0 text-muted-foreground" />
					<span class="flex-1">Environment deleted. Branch <code>{thread.branch}</code> is on origin.</span>
					{#if owner}
						<Button size="sm" onclick={() => act(recreate(thread!))}><RotateCcwIcon /> Recreate environment</Button>
					{/if}
				</div>
			{:else if thread?.status === Status.SUSPENDED}
				<div class="flex items-center gap-2 text-sm text-muted-foreground"><PauseIcon class="size-4" /> Environment paused. Sending a message resumes it.</div>
			{:else if thread?.status === Status.ERRORED}
				<ThreadError {thread} {owner} {reason} {chat} retry={() => act(retry(thread!))} onterminal={() => show('terminal')} onrepo={repoFixable ? () => ask('repo') : undefined} />
			{:else if live && !chat.items.length}
				<h3 class="p-8 text-center text-sm font-medium">No messages yet</h3>
			{/if}
		</Scroller>

		<Composer bind:this={composer} {id} {thread} {owner} {chat} {typing} bind:error {act} {send} {typed} {setAgent} bind:pending bind:ask={toAgent} />
	{/if}
</div>

{#if !missing && !failed}
	<ThreadPane threadId={id} {thread} {owner} bind:open={paneOpen} bind:tab bind:pending bind:focus bind:ask={toAgent} bind:port={previewPort} {posted} {diffVersion} {prVersion} onsend={sendReview} />
{/if}

{#if asked === 'login'}
	<LoginDialog onclose={close} />
{:else if thread && asked === 'fork'}
	<ForkDialog {thread} onclose={close} />
{:else if thread && asked === 'spawn'}
	<SpawnDialog {thread} onclose={close} />
{:else if thread && asked === 'handoff'}
	<HandoffDialog {thread} onclose={close} />
{:else if thread && asked === 'repo'}
	<RepoDialog {thread} onclose={close} />
{:else if thread && asked === 'rename'}
	<RenameDialog {thread} onclose={close} />
{/if}
{#if thread}<PullRequestDialog bind:open={() => asked === 'pull', (open) => !open && close()} {thread} summary={lastReply} ondone={refresh} />{/if}
