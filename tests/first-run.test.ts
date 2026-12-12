import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { InstanceSummary } from '../src/shared/contracts/instances.js';
import { firstRunStatus } from '../src/ui/first-run.js';
import type { FirstRunInput } from '../src/ui/first-run.js';

const installed: InstanceSummary = { instanceId: 'instance-existing', displayName: 'Existing world', mcVersionId: '1.20.1',
  state: 'ready', revision: 1, isolation: 'inherit' };
const fixture = (): FirstRunInput => ({ settings: { revision: 7, rootId: 'root-existing', javaId: 'java-existing', memoryMiB: 4096, isolationDefault: false, theme: 'system' },
  rootId: 'root-existing', accountId: 'account-existing', accounts: [{ accountId: 'account-existing', kind: 'offline', displayName: 'Existing', gameName: 'Existing', ready: true }],
  instanceId: installed.instanceId, instances: [installed], instancesComplete: true });

test('unread settings do not classify a returning player as configured or new', () => {
  const input = fixture(); input.settings = undefined;
  assert.deepEqual(firstRunStatus(input), { loaded: false, rootSelected: false, accountSelected: false, javaRegistered: false, game: 'checking', canContinue: false });
});
test('guide preserves existing root, profile, Java and preferences exactly', () => {
  const input = fixture(); const before = structuredClone(input);
  assert.deepEqual(firstRunStatus(input), { loaded: true, rootSelected: true, accountSelected: true, javaRegistered: true, game: 'ready', canContinue: true });
  assert.deepEqual(input, before);
});
test('automatic Java preparation remains optional and is never represented as registered Java', () => {
  const input = fixture(); delete input.settings!.javaId;
  assert.equal(firstRunStatus(input).javaRegistered, false);
  assert.equal(firstRunStatus(input).canContinue, true);
});
test('stale selected account and unavailable profile do not complete preparation', () => {
  const input = fixture(); input.accountId = 'removed';
  assert.equal(firstRunStatus(input).accountSelected, false);
  input.accountId = 'account-existing'; input.accounts = [{ ...input.accounts[0]!, ready: false }];
  assert.equal(firstRunStatus(input).canContinue, false);
});
test('stored root preference does not substitute for the current selected root', () => {
  const input = fixture(); input.rootId = undefined;
  assert.equal(firstRunStatus(input).rootSelected, false);
  assert.equal(firstRunStatus(input).canContinue, false);
});

test('a first install is offered only after checking the selected library', () => {
  const input = { ...fixture(), instances: [], instancesComplete: false };
  assert.equal(firstRunStatus(input).game, 'checking');
  input.instancesComplete = true;
  const status = firstRunStatus(input);
  assert.equal(status.game, 'install');
  assert.equal(status.canContinue, false);
});

test('unfinished installations do not complete preparation', () => {
  for (const state of ['installing', 'failed', 'cancelled', 'needsRecovery'] as const) {
    const status = firstRunStatus({ ...fixture(), instances: [{ ...installed, state }] });
    assert.equal(status.game, state === 'installing' ? 'installing' : 'install');
    assert.equal(status.canContinue, false);
  }
});

test('an explicit missing or unavailable choice requires reselection even with another ready install', () => {
  const input = fixture();
  input.instanceId = 'previous-attempt';
  input.instancesComplete = false;
  assert.equal(firstRunStatus(input).game, 'checking');
  input.instancesComplete = true;
  assert.equal(firstRunStatus(input).game, 'select');
  for (const state of ['failed', 'cancelled', 'needsRecovery'] as const) {
    input.instances = [installed, { ...installed, instanceId: input.instanceId, state }];
    const status = firstRunStatus(input);
    assert.equal(status.game, 'select');
    assert.equal(status.canContinue, false);
  }
  input.instanceId = installed.instanceId;
  assert.equal(firstRunStatus(input).canContinue, true);
});
