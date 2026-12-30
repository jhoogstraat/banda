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
	import ThreadError from '#lib/components/thread-error.svelte';
	import ThreadHeader from '#lib/components/thread-header.svelte';
	import ThreadPane from '#lib/components/thread-pane.svelte';
	import ThreadStrip from '#lib/components/thread-strip.svelte';
	import Button from '#lib/ui/button.svelte';
	import { api, why } from '#lib/api.js';
	import { repoFixable } from '#lib/chat-text.js';
	import { adopt, copies, message, reviewText } from '#lib/compose.js';
	import type { Comment } from '#lib/diff.js';
	import { apply, filesChanged, itemAt, newChat, older, typingNow, type ItemOf } from '#lib/events.js';
	import { Status, type Attachment, type Event, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { phone } from '#lib/phone.js';
	import { undo } from '#lib/projects.js';
	import { ui, visited } from '#lib/shortcuts.svelte.js';
	import { keepOpen } from '#lib/stream.js';
	import { threads, userName } from '#lib/threads.svelte.js';

	// The layout re-creates this page for every thread, so the id never changes.
	const id = page.params.id!;
	visited(id);

	let thread = $state<Thread>();
	// Events fold into `latest`; the page shows it as `chat` a moment later, so a burst (a replay, streamed words) is one render.
	const latest = newChat();
	let chat = $state.raw({ ...latest });
	const items = $derived(chat.items); // what comes from these, the diff's comments too, is left alone while only streamed words arrive
	let showing: ReturnType<typeof setTimeout> | undefined;
	function showChat() {
		clearTimeout(showing);
		showing = undefined;
		chat = { ...latest };
	}
	// Opening replays only the last TAIL events; older ones load a page at a time when scrolling up.
	const TAIL = 500;
	const PAGE = 500;
	let loadingOlder = $state(false);
	let scroller = $state<HTMLElement | null>(null);
	let list = $state<Scroller>();
	// The right pane opens when asked for, or for the first port that starts listening while the page is open.
	let paneOpen = $state(false);
	let tab = $state('diff');
	let previewPort = $state<number>();
	let autoOpened = false;
	const live = $derived(!!chat.live); // the replay is over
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
	// Why the thread couldn't be loaded yet; the stream tries again by itself, or at once with `restart`.
	let loadError = $state('');
	let restart = () => {};
	const failed = $derived(!thread && !!loadError);
	const ctrl = new AbortController(); // ends with the page
	const owner = $derived(!!threads.me && threads.me.id === thread?.ownerId);
	const fixable = $derived(repoFixable(thread, threads.me?.id, items, reason));
	// Ticks so typing expires; `others` drops the viewer from presence and typing.
	let now = $state(Date.now());
	const others = (ids: string[]) => ids.filter((u) => u !== threads.me?.id);
	const here = $derived(others(chat.live?.presentUserIds ?? []));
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
	const waiting = $derived(items.filter((i) => i.kind === 'request' && !i.resolved));
	const posted = $derived(items.flatMap((i) => (i.kind === 'message' || i.kind === 'request' ? i.review.map((c) => ({ ...c, by: i.actor })) : [])));
	function reveal(c: Comment) {
		show('diff');
		focus = c;
	}

	// Marks the thread read while it is on screen, after a burst of events or when the tab comes back.
	let readTimer: ReturnType<typeof setTimeout>;
	const markRead = () => {
		clearTimeout(readTimer);
		readTimer = setTimeout(() => {
			if (document.hidden) return;
			api.setView({ threadId: id, read: true }).catch(() => {});
			localStorage.setItem(seenKey, String(latest.seq));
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
		if (!seen || seen < chat.oldest || page.url.hash) return;
		newFrom = chat.items.find((i) => i.key > seen)?.key;
		if (newFrom) list?.show(newFrom, 'start');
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
		if (target === undefined || !chat.oldest) return;
		if (target < chat.oldest) {
			loadOlder(Math.min(1000, Number(chat.oldest - target) + 20)); // runs again once it is loaded
			return;
		}
		const i = itemAt(chat, target);
		if (i < 0) return;
		const key = chat.items[i].key;
		target = undefined;
		flash = key;
		list?.show(key, 'center');
		setTimeout(() => flash === key && (flash = undefined), 2500);
	});

	async function watch(signal: AbortSignal) {
		latest.streaming = ''; // deltas are not replayed, drop a half-finished bubble
		try {
			for await (const { event, thread: changed } of api.watchThread({ threadId: id, afterSeq: latest.seq, tail: TAIL }, { signal })) {
				offline = false;
				if (changed) thread = changed;
				if (event) hear(event);
			}
		} catch (e) {
			const { code, rawMessage } = ConnectError.from(e);
			if (code === Code.NotFound || code === Code.PermissionDenied) {
				missing = true;
				ctrl.abort(); // nothing to watch
			} else loadError = rawMessage;
		}
	}

	function hear(event: Event) {
		const news = !!latest.live;
		apply(latest, event);
		showing ??= setTimeout(showChat, news ? 16 : 50);
		if (event.context) return;
		if (event.seq) markRead();
		const k = event.kind;
		// On phones the pane covers the chat: only the link in the chat opens it there.
		if (k.case === 'portOpened' && news && !autoOpened && !paneOpen && !phone.current) {
			autoOpened = true;
			show('browser', k.value.port);
		}
		if (news && filesChanged(event, thread?.repoUrl)) diffVersion++;
		if (k.case === 'lineageUpdate') lineage++;
		if (k.case === 'pullRequestChanged') prVersion++;
		if (k.case === 'statusChanged') reason = k.value.reason;
	}

	async function loadOlder(limit = PAGE) {
		if (loadingOlder || latest.oldest <= 1n || !scroller) return;
		loadingOlder = true;
		try {
			const { events } = await api.history({ threadId: id, beforeSeq: latest.oldest, limit });
			const el = scroller;
			const height = el.scrollHeight;
			const top = el.scrollTop;
			older(latest, events);
			showChat();
			await tick();
			// Keep what the reader sees in place, unless the browser's scroll anchoring already did.
			if (el.scrollTop === top) el.scrollTop = top + el.scrollHeight - height;
		} catch (e) {
			error = why(e);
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
		keepOpen(ctrl.signal, watch, () => (offline = true), (now) => {
			restart = now;
			return () => {};
		});
		const tick = setInterval(() => (now = Date.now()), 1000);
		return () => {
			ctrl.abort();
			clearTimeout(readTimer);
			clearTimeout(showing);
			clearInterval(tick);
		};
	});

	async function act(call: Promise<unknown>) {
		try {
			await call;
			error = '';
			return true;
		} catch (e) {
			error = why(e);
			return false;
		}
	}

	async function setAgent(change: { model?: string; effort?: string; profile?: string }) {
		const was = $state.snapshot(thread!);
		Object.assign(thread!, change); // the chip shows the choice right away
		if (!(await act(api.updateThread({ threadId: id, ...change })))) Object.assign(thread!, undo(thread!, change, was));
	}
	// Shared by the buttons and the command palette.
	// The agent's latest reply: a pull request's description to start from.
	const lastReply = $derived.by(() => {
		const i = items.findLast((i) => i.kind === 'text');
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
	const actions = $derived(thread ? threadActions(thread, owner, fixable, { act, ask, show, togglePane }) : []);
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
	function draft({ text, review, attachments }: ItemOf<'message'>) {
		const comments = copies(review);
		pending = [...pending, ...comments.filter((c) => !pending.some((p) => JSON.stringify(p) === JSON.stringify(c)))];
		composer?.useAsDraft(text, attachments);
	}
	// Send: the proposal goes to the agent as it is, as the owner's own message. What they are writing stays.
	const sendProposal = (m: ItemOf<'message'>) => act(api.sendMessage({ threadId: id, message: adopt(m, threads.users, threads.me?.id) }));

	async function send(text: string, attachments: Attachment[]) {
		const review = $state.snapshot(pending);
		await api.sendMessage({ threadId: id, message: { ...post(review.length ? reviewText(text, toAgent) : text, review), attachments } });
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
		<LoadState title="Thread not found" description="It doesn’t exist, it was deleted, or the link is wrong." />
	{:else if failed}
		<PageHeader />
		<LoadState title="Couldn’t load this thread" description={loadError} retry={() => restart()} />
	{:else}
		<ThreadHeader {thread} {owner} {offline} {here} {actions} {act} {ask} {show} {togglePane} {paneOpen} />
		{#if thread}<ThreadStrip {thread} version={lineage} />{/if}
		<Overlaps overlaps={thread?.overlaps ?? []} />

		<Scroller bind:this={list} bind:ref={scroller} onscroll={onScroll}>
			{#if chat.oldest > 1n}
				<Button variant="ghost" size="sm" class="self-center text-muted-foreground" disabled={loadingOlder} onclick={() => loadOlder()}>
					{#if loadingOlder}<LoaderIcon class="size-4 shrink-0 animate-spin" /> Loading earlier messages…{:else}Load earlier messages{/if}
				</Button>
			{/if}
			{#if !live && !chat.items.length}
				<div class="space-y-6" aria-hidden="true" data-testid="chat-skeleton">
					{#each [70, 100, 45] as width (width)}
						<div class="flex gap-3">
							<div class="animate-pulse rounded-full bg-muted size-7 shrink-0"></div>
							<div class="min-w-0 flex-1 space-y-2">
								<div class="animate-pulse rounded-md bg-muted h-4 w-24"></div>
								<div class="animate-pulse rounded-md bg-muted h-4" style="width: {width}%"></div>
							</div>
						</div>
					{/each}
				</div>
			{/if}
			{#each items as item (item.key)}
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
					class="scroll-mt-12 rounded-lg transition-shadow duration-500 [contain-intrinsic-size:auto_80px] [content-visibility:auto] {flash === item.key
						? 'ring-2 ring-primary/60 ring-offset-4 ring-offset-background'
						: ''}"
				>
					<ChatItem {item} threadId={id} {thread} {owner} {act} {waiting} onreveal={reveal} onlogin={() => ask('login')} onshow={show} ondraft={draft} onsend={sendProposal} />
				</div>
			{/each}

			{#if chat.streaming}<Markdown text={chat.streaming} live class="font-prose text-sm" />{/if}
			{#if thread?.status === Status.STARTING}
				<!-- What Kubernetes says the start waits on (Live.waiting); a start that can't succeed turns errored. -->
				<div class="flex items-start gap-2 text-sm text-muted-foreground" aria-live="polite">
					<LoaderIcon class="size-4 shrink-0 animate-spin mt-0.5" />
					<span class="min-w-0">Starting environment…{#if chat.live?.waiting}<span class="block text-xs break-words">{chat.live.waiting}</span>{/if}</span>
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
				<ThreadError {thread} {owner} {reason} {chat} retry={() => act(retry(thread!))} onterminal={() => show('terminal')} onrepo={fixable ? () => ask('repo') : undefined} />
			{:else if live && !chat.items.length}
				<h3 class="p-8 text-center text-sm font-medium">No messages yet</h3>
			{/if}
		</Scroller>

		<Composer bind:this={composer} {id} {thread} {owner} {chat} {typing} bind:error {act} {send} {typed} {setAgent} bind:pending bind:ask={toAgent} />
	{/if}
</div>

{#if !missing && !failed}
	<ThreadPane threadId={id} {thread} {owner} live={chat.live} bind:open={paneOpen} bind:tab bind:pending bind:focus bind:ask={toAgent} bind:port={previewPort} {posted} {diffVersion} {prVersion} onsend={sendReview} />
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
{:else if thread && asked === 'pull'}
	<PullRequestDialog {thread} summary={lastReply} onclose={close} />
{/if}
