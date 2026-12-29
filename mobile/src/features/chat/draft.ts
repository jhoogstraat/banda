import { where } from '@web/diff.ts';
import type { Item } from '@web/events.ts';
import { composeOf, write } from '@/state/compose';
import { haptic } from '@/ui';

/** Puts a proposal into my message box: its text and files, its comments into the pending review, as copies to edit. */
export function toDraft(threadId: string, { text, review, attachments }: Extract<Item, { kind: 'message' }>) {
	const box = composeOf(threadId);
	const was = box.get();
	const comments = review.map(({ path, startLine, endLine, old, code, body }) => ({ path, startLine, endLine, old, code, body }));
	const files = attachments.map((a) => ({ key: a.id, uri: '', name: a.name, mediaType: a.mediaType, sent: a }));
	box.set({
		text: [was.text.trimEnd(), text].filter(Boolean).join('\n\n'),
		files: [...was.files, ...files.filter((f) => !was.files.some((w) => w.key === f.key))],
		review: [...was.review, ...comments.filter((c) => !was.review.some((w) => where(w) === where(c) && w.body === c.body))]
	});
	haptic.done();
	write(threadId);
}
