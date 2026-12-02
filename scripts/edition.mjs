import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isEditionId, productFor } from '../src/shared/product.ts';

export const selectedEdition = process.env.OUCL_EDITION ?? 'standard';

/** Uses the identity of the built application when packaging or running packaged smoke tests. */
export async function builtProduct(directory) {
  const edition = (await readFile(path.join(directory, 'edition'), 'utf8')).trim();
  if (!isEditionId(edition)) throw new Error('Invalid build edition');
  return productFor(edition);
}
