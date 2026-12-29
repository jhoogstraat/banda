import { DatePicker, Host } from '@expo/ui/swift-ui';
import { datePickerStyle, labelsHidden } from '@expo/ui/swift-ui/modifiers';
import { StyleSheet, View } from 'react-native';
import { Chip, ChoiceMenu, IconButton, space, Text } from '@/ui';

/** A filter with its choices in a native menu; filled while it narrows the search. The first option is "any". */
export const MenuChip = ({ label, value, options, onPick }: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void }) => (
	<ChoiceMenu value={value} options={options} onPick={onPick}>
		<Chip label={options.find(([v]) => v === value)?.[1] ?? value} accessibilityLabel={`${label}: ${options.find(([v]) => v === value)?.[1] ?? value}`} selected={!!value} trailing="chevron.up.chevron.down" />
	</ChoiceMenu>
);

/** A day to search from or to: a chip until it is set, then the system's date picker. */
export function DateChip({ label, value, onPick }: { label: string; value?: Date; onPick: (d?: Date) => void }) {
	if (!value) return <Chip label={label} trailing="calendar" onPress={() => onPick(new Date())} />;
	return (
		<View style={styles.date}>
			<Text kind="sub" tone="muted">
				{label}
			</Text>
			<Host matchContents>
				<DatePicker title={label} selection={value} displayedComponents={['date']} onDateChange={onPick} modifiers={[datePickerStyle('compact'), labelsHidden()]} />
			</Host>
			<IconButton icon="xmark" size={11} label={`Clear ${label}`} onPress={() => onPick()} style={styles.clear} />
		</View>
	);
}

const styles = StyleSheet.create({
	date: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
	clear: { width: 28, height: 28 }
});
