import { Children, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { ColorValue } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router, useNavigation, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
	Box, Button, CircularProgressIndicator, Column, DatePickerDialog, FilledTonalButton, IconButton, ListItem, OutlinedTextField, RadioButton, Row, Switch, Text, TextButton, TextField, TimePickerDialog, useNativeState, type TextFieldColors, type TextFieldKeyboardType
} from '@expo/ui/jetpack-compose';
import { background, clickable, clip, dropShadow, fillMaxSize, fillMaxWidth, imePadding, padding, selectable, selectableGroup, semantics, Shapes, size, toggleable, verticalScroll, weight } from '@expo/ui/jetpack-compose/modifiers';
import { choices } from '@web/options.ts';
import { Bar, barAction } from './bar';
import { dayOf, utcOf } from './date-chip';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';
import { pickItems, Popup, type Choice, type MenuItem } from './menu';
import { Glyph, Host, unsaved } from './native';
import { Close } from './page';
import { color } from './theme';

// Settings pages and a thread's sheets in Material's own parts (Jetpack Compose), as Android's settings look: rows on
// rounded cards. form.tsx is the same in SwiftUI.

type Tone = 'muted' | 'warning' | 'destructive';
type PageProps = {
	/** Nothing yet: it loads, unless there is an error. */
	children?: ReactNode;
	error?: string;
	/** What to do about the error. */
	fix?: ReactNode;
};

const edge = 16;
const wide = fillMaxWidth();
const row = () => [wide, background(color.card)];
const inRow = padding(edge, 12, edge, 12);
/** Fields and their button are one form, not a list: they paint over the gaps to their neighbours. */
const inForm = () => [wide, dropShadow(Shapes.Rectangle, { radius: 0, spread: 2, color: color.card }), background(color.card)];
const list = () => ({ containerColor: color.card });

/** A page of grouped sections that scrolls and makes room for the keyboard, under a header of its own color, as in Android's settings. */
export function FormPage({ children, error, fix }: PageProps) {
	const { bottom } = useSafeAreaInsets();
	const navigation = useNavigation();
	// Not a Stack.Screen: when light turns dark, the page before this one takes its options back after that has set them.
	useEffect(() => navigation.setOptions({ headerStyle: { backgroundColor: color.grouped } }), [navigation]);
	return (
		<Host style={{ flex: 1, backgroundColor: color.grouped }} useViewportSizeMeasurement>
			<Column modifiers={[fillMaxSize(), background(color.grouped), imePadding(), verticalScroll(), padding(edge, 8, edge, 24 + bottom)]} verticalArrangement={{ spacedBy: 20 }}>
				{!!error && (
					<Group>
						<Problem text={error} />
						{fix}
					</Group>
				)}
				{children ?? (!error && <Loading />)}
			</Column>
		</Host>
	);
}

/** A form over a thread: a cross on the left, what it does on the right. Without an `action`, changes apply as they are made. */
export const Sheet = ({ action, ...page }: PageProps & { action?: { title: string; busy?: boolean; disabled?: boolean; run: () => void } }) => (
	<>
		<Close />
		{action && <Bar placement="right">{barAction({ ...action, look: 'main' })}</Bar>}
		<FormPage {...page} />
	</>
);

/** Closes the sheet and opens a page in its place. */
export const leaveFor = (href: Href) => router.replace(href);

/** Rows that belong together, with small text under them. */
export const Group = ({ title, note, tone = 'muted', children }: { title?: string; note?: string; tone?: Tone; children: ReactNode }) => (
	<Column verticalArrangement={{ spacedBy: 8 }} modifiers={[wide]}>
		{title ? <Text color={color.mutedFg} style={{ typography: 'titleSmall' }} modifiers={[padding(edge, 0, edge, 0)]}>{title}</Text> : null}
		{Children.count(children) > 0 && (
			<Column verticalArrangement={{ spacedBy: 2 }} modifiers={[wide, clip(Shapes.RoundedCorner(20))]}>
				{children}
			</Column>
		)}
		{note ? <Small tone={tone} modifiers={[padding(edge, 0, edge, 0)]}>{note}</Small> : null}
	</Column>
);

