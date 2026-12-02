import path from 'node:path';

/** Place native distribution fixtures on their supported volume independently of the source checkout. */
export function nativeFixtureRoot(defaultRoot: string, ...parts: string[]): string {
  return path.resolve(process.env.OUCL_NATIVE_TEST_ROOT ?? process.env.OUCL_TEST_ROOT ?? defaultRoot, ...parts);
}
