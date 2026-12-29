// The built-in profiles' texts; the fake agent names the first line of the one it was started with in its reply.
import { readFileSync } from 'node:fs';

export const builtin = (name: string) => readFileSync(new URL(`../../cmd/runner/profiles/${name}.md`, import.meta.url), 'utf8').split('\n')[0];