const Small = ({ children, tone, modifiers }: { children: ReactNode; tone: Tone; modifiers: ReturnType<typeof padding>[] }) => (
	<Text color={tone === 'muted' ? color.mutedFg : color[tone]} style={{ typography: 'bodyMedium' }} modifiers={modifiers}>
		{children}
	</Text>
);

/** A quiet paragraph in a group. */
export const Hint = ({ children, tone = 'muted' }: { children: ReactNode; tone?: Tone }) => <Small tone={tone} modifiers={[...row(), inRow]}>{children}</Small>;

/** What failed, in the API's words. */
export const Problem = ({ text }: { text?: string }) =>
	text ? (
		<Row horizontalArrangement={{ spacedBy: 12 }} modifiers={[...row(), inRow]}>
			<Glyph name="exclamationmark.circle" size={20} tint={color.destructive} />
			<Text color={color.destructive} style={{ typography: 'bodyMedium' }} modifiers={[weight(1)]}>{text}</Text>
		</Row>
	) : null;

export const Loading = () => (
	<Box contentAlignment="center" modifiers={[wide, padding(0, 24, 0, 24)]}>
		<CircularProgressIndicator modifiers={[semantics({ contentDescription: 'Loading' })]} />
	</Box>
);

type LineProps = { title: string; note?: string; value?: string; dot?: ColorValue; mono?: boolean };

const Words = ({ title, note, mono, ink = color.fg }: LineProps & { ink?: ColorValue }) => (
	<>
		<ListItem.HeadlineContent>
			<Text color={ink} style={mono ? { fontFamily: 'monospace', fontSize: 15 } : {}}>{title}</Text>
		</ListItem.HeadlineContent>
		{note ? (
			<ListItem.SupportingContent>
				<Text color={color.mutedFg}>{note}</Text>
			</ListItem.SupportingContent>
		) : null}
	</>
);

/** One or two lines, with a dot for a state in front or a value at the end. */
export const Line = ({ dot, value, ...words }: LineProps) => (
	<ListItem colors={list()}>
		{dot && <ListItem.LeadingContent><Glyph name="circle.fill" size={12} tint={dot} /></ListItem.LeadingContent>}
		<Words {...words} />
		{value === undefined ? null : (
			<ListItem.TrailingContent>
				<Text color={color.mutedFg} style={{ typography: 'bodyMedium' }}>{value}</Text>
			</ListItem.TrailingContent>
		)}
	</ListItem>
);

type GoProps = Pick<LineProps, 'title' | 'note' | 'value' | 'mono'> & {
	icon?: SFSymbol;
	/** Something there waits on me. */
	attention?: boolean;
	/** What a tap opens, when it isn't a page: a site, a menu. */
	end?: 'site' | 'menu';
	onPress: () => void;
};
const ends = { site: 'arrow.up.right', menu: 'ellipsis' } as const;

/** A row that opens something. Android's settings have no chevron: only what isn't a page says so. */
export const GoRow = ({ value, icon, attention, end, onPress, note, ...words }: GoProps) => (
	<ListItem colors={list()} modifiers={[clickable(onPress)]}>
		{icon && <ListItem.LeadingContent><Glyph name={icon} tint={color.mutedFg} /></ListItem.LeadingContent>}
		<Words {...words} note={note ?? value} />
		{(attention || end) && (
			<ListItem.TrailingContent>
				{attention ? (
					<Text color={color.onAttention} style={{ typography: 'labelLarge' }} modifiers={[clip(Shapes.RoundedCorner(4)), background(color.attention), padding(6, 2, 6, 2)]}>Needs you</Text>
				) : (
					<Glyph name={ends[end!]} size={20} tint={color.mutedFg} />
				)}
			</ListItem.TrailingContent>
		)}
	</ListItem>
);

