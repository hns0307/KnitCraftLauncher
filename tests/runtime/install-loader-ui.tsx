import { createRoot } from 'react-dom/client';
import { LOADER_INSTALL_TARGETS } from '../../src/shared/contracts/loader-targets.js';
import { loaderFailure } from '../../src/shared/contracts/loaders.js';
import { MESSAGES } from '../../src/shared/locales/messages.js';
import { InstallPanel } from '../../src/ui/InstallPanel.js';

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function waitFor(condition: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 8000;
  while (!condition()) {
    check(Date.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

/** Checks the install form's feedback and confirmation button as the selected loader changes. */
export async function verifyInstallLoaderSelection(): Promise<void> {
  const minecraftVersion = '1.20.1';
  const fabricVersion = LOADER_INSTALL_TARGETS.fabric.loaderVersion;
  let catalogRequests = 0;
  let failCatalog = false;
  const bridge = {
    loaderVersions: async input => {
      check(input.loader === 'fabric' && input.minecraftVersion === minecraftVersion, 'Only Fabric should request a catalog');
      catalogRequests++;
      const requestId = crypto.randomUUID();
      if (failCatalog) return loaderFailure<'loaders:versions'>(requestId, 'NETWORK_FAILED', crypto.randomUUID());
      return { contractVersion: 1, requestId, ok: true, data: { items: [{ loaderVersion: fabricVersion, stable: true, support: 'unverified' }] } };
    },
  } satisfies Pick<NonNullable<Window['oucl']>, 'loaderVersions'>;
  Object.defineProperty(window, 'oucl', { value: bridge });
  createRoot(document.getElementById('root')!).render(
    <InstallPanel enabled loadersEnabled rootId={crypto.randomUUID()} versionId={minecraftVersion} />,
  );

  const selects = () => document.querySelectorAll<HTMLSelectElement>('.install-confirm label select');
  const submit = () => document.querySelector<HTMLButtonElement>('.install-confirm button.primary')!;
  const alert = () => document.querySelector('.install-confirm [role="alert"]')?.textContent;

  function selectLoader(loader: 'vanilla' | 'fabric' | 'neoforge'): void {
    const select = selects()[0]!;
    select.value = loader;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function expectReady(loader: 'vanilla' | 'fabric'): Promise<void> {
    await waitFor(() => selects()[0]?.value === loader && submit()?.disabled === false, `${loader} did not allow confirmation`);
    check(!alert(), `${loader} still shows an error from the previous loader`);
    check(submit().textContent === MESSAGES.installConfirm, `${loader} did not show the confirmation label`);
    if (loader === 'fabric') check(selects()[1]?.value === fabricVersion, 'The Fabric catalog did not select a stable version');
  }

  async function expectUnsupported(): Promise<void> {
    await waitFor(() => alert() === MESSAGES.loaderVersionUnsupported, 'NeoForge 1.20.1 did not show the compatibility message');
    check(submit().disabled, 'The incompatible combination allowed confirmation');
    check(submit().textContent === MESSAGES.installConfirm, 'The incompatible combination still shows a loading label');
  }

  await expectReady('vanilla');
  selectLoader('neoforge');
  await expectUnsupported();
  selectLoader('vanilla');
  await expectReady('vanilla');
  selectLoader('fabric');
  await expectReady('fabric');
  selectLoader('neoforge');
  await expectUnsupported();
  selectLoader('fabric');
  await expectReady('fabric');
  selectLoader('vanilla');
  await expectReady('vanilla');

  failCatalog = true;
  selectLoader('fabric');
  await waitFor(() => alert() === MESSAGES.resourceNetworkFailed, 'The Fabric catalog error did not show');
  check(submit().disabled, 'The failed catalog allowed confirmation');
  selectLoader('vanilla');
  await expectReady('vanilla');
  check(catalogRequests === 3, 'Each Fabric selection should request its catalog once');
}
