import type { IpcMainInvokeEvent } from 'electron';
import type { Capability, EditionManifest, PluginManifest } from '../shared/plugins/manifest.js';
import { DEFAULT_PLUGIN_APPEARANCE } from '../shared/contracts/plugins.js';
import type { PluginAction, PluginAppearance, PluginBlock, PluginSnapshot } from '../shared/contracts/plugins.js';
import type { PluginSettings } from './plugin-settings.js';
import type { AdditionalTasks } from '../ipc/installer-adapter.js';
import type { ProviderTask } from './task-providers.js';
import type { MainServices, PluginEnvironment } from './plugin-services.js';

type Dispose = (reason: 'disable' | 'rollback' | 'shutdown') => void | Promise<void>;
type OwnerHook = (id: number) => void;
export type PluginHandler = (event: IpcMainInvokeEvent, input: unknown, trusted: () => boolean) => unknown;
type Invocation = (event: IpcMainInvokeEvent, input: unknown) => unknown;
type Diagnostic = { block: PluginBlock; related?: string };
type Service = keyof MainServices;
type ActivePlugin = {
  visible: boolean;
  pendingCommands: number;
  channels: Map<string, () => void>;
  taskKinds: Set<ProviderTask>;
  releaseProviders: (() => void)[];
  disposers: Dispose[];
  ownerHooks: OwnerHook[];
  hideHooks: OwnerHook[];
  busy: (() => boolean)[];
  services: Map<Service, MainServices[Service]>;
  withheld: Set<Capability>;
};

export interface PluginContext {
  readonly environment: PluginEnvironment;
  handle(channel: string, handler: PluginHandler, settledBeforeDisable?: boolean): void;
  onDispose(dispose: Dispose): void;
  registerTasks(kinds: readonly ProviderTask[], provider: AdditionalTasks): void;
  onOwnerRevoked(hook: OwnerHook): void;
  onWindowHidden(hook: OwnerHook): void;
  whileBusy(probe: () => boolean): void;
  /** A configured subset of a declared plugin can publish fewer capabilities. */
  withhold(capability: Capability): void;
  isEnabled(id: string): boolean;
  provide<K extends Service>(key: K, service: MainServices[K]): void;
  get<K extends Service>(key: K): MainServices[K] | undefined;
  require<K extends Service>(key: K): MainServices[K];
}

export interface MainPlugin {
  manifest: PluginManifest;
  entry?: (context: PluginContext) => void | Promise<void>;
}
export class PluginHostError extends Error {
  constructor(readonly block: PluginBlock, readonly related?: string) { super(block); }
}

interface HostOptions {
  environment: PluginEnvironment;
  register(channel: string, invoke: Invocation): () => void;
  authorize(event: IpcMainInvokeEvent): () => boolean;
  settings: PluginSettings;
  safeMode?: boolean;
  save(next: PluginSettings): Promise<void>;
}

/** Orders dependencies and owns the publication, permission and disposal of each activation. */
export class PluginHost {
  private readonly bundled = new Map<string, MainPlugin>();
  private readonly owners = new Map<string, string>();
  private readonly active = new Map<string, ActivePlugin>();
  private readonly diagnostics = new Map<string, Diagnostic>();
  private readonly draining = new Map<string, Promise<void>>();
  private readonly defaults: ReadonlySet<string>;
  private settings: PluginSettings;
  private appearance: PluginAppearance;
  private pending: Promise<void> = Promise.resolve();
  private closing = false;

  constructor(private readonly edition: EditionManifest, plugins: readonly MainPlugin[], private readonly options: HostOptions) {
    this.defaults = new Set(edition.enabledByDefault);
    this.settings = options.settings;
    this.appearance = options.safeMode ? DEFAULT_PLUGIN_APPEARANCE : this.settings.appearance;
    for (const plugin of plugins) {
      if (!edition.bundled.includes(plugin.manifest.id)) continue;
      if (this.bundled.has(plugin.manifest.id)) throw new Error('DUPLICATE_PLUGIN');
      this.bundled.set(plugin.manifest.id, plugin);
      for (const key of plugin.manifest.services ?? []) {
        if (this.owners.has(key)) throw new Error('DUPLICATE_SERVICE');
        this.owners.set(key, plugin.manifest.id);
      }
    }
  }

