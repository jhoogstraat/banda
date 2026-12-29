import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, type ColorValue } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Button, Form, Host, HStack, Image, LabeledContent, Picker, ProgressView, SecureField, Spacer, Text, TextField, useNativeState, VStack } from '@expo/ui/swift-ui';
import {
	accessibilityHidden, accessibilityLabel, autocorrectionDisabled, background, buttonStyle, contentShape, disabled as disabledIf, font, foregroundStyle, frame, keyboardType, lineLimit, labelsHidden, listRowBackground,
	multilineTextAlignment, onSubmit as whenSubmitted, pickerStyle, scrollContentBackground, scrollDismissesKeyboard, shapes, tag, textContentType, textInputAutocapitalization, textSelection, truncationMode
} from '@expo/ui/swift-ui/modifiers';
import { errorText } from '@/api/client';
import { color, haptic, type SFSymbol } from '@/ui';

// Settings pages are the system's own forms (SwiftUI): these are the parts they share, in Banda's colors.

const ink = (c: ColorValue) => foregroundStyle(c as string);
const sub = font({ textStyle: 'subheadline' });
const foot = font({ textStyle: 'footnote' });
const code = font({ textStyle: 'subheadline', design: 'monospaced' });

/** A page of grouped sections that scrolls and makes room for the keyboard. */
export const FormPage = ({ children }: { children: ReactNode }) => (
	<Host style={styles.page} useViewportSizeMeasurement seedColor={color.fg}>
		<Form modifiers={[scrollContentBackground('hidden'), background(color.grouped as string), scrollDismissesKeyboard('interactively')]}>{children}</Form>
	</Host>
);

