// When a snoozed thread comes back. Shared with the mobile app.
import { timestampDate } from '@bufbuild/protobuf/wkt';
import type { Thread } from './gen/banda/v1/banda_pb.js';

const at = (days: number, hour = 9) => {
	const d = new Date();
	d.setDate(d.getDate() + days);
	d.setHours(hour, 0, 0, 0);
	return d;
};
const later = (h: number) => new Date(Date.now() + h * 3600_000);
export const presets: [string, () => Date][] = [
	['1 hour', () => later(1)],
	['4 hours', () => later(4)],
	['Tomorrow 09:00', () => at(1)],
	['Next Monday 09:00', () => at((8 - new Date().getDay()) % 7 || 7)]
];

export const isSnoozed = (t: Thread) => !!t.snoozedUntil && timestampDate(t.snoozedUntil) > new Date();