  private requested(id: string): boolean {
    return this.bundled.get(id)?.manifest.protected === true || (this.settings.enabled[id] ?? this.defaults.has(id));
  }

  private resolve(id: string, path: Set<string>, ordered: Set<string>, include: (id: string) => boolean): void {
    if (ordered.has(id) || this.active.has(id)) return;
    if (path.has(id)) throw new PluginHostError('cycle', id);
    const plugin = this.bundled.get(id);
    if (!plugin) throw new PluginHostError('missing', id);
    if (plugin.manifest.sdkVersion !== 1) throw new PluginHostError('incompatible', id);
    const next = new Set(path).add(id);
    for (const dep of plugin.manifest.dependencies ?? []) {
      const target = this.bundled.get(dep.id);
      const compatible = target?.manifest.version.split('.')[0] === String(dep.major);
      if (dep.optional && (!include(dep.id) || !compatible)) continue;
      if (!target || !include(dep.id)) throw new PluginHostError('missing', dep.id);
      if (!compatible) throw new PluginHostError('incompatible', dep.id);
      if (dep.optional) {
        const optional = new Set(ordered);
        try { this.resolve(dep.id, next, optional, include); }
        catch (error) { this.recordFailure(dep.id, error); continue; }
        for (const key of optional) ordered.add(key);
      } else this.resolve(dep.id, next, ordered, include);
    }
    ordered.add(id);
  }

  /** Loads the edition only through validated dependency order. Other plugins survive a failed activation. */
  async start(): Promise<void> {
    for (const id of this.bundled.keys()) {
      if (!this.requested(id)) continue;
      try { await this.enable(id, key => this.requested(key), true); }
      catch (error) { this.recordFailure(id, error); }
    }
  }

  private recordFailure(id: string, error: unknown): void {
    const related = error instanceof PluginHostError ? error.related : undefined;
    this.diagnostics.set(id, { block: error instanceof PluginHostError ? error.block : 'failed', ...(related ? { related } : {}) });
  }

  /** Capabilities are taken from successful activations, including edition and configuration gates. */
  capabilities(excluding?: string): Capability[] {
    return [...new Set([...this.active].flatMap(([id, activation]) => id === excluding || !activation.visible ? []
      : (this.bundled.get(id)?.manifest.capabilities ?? []).filter(capability => !activation.withheld.has(capability))))].sort();
  }

  isEnabled(id: string): boolean { return this.active.get(id)?.visible === true; }

  service<K extends Service>(key: K): MainServices[K] | undefined {
    return this.findService(key);
  }

  private findService<K extends Service>(key: K, staged?: ReadonlySet<string>): MainServices[K] | undefined {
    const owner = this.owners.get(key);
    if (!owner) return undefined;
    const entry = this.active.get(owner);
    return entry && (entry.visible || staged?.has(owner)) ? entry.services.get(key) as MainServices[K] | undefined : undefined;
  }

