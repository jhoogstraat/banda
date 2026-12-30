import type { Kind } from '@web/chat/highlight.ts';
import { Platform, StyleSheet, type ColorValue, type TextStyle } from 'react-native';
import { PullState } from '@web/gen/banda/v1/banda_pb.js';
import { pair, themed } from './themed';

export { sheet, themed } from './themed';

// Banda's Highlighter look (web/src/routes/layout.css has the tokens as OKLCH): black on white, and yellow only
// on what blocks a person. Every color a screen uses comes from here.

export const color = themed(() => ({
	bg: pair('#FDFDFD', '#161616'),
	/** Cards, bubbles of teammates, list groups. */
	card: pair('#FFFFFF', '#1F1F1F'),
	/** What floats over the page on Android, where a dark surface shows its height by its tone. */
	raised: pair('#FFFFFF', '#262626'),
	/** Fills: fields, chips, my bubbles, pressed rows. */
	muted: pair('#F0F0F0', '#292929'),
	pressed: pair('#E6E6E6', '#333333'),
	/** The page behind grouped forms. */
	grouped: pair('#F3F3F4', '#101010'),
	fg: pair('#0F0F0F', '#F2F2F2'),
	mutedFg: pair('#5B5B5B', '#A4A4A4'),
	/** Decoration only (chevrons, dots): below 4.5:1. */
	faint: pair('#B4B4B4', '#5C5C5C'),
	border: pair('#DEDEDE', '#FFFFFF1F'),
	/** Filled buttons: fg on bg, turned around. */
	primary: pair('#0F0F0F', '#F2F2F2'),
	onPrimary: pair('#FDFDFD', '#161616'),
	/** Only for what waits on a person. */
	attention: pair('#F1E61F', '#F1E61F'),
	onAttention: pair('#0F0F0F', '#0F0F0F'),
	/** Around the dot of what waits: yellow barely shows on a light page. */
	attentionRing: pair('#0F0F0F', '#F1E61F4D'),
	attentionText: pair('#564B00', '#F1E61F'),
	attentionSoft: pair('#F1E61F40', '#F1E61F24'),
	/** The tab bar's count on iOS, which writes it in white: yellow can't carry that. */
	badge: '#6B5E00',
	destructive: pair('#B5000F', '#F97676'),
	destructiveSoft: pair('#B5000F14', '#F9767624'),
	success: pair('#006045', '#00D492'),
	successSoft: pair('#00BC7D1F', '#00D49224'),
	warning: pair('#834600', '#FCCD73'),
	warningSoft: pair('#FE9A001F', '#FCCD7324'),
	info: pair('#00598A', '#00BCFF'),
	infoSoft: pair('#00BCFF1F', '#00BCFF24'),
	diffAdd: pair('#00C9511F', '#00C95126'),
	diffAddFg: pair('#026630', '#7BF1A7'),
	diffDel: pair('#FB2C361F', '#FB2C3626'),
	diffDelFg: pair('#9F0712', '#FFA2A2'),
	/** Behind sheets and photos. */
	scrim: '#00000099',
	onScrim: '#FFFFFF',
	/** Around a photo that fills the screen. */
	photo: '#000000'
}));

/** A pull request's state in the forges' own colors: open, draft, merged, closed. */
export const pullColors: Record<PullState, ColorValue> = themed(() => ({
	[PullState.UNSPECIFIED]: color.success,
	[PullState.OPEN]: color.success,
	[PullState.DRAFT]: color.mutedFg,
	[PullState.MERGED]: pair('#6D28D9', '#A78BFA'),
	[PullState.CLOSED]: color.destructive
}));

/** Code, by highlight.js class. */
export const syntax: Record<Kind, ColorValue> = themed(() => ({
	keyword: pair('#A0005A', '#FF9BD0'),
	string: pair('#0B6B2E', '#8FE3A8'),
	number: pair('#8A4B00', '#FFC777'),
	comment: pair('#6B6B6B', '#8E8E8E'),
	title: pair('#0A53B5', '#8FC1FF'),
	type: pair('#6A35B8', '#CDB1FF'),
	attr: pair('#0A6470', '#7FDCE8')
}));

