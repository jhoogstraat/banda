// Short texts for people and times. Shared with the mobile app.
import { timestampDate, timestampMs, type Timestamp } from '@bufbuild/protobuf/wkt';

export const initials = (name: string) =>
	(name.match(/[\p{L}\p{N}]+/gu) ?? [])
		.slice(0, 2)
		.map((w) => w[0])
		.join("")
		.toUpperCase();

/** A person keeps their color everywhere, so faces are told apart before names are read. */
export const faceColor = (name: string) => `hsla(${[...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 0)}, 55%, 52%, 0.3)`;

// Relative age of a timestamp: "now", "5m", "2h", "3d".
export function ago(ts?: Timestamp, now = Date.now()) {
	const s = ts ? (now - timestampMs(ts)) / 1000 : 0;
	const [unit, size] = (
		[["d", 86400], ["h", 3600], ["m", 60]] as const
	).find(([, n]) => s >= n) ?? ["", 0];
	return unit ? Math.floor(s / size) + unit : "now";
}

/** Dollars to the cent; below a cent, the digits that say how little. */
export const usd = (n: number) =>
	new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: n > 0 && n < 0.01 ? 4 : 2 }).format(n);

/** ago as words: "just now", "2h ago". */
export function since(ts?: Timestamp, now?: number) {
	const a = ago(ts, now);
	return a === "now" ? "just now" : `${a} ago`;
}

/** The date and time an age stands for, to hover over. */
export const exactly = (ts?: Timestamp) => ts && timestampDate(ts).toLocaleString();
