// The thread page in a browser: the chat, its cards, the right pane and the header's actions, as each user sees them.
import { AutoPushState } from '../src/lib/gen/banda/v1/banda_pb.js';
import { composer, e2eCmd, expect, freePort, iphone, menu, Mode, PermissionMode, post, repo, settled, sql, Status, test } from './fixtures.ts';

test('a turn streams in: the working agent, its running tool call, then the folded tool rows with their output and the turn’s cost', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.create({ prompt: 'e2e-hold:stream' });
	const page = await t.open();
	await expect(page.getByText('Holding stream')).toBeVisible({ timeout: 90_000 });
	await expect(page.getByText('Agent is working…')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
	await expect(page.getByRole('button', { name: /wait for stream/ })).toBeVisible();

	await t.release('stream');
	await expect(page.getByText('Created hello1.txt with claude-opus-5-6 · high')).toBeVisible();
	await expect(page.getByText(/Turn finished in \d+\.\ds · \$0\.01/)).toBeVisible();
	await expect(page.getByText('Agent is working…')).toBeHidden();
	const tools = page.getByRole('button', { name: /^Used 9 tools/ });
	await tools.click();
	await page.getByRole('button', { name: /cat hello1\.txt/ }).click();
	await expect(page.getByText(/\$ cat hello1\.txt\s+hello 1/)).toBeVisible();
});

test('permission and plan cards: the owner allows a call asked before it streamed (B15), one longer than the chat’s cut, and a plan; the teammate waits', { tag: '@key' }, async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.ready();
	await t.update({ permissionMode: PermissionMode.ASK });
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];

	await test.step('a call asked for before it streamed: one card with its command; allowed, the call gets its output', async () => {
		await t.send('e2e-ask-first');
		const card = page.getByRole('group', { name: 'Permission for Bash' });
		await expect(card.getByText('$ echo e2e-permitted >> permitted.txt')).toBeVisible();
		await expect(page.getByText('Agent is waiting for an answer')).toBeVisible();
		await expect(bobPage.getByText(`Waiting for ${alice.id} to answer`)).toBeVisible();
		await expect(bobPage.getByRole('button', { name: 'Allow once' })).toHaveCount(0);
		await card.getByRole('button', { name: 'Allow once' }).click();
		await expect(card.getByText(`Allowed once by ${alice.id}`)).toBeVisible();
		await expect(bobPage.getByText(`Allowed once by ${alice.id}`)).toBeVisible();
		await expect(page.getByText('Ran it')).toBeVisible();
		await page.getByRole('button', { name: /echo e2e-permitted/ }).click();
		await expect(page.getByText(/\$ echo e2e-permitted >> permitted\.txt\s+ran/)).toBeVisible();
	});

	await test.step('a command longer than the chat’s cut shows to its end before it is allowed, and Edit keeps all of it', async () => {
		const command = `true ${'x'.repeat(5000)}; echo the-end >> permitted.txt`;
		await t.send(`e2e-ask ${e2eCmd(command)}`);
		const card = page.getByRole('group', { name: 'Permission for Bash' }).last();
		await expect(card.getByText('echo the-end >> permitted.txt')).toBeVisible();
		await card.getByRole('button', { name: 'Edit' }).click();
		await expect(card.getByRole('textbox', { name: 'Command' })).toHaveValue(command);
		await card.getByRole('button', { name: 'Allow with changes' }).click();
		await t.waitForStatus(Status.AWAITING_INPUT);
		await card.getByRole('button', { name: /^Allowed once/ }).click(); // answered, it is a line that opens
		await expect(card.getByText('echo the-end >> permitted.txt')).toBeVisible();
	});

	await test.step('a plan: only the owner approves it, choosing how the agent works from then on', async () => {
		await t.update({ permissionMode: PermissionMode.PLAN });
		await t.send('e2e-plan');
		await expect(page.getByText('The agent has a plan and asks to start working')).toBeVisible();
		await expect(page.getByText('Write plan.txt')).toBeVisible();
		await expect(bobPage.getByText(`Waiting for ${alice.id} to answer`)).toBeVisible();
		await page.getByRole('button', { name: 'Approve, accept edits' }).click();
		await expect(page.getByText('Plan approved', { exact: true })).toBeVisible();
		await expect(bobPage.getByText(`Plan approved by ${alice.id}, now: accept edits`)).toBeVisible();
		await expect(page.getByRole('button', { name: 'Permissions: Accept edits' })).toBeVisible();
	});
});

