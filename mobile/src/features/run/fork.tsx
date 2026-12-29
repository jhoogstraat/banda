import { useState } from 'react';
import { api } from '@/api/client';
import { composeOf } from '@/state/compose';
import { useStore } from '@/state/store';
import { efforts, models, raceTries, tryOptions } from '@web/options.ts';
import { Choice, Group, leaveFor, Prose, Sheet } from '@/ui/sheet';
import { useSubmit } from '@/ui/use-submit';
import { useSheetThread } from './sheet-thread';

/** Forks a thread (anyone's) into new ones of mine: same changes and conversation, another instruction, model or number of tries. */
export function ForkSheet() {
	const { id, thread: t, loadError } = useSheetThread();
	const { busy, error, submit } = useSubmit();
	const box = composeOf(`${id}.fork`);
	const text = useStore(box, (s) => s.text);
	const [picked, setPicked] = useState<{ model?: string; effort?: string }>({});
	const [tries, setTries] = useState(tryOptions[0]);
	if (!t) return <Sheet error={loadError} />;
	const { model, effort } = { model: t.model, effort: t.effort, ...picked };

	const fork = () =>
		submit(
			async () => {
				const { threads } = await api.fork({ threadId: id, prompt: text, tries: raceTries(tries, model, effort) });
				if (box.get().text === text) box.set({ text: '' });
				return threads;
			},
			(threads) => leaveFor(threads.length > 1 ? `/compare?race=${threads[0].raceId}` : `/t/${threads[0].id}`)
		);

	return (
		<Sheet error={error} action={{ title: 'Fork', busy, run: fork }}>
			<Group
				note={`${
					t.repoUrl ? 'New threads of yours that start from its changes and know its conversation.' : 'New threads of yours that know its conversation. Without a repository its files stay here.'
				} This thread stays as it is.`}
			>
				<Prose value={text} onChange={(text) => box.set({ text })} placeholder="What should the fork do differently? Leave empty to have it sum up where things stand." focus />
			</Group>
			<Group>
				<Choice label="Model" value={model} options={models} onChange={(model) => setPicked({ ...picked, model })} />
				<Choice label="Effort" value={effort} options={efforts} onChange={(effort) => setPicked({ ...picked, effort })} />
				<Choice label="Try N ways" value={tries} options={tryOptions} onChange={setTries} />
			</Group>
		</Sheet>
	);
}
