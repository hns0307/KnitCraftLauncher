import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_APPEARANCE, isAppearance } from '../src/shared/contracts/desktop.js';
import { contrast, THEMES, themeId, themeVariables } from '../src/ui/themes.js';

test('desktop presets match the stored colors, ignoring case and non-palette fields', () => {
  assert.equal(themeId(DEFAULT_APPEARANCE), 'forest');
  assert.deepEqual(THEMES.map(({ id }) => id), ['forest', 'sky', 'night', 'sand']);
  for (const { id, colors } of THEMES) {
    const saved = { ...DEFAULT_APPEARANCE, ...colors, accent: colors.accent.toUpperCase(), sidebarCollapsed: true };
    assert.ok(isAppearance(saved));
    assert.equal(themeId(saved), id);
    assert.equal(themeVariables(saved).adjusted, false);
    assert.equal(themeId({ ...saved, ink: '#010101' }), 'custom');
  }
});

test('custom page, card and action text stay readable independently and keep the persisted swatch', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(contrast('#6f8b39', '#6f8b39'), 1);
  for (const background of ['#000000', '#757575', '#ffffff']) {
    for (const surface of ['#ffffff', '#777777', '#000000']) {
      const input = Object.freeze({ ...DEFAULT_APPEARANCE, background, surface, ink: surface, accent: '#888888' });
      const { id, variables, adjusted } = themeVariables(input);
      assert.equal(id, 'custom');
      assert.equal(adjusted, true);
      assert.equal(variables.green, input.accent);
      assert.ok(contrast(variables.ink, surface) >= 4.5);
      assert.ok(contrast(variables['page-ink'], background) >= 4.5);
      assert.ok(contrast(variables['link-color'], surface) >= 4.5);
      assert.ok(contrast(variables['on-action'], input.accent) >= 4.5);
      assert.ok(contrast(variables['focus-color'], background) >= 4.5);
    }
  }
});
