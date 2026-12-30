import { useState } from 'react';
import { router } from 'expo-router';
import { isSnoozed, presets } from '@web/snooze.ts';
import { snooze } from '@/state/shelve';
import { ActRow, DateTimeRow, Group, Sheet } from '@/ui/form';
import { threadSheet } from '@/ui/thread-gate';

export const SnoozeSheet = threadSheet(function Snooze({ thread: t }) {
	const [now] = useState(() => new Date());
	const [custom, setCustom] = useState(() => presets[2][1]());

	const pick = (until?: Date) => {
		snooze(t, until);
		router.back();
	};

	return (
		<Sheet action={{ title: 'Set', disabled: custom <= now, run: () => pick(custom) }}>
			<Group>
				{presets.map(([label, date]) => (
					<ActRow key={label} title={label} onPress={() => pick(date())} />
				))}
			</Group>
			<Group title="Snooze until">
				<DateTimeRow title="Date and time" value={custom} from={now} onChange={setCustom} />
			</Group>
			{isSnoozed(t) && (
				<Group>
					<ActRow title="Unsnooze" onPress={() => pick()} />
				</Group>
			)}
		</Sheet>
	);
});
