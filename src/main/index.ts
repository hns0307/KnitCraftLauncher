import { app, BrowserWindow, ipcMain, session, net } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import plugins, { edition } from 'oucl:plugins/main';
import { createDesktopFetch } from './network.js';
import { HANDSHAKE_CHANNEL, exactObject, UUID_PATTERN } from '../shared/contracts/handshake.js';
import { isTrustedDocument, negotiateHandshake } from '../ipc/handshake.js';
import { isPluginAction, PLUGINS_CHANNEL } from '../shared/contracts/plugins.js';
import type { PluginError, PluginReply } from '../shared/contracts/plugins.js';
import { MESSAGES } from '../shared/locales/messages.js';
import { PRODUCT } from '../shared/product.js';
import { PluginHost, PluginHostError } from './plugin-host.js';
import { openPluginSettings } from './plugin-settings.js';
import { TaskProviders } from './task-providers.js';

const entryFile = path.join(__dirname, '../renderer/index.html');
const entryUrl = pathToFileURL(entryFile).href;
const sessions = new Map<number, string>();
let host: PluginHost | undefined;
let closeWhenGamesExit = false;

/** Captures this document's lifetime even when Electron reuses its frame for a reload. */
function authorize(event: IpcMainInvokeEvent): () => boolean {
  const sender = event.sender;
  const generation = sessions.get(sender.id);
  return () => !!generation && !sender.isDestroyed() && BrowserWindow.fromWebContents(sender) !== null
    && isTrustedDocument(event.senderFrame?.url ?? '', entryUrl, generation === sessions.get(sender.id),
      event.senderFrame === sender.mainFrame);
}

/** Creates the sandboxed application window and binds plugins to its document lifetime. */
function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180, height: 820, minWidth: 720, minHeight: 520, show: false,
    title: MESSAGES.appName, backgroundColor: '#f4f5f0', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
    },
  });
  const contents = window.webContents;
  const id = contents.id;
  sessions.set(id, randomUUID());
  const revoke = (): void => { sessions.delete(id); host?.ownerRevoked(id); };
  contents.once('destroyed', revoke);
  contents.on('render-process-gone', revoke);
  contents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) {
      revoke();
      sessions.set(id, randomUUID());
    }
  });
  window.on('hide', () => host?.windowHidden(id));
  window.on('close', event => {
    if (host?.service('game')?.hasRunningGames()) { event.preventDefault(); closeWhenGamesExit = true; window.hide(); }
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => { event.preventDefault(); });
  contents.on('will-attach-webview', event => { event.preventDefault(); });
  window.once('ready-to-show', () => window.show());
  void window.loadFile(entryFile).catch(() => { app.exit(1); });
  return window;
}

app.setName(MESSAGES.appName);
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false); });
  session.defaultSession.setPermissionCheckHandler(() => false);
  const portableRoot = process.env.OUCL_PORTABLE_ROOT;
  const microsoftClientId = process.env.OUCL_MICROSOFT_CLIENT_ID?.trim();
  delete process.env.OUCL_PORTABLE_ROOT;
  delete process.env.OUCL_MICROSOFT_CLIENT_ID;
  const userData = app.getPath('userData');
  await mkdir(userData, { recursive: true });
  const settings = await openPluginSettings(userData, process.argv.includes('--oucl-safe-workbench'));
  const dialogGuards = new Set<(id: number) => void | Promise<void>>();
  const pluginsHost = new PluginHost(edition, plugins, {
    ...settings,
    environment: {
      userData,
      metadata: path.join(userData, 'metadata'),
      worker: name => path.join(__dirname, '../workers', name),
      packaged: name => path.join(__dirname, name),
      transport: createDesktopFetch(options => net.request(options)),
      ...(portableRoot ? { portableGameDirectory: path.join(portableRoot, PRODUCT.gameDirectory) } : {}),
      ...(microsoftClientId ? { microsoftClientId } : {}),
      tasks: new TaskProviders(() => host?.service('storage')),
      onGamesIdle: () => { if (closeWhenGamesExit) app.quit(); },
      async hideBeforeDialog(id) { for (const guard of dialogGuards) await guard(id); },
      registerDialogGuard(guard) { dialogGuards.add(guard); return () => { dialogGuards.delete(guard); }; },
    },
    register(channel, handler) {
      ipcMain.handle(channel, handler);
      return () => { ipcMain.removeHandler(channel); };
    },
    authorize,
  });
  host = pluginsHost;
  await pluginsHost.start();
  ipcMain.handle(HANDSHAKE_CHANNEL, (event, input: unknown) => negotiateHandshake(input, authorize(event)(),
    sessions.get(event.sender.id) ?? '', randomUUID(), pluginsHost.capabilities()));
  ipcMain.handle(PLUGINS_CHANNEL, async (event, input: unknown): Promise<PluginReply> => {
    const envelope = exactObject(input, ['contractVersion', 'requestId', 'action']) ? input : undefined;
    const requestId = typeof envelope?.requestId === 'string' && UUID_PATTERN.test(envelope.requestId) ? envelope.requestId : randomUUID();
    const failure = (error: PluginError): PluginReply => ({ contractVersion: 1, requestId, ok: false, error });
    const trusted = authorize(event);
    if (!trusted()) return failure('INVALID_SENDER');
    if (typeof envelope?.contractVersion === 'number' && envelope.contractVersion > 1) return failure('UNSUPPORTED_CONTRACT');
    if (envelope?.contractVersion !== 1 || envelope.requestId !== requestId || !isPluginAction(envelope.action)) return failure('INVALID_ARGUMENT');
    try {
      const data = await pluginsHost.configure(envelope.action, trusted);
      return trusted() ? { contractVersion: 1, requestId, ok: true, data } : failure('INVALID_SENDER');
    } catch (error) {
      return failure(!trusted() ? 'INVALID_SENDER' : error instanceof PluginHostError ? error.block : 'UNAVAILABLE');
    }
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(() => { app.exit(1); });
app.on('second-instance', (_event, argv) => {
  const window = BrowserWindow.getAllWindows()[0];
  if (!window) return;
  closeWhenGamesExit = false;
  if (argv.includes('--oucl-safe-workbench')) { host?.restoreForSession(); window.webContents.reload(); }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

let exiting = false;
let shutdownInProgress = false;
app.on('before-quit', event => {
  if (exiting) return;
  event.preventDefault();
  if (shutdownInProgress) return;
  shutdownInProgress = true;
  void (async () => {
    const game = host?.service('game');
    if (game && !await game.close()) {
      closeWhenGamesExit = true;
      for (const window of BrowserWindow.getAllWindows()) window.hide();
      shutdownInProgress = false;
      return;
    }
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
    await host?.close();
    exiting = true;
    app.quit();
  })().catch(() => { app.exit(1); });
});
