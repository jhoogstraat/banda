import { errorText } from '../api/error.ts';

export type CallState = {
	/** The key of the call that runs; undefined while none does. */
	running?: string;
	/** What the last one failed with. */
	error: string;
};
export type CallOptions = {
	/** Says which of several buttons is busy. */
	key?: string;
	/** Stays busy after it worked, until the event that settles what was answered takes the buttons away. */
	stay?: boolean;
	/** Runs next to one that runs already: for a value that is set, not for an action that happens twice. */
	always?: boolean;
};

/** Runs one call at a time and shows how it goes. Answers nothing for a second tap, which can come before the next render. */
export function caller(show: (state: CallState) => void) {
	let going = 0;
	let error = '';
	return async <T>(call: () => Promise<T>, { key = '', stay, always }: CallOptions = {}): Promise<{ result: T } | { error: string } | undefined> => {
		if (going && !always) return undefined;
		going++;
		error = '';
		show({ running: key, error });
		try {
			const result = await call();
			if (stay) return { result };
			if (!--going) show({ error });
			return { result };
		} catch (e) {
			error = errorText(e);
			show({ running: --going ? key : undefined, error });
			return { error };
		}
	};
}
