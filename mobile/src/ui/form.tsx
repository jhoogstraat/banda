import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type ColorValue } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router, Stack, type Href } from 'expo-router';
import { Button, DatePicker, Form, Host, HStack, Image, Label, LabeledContent, Menu, ProgressView, Section, SecureField, Spacer, SwipeActions, Text, TextField, Toggle, useNativeState, VStack } from '@expo/ui/swift-ui';
import {
	accessibilityHidden, accessibilityLabel, autocorrectionDisabled, background, buttonStyle, contentShape, disabled as disabledIf, font, foregroundStyle, frame, keyboardType, labelStyle, lineLimit, listRowBackground,
	multilineTextAlignment, onSubmit as whenSubmitted, padding, scrollContentBackground, scrollDismissesKeyboard, shapes, textContentType, textInputAutocapitalization, tint, truncationMode
} from '@expo/ui/swift-ui/modifiers';
import { Bar, barAction } from './bar';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';
import { Choices, Items, type Choice, type MenuItem } from './menu';
import { Close } from './page';
import { color, sheet } from './theme';

// Settings pages and a thread's sheets are the system's own forms (SwiftUI): these are their parts, in Banda's colors.

const ink = (c: ColorValue) => foregroundStyle(c as string);
const sub = font({ textStyle: 'subheadline' });
const foot = font({ textStyle: 'footnote' });
const code = font({ textStyle: 'subheadline', design: 'monospaced' });
/** A row takes a tap over its whole width, not only on its words. */
const whole = contentShape(shapes.rectangle());

type Tone = 'muted' | 'warning' | 'destructive';

type PageProps = {
	/** Nothing yet: it loads, unless there is an error. */
	children?: ReactNode;
	error?: string;
	/** What to do about the error. */
	fix?: ReactNode;
};

/** A page of grouped sections that scrolls and makes room for the keyboard. */
export const FormPage = ({ children, error, fix }: PageProps) => (
	<Host style={styles.page} useViewportSizeMeasurement>
		<Form modifiers={[scrollContentBackground('hidden'), background(color.grouped), tint(color.fg), scrollDismissesKeyboard('interactively')]}>
			{!!error && (
				<Group>
					<Problem text={error} />
					{fix}
				</Group>
			)}
			{children ??
				(!error && (
					<Section modifiers={[listRowBackground('clear')]}>
						<Loading />
					</Section>
				))}
		</Form>
	</Host>
);

/** A form over a thread, with Close on the left and what it does on the right. Without an `action`, changes apply as they are made. */
export function Sheet({ action, ...page }: PageProps & { action?: { title: string; busy?: boolean; disabled?: boolean; run: () => void } }) {
	return (
		<>
			<Close />
			{action && <Bar placement="right">{barAction({ ...action, look: 'main' })}</Bar>}
			<FormPage {...page} />
		</>
	);
}

/** Closes the sheet and opens a page in its place. */
export function leaveFor(href: Href) {
	router.dismiss();
	router.push(href);
}

/** Rows that belong together, with small text under them. */
export const Group = ({ title, note, tone, children }: { title?: string; note?: string; tone?: Tone; children: ReactNode }) => (
	<Section header={title ? <Text modifiers={[ink(color.mutedFg)]}>{title}</Text> : undefined} footer={note ? <Hint tone={tone}>{note}</Hint> : undefined} modifiers={[listRowBackground(color.card)]}>
		{children}
	</Section>
);

/** Small text: under a group, or a quiet paragraph in it. */
export const Hint = ({ children, tone = 'muted' }: { children: ReactNode; tone?: Tone }) => (
	<Text modifiers={[foot, ink(tone === 'muted' ? color.mutedFg : color[tone]), multilineTextAlignment('leading')]}>{children}</Text>
);

/** What failed, in the API's words. */
export const Problem = ({ text }: { text?: string }) =>
	text ? (
		<HStack spacing={8} alignment="firstTextBaseline">
			<Image systemName="exclamationmark.circle" color={color.destructive} size={14} modifiers={[accessibilityHidden(true)]} />
			<Text modifiers={[sub, ink(color.destructive)]}>{text}</Text>
		</HStack>
	) : null;

export const Loading = () => (
	<HStack>
		<Spacer />
		<ProgressView />
		<Spacer />
	</HStack>
);

