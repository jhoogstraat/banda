import { useState } from 'react';
import { Button, DatePicker } from '@expo/ui/swift-ui';
import { router } from 'expo-router';
import { isSnoozed, presets } from '@web/snooze.ts';
import { snooze } from '@/state/shelve';
import { Group, Sheet } from '@/ui/sheet';
import { useSheetThread } from './sheet-thread';

export function SnoozeSheet() {
	const { thread: t, loadError } = useSheetThread();
	const [now] = useState(() => new Date());
	const [custom, setCustom] = useState(() => presets[2][1]());
	if (!t) return <Sheet error={loadError} />;

	const pick = (until?: Date) => {
		snooze(t, until);
		router.back();
	};

	return (
		<Sheet action={{ title: 'Set', disabled: custom <= now, run: () => pick(custom) }}>
			<Group>
				{presets.map(([label, date]) => (
					<Button key={label} label={label} onPress={() => pick(date())} />
				))}
			</Group>
			<Group title="Snooze until">
				<DatePicker title="Date and time" selection={custom} range={{ start: now }} displayedComponents={['date', 'hourAndMinute']} onDateChange={setCustom} />
			</Group>
			{isSnoozed(t) && (
				<Group>
					<Button label="Unsnooze" onPress={() => pick()} />
				</Group>
			)}
		</Sheet>
	);
}
