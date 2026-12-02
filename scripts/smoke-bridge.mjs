import path from 'node:path';
import ts from 'typescript';

/** Derives the expected bridge independently of the compiled preload from the selected entry factories. */
export function bridgeMethods(records) {
  const entries = records.filter(record => record.files.preload)
    .map(record => path.join(record.directory, record.files.preload));
  const { config } = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, process.cwd());
  const program = ts.createProgram(entries, options);
  const checker = program.getTypeChecker();
  return ['handshake', 'plugins', ...entries.flatMap(file => {
    const source = program.getSourceFile(file);
    const module = checker.getSymbolAtLocation(source);
    const factory = checker.getExportsOfModule(module).find(symbol => symbol.name === 'default');
    const [signature] = checker.getTypeOfSymbolAtLocation(factory, source).getCallSignatures();
    return checker.getPropertiesOfType(signature.getReturnType()).map(symbol => symbol.name);
  })];
}
