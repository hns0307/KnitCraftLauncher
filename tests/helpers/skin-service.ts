import type { SkinTransport } from '../../src/services/skin/http.js';
import { SkinService as Provider } from '../../src/services/skin/service.js';

export const site: { send: SkinTransport } = {
  async send() { throw new Error('Unscripted skin provider request'); },
};

/** Keep the plugin's real service, secrets and lifecycle. Never dispatch a request outside the fixture. */
export class SkinService extends Provider {
  constructor(options: ConstructorParameters<typeof Provider>[0]) {
    super({ ...options, transport: site.send });
  }
}
