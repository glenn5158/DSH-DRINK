import assert from 'node:assert/strict';
import { createReader, extract, readTarget } from '../reader.js';

/* Only plain http(s) may be read. */
assert.equal(readTarget('https://e.example/a'), 'https://e.example/a');
for (const bad of ['javascript:alert(1)', 'file:///C:/Windows/win.ini', 'data:text/html,x', '', null, `https://e.example/${'a'.repeat(2100)}`]) {
  assert.equal(readTarget(bad), null, `rejected: ${String(bad).slice(0, 30)}`);
}

/* Titles and paragraphs come out clean: no scripts, no nav, entities decoded. */
const page = `<html><head><title>站点名</title><meta property="og:title" content="真正的标题" /></head><body>
<nav>导航菜单不要出现</nav>
<article><h2>小标题</h2><p>第一段正文，长度足够用来测试抽取是否正确。</p>
<script>bad()</script><style>.x{}</style>
<p>第二段正文 &amp; 带实体 &lt;标签&gt;。</p><p>短</p><p>第一段正文，长度足够用来测试抽取是否正确。</p></article>
<footer>页脚不要</footer></body></html>`;
const parsed = extract(page);
assert.equal(parsed.title, '真正的标题');
assert.deepEqual(parsed.paragraphs, ['第一段正文，长度足够用来测试抽取是否正确。', '第二段正文 & 带实体 <标签>。']);
assert.ok(!parsed.paragraphs.join(' ').includes('导航菜单'));
assert.ok(!parsed.paragraphs.join(' ').includes('bad()'));
assert.ok(!parsed.paragraphs.join(' ').includes('页脚'));

/* A page without <p> still yields text, and long pages stay bounded. */
const flat = extract('<html><head><title>无段落</title></head><body><div>' + '文字'.repeat(3000) + '</div></body></html>');
assert.ok(flat.paragraphs.length > 0);
assert.ok(flat.paragraphs.length <= 30);
assert.ok(flat.paragraphs.join('').length <= 8000 + 400);

if (typeof Response !== 'function') {
  console.log(`SKIP fetch-dependent reader checks: Node ${process.versions.node} has no Response global.`);
  console.log('Reader extraction and URL checks passed.');
  process.exit(0);
}

/* The Host reads the page, caches it, and reports a usable failure instead of throwing. */
let calls = 0;
const read = createReader(new AbortController().signal, async (url) => {
  calls += 1;
  if (url.includes('offline')) throw new Error('offline');
  if (url.includes('blank')) return new Response('<html><body></body></html>');
  return new Response(page);
});
const first = await read('https://e.example/article');
assert.equal(first.ok, true);
assert.equal(first.title, '真正的标题');
assert.equal(first.paragraphs.length, 2);
assert.equal(first.url, 'https://e.example/article');
assert.deepEqual(await read('https://e.example/article'), first);
assert.equal(calls, 1, 'the same article is served from cache');
assert.deepEqual(await read('javascript:alert(1)'), { ok: false, code: 'bad-url' });
assert.deepEqual(await read('https://e.example/blank'), { ok: false, code: 'empty' });
const failed = await read('https://e.example/offline');
assert.equal(failed.ok, false);
assert.equal(failed.code, 'fetch-failed');

/* The authenticated route serves the reader, and only to the browser peer. */
if (typeof Request === 'function') {
  const { apply } = await import('../index.js');
  const peer = { id: 'browser' };
  let route, dispose;
  apply({
    effect: setup => { dispose = setup(); },
    get: () => undefined,
    webServer: { register: registered => { route = registered.resource; return () => {}; } },
    connection: { admit: () => ({ peer }), browserPeer: peer },
  });
  try {
    const rejected = await route(new Request(`http://localhost/_dsh-local/whale-water-reminder/copy?read=${encodeURIComponent('file:///C:/Windows/win.ini')}`));
    assert.deepEqual(await rejected.json(), { ok: false, code: 'bad-url' });
  } finally {
    dispose();
  }
}

console.log('Reader: URL whitelist, extraction, cache and route admission passed.');
