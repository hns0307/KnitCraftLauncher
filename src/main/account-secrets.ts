import { safeStorage } from 'electron';
import type { SecretAdapter } from '../services/auth/secret-adapter.js';
import { MicrosoftError } from '../services/auth/microsoft-api.js';

export const accountSecrets: SecretAdapter = {
  async encrypt(text) {
    if (!await safeStorage.isAsyncEncryptionAvailable()
      || process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') throw new MicrosoftError('STORAGE');
    return safeStorage.encryptStringAsync(text);
  },
  async decrypt(bytes) {
    if (!await safeStorage.isAsyncEncryptionAvailable()
      || process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') throw new MicrosoftError('STORAGE');
    return (await safeStorage.decryptStringAsync(bytes)).result;
  },
};
