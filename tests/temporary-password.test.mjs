import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishTemporaryPassword } from '../src/temporary-password.ts';

function fixture(overrides = {}) {
  const calls = [];
  const options = {
    current: 'temporary!', next: 'new-password!', confirmation: 'new-password!',
    alreadyChanged: false, sessionIsCurrent: () => true,
    reauthenticate: async () => { calls.push('reauthenticate'); },
    change: async () => { calls.push('change'); },
    onChanged: () => { calls.push('changed'); },
    complete: async () => { calls.push('complete'); },
    ...overrides,
  };
  return { calls, options };
}
test('reauthenticates before updating password and clears flag only after success', async () => {
  const { calls, options } = fixture();
  await finishTemporaryPassword(options);
  assert.deepEqual(calls, ['reauthenticate', 'change', 'changed', 'complete']);
});
test('wrong password never changes password or clears flag', async () => {
  const { calls, options } = fixture({ reauthenticate: async () => { throw Error('invalid credential'); } });
  await assert.rejects(finishTemporaryPassword(options), /invalid credential/);
  assert.deepEqual(calls, []);
});
test('unconfirmed and reused passwords never reach Firebase', async () => {
  for (const overrides of [{ confirmation: 'different' }, { next: 'temporary!', confirmation: 'temporary!' }, { next: 'short', confirmation: 'short' }, { current: '' }]) {
    const { calls, options } = fixture(overrides);
    await assert.rejects(finishTemporaryPassword(options));
    assert.deepEqual(calls, []);
  }
});
test('password update failure leaves mandatory change flag intact', async () => {
  const { calls, options } = fixture({ change: async () => { throw Error('update failed'); } });
  await assert.rejects(finishTemporaryPassword(options), /update failed/);
  assert.deepEqual(calls, ['reauthenticate']);
});
test('profile update can be retried without changing password a second time', async () => {
  const { calls, options } = fixture({ complete: async () => { throw Error('offline'); } });
  await assert.rejects(finishTemporaryPassword(options), /offline/);
  assert.deepEqual(calls, ['reauthenticate', 'change', 'changed']);
  const retry = fixture({ alreadyChanged: true, current: '', next: '', confirmation: '' });
  await finishTemporaryPassword(retry.options);
  assert.deepEqual(retry.calls, ['complete']);
});
test('a changed account is rejected before writing password or profile', async () => {
  let active = true;
  const { calls, options } = fixture({ sessionIsCurrent: () => active, reauthenticate: async () => { active = false; } });
  await assert.rejects(finishTemporaryPassword(options), /session changed/);
  assert.deepEqual(calls, []);
});