type LineProps = { title: string; note?: string; value?: string; dot?: ColorValue; mono?: boolean };

const Words = ({ title, note, mono }: LineProps) => (
	<VStack alignment="leading" spacing={2}>
		<Text modifiers={[ink(color.fg), ...(mono ? [code] : [])]}>{title}</Text>
		{note ? <Text modifiers={[sub, ink(color.mutedFg)]}>{note}</Text> : null}
	</VStack>
);

/** One or two lines, with a dot for a state in front or a value at the end. */
export const Line = ({ dot, value, ...words }: LineProps) => (
	<HStack spacing={10}>
		{dot && <Image systemName="circle.fill" size={8} color={dot} modifiers={[accessibilityHidden(true)]} />}
		<Words {...words} />
		{value === undefined ? null : (
			<>
				<Spacer />
				<Text modifiers={[ink(color.mutedFg)]}>{value}</Text>
			</>
		)}
	</HStack>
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

/** A row that opens something. */
export const GoRow = ({ value, icon, attention, end, onPress, ...words }: GoProps) => (
	<Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
		<HStack spacing={12} modifiers={[whole]}>
			{icon && <Image systemName={icon} size={17} color={color.mutedFg} modifiers={[frame({ width: 24 }), accessibilityHidden(true)]} />}
			<Words {...words} />
			<Spacer />
			{attention && <Text modifiers={[sub, ink(color.onAttention), padding({ horizontal: 4 }), background(color.attention)]}>Needs you</Text>}
			{value ? <Text modifiers={[ink(color.mutedFg)]}>{value}</Text> : null}
			<Image systemName={end ? ends[end] : 'chevron.right'} size={13} color={end ? color.mutedFg : color.faint} modifiers={[accessibilityHidden(true)]} />
		</HStack>
	</Button>
);

/** A button as its own row, as iOS settings write them. `main`: the page's one filled action. */
export function ActRow({ title, icon, destructive, disabled, busy, main, onPress }: { title: string; icon?: SFSymbol; destructive?: boolean; disabled?: boolean; busy?: boolean; main?: boolean; onPress: () => void }) {
	const tone = main ? color.onPrimary : destructive ? color.destructive : color.fg;
	return (
		<Button onPress={() => (haptic.tap(), onPress())} role={destructive ? 'destructive' : undefined} modifiers={[buttonStyle('plain'), disabledIf(!!(disabled || busy)), ...(main ? [listRowBackground(color.primary)] : [])]}>
			<HStack spacing={8} modifiers={[whole]}>
				{main && <Spacer />}
				{busy ? <ProgressView /> : icon && <Image systemName={icon} size={16} color={tone} modifiers={[accessibilityHidden(true)]} />}
				<Text modifiers={[ink(tone), ...(main ? [font({ textStyle: 'body', weight: 'semibold' })] : [])]}>{title}</Text>
				<Spacer />
			</HStack>
		</Button>
	);
}

type TextProps = {
	/** Its name: in front of it, or with `bare` only for VoiceOver. */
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
		text,
		autoFocus: focus,
		onTextChange: onChange,
		modifiers: [
			accessibilityLabel(label),
			keyboardType(keyboard),
			textInputAutocapitalization(capitals ?? 'never'),
			...(capitals === 'sentences' ? [] : [autocorrectionDisabled(true)]),
			...(bare ? [] : [multilineTextAlignment('trailing')]),
			...(lines ? [lineLimit({ min: lines[0], max: lines[1] })] : []),
			...(mono ? [code] : []),
			// Else iOS takes it for a password and offers to keep it in Passwords.
			...(secure ? [textContentType('oneTimeCode')] : []),
			...(onSubmit ? [whenSubmitted(onSubmit)] : [])
		]
	};
	// The system's own placeholder is too pale to read.
	const hint = placeholder ? <Text modifiers={[ink(color.mutedFg)]}>{placeholder}</Text> : null;
	const field = secure ? (
		<SecureField {...props}>{hint && <SecureField.Placeholder>{hint}</SecureField.Placeholder>}</SecureField>
	) : (
		<TextField {...props} axis={lines ? 'vertical' : 'horizontal'}>
			{hint && <TextField.Placeholder>{hint}</TextField.Placeholder>}
		</TextField>
	);
	return bare ? field : <LabeledContent label={label}>{field}</LabeledContent>;
}

