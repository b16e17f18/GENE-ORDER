import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../data-validation.js', import.meta.url), 'utf8'), context);
const normalize = vm.runInContext('normalizeGoMoveAnimation', context);
const fixture = { animation_id: 'Fixture_01', frame_width: '90', frame_height: '240', columns: '8', rows: '1',
  frame_order: '7-0-6-2', fps: '32', repeat_count: '2' };

test('animation sheets support PNG, WebP, brackets and case, preserving frame settings', () => {
  for (const [fileName, encoded] of [
    ['magic_fire01.png', 'magic_fire01.png'],
    ['Fire_Thunder.webp', 'Fire_Thunder.webp'],
    ['[Magic]Explosion01_Custom_alpha.WeBP', '%5BMagic%5DExplosion01_Custom_alpha.WeBP'],
    ['[Attack]SlashFire01_Custom_alpha.PNG', '%5BAttack%5DSlashFire01_Custom_alpha.PNG'],
  ]) {
    const value = normalize({ ...fixture, image_file: fileName });
    assert.deepEqual(JSON.parse(JSON.stringify(value)), {
      id: 'Fixture_01', path: './asset/battle-animation/' + encoded, fileName, width: 90, height: 240,
      columns: 8, rows: 1, order: [7, 0, 6, 2], fps: 32, repeatCount: 2,
    });
  }
});

test('animation sheets are single safe path segments and still require valid grids and frame orders', () => {
  for (const fileName of ['../sheet.png', '..\\sheet.webp', '/sheet.webp', 'file:sheet.png', '%2e%2e%2fsheet.webp',
    'sub/sheet.png', 'sheet.svg', 'sheet.png?new', 'sheet.webp#frag', 'bad name.png', '.hidden.png', 'bad".webp']) {
    assert.equal(normalize({ ...fixture, image_file: fileName }), null, fileName);
  }
  for (const patch of [{ frame_width: 0 }, { rows: 1.5 }, { frame_order: '0-8' }, { frame_order: '1--2' }, { fps: 'NaN' }]) {
    assert.equal(normalize({ ...fixture, image_file: 'valid.webp', ...patch }), null);
  }
});