test('question, edit and rule cards: bob votes and alice answers; alice edits a command, always allows a narrower rule and takes it back', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.ready();
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];

	await test.step('a question: bob votes, alice sees the vote, picks and types her own, and the agent gets her answers', async () => {
		await t.send('e2e-question');
		const bobCard = bobPage.getByRole('group', { name: 'Question' });
		await bobCard.getByRole('radio', { name: /Postgres/ }).check();
		await bobCard.getByRole('checkbox', { name: /Cache/ }).check();
		await bobCard.getByRole('button', { name: 'Vote' }).click();
		await expect(bobCard.getByText('Your vote is in.')).toBeVisible();
		await expect(bobCard.getByRole('button', { name: 'Send answers' })).toHaveCount(0);
		const card = page.getByRole('group', { name: 'Question' });
		await expect(card.getByRole('radio', { name: new RegExp(`Postgres.*${bob.id}`) })).toBeVisible();
		await expect(card.getByRole('button', { name: 'Send answers' })).toBeDisabled();
		await card.getByRole('radio', { name: /SQLite/ }).check();
		await card.getByRole('checkbox', { name: /Search/ }).check();
		await card.getByRole('textbox', { name: 'Other answer: Extras' }).fill('Queues');
		await card.getByRole('button', { name: 'Send answers' }).click();
		await expect(page.getByText('Answers: {"Which database?":"SQLite","Which extras?":"Search, Queues"}')).toBeVisible();
		await bobCard.getByRole('button', { name: `Answered by ${alice.id}` }).click();
		await expect(bobCard.getByText('Search, Queues')).toBeVisible();
	});

	await t.update({ permissionMode: PermissionMode.ASK });
	await test.step('alice edits a command before allowing it; bob sees what ran', async () => {
		await t.send('e2e-ask edit');
		const card = page.getByRole('group', { name: 'Permission for Bash' });
		await expect(bobPage.getByRole('button', { name: 'Edit' })).toHaveCount(0);
		await card.getByRole('button', { name: 'Edit' }).click();
		await card.getByRole('textbox', { name: 'Command' }).fill('echo e2e-edited >> permitted.txt');
		await card.getByRole('button', { name: 'Allow with changes' }).click();
		await bobPage.getByRole('button', { name: `Allowed once by ${alice.id}, with changes` }).click();
		await expect(bobPage.getByText('$ echo e2e-edited >> permitted.txt')).toBeVisible();
	});

	await test.step('alice always allows "touch …", listed under Allowed, and takes it back', async () => {
		await t.send(`e2e-ask ${e2eCmd('touch a.txt')}`);
		await page.getByRole('group', { name: 'Permission for Bash' }).last().getByRole('button', { name: 'Always allow touch …' }).click();
		await expect(page.getByText(`touch … allowed in this thread by ${alice.id}`)).toBeVisible();
		await bobPage.getByRole('button', { name: 'Allowed: 1' }).click();
		await expect(bobPage.getByRole('menuitem', { name: 'Stop allowing touch …' })).toBeDisabled();
		await bobPage.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Allowed: 1' }).click();
		await page.getByRole('menuitem', { name: 'Stop allowing touch …' }).click();
		await expect(bobPage.getByText(`${alice.id} no longer always allows touch …`)).toBeVisible();
		await expect(page.getByRole('button', { name: 'Allowed: 1' })).toHaveCount(0);
	});
});

test('what Claude Code does by itself, in the chat: a retry, compacting, slash commands, the task list and plan mode', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.ready();
	const page = await t.open();

	await test.step('retrying an overloaded API is one calm line above the composer until output resumes, never stored', async () => {
		await t.holdPush();
		await t.say('commit it');
		await post(page, 'e2e-retry:overload');
		const retrying = page.getByText('Anthropic is overloaded · retrying 3/10');
		await expect(retrying).toBeVisible();
		await t.releasePush(); // the push of the turn before reports now, which is no output
		await expect(page.getByText(/^Pushed .* to origin\.$/)).toBeVisible();
		await expect(retrying).toBeVisible();
		await t.release('overload');
		await expect(page.getByText('Created hello3.txt')).toBeVisible();
		await expect(page.getByText(/retrying/)).toHaveCount(0);
		expect(await t.of('agentRetrying')).toHaveLength(0);
	});

	await test.step('the owner’s composer offers its slash commands after a "/" and sends the choice as text; a teammate’s doesn’t', async () => {
		await composer(page).pressSequentially('/com');
		await expect(page.getByRole('option', { name: /\/compact/ })).toContainText('Free up context by summarizing the conversation so far');
		await expect(page.getByRole('option', { name: /\/init/ })).toHaveCount(0);
		await composer(page).press('Enter');
		await expect(composer(page)).toHaveValue('/compact ');
		const bobPage = await t.as(bob).open();
		await composer(bobPage).pressSequentially('/com');
		await expect(bobPage.getByRole('listbox')).toHaveCount(0);
	});

	await test.step('compacting the agent’s context is one quiet stored line', async () => {
		await composer(page).press('Enter');
		await expect(page.getByText('Context compacted: the agent now works from a summary of the conversation before this point.')).toBeVisible();
		expect((await t.of('notice')).map((n) => n.text)).toContainEqual(expect.stringMatching(/^Context compacted:/));
	});

	await test.step('its task list is the plan pinned above the composer while a task is open', async () => {
		await post(page, 'e2e-tasks');
		await expect(page.getByText('Half done')).toBeVisible();
		// The CLI keeps the done tasks of the three turns before in the list.
		await expect(page.getByRole('button', { name: 'Plan 7/8 done' })).toBeVisible();
		await expect(page.getByRole('listitem').filter({ hasText: 'Writing the fix' })).toBeVisible(); // the task in progress
		await expect(page.getByRole('listitem').filter({ hasText: 'Read the code' })).toBeVisible();
	});

	await test.step('entering plan mode itself shows in the header and the chat', async () => {
		await post(page, 'e2e-enter-plan');
		await expect(page.getByText('The agent switched to Plan')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Permissions: Plan' })).toBeVisible();
	});
});

