// Attachments: uploads, how they are served, and how they reach the agent.
import { API, expect, pickRepo, png, refused, Status, test } from './fixtures.ts';

test('attachments: a team-only chat image stays hidden from the agent, an approved request’s image and text file reach it; older pages keep them', async ({ as }) => {
	const bob = as('bob');
	const t = await (await as('alice').apiKey()).ready();
	const bobs = t.as(bob);
	await bobs.send('nice, carol what do you think?', { attachments: [{ id: await bob.attach('dot.png', 'image/png', png) }] });
	const seq = await bobs.request('@agent one more', {
		attachments: [
			{ id: await bob.attach('req.png', 'image/png', png) },
			{ id: await bob.attach('notes.md', '', '# Notes\nuse ``` fences\n') }
		]
	});
	await t.turn(() => t.resolve(seq, true));
	expect((await t.of('agentText')).map((a) => a.text)).toContain('Received 1 image blocks (image/png) and 1 text files');
	expect((await t.of('message')).find((m) => m.attachments.length)?.attachments[0].name).toBe('dot.png');
	const { events } = await t.user.threads.history({ threadId: t.id, beforeSeq: 1000000n, limit: 500 });
	expect(events.flatMap((e) => (e.kind.case === 'message' ? e.kind.value.attachments.map((a) => a.name) : []))).toContain('dot.png');
});

test('files are served as uploaded, sandboxed; binaries, files over 5 MB, text over 256 KB, more than 5 at once and other people’s uploads are refused', { tag: '@key' }, async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const pngId = await bob.attach('dot.png', 'image/png', png);
	const txtId = await bob.attach('notes.md', '', '# Notes\nuse ``` fences\n');
	const got = await fetch(`${API}/files/${pngId}`, { headers: { 'X-Banda-User': alice.id } });
	expect(Buffer.from(await got.arrayBuffer())).toEqual(png);
	expect(got.headers.get('content-type')).toBe('image/png');
	expect(got.headers.get('x-content-type-options')).toBe('nosniff');
	expect(got.headers.get('content-security-policy')).toMatch(/^default-src 'none'; sandbox/);
	expect(await (await fetch(`${API}/files/${txtId}`, { headers: { 'X-Banda-User': alice.id } })).text()).toContain('use ``` fences');
	expect((await alice.upload('blob.bin', 'application/octet-stream', new Uint8Array([0, 1, 2, 98, 105, 110]))).status).toBe(415);
	expect((await alice.upload('big.png', 'image/png', new Uint8Array(5 * 1024 * 1024 + 1))).status).toBe(413);
	const t = await alice.seed();
	await refused(t.send('mine now', { attachments: [{ id: pngId }] }), 'unknown attachment');
	expect((await alice.upload('long.txt', 'text/plain', 'x'.repeat(256 * 1024 + 1))).status).toBe(413); // it goes into the prompt whole
	const six = await Promise.all(Array.from({ length: 6 }, () => alice.attach('dot.png', 'image/png', png)));
	await refused(t.send('too many', { attachments: six.map((id) => ({ id })) }), 'at most 5 files');
});

test('a new thread’s and a race’s first message take attachments: images wait with the first prompt while the environment starts, text files are inlined', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const image = { id: await alice.attach('dot.png', 'image/png', png) };
	const text = { id: await alice.attach('notes.md', '', '# Notes\n') };
	const t = await alice.ready({ prompt: 'e2e: look at these', attachments: [image, text] });
	expect((await t.of('agentText')).map((a) => a.text)).toContain('Received 1 image blocks (image/png) and 1 text files');
	expect((await t.of('message'))[0].attachments.map((a) => a.name)).toEqual(['dot.png', 'notes.md']);

	for (const t of await alice.race([{}, {}], { attachments: [image] })) {
		await t.waitForStatus(Status.AWAITING_INPUT);
		expect((await t.of('agentText')).map((a) => a.text)).toContain('Received 1 image blocks (image/png) and 0 text files');
	}
	await refused(bob.create({ attachments: [image] }), 'unknown attachment'); // only the poster’s own uploads
});

test('browser: a file that is too large is named and the others attach, on plain http too', async ({ as }) => {
	const page = await as('alice').page();
	await page.addInitScript(() => delete (Crypto.prototype as Partial<Crypto>).randomUUID); // browsers have it on https and localhost only
	await page.goto('/');
	const form = page.locator('form').filter({ has: page.locator('textarea[name=message]') });
	await page.locator('input[type=file]').setInputFiles([
		{ name: 'dot.png', mimeType: 'image/png', buffer: png },
		{ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }
	]);
	await expect(form.getByRole('img', { name: 'dot.png' })).toBeVisible();
	await expect(page.getByText('huge.png: files can be at most 5 MB.')).toBeVisible();
	await form.getByRole('button', { name: 'Remove image' }).click();
	await expect(form.getByRole('img', { name: 'dot.png' })).toHaveCount(0);
});

test('browser: the arrow keys step through a draft’s pictures', async ({ as }) => {
	const page = await as('alice').page();
	await page.goto('/');
	await page.locator('input[type=file]').setInputFiles(['one.png', 'two.png', 'three.png'].map((name) => ({ name, mimeType: 'image/png', buffer: png })));
	await page.getByRole('button', { name: 'Preview two.png' }).click();
	const viewer = (name: string) => expect(page.getByRole('dialog', { name })).toBeVisible();
	await viewer('two.png');
	await page.keyboard.press('ArrowRight');
	await viewer('three.png');
	await page.keyboard.press('ArrowRight');
	await viewer('one.png');
	await page.keyboard.press('ArrowLeft');
	await viewer('three.png');
});

test('browser: the new-thread composer takes attachments like the thread composer', async ({ as }) => {
	const alice = as('alice');
	const page = await alice.page();
	await page.goto('/');
	await pickRepo(page);
	await page.locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
	await page.getByPlaceholder('Describe the task.').fill('e2e: what is in the picture');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/t\//);
	const t = alice.thread(page.url().split('/t/')[1]);
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect((await t.of('agentText')).map((a) => a.text)).toContain('Received 1 image blocks (image/png) and 0 text files');
	await expect(page.getByRole('img', { name: 'dot.png' })).toBeVisible();
});

test('the Files tab of a thread without a repository applies the .gitignore files in its folder, as git would', async ({ as }) => {
	const t = await as('alice').ready({ repoUrl: '', prompt: 'e2e: write a file' });
	await t.terminal("mkdir -p node_modules/x notes && echo x > node_modules/x/index.js && echo 'node_modules/' > .gitignore && echo '*.log' > notes/.gitignore && echo x > notes/run.log && echo x > notes/a.md && echo x > run.log && echo done");
	expect((await t.user.threads.listFiles({ threadId: t.id })).paths).toEqual(['.gitignore', 'hello1.txt', 'notes/.gitignore', 'notes/a.md', 'run.log']);
	const page = await t.user.page();
	await page.goto(`/t/${t.id}`);
	await page.getByRole('button', { name: 'Toggle right pane' }).click();
	const pane = page.getByRole('tabpanel', { name: 'Files' });
	await expect(pane.getByRole('button', { name: 'hello1.txt', exact: true })).toBeVisible();
	await expect(pane.getByRole('button', { name: 'node_modules', exact: true })).toHaveCount(0);
});
