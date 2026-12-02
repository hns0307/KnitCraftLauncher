import { declarePlugin } from '../../shared/plugins/manifest.js';
import { ONLINE_ACCOUNTS_CAPABILITY, ONLINE_ACCOUNTS_CHANNEL } from '../../shared/contracts/online-accounts.js';

export default declarePlugin({
  id: 'oucl.accounts-online',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [ONLINE_ACCOUNTS_CAPABILITY],
  channels: [ONLINE_ACCOUNTS_CHANNEL],
  dependencies: [{ id: 'oucl.microsoft', major: 1, optional: true }, { id: 'oucl.skin', major: 1, optional: true }],
});