test('turn requests: bob asks the agent and waits; alice approves one, which runs, declines another with a note, and approves several at once in their order', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const t = await alice.ready();
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];

	await post(bobPage, '@agent e2e: from bob');
	await expect(bobPage.getByText(`Waiting for ${alice.id} to approve`)).toBeVisible();
	await expect(page.getByText('asks the agent')).toBeVisible();
	await expect(page.getByText('Runs on your API key, in this thread’s environment.')).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Reason' })).toBeHidden();
	await expect(page.getByRole('button', { name: /^Approve all/ })).toBeHidden();
	await page.getByRole('button', { name: 'Approve', exact: true }).click();
	await expect(bobPage.getByText(`Approved by ${alice.id}`)).toBeVisible();
	await expect(bobPage.getByText('Created hello2.txt')).toBeVisible({ timeout: 60_000 });

	await post(bobPage, '@agent not this one');
	await page.getByRole('button', { name: /^Add a note/ }).click();
	await page.getByRole('textbox', { name: 'Reason' }).fill('not now');
	await page.getByRole('button', { name: 'Decline', exact: true }).click();
	await expect(bobPage.getByText(`Declined by ${alice.id}: not now`)).toBeVisible();
	expect(await t.of('turnEnded')).toHaveLength(2);

	for (const n of [1, 2, 3]) await post(bobPage, `@agent e2e: request ${n}`);
	await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(3);
	await page.getByRole('button', { name: 'Approve all (3)' }).click();
	await expect(bobPage.getByText(`Approved by ${alice.id}`)).toHaveCount(4);
	await expect(page.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
	const requests = (await t.events()).filter((e) => e.kind.case === 'turnRequest').map((e) => e.seq);
	const resolved = await t.of('turnRequestResolved');
	expect(resolved.map((r) => [r.requestSeq, r.approved])).toEqual(requests.map((s, i) => [s, i !== 1]));
});

test('review: alice comments on a line of the diff and sends the review; the chat shows it and the agent addresses it', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.ready();
	const page = await t.open();
	await page.getByRole('button', { name: 'View diff' }).click(); // the turn that changed it links the diff
	const file = page.locator('[data-file="hello1.txt"]');
	await file.getByRole('button', { name: 'Comment on line 1' }).click();
	await page.getByPlaceholder('Comment on this line').fill('e2e: say hello back');
	await page.getByRole('button', { name: 'Add to review' }).click();
	const pending = page.getByRole('tabpanel', { name: 'Diff' }).getByText('1 pending comment');
	await expect(pending).toBeVisible();
	await page.getByRole('button', { name: 'Discard' }).click(); // asked first: what is typed can't come back
	const ask = page.getByRole('dialog', { name: 'Discard the review?' });
	await ask.getByRole('button', { name: 'Cancel' }).click();
	await expect(pending).toBeVisible();
	await page.getByRole('button', { name: 'Send review' }).click();
	await expect(pending).toBeHidden();
	await expect(page.getByRole('button', { name: 'hello1.txt:1' })).toBeVisible(); // the review card in the chat
	await expect(file.getByText('e2e: say hello back')).toBeVisible(); // and posted at its line
	await expect(page.getByText('Created hello2.txt')).toBeVisible({ timeout: 60_000 });
});

