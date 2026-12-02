import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import { builtinModules } from 'node:module';

const forbiddenNode = { group: ['node:*', 'electron/*', 'react/*', 'zustand/*'], message: 'Pure/shared layers cannot import runtime or UI capabilities.' };
const pureRuntimePaths = [...builtinModules, 'electron', 'react', 'zustand'].map(name => ({ name, message: forbiddenNode.message }));
const rendererRuntimePaths = [...builtinModules, 'electron'].map(name => ({ name, message: 'Renderer cannot import Node/Electron capabilities.' }));

const pluginPeers = { regex: '^\\.\\./(?!\\.\\./)|(?:^|/)plugins/[^/]+/',
  message: 'Use the plugin host service registry or the shared contracts across plugin boundaries.' };

export default [
  { ignores: ['dist/**', 'node_modules/**', '.test-build/**', 'src/plugins/generated/**', 'spikes/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.mjs', '**/*.cjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly', URL: 'readonly', WebSocket: 'readonly', fetch: 'readonly', AbortSignal: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', __dirname: 'readonly', require: 'readonly', module: 'readonly' } } },
  { files: ['**/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
  { files: ['**/*.ts', '**/*.tsx'], rules: { '@typescript-eslint/no-explicit-any': 'error' } },
  { files: ['src/core/**/*.ts', 'src/shared/**/*.ts'], rules: { 'no-restricted-imports': ['error', { paths: pureRuntimePaths, patterns: [forbiddenNode, { group: ['**/services/**', '**/main/**', '**/ipc/**', '**/ui/**'], message: 'Keep dependency direction towards core/shared.' }] }] } },
  { files: ['src/ui/**/*.{ts,tsx}'], rules: { 'no-restricted-imports': ['error', { paths: rendererRuntimePaths, patterns: [{ group: ['node:*', 'electron/*', '**/main/**', '**/services/**', '**/ipc/**', '**/core/**'], message: 'Renderer may use only shared contracts and the limited preload API.' }] }] } },
  { files: ['src/plugins/*/*.{ts,tsx}', '.oucl-plugins/plugins/*/*.{ts,tsx}'], rules: { 'no-restricted-imports': ['error', { patterns: [pluginPeers] }] } },
  { files: ['src/plugins/*/renderer.{ts,tsx}', '.oucl-plugins/plugins/*/renderer.{ts,tsx}', '.oucl-plugins/plugins/forum/{ForumPage.tsx,forum-source.ts}'], rules: { 'no-restricted-imports': ['error', {
    paths: rendererRuntimePaths, patterns: [pluginPeers, { group: ['node:*', 'electron/*', '**/main/**', '**/services/**', '**/ipc/**', '**/core/**'],
      message: 'Renderer contributions use the public preload and shared contracts.' }],
  }] } },
  { files: ['src/plugins/*/preload.ts', '.oucl-plugins/plugins/*/preload.ts'], rules: { 'no-restricted-imports': ['error', {
    paths: rendererRuntimePaths, patterns: [pluginPeers, { group: ['node:*', 'electron/*', '**/main/**', '**/services/**', '**/ui/**'],
      message: 'A preload entry receives only its scoped IPC transport.' }],
  }] } },
  { files: ['src/ipc/preload-*.ts'], rules: { 'no-restricted-imports': ['error', {
    paths: rendererRuntimePaths, patterns: [{ group: ['node:*', 'electron/*', '**/main/**', '**/services/**', '**/ui/**'],
      message: 'A preload bridge receives only its scoped IPC transport.' }],
  }] } },
  { files: ['src/services/**/*.ts'], rules: { 'no-restricted-imports': ['error', { patterns: [{ group: ['electron', 'react', '**/main/**', '**/ui/**'], message: 'Services receive platform adapters rather than importing Electron/UI.' }] }] } },
];