/** Something to do, as its own row. `main`: the page's one filled button. What can be off sends the fields over it: a button, too, which looks off. */
export function ActRow({ title, icon, destructive, disabled, busy, main, onPress }: { title: string; icon?: SFSymbol; destructive?: boolean; disabled?: boolean; busy?: boolean; main?: boolean; onPress: () => void }) {
	const off = !!(disabled || busy);
	const press = () => (haptic.tap(), onPress());
	if (main || (disabled !== undefined && !destructive)) {
		const Filled = main ? Button : FilledTonalButton;
		return (
			<Box contentAlignment="centerEnd" modifiers={[...inForm(), padding(edge, 4, edge, 8)]}>
				<Filled enabled={!off} onClick={press} modifiers={main ? [wide] : []}>
					<Text>{busy ? `${title}…` : title}</Text>
				</Filled>
			</Box>
		);
	}
	const ink = off ? color.faint : destructive ? color.destructive : color.fg;
	return (
		<ListItem colors={list()} modifiers={off ? [] : [clickable(press)]}>
			{(busy || icon) && <ListItem.LeadingContent>{busy ? <CircularProgressIndicator color={color.mutedFg} modifiers={[size(24, 24)]} /> : <Glyph name={icon!} tint={ink} />}</ListItem.LeadingContent>}
			<ListItem.HeadlineContent>
				<Text color={ink} style={{ fontWeight: '500' }}>{title}</Text>
			</ListItem.HeadlineContent>
		</ListItem>
	);
}

type TextProps = {
	/** Its name: over it, or with `bare` only for TalkBack. */
	label: string;
	bare?: boolean;
	start?: string;
	placeholder?: string;
	/** Grows between these many lines as it is written. */
	lines?: [min: number, max: number];
	secure?: boolean;
	mono?: boolean;
	keyboard?: 'default' | 'email-address' | 'url' | 'ascii-capable';
	/** What the keyboard writes in capitals: a person's name, an environment variable. Prose has sentences. */
	capitals?: 'words' | 'characters' | 'sentences';
	focus?: boolean;
	round?: number;
	onChange: (text: string) => void;
	onSubmit?: () => void;
};
const keyboards: Record<NonNullable<TextProps['keyboard']>, TextFieldKeyboardType> = { default: 'text', 'email-address': 'email', url: 'uri', 'ascii-capable': 'ascii' };
const field = (): TextFieldColors => ({
	focusedContainerColor: color.card, unfocusedContainerColor: color.card, focusedIndicatorColor: color.fg, unfocusedIndicatorColor: color.mutedFg, cursorColor: color.fg,
	focusedLabelColor: color.fg, unfocusedLabelColor: color.mutedFg, focusedPlaceholderColor: color.mutedFg, unfocusedPlaceholderColor: color.mutedFg, focusedTextColor: color.fg, unfocusedTextColor: color.fg
});
/** What fills its card alone needs no outline. */
const plain = (): TextFieldColors => ({ ...field(), focusedIndicatorColor: 'transparent', unfocusedIndicatorColor: 'transparent' });

