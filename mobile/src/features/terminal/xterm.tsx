'use dom';
import { useEffect, useRef, type Ref } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ILink, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from 'expo/dom';

export type Size = { cols: number; rows: number };
export type XtermRef = {
	/** Output, in base64. */
	write(data: string): void;
	reset(): void;
	/** Keys, as an escape sequence or text. */
	press(keys: string): void;
	paste(text: string): void;
	focus(): void;
	blur(): void;
	/** Answers with onText. */
	readAll(): void;
};
type Props = {
	ref: Ref<XtermRef>;
	theme: ITheme;
	fontSize: number;
	/** The terminal is drawn and empty: when it is new, and again if iOS dropped the web view's content. */
	onReady: (size: Size) => Promise<void>;
	onData: (keys: string) => Promise<void>;
	onSize: (size: Size) => Promise<void>;
	onLink: (url: string) => Promise<void>;
	onText: (text: string) => Promise<void>;
	dom?: DOMProps;
};

/** xterm.js in a web view. It only draws bytes and reports keys: it gets no token and makes no request. */
export default function Xterm({ ref, theme, fontSize, ...on }: Props) {
	const el = useRef<HTMLDivElement>(null);
	const term = useRef<Terminal>(null);
	const refit = useRef(() => {});
	const calls = useRef(on);
	useEffect(() => {
		calls.current = on;
	});

	useDOMImperativeHandle(
		ref as unknown as Ref<DOMImperativeFactory>, // whose arguments are any JSON
		() => ({
			write(data) {
				term.current?.write(Uint8Array.from(atob(String(data)), (c) => c.charCodeAt(0)));
			},
			reset: () => term.current?.reset(),
			press(keys) {
				const t = term.current;
				// Full-screen programs ask for their own arrow keys.
				t?.input(t.modes.applicationCursorKeysMode ? String(keys).replace(/^\x1b\[([ABCD])$/, '\x1bO$1') : String(keys));
			},
			paste(text) {
				term.current?.paste(String(text));
			},
			focus: () => term.current?.focus(),
			blur: () => term.current?.blur(),
			readAll() {
				const b = term.current?.buffer.active;
				if (!b) return;
				let text = '';
				for (let y = 0; y < b.length; y++) {
					const line = b.getLine(y)!;
					text += (line.isWrapped || !y ? '' : '\n') + line.translateToString(!b.getLine(y + 1)?.isWrapped);
				}
				calls.current.onText(text.trimEnd());
			}
		}),
		[]
	);

	useEffect(() => {
		const t = new Terminal({
			cursorBlink: true,
			fontSize,
			fontFamily: 'ui-monospace, Menlo, monospace',
			theme,
			minimumContrastRatio: 4.5,
			// `claude auth login` prints its sign-in URL as an OSC 8 link.
			linkHandler: { activate: (_e, url) => void calls.current.onLink(url) }
		});
		term.current = t;
		const fit = new FitAddon();
		t.loadAddon(fit);
		t.registerLinkProvider({ provideLinks: (y, found) => found(links(t, y, (url) => calls.current.onLink(url))) });
		t.open(el.current!);
		fit.fit();
		t.onData((keys) => void calls.current.onData(keys));
		t.onResize((size) => void calls.current.onSize(size));
		// The keyboard moves the edge many times on its way: the shell hears where it stopped.
		let settle: ReturnType<typeof setTimeout>;
		const watch = new ResizeObserver(() => {
			clearTimeout(settle);
			settle = setTimeout(() => el.current?.clientWidth && fit.fit(), 80);
		});
		watch.observe(el.current!);
		refit.current = () => fit.fit();
		const unscroll = scrollByTouch(t, el.current!);
		calls.current.onReady({ cols: t.cols, rows: t.rows });
		return () => {
			clearTimeout(settle);
			watch.disconnect();
			unscroll();
			t.dispose();
		};
		// Theme and size change below, without a new terminal.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		if (!term.current) return;
		term.current.options.theme = theme;
		term.current.options.fontSize = fontSize;
		refit.current();
	}, [theme, fontSize]);

	return (
		<>
			<style>{'html, body, #root { height: 100%; margin: 0; overflow: hidden; overscroll-behavior: none; -webkit-text-size-adjust: 100% }'}</style>
			<div style={{ position: 'fixed', inset: 0, padding: 8, background: theme.background }}>
				<div ref={el} style={{ height: '100%' }} />
			</div>
		</>
	);
}

/** Dragging scrolls, which xterm.js leaves to a mouse wheel. A full-screen program (less, vim) hears one and scrolls itself. */
function scrollByTouch(t: Terminal, el: HTMLElement) {
	let last = { y: 0, at: 0 };
	let speed = 0;
	let frame = 0;
	let rest = 0;
	const scroll = (by: number) => {
		const screen = t.element?.querySelector('.xterm-screen');
		if (!screen) return;
		if (t.buffer.active.type === 'alternate') return void screen.dispatchEvent(new WheelEvent('wheel', { deltaY: by, bubbles: true, cancelable: true }));
		rest += (by / screen.clientHeight) * t.rows;
		const lines = Math.trunc(rest);
		rest -= lines;
		if (lines) t.scrollLines(lines);
	};
	const start = (e: TouchEvent) => {
		cancelAnimationFrame(frame);
		speed = 0;
		last = { y: e.touches[0].clientY, at: e.timeStamp };
	};
	const move = (e: TouchEvent) => {
		const y = e.touches[0].clientY;
		const by = last.y - y;
		speed = by / Math.max(1, e.timeStamp - last.at);
		last = { y, at: e.timeStamp };
		scroll(by);
		e.preventDefault();
	};
	const end = (e: TouchEvent) => {
		if (e.timeStamp - last.at > 60) return; // it rested before it lifted
		let then = performance.now();
		const glide = (now: number) => {
			const ms = now - then;
			then = now;
			speed *= 0.996 ** ms;
			scroll(speed * ms);
			if (Math.abs(speed) > 0.05) frame = requestAnimationFrame(glide);
		};
		frame = requestAnimationFrame(glide);
	};
	el.addEventListener('touchstart', start, { passive: true });
	el.addEventListener('touchmove', move, { passive: false });
	el.addEventListener('touchend', end);
	return () => cancelAnimationFrame(frame);
}

/** The plain URLs that touch a row, whole when they wrapped over several. */
function links(t: Terminal, y: number, open: (url: string) => void): ILink[] {
	const b = t.buffer.active;
	let first = y - 1;
	while (first > 0 && b.getLine(first)?.isWrapped) first--;
	let text = '';
	for (let i = first; i === first || b.getLine(i)?.isWrapped; i++) text += b.getLine(i)?.translateToString(false) ?? '';
	return [...text.matchAll(/https?:\/\/[^\s"'<>`]+[^\s"'<>`.,:;!?)\]}]/g)].map((m) => {
		const cell = (i: number) => ({ x: (i % t.cols) + 1, y: first + Math.floor(i / t.cols) + 1 });
		return { text: m[0], range: { start: cell(m.index), end: cell(m.index + m[0].length - 1) }, activate: (_e, url) => open(url) };
	});
}
