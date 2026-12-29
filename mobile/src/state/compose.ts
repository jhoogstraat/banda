import { useState } from 'react';
import type { Comment } from '@web/diff.ts';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import type { Picked } from '@/api/files';
import { drafts } from './prefs';
import { createStore, type Store } from './store';

/** A file on its way into a message: `sent` once uploaded, `error` when it failed. */
export type Upload = Picked & { key: string; sent?: Attachment; error?: string };
export type Compose = {
	text: string;
	files: Upload[];
	/** Comments on the diff, posted together with the next message as one review. */
	review: Comment[];
};

const all = new Map<string, Store<Compose>>();

const keepText = (id: string, { text }: Compose) => drafts.set(id, text);
const keepReview = (id: string, { review }: Compose) => drafts.set(`${id}.review`, review.length ? JSON.stringify(review) : '');

/** What is being written, by thread id ('new' for the new-thread page). The diff adds review comments to it, the chat drafts. */
export function composeOf(id: string): Store<Compose> {
	let store = all.get(id);
	if (!store) {
		const made = createStore<Compose>({ text: drafts.get(id), files: [], review: JSON.parse(drafts.get(`${id}.review`) || '[]') });
		let was = made.get();
		made.subscribe(() => {
			const now = made.get();
			if (now.text !== was.text) keepText(id, now);
			if (now.review !== was.review) keepReview(id, now);
			was = now;
		});
		all.set(id, (store = made));
	}
	return store;
}

/** Empties the box for a message on its way. The phone keeps it as the draft until it is `sent`: the app may end before that. */
export function take(id: string) {
	const box = composeOf(id);
	const message = box.get();
	box.set({ text: '', files: [], review: [] });
	keepText(id, message);
	keepReview(id, message);
	const sent = () => {
		keepText(id, box.get());
		keepReview(id, box.get());
	};
	return { message, sent };
}

/** A sheet's text, kept on the phone until it is `done`: a swipe or a link that closes the sheet doesn't lose it. */
export function useDraft(key: string, start = '') {
	const [text, setText] = useState(() => drafts.get(key) || start);
	const set = (next: string) => {
		setText(next);
		drafts.set(key, next === start ? '' : next);
	};
	return [text, set, () => drafts.set(key, '')] as const;
}

const boxes = new Map<string, () => void>();
/** The message box on screen for a thread, and how to put the keyboard in it; until the returned function runs. */
export function onWrite(id: string, focus: () => void) {
	boxes.set(id, focus);
	return () => void boxes.delete(id);
}
/** Puts the keyboard in a thread's message box, from elsewhere on its page. */
export const write = (id: string) => boxes.get(id)?.();

export const clearCompose = () => all.clear();