/** The terminal's colors, as the plain hex a web view needs. */
export const terminal = {
	light: {
		background: '#FDFDFD', foreground: '#0F0F0F', cursor: '#0F0F0F', cursorAccent: '#FDFDFD', selectionBackground: '#0A53B533',
		black: '#0F0F0F', red: '#B5000F', green: '#006045', yellow: '#834600', blue: '#0A53B5', magenta: '#A0005A', cyan: '#0A6470', white: '#6B6B6B',
		brightBlack: '#5B5B5B', brightRed: '#C8102E', brightGreen: '#0B6B2E', brightYellow: '#8A4B00', brightBlue: '#00598A', brightMagenta: '#6A35B8', brightCyan: '#0A6470', brightWhite: '#8E8E8E'
	},
	dark: {
		background: '#161616', foreground: '#F2F2F2', cursor: '#F2F2F2', cursorAccent: '#161616', selectionBackground: '#8FC1FF40',
		black: '#292929', red: '#F97676', green: '#00D492', yellow: '#FCCD73', blue: '#8FC1FF', magenta: '#FF9BD0', cyan: '#7FDCE8', white: '#DEDEDE',
		brightBlack: '#8E8E8E', brightRed: '#FFA2A2', brightGreen: '#7BF1A7', brightYellow: '#FFC777', brightBlue: '#8FC1FF', brightMagenta: '#CDB1FF', brightCyan: '#7FDCE8', brightWhite: '#FFFFFF'
	}
};

/** The cursor and what is selected in a text field: Android has a color for each part, iOS makes them from one. */
export const caret = themed(() => (Platform.OS === 'ios' ? { selectionColor: color.fg } : { cursorColor: color.fg, selectionHandleColor: color.fg, selectionColor: pair('#0F0F0F33', '#F2F2F24D') }));

export type Tone = 'default' | 'muted' | 'attention' | 'destructive' | 'success' | 'warning' | 'info' | 'inverse';
export const tones: Record<Tone, ColorValue> = themed(() => ({
	default: color.fg,
	muted: color.mutedFg,
	attention: color.attentionText,
	destructive: color.destructive,
	success: color.success,
	warning: color.warning,
	info: color.info,
	inverse: color.onPrimary
}));
export const softs: Record<Tone, ColorValue> = themed(() => ({
	default: color.muted,
	muted: color.muted,
	attention: color.attentionSoft,
	destructive: color.destructiveSoft,
	success: color.successSoft,
	warning: color.warningSoft,
	info: color.infoSoft,
	inverse: color.primary
}));

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
/** Where a page's content starts. */
export const gutter = 16;
/** The smallest touch target, as each system asks for. */
export const touch = Platform.OS === 'android' ? 48 : 44;
export const radius = { s: 8, m: 12, l: 18, xl: 26, full: 999 } as const;
export const hairline = StyleSheet.hairlineWidth;

export const mono = Platform.select({ ios: 'ui-monospace', default: 'monospace' });

/** iOS's text styles, and on Android Material's in the same places. Both grow with the system's text size. */
const ios = {
	largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' },
	title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
	heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
	body: { fontSize: 17, lineHeight: 24 },
	callout: { fontSize: 16, lineHeight: 21 },
	sub: { fontSize: 15, lineHeight: 20 },
	foot: { fontSize: 13, lineHeight: 18 },
	caption: { fontSize: 12, lineHeight: 16 },
	code: { fontSize: 13, lineHeight: 19, fontFamily: mono }
} as const satisfies Record<string, TextStyle>;
export type TextKind = keyof typeof ios;
type Style = TextStyle & { fontSize: number; lineHeight: number };
const android: Record<TextKind, Style> = {
	largeTitle: { fontSize: 32, lineHeight: 40, fontWeight: '500' },
	title: { fontSize: 22, lineHeight: 28, fontWeight: '600' },
	heading: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
	body: { fontSize: 16, lineHeight: 24 },
	callout: { fontSize: 15, lineHeight: 20 },
	sub: { fontSize: 14, lineHeight: 20 },
	foot: { fontSize: 13, lineHeight: 18 },
	caption: { fontSize: 12, lineHeight: 16 },
	code: { fontSize: 13, lineHeight: 19, fontFamily: mono }
};
export const type: Record<TextKind, Style> = Platform.OS === 'android' ? android : ios;
