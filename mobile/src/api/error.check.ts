// Run with: node mobile/src/api/error.check.ts
import assert from 'node:assert/strict';
import { Code, ConnectError } from '@connectrpc/connect';
import { errorText, refusal } from './error.ts';

assert.equal(refusal(new ConnectError('sign in first', Code.Unauthenticated)), 'signedOut');
// An app that is too old is not signed out: it finds its session after the update.
assert.equal(refusal(new ConnectError('Update the Banda app', Code.FailedPrecondition)), 'outdated');
for (const other of [new ConnectError('the environment is not running', Code.FailedPrecondition), new ConnectError('no', Code.PermissionDenied), new TypeError('fetch failed: offline')]) assert.equal(refusal(other), undefined);
assert.equal(errorText(new TypeError('fetch failed: offline')), 'offline');
assert.equal(errorText(new TypeError('fetch failed: java.net.ConnectException: Failed to connect to banda.example/10.0.0.1:443')), 'Can’t reach Banda. Check the connection.');
console.log('ok');