  private context(id: string, activation: ActivePlugin, manifest: PluginManifest, staged: ReadonlySet<string>): PluginContext {
    const get = <K extends Service>(key: K): MainServices[K] | undefined => {
      const owner = this.owners.get(key);
      if (!owner) return undefined;
      if (!manifest.dependencies?.some(dep => dep.id === owner)) throw new Error('UNDECLARED_SERVICE_DEPENDENCY');
      return this.findService(key, staged);
    };
    return {
      environment: this.options.environment,
      handle: (channel, handler, settledBeforeDisable = false) => {
        if (!manifest.channels?.includes(channel) || activation.channels.has(channel)) throw new Error('UNDECLARED_PLUGIN_CHANNEL');
        const unregister = this.options.register(channel, (event, input) => {
          const authorize = this.options.authorize(event);
          const trusted = (): boolean => activation.visible && authorize();
          if (!settledBeforeDisable || !trusted()) return handler(event, input, trusted);
          activation.pendingCommands++;
          return (async () => {
            try { return await handler(event, input, trusted); }
            finally { activation.pendingCommands--; }
          })();
        });
        activation.channels.set(channel, unregister);
      },
      registerTasks: (kinds, provider) => {
        if (kinds.some(kind => !manifest.tasks?.includes(kind) || activation.taskKinds.has(kind))) throw new Error('UNDECLARED_TASK_PROVIDER');
        activation.releaseProviders.push(this.options.environment.tasks.register(kinds, provider, () => activation.visible));
        for (const kind of kinds) activation.taskKinds.add(kind);
      },
      onDispose: dispose => { activation.disposers.push(dispose); },
      onOwnerRevoked: hook => { activation.ownerHooks.push(hook); },
      onWindowHidden: hook => { activation.hideHooks.push(hook); },
      whileBusy: probe => { activation.busy.push(probe); },
      withhold: capability => {
        if (!manifest.capabilities?.includes(capability)) throw new Error('UNDECLARED_PLUGIN_CAPABILITY');
        activation.withheld.add(capability);
      },
      isEnabled: key => this.isEnabled(key) || staged.has(key),
      provide: (key, value) => {
        if (this.owners.get(key) !== id || activation.services.has(key)) throw new Error('UNDECLARED_PLUGIN_SERVICE');
        activation.services.set(key, value);
      },
      get,
      require: key => {
        const value = get(key);
        if (!value) throw new PluginHostError('missing', this.owners.get(key));
        return value;
      },
    };
  }

  private async enable(id: string, include: (id: string) => boolean, startup = false): Promise<string[]> {
    const order = new Set<string>();
    this.resolve(id, new Set(), order, include);
    const started: string[] = [];
    const staged = new Set<string>();
    try {
      for (const key of order) {
        if (startup && this.diagnostics.has(key)) continue;
        try {
          const required = this.bundled.get(key)?.manifest.dependencies?.find(dep =>
            !dep.optional && !this.isEnabled(dep.id) && !staged.has(dep.id));
          if (required) throw new PluginHostError('missing', required.id);
          await this.activate(key, startup, staged);
          started.push(key);
          if (!startup) staged.add(key);
        } catch (error) {
          this.recordFailure(key, error);
          if (key !== id) continue;
          for (const live of started.reverse()) {
            if (!startup || !this.requested(live)) await this.dispose(live, 'rollback');
          }
          throw error;
        }
      }
      return started;
    } finally {
      staged.clear();
    }
  }

  private async activate(id: string, publish: boolean, staged: ReadonlySet<string>): Promise<void> {
    if (this.draining.has(id)) throw new PluginHostError('draining', id);
    const plugin = this.bundled.get(id)!;
    const activation: ActivePlugin = { visible: false, pendingCommands: 0, channels: new Map(), taskKinds: new Set(), releaseProviders: [], disposers: [], ownerHooks: [], hideHooks: [],
      busy: [], services: new Map(), withheld: new Set() };
    this.active.set(id, activation);
    try {
      await plugin.entry?.(this.context(id, activation, plugin.manifest, staged));
      if (activation.taskKinds.size !== (plugin.manifest.tasks?.length ?? 0)) throw new Error('MISSING_TASK_PROVIDERS');
      if (activation.channels.size !== (plugin.manifest.channels?.length ?? 0)) throw new Error('MISSING_PLUGIN_HANDLERS');
      activation.visible = publish;
      this.diagnostics.delete(id);
    } catch (error) {
      await this.dispose(id, 'rollback');
      throw error;
    }
  }

  private dispose(id: string, reason: Parameters<Dispose>[0]): Promise<void> {
    const activation = this.active.get(id);
    if (!activation) return this.draining.get(id) ?? Promise.resolve();
    activation.visible = false;
    this.active.delete(id);
    for (const unregister of [...activation.channels.values()].reverse()) unregister();
    for (const release of activation.releaseProviders.reverse()) release();
    const done = (async () => {
      for (const cleanup of activation.disposers.reverse()) {
        try { await cleanup(reason); }
        catch (error) { this.recordFailure(id, error); }
      }
    })().finally(() => { this.draining.delete(id); });
    this.draining.set(id, done);
    return done;
  }