test('the right pane stays closed until asked for, resizes by its divider (remembered) and opens on the first dev server; its tabs read the checkout, run the owner’s commands and frame the server', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.ready();
	const page = await t.open();
	await expect(page.getByText('Created hello1.txt')).toBeVisible();
	const tab = (name: string) => page.getByRole('tab', { name });
	await expect(tab('Diff')).toBeHidden();

	await test.step('the divider resizes the pane, by keyboard and by dragging; the width survives a reload', async () => {
		await page.keyboard.press('p'); // the pane's shortcut
		const divider = page.getByRole('separator', { name: 'Resize the pane' });
		const width = Number(await divider.getAttribute('aria-valuenow'));
		await divider.focus();
		await page.keyboard.press('ArrowLeft');
		await expect(divider).toHaveAttribute('aria-valuenow', String(width + 24));
		const box = (await divider.boundingBox())!;
		await page.mouse.move(box.x + 2, box.y + 200);
		await page.mouse.down();
		await page.mouse.move(box.x - 98, box.y + 200, { steps: 5 });
		await page.mouse.up();
		await expect.poll(async () => Number(await divider.getAttribute('aria-valuenow'))).toBeGreaterThan(width + 100);
		const dragged = await divider.getAttribute('aria-valuenow');
		await page.reload();
		await expect(tab('Diff')).toBeHidden();
		await page.getByRole('button', { name: 'Toggle right pane' }).click();
		await expect(divider).toHaveAttribute('aria-valuenow', dragged!);
		await page.getByRole('button', { name: 'Toggle right pane' }).click();
		await expect(tab('Diff')).toBeHidden();
	});

	await test.step('a dev server starting opens the Preview tab on it; the chat links it and the diff', async () => {
		const port = await freePort();
		await t.send(`start the preview on :${port}`);
		await expect(tab('Preview')).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
		await expect(page.frameLocator(`iframe[title="Preview of port ${port}"]`).getByText('e2e-preview-page')).toBeVisible();
		await expect(page.getByText(`http.server is listening on :${port}`)).toBeVisible();
		await page.getByRole('button', { name: 'View diff' }).click();
		await expect(tab('Diff')).toHaveAttribute('aria-selected', 'true');
		await page.getByRole('button', { name: 'Open preview' }).click();
		await expect(tab('Preview')).toHaveAttribute('aria-selected', 'true');
	});

	await test.step('files', async () => {
		await tab('Files').click();
		const files = page.getByRole('tabpanel', { name: 'Files' });
		await files.getByRole('button', { name: 'hello1.txt', exact: true }).click();
		await expect(files).toContainText('hello 1');
		await files.getByRole('button', { name: 'Back to the files' }).click();
		await expect(files.getByRole('button', { name: 'README', exact: true })).toBeVisible();
	});

	await test.step('the owner’s terminal runs commands; a teammate gets none', async () => {
		await tab('Terminal').click();
		const term = page.locator('.xterm');
		await expect(term).toContainText('$', { timeout: 30_000 }); // the prompt
		await term.click();
		await page.keyboard.type('echo e2e-$((6*7))\n');
		await expect(term).toContainText('e2e-42');
		const bobPage = await t.as(bob).open();
		await bobPage.getByRole('button', { name: 'Toggle right pane' }).click();
		await bobPage.getByRole('tab', { name: 'Terminal' }).click();
		await expect(bobPage.getByText('Only the thread owner can open the terminal.')).toBeVisible();
	});
});

