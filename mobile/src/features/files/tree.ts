export type Entry = { path: string; name: string; depth: number; folder: boolean; open: boolean };

type Folder = { path: string; name: string; folders: Map<string, Folder>; files: string[] };

function tree(paths: string[]): Folder {
	const root: Folder = { path: '', name: '', folders: new Map(), files: [] };
	for (const path of paths) {
		let at = root;
		const parts = path.split('/');
		for (const name of parts.slice(0, -1)) {
			let next = at.folders.get(name);
			if (!next) at.folders.set(name, (next = { path: at.path ? `${at.path}/${name}` : name, name, folders: new Map(), files: [] }));
			at = next;
		}
		at.files.push(path);
	}
	return root;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** The checkout as rows: folders first, each open one followed by what is in it. A folder holding only a folder shares its row. */
export function entries(paths: string[], open: Record<string, boolean>): Entry[] {
	const rows: Entry[] = [];
	const add = (folder: Folder, depth: number) => {
		for (let f of [...folder.folders.values()].sort((a, b) => byName(a.name, b.name))) {
			let name = f.name;
			while (!f.files.length && f.folders.size === 1) {
				[f] = f.folders.values();
				name += `/${f.name}`;
			}
			rows.push({ path: f.path, name, depth, folder: true, open: !!open[f.path] });
			if (open[f.path]) add(f, depth + 1);
		}
		const files = folder.files.map((path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) }));
		for (const f of files.sort((a, b) => byName(a.name, b.name))) rows.push({ ...f, depth, folder: false, open: false });
	};
	add(tree(paths), 0);
	return rows;
}

/** The files whose path has every word typed, those named like it first. */
export function search(paths: string[], text: string): string[] {
	const words = text.toLowerCase().split(/\s+/).filter(Boolean);
	const hits = paths.filter((p) => words.every((w) => p.toLowerCase().includes(w)));
	const named = (p: string) => words.some((w) => p.slice(p.lastIndexOf('/') + 1).toLowerCase().includes(w));
	return [...hits.filter(named), ...hits.filter((p) => !named(p))];
}
