import { useState } from 'react';
import { DatePickerDialog } from '@expo/ui/jetpack-compose';
import { IconButton } from './button';
import { Chip } from './chip';
import { Host } from './native';
import { Row } from './stack';

/** A calendar speaks of days in UTC, the app of the phone's. */
export const dayOf = (utc: Date, time = new Date(0, 0)) => new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), time.getHours(), time.getMinutes());
export const utcOf = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));

/** A day to search from or to: a chip that opens the system's calendar, with a cross once it is set. */
export function DateChip({ label, value, onPick }: { label: string; value?: Date; onPick: (d?: Date) => void }) {
	const [open, setOpen] = useState(false);
	const text = value && `${label} ${value.toLocaleDateString([], { dateStyle: 'medium' })}`;
	return (
		<Row gap={0}>
			<Chip label={text ?? label} selected={!!value} trailing="calendar" onPress={() => setOpen(true)} />
			{value && <IconButton icon="xmark" size={14} label={`Clear ${label}`} onPress={() => onPick()} />}
			{open && (
				<Host style={{ position: 'absolute' }}>
					<DatePickerDialog
						initialDate={utcOf(value ?? new Date()).toISOString()}
						onDateSelected={(d) => (setOpen(false), onPick(dayOf(d)))}
						onDismissRequest={() => setOpen(false)}
					/>
				</Host>
			)}
		</Row>
	);
}