test('the model and effort chips switch without adding a chat info line; a switch that fails to save goes back to the saved model (B19)', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.seed();
	const page = await t.open();
	await page.getByRole('button', { name: 'Model: claude-opus-5-6' }).click();
	await page.getByRole('menuitemradio', { name: 'claude-sonnet-5-6' }).click();
	await expect(page.getByRole('button', { name: 'Model: claude-sonnet-5-6' })).toBeVisible();
	await expect.poll(async () => (await t.get()).model).toBe('claude-sonnet-5-6');
	await page.getByRole('button', { name: 'Effort: high' }).click();
	await page.getByRole('menuitemradio', { name: 'low' }).click();
	await expect(page.getByRole('button', { name: 'Effort: low' })).toBeVisible();
	await expect.poll(async () => (await t.get()).effort).toBe('low');
	await expect(page.getByText(/switched to/i)).toHaveCount(0);

	await page.route('**/banda.v1.ThreadService/UpdateThread', (route) => route.abort());
	await page.getByRole('button', { name: 'Model: claude-sonnet-5-6' }).click();
	await page.getByRole('menuitemradio', { name: 'claude-haiku-5-5' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Model: claude-sonnet-5-6' })).toBeVisible();
	expect((await t.get()).model).toBe('claude-sonnet-5-6');
});

test('another effort or model shows under the first message that runs on it, to teammates too, with only what changed', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.ready();
	const page = await t.open();
	const pick = async (chip: string, option: string) => {
		await page.getByRole('button', { name: chip }).click();
		await page.getByRole('menuitemradio', { name: option, exact: true }).click();
	};
	const notes = (p: typeof page) => p.getByTitle('The agent runs on this from this message on');

	await pick('Effort: high', 'xhigh');
	await expect.poll(async () => (await t.get()).effort).toBe('xhigh');
	await expect(notes(page)).toHaveCount(0);
	await t.say('e2e: harder');
	await expect(notes(page)).toContainText(['high → xhigh']);
	await t.say('e2e: and again');
	await pick('Model: claude-opus-5-6', 'claude-sonnet-5-6');
	await expect.poll(async () => (await t.get()).model).toBe('claude-sonnet-5-6');
	await t.say('e2e: cheaper');
	await expect(notes(page)).toContainText(['high → xhigh', 'opus-5-6 → sonnet-5-6']);
	await expect(notes(await t.as(as('bob')).open())).toContainText(['high → xhigh', 'opus-5-6 → sonnet-5-6']);
});

test('settle and snooze from the header’s menu; the sidebar files the thread under Settled, then Snoozed', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.seed();
	const page = await t.open();
	const title = (await t.get()).title;
	const section = (name: string) => page.getByRole('group', { name, exact: true });

	await menu(page, /^Settle/);
	await section('Settled').locator('summary').click();
	await expect(section('Settled').getByRole('link', { name: title })).toBeVisible();
	await menu(page, /^Unsettle/);
	await expect(section('Settled')).toBeHidden();

	await menu(page, 'Snooze');
	await page.getByRole('menuitem', { name: '1 hour' }).click();
	await page.getByRole('button', { name: 'More actions' }).click();
	await expect(page.getByRole('menuitem', { name: /^Snoozed until / })).toBeVisible();
	await page.keyboard.press('Escape');
	await section('Snoozed').locator('summary').click();
	await expect(section('Snoozed').getByRole('link', { name: title })).toBeVisible();
});

