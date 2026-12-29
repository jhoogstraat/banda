import { ConnectError } from '@connectrpc/connect';

/** What a page shows of the API, loaded with `get` and again after each change made through `act`. */
export class Loaded<T> {
	value = $state.raw<T>();
	/** What the last load or change failed with (also the API's validation). */
	error = $state('');
	#get: () => Promise<T>;
	#loads = 0;

	constructor(get: () => Promise<T>) {
		this.#get = get;
		this.load();
	}

	load = async () => {
		const n = ++this.#loads;
		try {
			const value = await this.#get();
			if (n !== this.#loads) return; // an earlier load can answer last, with what was there before
			this.value = value;
			this.error = '';
		} catch (e) {
			this.error = ConnectError.from(e).rawMessage;
		}
	};

	/** Runs a change, then loads again. Whether it worked. */
	act = async (change: Promise<unknown>) => {
		try {
			await change;
		} catch (e) {
			this.error = ConnectError.from(e).rawMessage;
			return false;
		}
		await this.load();
		return true;
	};
}