/** Sentences, over the row's whole width. */
export const Prose = ({ value, placeholder, lines = [3, 10], ...props }: { value: string; placeholder: string; lines?: [number, number]; focus?: boolean; onChange: (text: string) => void }) => (
	<TextRow bare label={placeholder} placeholder={placeholder} start={value} lines={lines} capitals="sentences" {...props} />
);

/** One of a few, in the system's menu, or all in view with `inline`. */
export const PickRow = ({ inline, ...choice }: Choice & { inline?: boolean }) => <Choices {...choice} look={inline ? 'inline' : 'menu'} />;

/** On or off, in the system's green: the page's own tint is black, which hides a switch's state in the dark. */
export const SwitchRow = ({ title, note, on, onChange }: { title: string; note?: string; on: boolean; onChange: (on: boolean) => void }) => (
	<Toggle isOn={on} onIsOnChange={(v) => (haptic.pick(), onChange(v))} modifiers={[tint('#34C759')]}>
		<Text>{title}</Text>
		{note ? <Text>{note}</Text> : null}
	</Toggle>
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
		<Button onPress={copy} modifiers={[buttonStyle('plain'), accessibilityLabel(`${label}: ${text}. ${copied ? 'Copied' : 'Copy'}`)]}>
			<HStack spacing={12} modifiers={[whole]}>
				<VStack alignment="leading" spacing={2}>
					<Text modifiers={[sub, ink(color.mutedFg)]}>{label}</Text>
					<Text modifiers={[font({ textStyle: 'footnote', design: 'monospaced' }), ink(color.fg), lineLimit(2), truncationMode('middle')]}>{text}</Text>
					{note ? <Hint>{note}</Hint> : null}
				</VStack>
				<Spacer />
				<Image systemName={copied ? 'checkmark' : 'doc.on.doc'} size={15} color={copied ? color.success : color.mutedFg} />
			</HStack>
		</Button>
	);
}

/** A row with more to do on it: a swipe shows it. The row's own tap has to offer the same. */
export const SwipeRow = ({ actions, children }: { actions: { title: string; destructive?: boolean; run: () => void }[]; children: ReactNode }) => (
	<SwipeActions>
		{children}
		<SwipeActions.Actions allowsFullSwipe={false}>
			{actions.map((a) => <Button key={a.title} label={a.title} onPress={a.run} modifiers={a.destructive ? [tint(color.destructive as string)] : undefined} />)}
		</SwipeActions.Actions>
	</SwipeActions>
);

/** A row that opens a menu. */
export const MenuRow = ({ title, icon, items }: { title: string; icon: SFSymbol; items: MenuItem[] }) => (
	// Over the row's whole width: on its own only the words would open it.
	<Menu label={<Label title={title} systemImage={icon} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), whole]} />}>
		<Items items={items} />
	</Menu>
);

/** Something that was added, with a cross that takes it away again. */
export const ItemRow = ({ title, icon, mono, busy, retry, removes, onRemove }: { title: string; icon?: SFSymbol; mono?: boolean; busy?: boolean; /** It failed: tries again. */ retry?: () => void; /** What the cross does, for VoiceOver. */ removes: string; onRemove?: () => void }) => (
	<HStack>
		{icon ? <Label title={title} systemImage={icon} /> : <Text modifiers={mono ? [code] : []}>{title}</Text>}
		<Spacer />
		{retry ? <Button label="Try again" onPress={retry} modifiers={[buttonStyle('borderless')]} /> : busy && <ProgressView />}
		{onRemove && <Button label="Remove" systemImage="xmark.circle.fill" onPress={onRemove} modifiers={[labelStyle('iconOnly'), buttonStyle('borderless'), ink(color.mutedFg), accessibilityLabel(removes)]} />}
	</HStack>
);

/** A day and a time, not before `from`. */
export const DateTimeRow = ({ title, value, from, onChange }: { title: string; value: Date; from: Date; onChange: (d: Date) => void }) => (
	<DatePicker title={title} selection={value} range={{ start: from }} displayedComponents={['date', 'hourAndMinute']} onDateChange={onChange} />
);

const styles = sheet(() => ({ page: { flex: 1, backgroundColor: color.grouped } }));