/** Small text under a section, or a quiet paragraph in it. */
export const Hint = ({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warning' | 'destructive' }) => (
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

/** One or two lines, with a dot for a state. */
export const Line = ({ title, note, dot, mono, selectable }: { title: string; note?: string; dot?: ColorValue; mono?: boolean; selectable?: boolean }) => (
	<HStack spacing={10}>
		{dot && <Image systemName="circle.fill" size={8} color={dot} modifiers={[accessibilityHidden(true)]} />}
		<VStack alignment="leading" spacing={2}>
			<Text modifiers={[ink(color.fg), ...(mono ? [code] : []), ...(selectable ? [textSelection(true)] : [])]}>{title}</Text>
			{note ? <Text modifiers={[sub, ink(color.mutedFg)]}>{note}</Text> : null}
		</VStack>
	</HStack>
);

type GoProps = {
	title: string;
	note?: string;
	value?: string;
	icon?: SFSymbol;
	/** Something there waits on me. */
	attention?: boolean;
	/** What a tap opens, when it isn't a page: a site, a menu. */
	end?: 'site' | 'menu';
	mono?: boolean;
	onPress: () => void;
};
const ends = { site: 'arrow.up.right', menu: 'ellipsis' } as const;

/** A row that opens something. */
export const GoRow = ({ title, note, value, icon, attention, end, mono, onPress }: GoProps) => (
	<Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
		<HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
			{icon && <Image systemName={icon} size={17} color={color.mutedFg} modifiers={[frame({ width: 24 }), accessibilityHidden(true)]} />}
			<VStack alignment="leading" spacing={2}>
				<Text modifiers={[ink(color.fg), ...(mono ? [code] : [])]}>{title}</Text>
				{note ? <Text modifiers={[sub, ink(color.mutedFg)]}>{note}</Text> : null}
			</VStack>
			<Spacer />
			{attention && <Text modifiers={[sub, ink(color.attentionText)]}>Needs you</Text>}
			{value ? <Text modifiers={[ink(color.mutedFg)]}>{value}</Text> : null}
			<Image systemName={end ? ends[end] : 'chevron.right'} size={13} color={end ? color.mutedFg : color.faint} modifiers={[accessibilityHidden(true)]} />
		</HStack>
	</Button>
);

/** A button as its own row, as iOS settings write them. `main`: the page's one filled action. */
export const ActRow = ({ title, icon, destructive, disabled, busy, main, onPress }: { title: string; icon?: SFSymbol; destructive?: boolean; disabled?: boolean; busy?: boolean; main?: boolean; onPress: () => void }) => {
	const tone = main ? color.onPrimary : destructive ? color.destructive : color.fg;
	return (
		<Button onPress={() => (haptic.tap(), onPress())} role={destructive ? 'destructive' : undefined} modifiers={[buttonStyle('plain'), disabledIf(!!(disabled || busy)), ...(main ? [listRowBackground(color.primary as string)] : [])]}>
			<HStack spacing={8} modifiers={[contentShape(shapes.rectangle())]}>
				{main && <Spacer />}
				{busy ? <ProgressView /> : icon && <Image systemName={icon} size={16} color={tone} modifiers={[accessibilityHidden(true)]} />}
				<Text modifiers={[ink(tone), ...(main ? [font({ textStyle: 'body', weight: 'semibold' })] : [])]}>{title}</Text>
				<Spacer />
			</HStack>
		</Button>
	);
};

/** A field with its name in front. It keeps its own text; another `round` empties it. */
export function TextRow({ label, start = '', placeholder, secure, mono, keyboard = 'default', capitals, autoFocus, round = 0, onChange, onSubmit }: {
	label: string;
	start?: string;
	placeholder?: string;
	secure?: boolean;
	mono?: boolean;
	keyboard?: 'default' | 'email-address' | 'url' | 'ascii-capable';
	/** What the keyboard writes in capitals: a person's name, an environment variable. */
	capitals?: 'words' | 'characters';
	autoFocus?: boolean;
	round?: number;
	onChange: (text: string) => void;
	onSubmit?: () => void;
}) {
	const text = useNativeState(start);
	const shown = useRef(round);
	useEffect(() => {
		if (shown.current === round) return;
		shown.current = round;
		text.value = '';
	}, [round, text]);
	const props = {
		text,
		autoFocus,
		onTextChange: onChange,
		modifiers: [
			multilineTextAlignment('trailing'),
			textInputAutocapitalization(capitals ?? 'never'),
			autocorrectionDisabled(true),
			keyboardType(keyboard),
			accessibilityLabel(label),
			...(mono ? [code] : []),
			// Else iOS takes it for a password and offers to keep it in Passwords.
			...(secure ? [textContentType('oneTimeCode')] : []),
			...(onSubmit ? [whenSubmitted(onSubmit)] : [])
		]
	};
	// The system's own placeholder is too pale to read.
	const hint = placeholder ? <Text modifiers={[ink(color.mutedFg)]}>{placeholder}</Text> : null;
	return (
		<LabeledContent label={label}>
			{secure ? (
				<SecureField {...props}>{hint && <SecureField.Placeholder>{hint}</SecureField.Placeholder>}</SecureField>
			) : (
				<TextField {...props}>{hint && <TextField.Placeholder>{hint}</TextField.Placeholder>}</TextField>
			)}
		</LabeledContent>
	);
}

/** One of a few, in the system's menu, or all in view with `inline`. */
export const PickRow = ({ label, value, options, inline, onPick }: { label: string; value: string; options: readonly (readonly [value: string, label: string])[]; inline?: boolean; onPick: (v: string) => void }) => (
	<Picker label={label} selection={value} onSelectionChange={(v: string) => (haptic.pick(), onPick(v))} modifiers={inline ? [pickerStyle('inline'), labelsHidden()] : [pickerStyle('menu')]}>
		{options.map(([v, text]) => (
			<Text key={v} modifiers={[tag(v)]}>
				{text}
			</Text>
		))}
	</Picker>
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
			<HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
				<VStack alignment="leading" spacing={2}>
					<Text modifiers={[sub, ink(color.mutedFg)]}>{label}</Text>
					<Text modifiers={[font({ textStyle: 'footnote', design: 'monospaced' }), ink(color.fg), lineLimit(2), truncationMode('middle')]}>{text}</Text>
					{note ? <Text modifiers={[foot, ink(color.mutedFg)]}>{note}</Text> : null}
				</VStack>
				<Spacer />
				<Image systemName={copied ? 'checkmark' : 'doc.on.doc'} size={15} color={copied ? color.success : color.mutedFg} />
			</HStack>
		</Button>
	);
}

/** Runs changes one at a time: which one runs, and the API's sentence when it failed. True when it went well. */
export function useAct(reload: () => unknown) {
	const [busy, setBusy] = useState('');
	const [error, setError] = useState('');
	async function act(what: string, call: () => Promise<unknown>) {
		setBusy(what);
		setError('');
		try {
			await call();
			haptic.done();
			return true;
		} catch (e) {
			haptic.failed();
			setError(errorText(e));
			return false;
		} finally {
			await reload();
			setBusy('');
		}
	}
	return { busy, error, setError, act };
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: color.grouped } });
