import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Desktop shell should expose real system state without claiming remote services are connected.
assert.match(html, /class="system-status"/, 'top bar exposes concise system status');
assert.match(html, /LOCAL SESSION/, 'local-only session state is explicit');
assert.match(html, /FREE-FIRST/, 'free-first policy is visible');
assert.match(html, /LOCAL TOOLS/, 'safe execution state is visible');

// Desktop controls must remain usable with keyboard, touch and assistive technology.
assert.match(html, /:focus-visible/, 'interactive controls have a visible keyboard focus state');
assert.match(html, /\.window\.active/, 'the focused window has a distinct visual state');
assert.match(html, /setAttribute\('aria-label','Application window'\)/, 'application windows have an accessible label');
assert.match(html, /aria-pressed=/, 'taskbar buttons expose their selected state');
assert.match(html, /Alt\+F4|e\.altKey&&\['F4'/, 'Alt+F4 closes the focused app window');
assert.match(html, /Alt\+ArrowLeft|\['F4','ArrowLeft','ArrowRight'/, 'keyboard snapping is supported');
assert.match(html, /data-act="close"[^>]*aria-label="Close window"/, 'window controls have accessible names');

// Preserve the original AFA visual identity and compact responsive shell.
assert.match(html, /--bg:#09111f/);
assert.match(html, /--accent:#ff5a24/);
assert.match(html, /@media\(max-width:679px\)/);
assert.match(html, /maxLeft=Math.max\\(0,innerWidth-drag.el.offsetWidth\\)/, 'dragged windows remain inside the viewport');\nassert.match(html, /function adaptLayout/);
console.log('AFA desktop experience tests passed');