  private blockDisable(id: string): Diagnostic | undefined {
    const entry = this.bundled.get(id);
    if (!entry || !this.isEnabled(id)) return;
    const remaining = new Set(this.capabilities(id));
    const capability = this.edition.requiredCapabilities.find(item => this.capabilities().includes(item) && !remaining.has(item));
    if (entry.manifest.protected || capability) return { block: 'required', ...(capability ? { related: capability } : {}) };
    const dependent = [...this.active.keys()].find(other =>
      this.bundled.get(other)?.manifest.dependencies?.some(dep => dep.id === id && !dep.optional));
    if (dependent) return { block: 'depends', related: dependent };
    const activation = this.active.get(id);
    if (activation && (activation.pendingCommands > 0 || activation.busy.some(probe => probe()))) return { block: 'busy' };
  }

  /** Uses the official presentation for this process without losing the saved standard launch. */
  restoreForSession(): void { this.appearance = DEFAULT_PLUGIN_APPEARANCE; }

  snapshot(): PluginSnapshot {
    return { edition: this.edition.id, appearance: this.appearance, plugins: [...this.bundled.keys()].map(id => ({
      id, state: this.isEnabled(id) ? 'enabled' : this.draining.has(id) ? 'draining' : this.requested(id) ? 'unavailable' : 'disabled',
      defaultEnabled: this.defaults.has(id),
      ...(this.blockDisable(id) ?? this.diagnostics.get(id)),
    })) };
  }

  private async apply(action: PluginAction, authorized: () => boolean): Promise<void> {
    if (this.closing || !authorized()) throw new Error('INVALID_SENDER');
    if (action.kind === 'list') return;
    if (action.kind === 'enable') {
      if (!this.bundled.has(action.id)) throw new PluginHostError('missing', action.id);
      if (!action.enabled) {
        const block = this.blockDisable(action.id);
        if (block) throw new PluginHostError(block.block, block.related);
        if (this.bundled.get(action.id)?.manifest.protected) throw new PluginHostError('required', action.id);
      }
      const next = { ...this.settings, enabled: { ...this.settings.enabled, [action.id]: action.enabled } };
      const started = action.enabled ? await this.enable(action.id, key => key === action.id || this.requested(key)) : [];
      const disabled = !action.enabled ? this.active.get(action.id) : undefined;
      // Stop accepting new operations while the durable disable preference commits.
      if (disabled) disabled.visible = false;
      try {
        if (!authorized()) throw new Error('INVALID_SENDER');
        await this.options.save(next);
      } catch (error) {
        if (disabled) disabled.visible = true;
        for (const id of started.reverse()) await this.dispose(id, 'rollback');
        throw error;
      }
      this.settings = next;
      // Publish staged activations only after the enable preference has been saved.
      for (const id of started) {
        const activation = this.active.get(id);
        if (activation) activation.visible = true;
      }
      if (!action.enabled) {
        this.diagnostics.delete(action.id);
        void this.dispose(action.id, 'disable');
      }
    } else {
      const appearance = action.kind === 'restore' ? DEFAULT_PLUGIN_APPEARANCE
        : action.kind === 'appearance' ? action.appearance : this.appearance;
      const next = { ...this.settings, appearance };
      await this.options.save(next);
      this.settings = next;
      this.appearance = appearance;
    }
  }

  /** Serializes changes so rapid clicks, competing requests and exit see a consistent profile. */
  configure(action: PluginAction, authorized: () => boolean): Promise<PluginSnapshot> {
    const operation = this.pending.then(async () => {
      await this.apply(action, authorized);
      return this.snapshot();
    });
    this.pending = operation.then(() => {}, () => {});
    return operation;
  }

  ownerRevoked(id: number): void {
    for (const activation of this.active.values()) for (const hook of activation.ownerHooks) hook(id);
  }

  windowHidden(id: number): void {
    for (const activation of this.active.values()) for (const hook of activation.hideHooks) hook(id);
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.pending;
    await Promise.allSettled([...this.draining.values()]);
    for (const id of [...this.active.keys()].reverse()) await this.dispose(id, 'shutdown');

  }
}
