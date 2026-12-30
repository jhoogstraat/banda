import { useRef } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';
import { AlertDialog, Column, ListItem, ModalBottomSheet, OutlinedTextField, Text, TextButton, useNativeState, type ModalBottomSheetRef } from '@expo/ui/jetpack-compose';
import { clickable, fillMaxWidth, padding, semantics, verticalScroll } from '@expo/ui/jetpack-compose/modifiers';
import { createStore, useStore } from '@/state/store';
import { Glyph, Host, unsaved, useLeft } from './native';
import type { MenuItem } from './menu';
import { color } from './theme';

// Material's dialogs, asked for from anywhere (confirm, ask, choose) and drawn here, over whatever page is open. One at a
// time: the next waits for the one before.
type Asked =
	| { is: 'confirm'; title: string; message?: string; action: string; destructive?: boolean; /** Nothing to choose: without Cancel. */ alone?: boolean; done: (yes: boolean) => void }
	| { is: 'ask'; title: string; message?: string; action: string; text: string; secret?: boolean; then: (text: string) => void }
	| { is: 'choose'; title?: string; groups: MenuItem[][] };

const store = createStore({ queue: [] as (Asked & { id: number })[] });
let count = 0;
export const open = (asked: Asked) => store.set({ queue: [...store.get().queue, { ...asked, id: ++count }] });
/** Keeps what is typed, for when it is drawn anew. */
const typed = (id: number, text: string) => store.set({ queue: store.get().queue.map((d) => (d.id === id && d.is === 'ask' ? { ...d, text } : d)) });
/** False when it is closed already: the second of two quick taps. */
function close(id: number) {
	const { queue } = store.get();
	const left = queue.filter((d) => d.id !== id);
	store.set({ queue: left });
	return left.length < queue.length;
}

export function Dialogs() {
	const asked = useStore(store, (s) => s.queue[0]);
	const scheme = useColorScheme(); // one that is open is drawn anew when it changes
	if (!asked) return null;
	const end = () => close(asked.id);
	return (
		<Host key={`${asked.id} ${scheme}`} style={styles.nowhere} pointerEvents="none">
			{asked.is === 'confirm' ? <Confirm {...asked} end={end} /> : asked.is === 'ask' ? <Ask {...asked} end={end} /> : <Choose {...asked} end={end} />}
		</Host>
	);
}

type Of<K> = Extract<Asked, { is: K }> & { id: number; end: () => boolean };

const Words = ({ title, message }: { title: string; message?: string }) => (
	<>
		<AlertDialog.Title>
			<Text style={{ typography: 'headlineSmall' }}>{title}</Text>
		</AlertDialog.Title>
		{message ? (
			<AlertDialog.Text>
				<Text color={color.mutedFg}>{message}</Text>
			</AlertDialog.Text>
		) : null}
	</>
);

const Cancel = ({ onPress }: { onPress: () => void }) => (
	<AlertDialog.DismissButton>
		<TextButton onClick={onPress}>
			<Text>Cancel</Text>
		</TextButton>
	</AlertDialog.DismissButton>
);

function Confirm({ title, message, action, destructive, alone, done, end }: Of<'confirm'>) {
	const answer = (yes: boolean) => void (end() && done(yes));
	return (
		<AlertDialog onDismissRequest={() => answer(false)}>
			<Words title={title} message={message} />
			<AlertDialog.ConfirmButton>
				<TextButton onClick={() => answer(true)} colors={{ contentColor: destructive ? color.destructive : color.fg }}>
					<Text style={{ fontWeight: '600' }}>{action}</Text>
				</TextButton>
			</AlertDialog.ConfirmButton>
			{!alone && <Cancel onPress={() => answer(false)} />}
		</AlertDialog>
	);
}

function Ask({ id, title, message, action, text, secret, then, end }: Of<'ask'>) {
	const value = useNativeState(text);
	const caret = useNativeState({ start: text.length, end: text.length });
	const save = (t = text) => void (t.trim() && end() && then(t));
	return (
		<AlertDialog onDismissRequest={end}>
			<AlertDialog.Title>
				<Text style={{ typography: 'headlineSmall' }}>{title}</Text>
			</AlertDialog.Title>
			<AlertDialog.Text>
				<Column verticalArrangement={{ spacedBy: 16 }}>
					{message ? <Text color={color.mutedFg}>{message}</Text> : null}
					<OutlinedTextField
						autoFocus
						singleLine
						value={value}
						selection={caret}
						onValueChange={(t) => typed(id, t)}
						visualTransformation={secret ? 'password' : 'none'}
						keyboardOptions={{ keyboardType: secret ? 'password' : 'text', capitalization: secret ? 'none' : 'sentences', autoCorrectEnabled: !secret, imeAction: 'done' }}
						keyboardActions={{ onDone: save }}
						modifiers={secret ? [fillMaxWidth(), semantics(unsaved)] : [fillMaxWidth()]}
					/>
				</Column>
			</AlertDialog.Text>
			<AlertDialog.ConfirmButton>
				<TextButton enabled={!!text.trim()} onClick={() => save()}>
					<Text style={{ fontWeight: '600' }}>{action}</Text>
				</TextButton>
			</AlertDialog.ConfirmButton>
			<Cancel onPress={end} />
		</AlertDialog>
	);
}

/** Things to do, from below: near the thumb, with room for their words. */
function Choose({ title, groups, end }: Of<'choose'>) {
	const sheet = useRef<ModalBottomSheetRef>(null);
	useLeft(end);
	const picked = useRef(false); // the rows can be tapped until it is down
	const pick = (a: MenuItem) => {
		if (picked.current) return;
		picked.current = true;
		void sheet.current?.hide().finally(end);
		a.run();
	};
	return (
		<ModalBottomSheet ref={sheet} onDismissRequest={end} skipPartiallyExpanded containerColor={color.card} contentColor={color.fg}>
			<Column modifiers={[fillMaxWidth(), verticalScroll(), padding(0, 0, 0, 16)]}>
				{title ? (
					<Text style={{ typography: 'titleMedium' }} modifiers={[padding(16, 0, 16, 8)]}>
						{title}
					</Text>
				) : null}
				{groups.flat().map((a) => {
					const ink = a.disabled ? color.faint : a.destructive ? color.destructive : color.fg;
					return (
						<ListItem key={a.id ?? a.title} colors={{ containerColor: color.card }} modifiers={a.disabled ? [] : [clickable(() => pick(a))]}>
							{a.icon && <ListItem.LeadingContent><Glyph name={a.icon} tint={ink} /></ListItem.LeadingContent>}
							<ListItem.HeadlineContent><Text color={ink}>{a.title}</Text></ListItem.HeadlineContent>
						</ListItem>
					);
				})}
			</Column>
		</ModalBottomSheet>
	);
}

const styles = StyleSheet.create({ nowhere: { position: 'absolute', width: 1, height: 1 } });
