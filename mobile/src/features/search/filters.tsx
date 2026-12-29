import { DatePicker, Host } from '@expo/ui/swift-ui';
import { datePickerStyle, labelsHidden } from '@expo/ui/swift-ui/modifiers';
import { Chip, IconButton, Row, space, Text } from '@/ui';

/** A day to search from or to: a chip until it is set, then the system's date picker. */
export function DateChip({ label, value, onPick }: { label: string; value?: Date; onPick: (d?: Date) => void }) {
	if (!value) return <Chip label={label} trailing="calendar" onPress={() => onPick(new Date())} />;
	return (
		<Row gap={space.xs}>
			<Text kind="sub" tone="muted">
				{label}
			</Text>
			<Host matchContents>
				<DatePicker title={label} selection={value} displayedComponents={['date']} onDateChange={onPick} modifiers={[datePickerStyle('compact'), labelsHidden()]} />
			</Host>
			<IconButton icon="xmark" size={11} label={`Clear ${label}`} onPress={() => onPick()} style={{ width: 28, height: 28 }} />
		</Row>
	);
}