/** A text field. It keeps its own text, so typing doesn't wait for a render; another `round` puts `start` there again. */
export function TextRow({ label, bare, start = '', placeholder, lines, secure, mono, keyboard = 'default', capitals, focus, round = 0, onChange, onSubmit }: TextProps) {
	const text = useNativeState(start);
	const shown = useRef(round);
	useEffect(() => {
		if (shown.current === round) return;
		shown.current = round;
		text.value = start;
	}, [round, start, text]);
	const props = {
		value: text,
		autoFocus: focus,
		onValueChange: onChange,
		singleLine: !lines,
		minLines: lines?.[0],
		maxLines: lines?.[1],
		visualTransformation: secure ? 'password' : 'none',
		textStyle: mono ? { fontFamily: 'monospace', fontSize: 15 } : undefined,
		keyboardOptions: { keyboardType: secure ? 'password' : keyboards[keyboard], capitalization: capitals ?? 'none', autoCorrectEnabled: capitals === 'sentences', imeAction: lines ? 'default' : onSubmit ? 'done' : 'next' },
		keyboardActions: onSubmit && { onDone: onSubmit }
	} satisfies ComponentProps<typeof TextField>;
	const hint = placeholder ? <TextField.Placeholder><Text>{placeholder}</Text></TextField.Placeholder> : null;
	return bare ? (
		<TextField {...props} colors={plain()} modifiers={[wide, semantics({ contentDescription: label, ...(secure && unsaved) })]}>
			{hint}
		</TextField>
	) : (
		<Box modifiers={[...inForm(), padding(edge, 4, edge, 8)]}>
			<OutlinedTextField {...props} colors={field()} modifiers={secure ? [wide, semantics(unsaved)] : [wide]}>
				<OutlinedTextField.Label><Text>{label}</Text></OutlinedTextField.Label>
				{hint}
			</OutlinedTextField>
		</Box>
	);
}

/** Sentences, over the row's whole width. */
export const Prose = ({ value, placeholder, lines = [3, 10], ...props }: { value: string; placeholder: string; lines?: [number, number]; focus?: boolean; onChange: (text: string) => void }) => (
	<TextRow bare label={placeholder} placeholder={placeholder} start={value} lines={lines} capitals="sentences" {...props} />
);

/** One of a few: its value under its name, and a tap opens the menu; or all in view with `inline`. */
export function PickRow({ inline, ...choice }: Choice & { inline?: boolean }) {
	const { label, value, options, onPick } = choice;
	const [open, setOpen] = useState(false);
	const all = choices(options, value);
	if (inline)
		return (
			<Column verticalArrangement={{ spacedBy: 2 }} modifiers={[wide, selectableGroup()]}>
				{all.map(([v, title]) => (
					<ListItem key={v} colors={list()} modifiers={[selectable(v === value, () => v !== value && (haptic.pick(), onPick(v)), 'radioButton')]}>
						<ListItem.LeadingContent><RadioButton selected={v === value} /></ListItem.LeadingContent>
						<Words title={title} />
					</ListItem>
				))}
			</Column>
		);
	return (
		<Box modifiers={[wide]}>
			<ListItem colors={list()} modifiers={[clickable(() => setOpen(true))]}>
				<Words title={label} note={all.find(([v]) => v === value)?.[1] ?? value} />
				<ListItem.TrailingContent><Glyph name="chevron.up.chevron.down" tint={color.mutedFg} /></ListItem.TrailingContent>
			</ListItem>
			<Popup groups={[pickItems(choice)]} open={open} onClose={() => setOpen(false)} />
		</Box>
	);
}

/** On or off; the whole row switches it. */
export const SwitchRow = ({ title, note, on, onChange }: { title: string; note?: string; on: boolean; onChange: (on: boolean) => void }) => (
	<ListItem colors={list()} modifiers={[toggleable(on, () => (haptic.pick(), onChange(!on)), { role: 'switch' })]}>
		<Words title={title} note={note} />
		<ListItem.TrailingContent><Switch value={on} /></ListItem.TrailingContent>
	</ListItem>
);

