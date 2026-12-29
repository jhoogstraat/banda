import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, Section, SwipeActions } from '@expo/ui/swift-ui';
import { tint } from '@expo/ui/swift-ui/modifiers';
import { userName } from '@/state/inbox';
import type { SecretInfo } from '@web/gen/banda/v1/banda_pb.js';
import { since } from '@web/format.ts';
import { choose, color, confirm } from '@/ui';
import { ActRow, FormPage, GoRow, Hint, Loading, Problem, TextRow, useAct } from './form';

const validName = (n: string) => /^[A-Z_][A-Z0-9_]*$/.test(n);

type Props = {
	title: string;
	note: string;
	/** A name to start with, e.g. from a thread that needs GIT_TOKEN. */
	start?: string;
	secrets?: SecretInfo[];
	loadError: string;
	reload: () => Promise<unknown>;
	set: (name: string, value: string) => Promise<unknown>;
	remove: (name: string) => Promise<unknown>;
	/** What deleting one does. */
	gone: string;
};

/** Environment variables whose values nobody reads back: names, a new value, delete. Mine or the team's. */
export function SecretsForm({ title, note, start = '', secrets, loadError, reload, set, remove, gone }: Props) {
	const { busy, error, setError, act } = useAct(reload);
	const [name, setName] = useState(start);
	const [value, setValue] = useState('');
	const [added, setAdded] = useState(0);

	async function add() {
		if (!name.trim() || !value) return;
		if (!validName(name.trim())) return setError('Names are environment variables: capital letters, digits and _, not starting with a digit.');
		if (await act('add', () => set(name.trim(), value))) {
			setName('');
			setValue('');
			setAdded(added + 1);
		}
	}
	const replace = (n: string) =>
		Alert.prompt(`New value of ${n}`, undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Save', onPress: (v?: string) => void (v && act(n, () => set(n, v))) }], 'secure-text');
	async function drop(n: string) {
		if (await confirm(`Delete the ${title === 'Secrets' ? '' : 'team '}secret ${n}?`, gone, 'Delete secret', true)) await act(n, () => remove(n));
	}

	return (
		<FormPage>
			<Section title="Add" footer={<Hint>{note}</Hint>}>
				<TextRow round={added} label="Name" start={start} placeholder="NAME" mono keyboard="ascii-capable" capitals="characters" onChange={setName} />
				<TextRow round={added} label="Value" placeholder="value" secure mono onChange={setValue} onSubmit={add} />
				<ActRow title="Add" disabled={!name.trim() || !value} busy={busy === 'add'} onPress={add} />
				<Problem text={error} />
			</Section>
			{!secrets && <Section>{loadError ? <Problem text={loadError} /> : <Loading />}</Section>}
			{!!secrets?.length && (
				<Section title="Set">
					{secrets.map((s) => (
						<SwipeActions key={s.name}>
							<GoRow
								title={s.name}
								note={s.updatedBy ? `Set by ${userName(s.updatedBy)} · ${since(s.updatedAt)}` : `Set · ${since(s.updatedAt)}`}
								end="menu"
								mono
								onPress={() => choose([{ title: 'Replace the value', run: () => replace(s.name) }, { title: 'Delete', destructive: true, run: () => drop(s.name) }], s.name)}
							/>
							<SwipeActions.Actions allowsFullSwipe={false}>
								<Button label="Delete" onPress={() => drop(s.name)} modifiers={[tint(color.destructive as string)]} />
								<Button label="Replace" onPress={() => replace(s.name)} />
							</SwipeActions.Actions>
						</SwipeActions>
					))}
				</Section>
			)}
		</FormPage>
	);
}
