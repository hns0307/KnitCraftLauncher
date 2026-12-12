import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { TargetAdapter } from '../src/ipc/task-targets.js';
import { DistributionObservationOwner } from '../src/main/distribution-observation.js';
import { DistributionRunnerError } from '../src/services/distribution/runner.js';
import { DistributionStore } from '../src/services/distribution/store.js';
import { DistributionTransactionError } from '../src/services/distribution/transaction-record.js';
import type { ModInstallTaskService } from '../src/services/mods/install-tasks.js';
import type { ModTaskService } from '../src/services/mods/tasks.js';
import { InstanceContractError } from '../src/shared/contracts/instances.js';
import { modReadyInstance } from './fixtures/mod-ready-instance.js';
import { admittedExecutionFixture } from './helpers/distribution-admitted-execution-fixture.js';
import { nativeDistribution } from './helpers/platform.js';

test('the application owner reconciles persisted admissions before exposing task and target observations', nativeDistribution, async () => {
  const fixture = await admittedExecutionFixture();
  const { rootId, instanceId, sourceId, packageId, packageVersion } = fixture.plan;
  const directory = path.join(fixture.f.base, 'distribution');
  const owner = new DistributionObservationOwner(fixture.f.base, fixture.client);
  const adapter = new TargetAdapter(fixture.client, {} as ModTaskService, {} as ModInstallTaskService, owner);
  try {
    await fixture.client.writeInstance(instanceId, 0, modReadyInstance(rootId, instanceId));
    const proposalId = randomUUID();
    await fixture.coordinator.prepare(proposalId, { rootId, instanceId, sourceId, packageId, packageVersion });
    const pending = await fixture.f.store.admissions.admit({
      ...await fixture.coordinator.ticket(proposalId), confirmRequestId: randomUUID(),
    });
    assert.equal(pending.phase, 'accepted');
    assert.equal(await fixture.client.get(rootId, pending.taskId), undefined);
    await fixture.f.store.close();
    await rename(fixture.f.metadata, directory);

    const [view, targets] = await Promise.all([
      owner.get(rootId, pending.taskId),
      adapter.handle({
        contractVersion: 1, requestId: randomUUID(),
        payload: { instanceId, kinds: ['distribution-install'], limit: 10 },
      }, true, 1, randomUUID()),
    ]);
    assert.equal(view?.snapshot.state, 'queued');
    assert.ok(targets.ok);
    assert.equal(targets.data.items.length, 2);
    const projected = targets.data.items.find(row => row.task.taskId === pending.taskId);
    assert.deepEqual(projected?.task, view?.snapshot);
    assert.equal((await owner.list(rootId)).length, 2);
    const update = fixture.client.update.bind(fixture.client);
    let writes = 0;
    fixture.client.update = async (...args) => {
      writes++;
      await update(...args);
      throw new Error('lost cancellation acknowledgement');
    };
    const executionCancels: string[] = [];
    const runtime = { cancel: async (taskId: string) => { executionCancels.push(taskId); } };
    const unexpectedFallback = async () => assert.fail('Distribution task reached the game task owner');
    await owner.cancel(rootId, pending.taskId, runtime, unexpectedFallback);
    await owner.cancel(rootId, pending.taskId, runtime, unexpectedFallback);
    assert.deepEqual(executionCancels, []);
    assert.equal(writes, 1);
    assert.equal((await owner.get(rootId, pending.taskId))?.snapshot.state, 'cancelled');
    await assert.rejects(fixture.client.claimDistributionTask(rootId, proposalId, pending.inputDigest, pending.taskId), { code: 'NEEDS_RECOVERY' });

    const prior = await fixture.client.get(rootId, fixture.accepted.taskId);
    assert.equal(prior?.execution.state, 'queued');
    const binding = (await fixture.client.readDistributionTaskProjections(rootId)).find(row => row.task.taskId === fixture.accepted.taskId);
    assert.ok(binding);
    await fixture.client.claimDistributionTask(rootId, binding.proposalId, binding.payloadDigest, binding.task.taskId);
    const runningId = binding.task.taskId;
    await assert.rejects(owner.cancel(rootId, runningId, undefined, unexpectedFallback), { code: 'INVALID_TASK_STATE' });
    await owner.cancel(rootId, runningId, runtime, unexpectedFallback);
    for (const [failure, code] of [
      [new DistributionRunnerError('CANCEL_TOO_LATE'), 'CANCEL_TOO_LATE'],
      [new DistributionTransactionError('CANCEL_TOO_LATE'), 'CANCEL_TOO_LATE'],
      [new DistributionRunnerError('NEEDS_RECOVERY'), 'NEEDS_RECOVERY'],
      [new Error('CANCEL_TOO_LATE'), 'NEEDS_RECOVERY'],
    ] as const) {
      const rejectedRuntime = { cancel: async () => { throw failure; } };
      await assert.rejects(owner.cancel(rootId, runningId, rejectedRuntime, unexpectedFallback), { name: 'InstanceContractError', code });
    }

    const game = await fixture.client.accept(rootId, randomUUID(), 'launch', 'a'.repeat(64));
    const gameError = new InstanceContractError('INVALID_TASK_STATE');
    await assert.rejects(owner.cancel(rootId, game.taskId, runtime, async () => { throw gameError; }), error => error === gameError);
    assert.deepEqual(executionCancels, [runningId]);
    assert.equal((await owner.get(rootId, binding.task.taskId))?.snapshot.state, 'running');
    assert.equal(writes, 1);
    await assert.rejects(owner.list(randomUUID()), { code: 'ROOT_UNAVAILABLE' });
    await owner.close();
    await assert.rejects(owner.list(rootId), { code: 'UNAVAILABLE' });
    const reopened = await DistributionStore.open(directory);
    try {
      assert.equal((await reopened.admissions.readByTask(pending.taskId))?.phase, 'projected');
      assert.equal(await reopened.journals.read(proposalId), undefined);
    } finally { await reopened.close(); }
  } finally {
    adapter.close();
    try { await owner.close(); } finally { await fixture.close(); }
  }
});
