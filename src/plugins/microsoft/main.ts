import { shell } from 'electron';
import path from 'node:path';
import { accountSecrets } from '../../main/account-secrets.js';
import { MicrosoftAccounts } from '../../services/auth/microsoft-accounts.js';
import { MicrosoftOAuth } from '../../services/auth/microsoft-oauth.js';
import { MicrosoftMinecraftApi } from '../../services/auth/microsoft-api.js';
import { PluginHostError } from '../../main/plugin-host.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const { userData, microsoftClientId, transport } = context.environment;
  const microsoft = new MicrosoftAccounts(path.join(userData, 'identity', 'microsoft'), accountSecrets,
    new MicrosoftOAuth(microsoftClientId, url => shell.openExternal(url)), new MicrosoftMinecraftApi(transport));
  context.onDispose(() => microsoft.close());
  if (!microsoft.configured) throw new PluginHostError('missing');
  context.whileBusy(() => microsoft.hasActiveSignIn());
  context.onOwnerRevoked(() => microsoft.cancelSignIn());
  context.provide('microsoft', microsoft);
}
