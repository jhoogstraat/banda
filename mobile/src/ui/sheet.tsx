import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Form, Host, HStack, Picker, ProgressView, Section, Spacer, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { accessibilityLabel, background, font, foregroundStyle, lineLimit, listRowBackground, scrollContentBackground, scrollDismissesKeyboard, tag, tint } from '@expo/ui/swift-ui/modifiers';
import { router, Stack, type Href } from 'expo-router';
import { color } from './theme';

// What the sheets share: a SwiftUI form in the app's colors, with Close on the left and what it does on the right.

type SheetProps = {
	/** Nothing yet: it loads, unless there is an error. */
	children?: ReactNode;
	/** What the sheet is for, e.g. "Fork". Without one, changes apply as they are made. */
	action?: { title: string; busy?: boolean; disabled?: boolean; run: () => void };
	error?: string;
	/** What to do about the error. */
	fix?: ReactNode;
};

export function Sheet({ children, action, error, fix }: SheetProps) {
	const off = action?.disabled || action?.busy;
	return (
		<>
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
			</Stack.Toolbar>
			{action && (
				<Stack.Toolbar placement="right">
					{/* A filled button that is off is gray on gray. */}
					<Stack.Toolbar.Button variant={off ? 'plain' : 'prominent'} tintColor={color.fg} disabled={off} onPress={action.run}>
						{action.title}
					</Stack.Toolbar.Button>
				</Stack.Toolbar>
			)}
			<Host style={styles.fill}>
				<Form modifiers={[scrollContentBackground('hidden'), background(color.grouped), tint(color.fg), scrollDismissesKeyboard('interactively')]}>
					{!!error && (
						<Group>
							<Text modifiers={[foregroundStyle(color.destructive)]}>{error}</Text>
							{fix}
						</Group>
					)}
					{children ??
						(!error && (
							<Section modifiers={[listRowBackground('clear')]}>
								<HStack>
									<Spacer />
									<ProgressView />
									<Spacer />
								</HStack>
							</Section>
						))}
				</Form>
			</Host>
		</>
	);
}

/** A form's section on the app's card color. */
export const Group = ({ title, note, children }: { title?: string; note?: string; children: ReactNode }) => (
	<Section
		header={title ? <Text modifiers={[foregroundStyle(color.mutedFg)]}>{title}</Text> : undefined}
		footer={note ? <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle(color.mutedFg)]}>{note}</Text> : undefined}
		modifiers={[listRowBackground(color.card)]}
	>
		{children}
	</Section>
);

/** One of a few values, as a menu on a form's row. */
export const Choice = ({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) => (
	<Picker label={label} selection={value} onSelectionChange={(v) => v !== value && onChange(v)}>
		{/* A thread may run on a model that is no longer offered. */}
		{(options.includes(value) ? options : [value, ...options]).map((o) => (
			<Text key={o} modifiers={[tag(o)]}>
				{o}
			</Text>
		))}
	</Picker>
);

/** A text field's placeholder: the system's own is too pale to read. */
export const Hint = ({ children }: { children: string }) => (
	<TextField.Placeholder>
		<Text modifiers={[foregroundStyle(color.mutedFg)]}>{children}</Text>
	</TextField.Placeholder>
);

/** Text that grows from `min` to `max` lines as it is written. */
export function Prose({ value, placeholder, min = 3, max = 10, onChange, focus }: { value: string; placeholder: string; min?: number; max?: number; onChange: (text: string) => void; focus?: boolean }) {
	const text = useNativeState(value); // the field's own: typing doesn't wait for a render
	return (
		<TextField text={text} onTextChange={onChange} axis="vertical" autoFocus={focus} modifiers={[lineLimit({ min, max }), accessibilityLabel(placeholder)]}>
			<Hint>{placeholder}</Hint>
		</TextField>
	);
}

/** Closes the sheet and opens a page in its place. */
export function leaveFor(href: Href) {
	router.dismiss();
	router.push(href);
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
