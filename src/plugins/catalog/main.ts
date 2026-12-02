import { randomUUID } from 'node:crypto';
import { CatalogService } from '../../services/catalog/service.js';
import { OfficialMetadataReader } from '../../services/catalog/transport.js';
import { CATALOG_CHANNEL, INSTALL_REQUIREMENTS_CHANNEL } from '../../shared/contracts/catalog.js';
import { handleCatalog, handleInstallRequirements } from '../../ipc/catalog.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const catalog = new CatalogService(new OfficialMetadataReader(context.environment.transport), context.require('storage'));
  context.provide('catalog', catalog);
  context.handle(CATALOG_CHANNEL, (_event, input, trusted) => handleCatalog(input, trusted(), randomUUID(), query => catalog.list(query)));
  context.handle(INSTALL_REQUIREMENTS_CHANNEL, (_event, input, trusted) =>
    handleInstallRequirements(input, trusted(), randomUUID(), id => catalog.installRequirements(id)));
}