// With a token the owner gets "Create a pull request" (forge.spec.ts); without one, the link to the forge.
test('the pull request button replaces Push once the agent’s work is pushed, without a reload (B17)', async ({ as }) => {
	const alice = as('alice');
	await alice.settings.setSecret({ name: 'GIT_TOKEN', value: 'e2e' }); // https remotes push only with a token
	const t = await alice.create({ repoUrl: 'https://github.com/e2e/plain.git', prompt: 'e2e: commit' });
	await t.holdPush(); // so the push ends after the page's refreshes for the turn
	const page = await t.open();
	await expect(page.getByText('Created hello1.txt')).toBeVisible({ timeout: 90_000 });
	await t.waitForStatus(Status.AWAITING_INPUT);
	await settled(page);
	await expect(page.getByRole('button', { name: 'Push the branch to origin' })).toBeVisible();
	await t.releasePush();
	await expect(page.getByText(/Pushed banda\/\w+ to origin\./)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Create a pull request' })).toBeVisible();
});

test('a thread page whose first loads fail (the thread, who is signed in) shows the thread to its owner once retries succeed (B21)', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.seed();
	const page = await alice.page();
	// Only a retry brings the thread. From the first load, however long
	// the page takes to start (over 3 s on Actions).
	let [down, failed] = [0, 0];
	await page.route(/\/banda\.v1\.(ThreadService\/WatchThread|UserService\/Me)$/, (route) => {
		down ||= Date.now() + 3000;
		return Date.now() < down ? (failed++, route.fulfill({ status: 503, body: 'down' })) : route.fallback();
	});
	await page.goto(`/t/${t.id}`);
	await expect(page.getByText('Created hello1.txt')).toBeVisible();
	await expect(page.getByRole('heading', { name: (await t.get()).title })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Model: claude-opus-5-6' })).toBeVisible();
	expect(failed).toBeGreaterThan(0);
});

test('a thread’s tab is named after it, and a long unbroken line wraps inside its bubble', async ({ as }) => {
	const alice = as('alice');
	const token = '0123456789abcdef'.repeat(30); // a hash or a token: no place to break
	const t = await alice.seed({ prompt: `e2e-noop ${token}` });
	const page = await t.open();
	await expect(page).toHaveTitle(`${(await t.get()).title} · Banda`);
	const bubble = page.locator('.is-user p', { hasText: token }).first();
	await expect(bubble).toBeVisible();
	expect(await bubble.evaluate((el) => el.parentElement!.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
	await expect.poll(async () => (await t.get()).unread).toBe(false); // seen half a second: the count of what waits is gone from the title
	await page.goto('/');
	await expect(page).toHaveTitle('Banda');
});

test('a thread that doesn’t exist says so, with no composer to post into (B21), no empty thread or pane, and a way home', async ({ as }) => {
	const page = await as('alice').page();
	await page.goto('/t/nosuchthread');
	await expect(page.getByRole('heading', { name: 'Thread not found' })).toBeVisible();
	await expect(composer(page)).toHaveCount(0);
	await expect(page.getByText('Reconnecting…')).toBeHidden();
	await expect(page.getByText('Untitled thread')).toBeHidden();
	await expect(page.getByText('No messages yet')).toBeHidden();
	await expect(page.getByText(/not_found/)).toBeHidden();
	await expect(page.getByRole('tab', { name: 'Diff' })).toHaveCount(0);
	await page.getByRole('link', { name: 'Go to your threads' }).click();
	await expect(page).toHaveURL('/');
});

test('a thread that fails to load says why and loads on Try again', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.seed();
	const page = await alice.page();
	const watchThread = /\/banda\.v1\.ThreadService\/WatchThread$/;
	await page.route(watchThread, (route) => route.fulfill({ status: 503, body: 'down' }));
	await page.goto(`/t/${t.id}`);
	await expect(page.getByRole('heading', { name: 'Couldn’t load this thread' })).toBeVisible();
	await expect(composer(page)).toHaveCount(0);
	await page.unroute(watchThread);
	// The page also tries again by itself every second, and on a slow machine that can come first and take the button away.
	await page.getByRole('button', { name: 'Try again' }).click({ timeout: 2000 }).catch(() => {});
	await expect(page.getByRole('heading', { name: (await t.get()).title })).toBeVisible();
	await expect(composer(page)).toBeVisible();
});

test('an errored thread says which setup step failed with the end of its output; alice retries or opens the terminal, bob is told who can fix it', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.create({ repoUrl: repo('setup-fails'), prompt: 'e2e: never runs' });
	await t.waitForStatus(Status.ERRORED, 120_000);
	const step = (await t.of('setupStep')).find((s) => s.output.includes('setup sees'))!;
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];
	const card = page.getByRole('alert').filter({ hasText: 'Setup failed' });
	await expect(card).toContainText(`Setup failed: ${step.title}`);
	await expect(card.getByLabel(`Output of ${step.title}`)).toContainText(/setup sees[\s\S]*exit status 7/);
	await expect(card.getByRole('button', { name: 'Retry' })).toBeVisible();
	await card.getByRole('button', { name: 'Open terminal' }).click();
	await expect(page.getByRole('tab', { name: 'Terminal' })).toHaveAttribute('aria-selected', 'true');

	const bobCard = bobPage.getByRole('alert').filter({ hasText: 'Setup failed' });
	await expect(bobCard).toContainText(`Only ${alice.id} can retry this thread.`);
	await expect(bobCard.getByRole('button')).toHaveCount(0);
	expect(await t.restarts(), 'a failed setup is no crash loop').toBe(0);
});

test('a thread that can’t push tells only its owner, compactly, with a link to add GIT_TOKEN in Settings', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.create({ repoUrl: 'https://github.com/e2e/plain.git' }); // https pushes only with a token
	await t.waitFor('unpushable', (i) => i.autoPush === AutoPushState.UNAVAILABLE);
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];
	await expect(page.getByText('Created hello1.txt')).toBeVisible();
	await expect(bobPage.getByText('Created hello1.txt')).toBeVisible();
	const add = page.getByRole('link', { name: 'Add GIT_TOKEN in Settings' });
	await expect(add).toHaveCount(1);
	await expect(bobPage.getByText(/GIT_TOKEN/)).toHaveCount(0);
	await add.click();
	await expect(page).toHaveURL(/\/settings\?secret=GIT_TOKEN#secrets$/);
	await expect(page.getByRole('region', { name: 'Secrets', exact: true }).getByRole('textbox', { name: 'Name' })).toHaveValue('GIT_TOKEN');
});

