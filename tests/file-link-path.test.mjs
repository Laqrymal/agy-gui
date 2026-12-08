import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import menu from '../electron/path-context-menu.cjs';

test('local destinations become plain system paths independent of the web server URL', () => {
  const cwd = '/Work/Scientific Benchmark';
  for (const [link, expected] of [
    ['paper.md', cwd + '/paper.md'],
    ['./parts/../notes/a%20b.md#L12', cwd + '/notes/a b.md'],
    ['/Users/me/My%20Paper.md?view=1#L2', '/Users/me/My Paper.md'],
    ['file://localhost/Users/me/a%23b%25.md#L20', '/Users/me/a#b%.md'],
    ['file:///tmp/%E8%AE%B0%E5%BD%95.md', '/tmp/记录.md'],
    ['~/Notes/test.md', path.join(os.homedir(), 'Notes/test.md')],
  ]) assert.equal(menu.resolveFileLink(link,cwd), expected);
  for (const invalid of ['https://example.org/a.md','//example.org/a.md','file://remote/a.md',
    'mailto:person@example.org','javascript:void(0)','#section','?query','','bad%00.md']) {
    assert.equal(menu.resolveFileLink(invalid,cwd),null);
  }
});
