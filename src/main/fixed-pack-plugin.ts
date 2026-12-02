import { handleFixedPack } from '../ipc/packs.js';
import type { PackResult } from '../shared/contracts/packs.js';
import { FIXED_PACK_PLUGIN } from '../shared/plugins/builtin.js';
import type { FixedPackCoordinator } from '../services/packs/coordinator.js';

interface PreviewRequest {
  senderId: number;
  traceId: string;
  input: unknown;
  trusted(): boolean;
  choose(signal: AbortSignal): Promise<string | undefined>;
}

type PreviewHandler = (request: PreviewRequest) => Promise<PackResult>;
type RegisterPreview = (channel: typeof FIXED_PACK_PLUGIN.channel, handler: PreviewHandler) => () => void;

/** Keeps the previous activation reserved until its requests drain. */
export class FixedPackPlugin {
  private active: { coordinator: FixedPackCoordinator; unregister: () => void } | undefined;
  private draining: Promise<void> | undefined;

  constructor(
    private readonly createCoordinator: () => FixedPackCoordinator | undefined,
    private readonly register: RegisterPreview,
  ) {}

  /** Advertises the capability only after successful registration. */
  get capabilities(): readonly (typeof FIXED_PACK_PLUGIN.capability)[] {
    return this.active ? [FIXED_PACK_PLUGIN.capability] : [];
  }

  /** Activates once; reports unavailable while draining or without a worker. */
  activate(): boolean {
    if (this.active) return true;
    if (this.draining) return false;
    const coordinator = this.createCoordinator();
    if (!coordinator) return false;
    const unregister = this.register(FIXED_PACK_PLUGIN.channel, request => {
      const { input, traceId, senderId, trusted, choose } = request;
      return handleFixedPack(input, trusted(), traceId, requestId => {
        if (this.active?.coordinator !== coordinator) throw new Error('UNAVAILABLE');
        return coordinator.inspect(senderId, requestId, trusted, choose);
      });
    });
    this.active = { coordinator, unregister };
    return true;
  }

  /** Revokes an active request when its document is no longer authorized. */
  removeSender(senderId: number): void {
    this.active?.coordinator.removeSender(senderId);
  }

  /** Revokes new calls immediately, then waits for the outstanding work. */
  deactivate(): Promise<void> {
    const activation = this.active;
    if (!activation) return this.draining ?? Promise.resolve();
    this.active = undefined;
    this.draining = activation.coordinator.drain().finally(() => { this.draining = undefined; });
    activation.unregister();
    return this.draining;
  }
}
