// What the agent can run on, and how many tries a prompt gets. Shared with the mobile app.

// The first is the default, as in the API. Threads and saved defaults may name one that is no longer here.
export const models = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'];
/** A model's name where there is little room. */
export const shortModel = (m: string) => m.replace(/^claude-/, '');
export const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
type Option<T> = readonly [value: T, label: string];
/** The options as [value, text]. A value that is no longer offered, as an old model, stays the one picked. */
export function choices<T>(options: readonly (T | Option<T>)[], value: T): Option<T>[] {
	const all = options.map((o) => (Array.isArray(o) ? (o as unknown as Option<T>) : ([o as T, String(o)] as const)));
	return !value || all.some(([v]) => v === value) ? all : [[value, String(value)], ...all];
}
// How many threads to start with one prompt; "Each model" races the models.
export const tryOptions = ['1 try', '2 tries', '3 tries', '4 tries', 'Each model'];
export const raceTries = (choice: string, model: string, effort: string) =>
	choice === 'Each model'
		? models.map((model) => ({ model, effort }))
		: Array.from({ length: parseInt(choice) || 1 }, () => ({ model, effort }));
