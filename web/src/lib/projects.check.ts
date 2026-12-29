// Run with: node web/src/lib/projects.check.ts
import assert from 'node:assert/strict';
import { matches, noRepo } from './projects.ts';

const t = { title: 'Fix the login', repoUrl: 'https://github.com/acme/shop.git' };
const found = (text: string, project = '') => matches(t, { project, text });

// By title or the project's name, not by its host: "github" isn't in every thread.
assert.ok(found('LOGIN') && found(' shop ') && found('acme/sh') && found(''));
assert.ok(!found('github') && !found('https') && !found('.git'));
assert.ok(found('', t.repoUrl) && !found('', noRepo) && !found('login', noRepo));
assert.ok(matches({ title: '', repoUrl: '' }, { project: noRepo, text: 'no repo' }));
console.log('ok');
