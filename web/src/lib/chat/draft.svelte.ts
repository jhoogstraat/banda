/** A file to go along: picked here (`file`), or an upload that already is one (`id`), as a teammate's proposal has. */
export type Picked = { url: string; name: string; type: string; file?: File; id?: string };

/** A message being written. With a key it outlives its page, and its text also a reload, in this browser. */
export class Draft {
	#key: string;
	#text = $state('');
	files = $state.raw<Picked[]>([]);

	constructor(key = '') {
		this.#key = key;
		if (key) this.#text = localStorage.getItem(key) ?? '';
	}

	get text() {
		return this.#text;
	}

	set text(text) {
		this.#text = text;
		if (!this.#key) return;
		if (text) localStorage.setItem(this.#key, text);
		else localStorage.removeItem(this.#key);
	}

	remove(gone: Picked[]) {
		this.files = this.files.filter((f) => !gone.includes(f));
		for (const f of gone) if (f.file) URL.revokeObjectURL(f.url);
	}

	/** Takes out what was sent. What was written meanwhile stays. */
	sent(text: string, files: Picked[]) {
		if (this.text.startsWith(text)) this.text = this.text.slice(text.length);
		this.remove(files);
	}
}

const drafts = new Map<string, Draft>();

/** The message being written to a thread, or to `new` for the one that starts a thread. */
export function draftOf(id: string) {
	const key = id === 'new' ? 'banda.prompt' : `banda-draft-${id}`;
	if (!drafts.has(key)) drafts.set(key, new Draft(key));
	return drafts.get(key)!;
}