/** A value to take elsewhere: a tap copies it. */
export function CopyRow({ label, text, note }: { label: string; text: string; note?: string }) {
	const [copied, setCopied] = useState(false);
	async function copy() {
		await Clipboard.setStringAsync(text);
		haptic.done();
		setCopied(true);
		setTimeout(() => setCopied(false), 1600);
	}
	return (
		<ListItem colors={list()} modifiers={[clickable(copy)]}>
			<ListItem.OverlineContent><Text color={color.mutedFg}>{label}</Text></ListItem.OverlineContent>
			<ListItem.HeadlineContent><Text color={color.fg} maxLines={2} overflow="ellipsis" style={{ fontFamily: 'monospace', fontSize: 14 }}>{text}</Text></ListItem.HeadlineContent>
			{note ? <ListItem.SupportingContent><Text color={color.mutedFg}>{note}</Text></ListItem.SupportingContent> : null}
			<ListItem.TrailingContent><Glyph name={copied ? 'checkmark' : 'doc.on.doc'} size={20} tint={copied ? color.success : color.mutedFg} label={copied ? 'Copied' : 'Copy'} /></ListItem.TrailingContent>
		</ListItem>
	);
}

/** Android's settings have no swipes: a tap on the row offers the same (it has to, on iOS too). */
export const SwipeRow = ({ children }: { actions: { title: string; destructive?: boolean; run: () => void }[]; children: ReactNode }) => <>{children}</>;

/** A row that opens a menu. */
export function MenuRow({ title, icon, items }: { title: string; icon: SFSymbol; items: MenuItem[] }) {
	const [open, setOpen] = useState(false);
	return (
		<Box modifiers={[wide]}>
			<GoRow title={title} icon={icon} onPress={() => setOpen(true)} />
			<Popup groups={[items]} open={open} onClose={() => setOpen(false)} />
		</Box>
	);
}

/** Something that was added, with a cross that takes it away again. */
export const ItemRow = ({ title, icon, mono, busy, retry, removes, onRemove }: { title: string; icon?: SFSymbol; mono?: boolean; busy?: boolean; /** It failed: tries again. */ retry?: () => void; /** What the cross does, for TalkBack. */ removes: string; onRemove?: () => void }) => (
	<ListItem colors={list()}>
		{icon && <ListItem.LeadingContent><Glyph name={icon} tint={color.mutedFg} /></ListItem.LeadingContent>}
		<Words title={title} mono={mono} />
		<ListItem.TrailingContent>
			<Row verticalAlignment="center">
				{retry ? <TextButton onClick={retry}><Text>Try again</Text></TextButton> : busy && <CircularProgressIndicator color={color.mutedFg} modifiers={[size(24, 24)]} />}
				{onRemove && <IconButton onClick={onRemove}><Glyph name="xmark" size={20} tint={color.mutedFg} label={removes} /></IconButton>}
			</Row>
		</ListItem.TrailingContent>
	</ListItem>
);

/** A day and a time, not before `from`: two rows, each with the system's picker. */
export function DateTimeRow({ value, from, onChange }: { title: string; value: Date; from: Date; onChange: (d: Date) => void }) {
	const [open, setOpen] = useState<'day' | 'time'>();
	const close = () => setOpen(undefined);
	return (
		<Column verticalArrangement={{ spacedBy: 2 }} modifiers={[wide]}>
			<GoRow title="Date" icon="calendar" value={value.toLocaleDateString([], { dateStyle: 'full' })} onPress={() => setOpen('day')} />
			<GoRow title="Time" icon="clock" value={value.toLocaleTimeString([], { timeStyle: 'short' })} onPress={() => setOpen('time')} />
			{open === 'day' && <DatePickerDialog initialDate={utcOf(value).toISOString()} selectableDates={{ start: utcOf(from) }} onDateSelected={(d) => (close(), onChange(dayOf(d, value)))} onDismissRequest={close} />}
			{open === 'time' && (
				<TimePickerDialog
					initialDate={value.toISOString()}
					is24Hour={new Intl.DateTimeFormat([], { hour: 'numeric' }).resolvedOptions().hour12 === false}
					onDateSelected={(d) => (close(), onChange(new Date(value.getFullYear(), value.getMonth(), value.getDate(), d.getHours(), d.getMinutes())))}
					onDismissRequest={close}
				/>
			)}
		</Column>
	);
}
