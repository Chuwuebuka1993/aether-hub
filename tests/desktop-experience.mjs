import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// The status bar must describe the current local shell, not imply cloud connectivity.
assert.match(html, /class="system-status"/, 'top bar exposes concise system status');
assert.match(html, /LOCAL SESSION/);
assert.match(html, /FREE-FIRST/);
assert.match(html, /LOCAL TOOLS/);

// Window manager and controls remain accessible and keyboard-operable.
assert.match(html, /:focus-visible/, 'keyboard focus is visible');
assert.match(html, /\.window\.active/, 'focused window has a distinct visual state');
assert.match(html, /setAttribute\('aria-label',a\[1\]\+' application window'\)/, 'each window has an app-specific accessible name');
assert.match(html, /aria-pressed=/, 'taskbar exposes active state');
assert.match(html, /e\.altKey&&\['F4'/, 'Alt+F4 closes the focused app window');
assert.match(html, /\['F4','ArrowLeft','ArrowRight'/, 'keyboard window snapping is supported');
assert.match(html, /data-act="close"[^>]*aria-label="Close window"/, 'window controls have accessible names');
assert.match(html, /maxLeft=Math\.max\(0,innerWidth-drag\.el\.offsetWidth\)/, 'dragged windows remain inside the viewport');

// Preserve the original AFA identity and compact adaptive shell.
assert.match(html, /--bg:#09111f/);
assert.match(html, /--accent:#ff5a24/);
assert.match(html, /@media\(max-width:679px\)/);
assert.match(html, /e\.style\.display='none';focusTopWindow\(\)/, 'minimizing a window restores focus to another visible window');
assert.match(html, /if\(visible\.length\)visible\[0\]\.el\.classList\.add\('active'\);renderTasks\(\)/, 'responsive resize retains one active window');
assert.match(html, /function adaptLayout/);
console.log('AFA desktop experience tests passed');