test('phone: the sidebar is a drawer that lists the thread and closes once one is opened', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.seed({ prompt: 'e2e: on the phone' });
	const page = await alice.page(iphone);
	await page.goto('/');
	await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
	const drawer = page.getByRole('dialog');
	await expect(drawer).toBeFocused(); // not the search field: the phone's keyboard would cover it
	await drawer.getByRole('link', { name: /e2e: on the phone/ }).click();
	await expect(page).toHaveURL(`/t/${t.id}`);
	await expect(drawer).toBeHidden();
	await expect(page.getByText('Created hello1.txt')).toBeVisible();
	await page.getByRole('button', { name: 'Toggle right pane' }).click();
	await expect(page.getByRole('tab', { name: 'Diff' })).toBeVisible();
	await page.getByRole('button', { name: 'Close the pane' }).click();
	await expect(composer(page)).toBeVisible();
});

test('the header keeps the title in view, on a phone too; the rest is in a labelled menu with shortcuts, the trust switch included', async ({ as }) => {
	const alice = await as('alice').apiKey();
	const t = await alice.seed({ env_api_key: true, prompt: 'e2e: a long title that would never fit next to a row of a dozen icon buttons on a phone' });
	const page = await t.open(iphone);
	const width = page.viewportSize()!.width;
	expect((await page.getByRole('heading', { level: 1 }).boundingBox())!.width).toBeGreaterThan(100);
	for (const control of await page.locator('header').getByRole('button').all()) {
		const box = (await control.boundingBox())!;
		expect(box.x + box.width).toBeLessThanOrEqual(width);
	}

	await page.getByRole('button', { name: 'More actions' }).click();
	await expect(page.getByRole('menuitem', { name: /^Fork: try another way/ })).toContainText('F');
	await expect(page.getByRole('menuitem', { name: /^Spawn a sub-thread/ })).toContainText('B');
	await expect(page.getByRole('menuitem', { name: /^Switch to chat mode/ })).toContainText('M');
	const trust = page.getByRole('menuitemcheckbox', { name: /^Teammates can run the agent/ });
	await expect(trust).toHaveAttribute('aria-checked', 'false');
	await trust.click();
	await expect.poll(async () => (await t.get()).trusted).toBe(true);
	await expect(trust).toHaveAttribute('aria-checked', 'true');
});

test('on a subscription the teammate’s composer says only the owner runs the agent, that @agent suggests a prompt, and points to Fork; the owner’s menu has no trust switch', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.seed();
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];
	await expect(bobPage.getByPlaceholder(`Only ${alice.id} runs the agent. Suggest a prompt with @agent, or Fork for your own task.`)).toBeVisible();
	await page.getByRole('button', { name: 'More actions' }).click();
	await expect(page.getByRole('menuitem', { name: /^Switch to chat mode/ })).toBeVisible();
	await expect(page.getByRole('menuitemcheckbox', { name: /^Teammates can run the agent/ })).toHaveCount(0);
});

test('a teammate’s post switches to chat mode: team-only messages are marked hidden from the agent, the composer warns while typing, and the owner’s mode chip switches back', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const t = await alice.seed({ env_api_key: true });
	const [page, bobPage] = [await t.open(), await t.as(bob).open()];
	await expect(page.getByPlaceholder('Ask the agent…')).toBeVisible();
	await expect(bobPage.getByPlaceholder(`Reply to ${alice.id}, hidden from the agent — @agent to request a turn`)).toBeVisible();

	await post(bobPage, 'e2e: nice work');
	await expect(page.getByText('Hidden from agent', { exact: true })).toBeVisible();
	await expect(page.getByText(`Chat mode: ${bob.id} posted, so the agent only sees @agent messages`)).toBeVisible();
	await expect(page.getByPlaceholder('Message the team — the agent only sees @agent messages')).toBeVisible();
	await expect(bobPage.getByRole('button', { name: 'Chat mode', exact: true })).toBeDisabled();

	await composer(page).fill('e2e: typing to bob');
	await expect(page.getByText('Hidden from the agent. Add @agent to ask it.')).toBeVisible();
	await composer(page).fill('');

	await page.getByRole('button', { name: 'Chat mode: switch to agent mode' }).click();
	await expect(page.getByText(`${alice.id} switched back to agent mode`)).toBeVisible();
	await expect(page.getByPlaceholder('Ask the agent…')).toBeVisible();
	await expect(bobPage.getByRole('button', { name: 'Agent mode', exact: true })).toBeVisible();

	await t.send(`@${bob.id} have a look`, { mentionedUserIds: [bob.id] });
	expect((await t.get()).mode).toBe(Mode.CHAT);
	const switches = (await t.events()).filter((e) => e.kind.case === 'modeChanged');
	expect(switches.map((e) => [e.actor, e.kind.value])).toMatchObject([[bob.id, { reason: 'posted' }], [alice.id, { reason: '' }], [alice.id, { reason: 'mentioned someone' }]]);
});

