/** The bytes of a terminal in base64, which a web view can be handed. */
export function base64(chunks: Uint8Array[]) {
	let s = '';
	for (const c of chunks) for (let i = 0; i < c.length; i += 8192) s += String.fromCharCode(...c.subarray(i, i + 8192));
	return btoa(s);
}

const KEPT = 256 << 10;

/** Output on its way to the screen: a burst is one write, and the latest of it is kept to be shown again. */
export class Feed {
	private next: Uint8Array[] = [];
	private kept: Uint8Array[] = [];
	private size = 0;
	private timer?: ReturnType<typeof setTimeout>;
	private show: (data: string) => void;

	constructor(show: (data: string) => void) {
		this.show = show;
	}
	add(data: Uint8Array) {
		this.next.push(data);
		this.kept.push(data);
		this.size += data.length;
		while (this.size > KEPT && this.kept.length > 1) this.size -= this.kept.shift()!.length;
		this.timer ??= setTimeout(this.flush, 12);
	}
	private flush = () => {
		this.timer = undefined;
		const now = this.next;
		this.next = [];
		if (now.length) this.show(base64(now));
	};
	replay() {
		this.next = [];
		if (this.kept.length) this.show(base64(this.kept));
	}
	clear() {
		this.next = [];
		this.kept = [];
		this.size = 0;
	}
}

/** Keys on their way to the shell, in order: what is typed during one call goes with the next. */
export class Outbox {
	private text = '';
	private sending?: Promise<void>;

	send(text: string, write: (data: Uint8Array) => Promise<unknown>): Promise<void> {
		this.text += text;
		return (this.sending ??= this.drain(write).finally(() => (this.sending = undefined)));
	}
	private async drain(write: (data: Uint8Array) => Promise<unknown>) {
		while (this.text) {
			const now = this.text;
			this.text = '';
			await write(new TextEncoder().encode(now));
		}
	}
}

/** What Ctrl makes of a key: Ctrl+C is 0x03. Anything it doesn't change stays. */
export function controlled(keys: string) {
	const c = keys.length === 1 ? keys.toUpperCase().charCodeAt(0) : 0;
	if (keys === ' ') return '\x00';
	return c >= 0x40 && c <= 0x5f ? String.fromCharCode(c & 0x1f) : keys;
}