test('the Diff tab says that it loads, and why it can’t; it shows the diff once it can', async ({ as }) => {
	const t = await as('alice').seed();
	const page = await t.open();
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	await page.route('**/GetDiff', async (route) => (await held, route.abort()));
	await page.getByRole('button', { name: 'Toggle right pane' }).click();
	const diff = page.getByRole('tabpanel', { name: 'Diff' });
	await expect(diff).toContainText('Loading the diff…');
	release();
	await expect(diff).toContainText('Couldn’t load the diff');
	await page.unroute('**/GetDiff');
	await expect(diff).toContainText('No changes yet');
});

// E2E_SCREENSHOTS=1 refreshes the README's picture of this: a day with a teammate, something waiting, and the diff open.
test('the README: a finished thread with its diff, a teammate in it and a thread waiting in the sidebar', async ({ as }) => {
	test.setTimeout(180_000);
	const [maya, jonas] = [as('alice'), as('bob')];
	await maya.ready({ prompt: 'Document the upload limits' });
	const waiting = await maya.ready({ prompt: 'Rotate API keys', permissionMode: PermissionMode.ASK });
	waiting.send('e2e-ask please').catch(() => {});
	await waiting.waitFor('its question', (i) => !!i.permissionPending);
	const t = await maya.ready({ prompt: 'Retry failed uploads with backoff\n\nThe nightly sync gives up on the first flaky connection and someone has to restart it by hand.', permissionMode: PermissionMode.BYPASS });
	await jonas.thread(t.id).send('Nice. Can the sync report how many tries it took?');
	for (const [u, name] of [[maya, 'Maya Lindqvist'], [jonas, 'Jonas Adeyemi']] as const) await sql(`INSERT INTO users (id, name) VALUES ('${u.id}', '${name}') ON CONFLICT (id) DO UPDATE SET name = excluded.name`);

	const page = await t.open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
	await page.getByRole('button', { name: 'View diff' }).click();
	await expect(page.getByRole('tabpanel', { name: 'Diff' }).locator('[data-file="src/upload.ts"]')).toBeVisible();
	await expect(page.getByRole('region', { name: 'Needs input' }).getByText('Rotate API keys')).toBeVisible();
	await expect(page.getByText('All 9 tests pass')).toHaveCSS('margin-top', '12px'); // paragraphs of a reply stay apart
	await page.mouse.move(0, 0);
	await page.evaluate(() => document.fonts.ready);
	if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: '../docs/screenshots/thread.png' });
});

test('a message whose send is slow goes once, however often Enter is pressed; what is written meanwhile stays, or goes next', async ({ as }) => {
	const t = await as('alice').create();
	await t.waitForStatus(Status.AWAITING_INPUT);
	const page = await t.user.page();
	await page.goto(`/t/${t.id}`);
	const box = page.locator('textarea[name=message]');
	const posted = async () => (await t.of('message')).slice(1).map((m) => m.text);
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	await page.route('**/banda.v1.ThreadService/SendMessage', async (route) => (await held, route.continue()));

	await box.fill('e2e-noop e2e: once');
	await box.press('Enter');
	await box.press('Enter');
	await box.pressSequentially(' and more');
	release();
	await expect(box).toHaveValue(' and more');
	expect(await posted()).toEqual(['e2e-noop e2e: once']);

	// Sent while the one before is still going: it follows, in order.
	await box.fill('e2e-noop e2e: two');
	await box.press('Enter');
	await box.fill('e2e-noop e2e: three');
	await box.press('Enter');
	await expect(box).toHaveValue('');
	expect(await posted()).toEqual(['e2e-noop e2e: once', 'e2e-noop e2e: two', 'e2e-noop e2e: three']);
});

test('a message that could not be sent stays in the box with its files, and says why', async ({ as }) => {
	const t = await as('alice').create();
	await t.waitForStatus(Status.AWAITING_INPUT);
	const page = await t.user.page();
	await page.goto(`/t/${t.id}`);
	const box = page.locator('textarea[name=message]');
	const form = page.locator('form').filter({ has: box });
	await page.route('**/banda.v1.ThreadService/SendMessage', (route) => route.abort());
	await page.locator('input[type=file]').setInputFiles({ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# e2e') });
	await box.fill('e2e-echo e2e: with notes');
	await box.press('Enter');
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(box).toHaveValue('e2e-echo e2e: with notes');
	await expect(form.getByText('notes.md')).toBeVisible();
	await page.unrouteAll();
	await t.turn(() => box.press('Enter'));
	await expect(form.getByText('notes.md')).toHaveCount(0);
	expect((await t.of('message')).at(-1)!.attachments.map((a) => a.name)).toEqual(['notes.md']);
});
