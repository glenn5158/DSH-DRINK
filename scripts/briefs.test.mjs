import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBriefs, createLocations, normalizePlace, XIAN, parseFeed, mergeHeadlines, forecast, chinaForecast } from '../briefs.js';

const day = '2026-12-04';
const now = Date.parse(`${day}T10:00:00+08:00`);
const feed = { name: '36氪', url: 'https://www.36kr.com/feed' };
const item = (title, date, link = '') => `<item><title>${title}</title><pubDate>${date}</pubDate>${link ? `<link>${link}</link>` : ''}</item>`;
const xml = item('昨天的消息', '2026-12-03 23:59:59 +0800', 'https://example.com/old')
  + item('<![CDATA[今天的消息 &amp; 变化]]>', '2026-12-04 09:00:00 +0800', 'https://example.com/new?s=1&amp;t=2')
  + item('假设的未来内容', '2026-12-04 23:00:00 +0800', 'https://example.com/future')
  + item('活动招募', '2026-12-04 09:00:00 +0800', 'https://example.com/ad')
  + item('没有链接的消息', '2026-12-04 08:30:00 +0800')
  + item('坏链接的消息', '2026-12-04 08:20:00 +0800', 'javascript:alert(1)');
const parsed = parseFeed(xml, feed, day, now);
assert.deepEqual(parsed.map(entry => entry.title), ['今天的消息 & 变化', '没有链接的消息', '坏链接的消息']);
assert.equal(parsed[0].link, 'https://example.com/new?s=1&t=2');
assert.equal(parsed[1].link, '');
assert.equal(parsed[2].link, '', 'javascript: URLs must never become links');
assert.equal(parsed[0].source, '36氪');

/* Feeds in the wild wrap CDATA loosely, use Atom, or carry broken entities. */
const messy = parseFeed([
  '<item><title>\n  <![CDATA[  带空白的 CDATA  ]]>\n</title><pubDate>2026-12-04 09:00:00 +0800</pubDate></item>',
  '<item><title><![CDATA[含 > 符号的标题]]></title><pubDate>2026-12-04 09:01:00 +0800</pubDate></item>',
  '<item><title>坏实体 &#x110000; 也要留</title><pubDate>2026-12-04 09:02:00 +0800</pubDate></item>',
  '<entry><title>Atom 条目</title><link href="https://atom.example/a"/><updated>2026-12-04T01:10:00Z</updated></entry>',
].join(''), feed, day, now);
assert.deepEqual(messy.map(entry => entry.title), ['Atom 条目', '坏实体 也要留', '含 > 符号的标题', '带空白的 CDATA']);
assert.equal(messy.find(entry => entry.title === 'Atom 条目').link, 'https://atom.example/a');
const offsetless = parseFeed('<item><title>无偏移时间</title><dc:date>2026-12-03 23:30:00</dc:date></item>', feed, '2026-12-03', now);
assert.equal(offsetless.length, 1, 'offset-less dates are read as Beijing time, not host local time');
assert.equal(new Date(offsetless[0].time).toISOString(), '2026-12-03T15:30:00.000Z');
const capped = parseFeed([1, 2, 3, 4, 5].map(index => `<item><title>第${index}条</title><pubDate>2026-12-04 09:0${index}:00 +0800</pubDate></item>`).join(''), feed, day, now);
assert.deepEqual(capped.map(entry => entry.title), ['第5条', '第4条', '第3条', '第2条'], 'each feed keeps its four newest items');
const long = parseFeed(`<item><title>${'长'.repeat(120)}</title><pubDate>2026-12-04 09:00:00 +0800</pubDate></item>`, feed, day, now);
assert.equal(long[0].title.length, 88, 'long titles are shortened instead of dropped');
assert.ok(long[0].title.endsWith('…'));

const other = parseFeed(item('另一家的新闻', '2026-12-04 09:30:00 +0800', 'https://other.example/x'), { name: '界面新闻' }, day, now);
const merged = mergeHeadlines([parsed, other, parsed]);
assert.equal(merged.length, 4);
assert.equal(merged[0].title, '另一家的新闻');
assert.equal(merged[0].source, '界面新闻');
assert.equal(new Set(merged.map(entry => entry.title)).size, 4, 'headlines are deduplicated across feeds');

const weather = { daily: { time: [day], temperature_2m_min: [6.1], temperature_2m_max: [11.8], weather_code: [3] }, daily_units: { temperature_2m_min: '°C', temperature_2m_max: '°C' } };
const china = '<input type="hidden" id="hidden_title" value="12月04日08时 周五  阴  15/6°C" /><input type="hidden" id="fc_24h_internal_update_time" value="2026120408"/>';
const chinaData = { low: 6, high: 15, code: 3, conditions: '阴', source: 'china-weather' };
assert.deepEqual(forecast(weather, day), { low: 6, high: 12, code: 3 });
assert.equal(forecast(weather, '2026-12-05'), null);
assert.deepEqual(chinaForecast(china, day), chinaData);
assert.equal(chinaForecast(china, '2026-12-05'), null);

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const helpers = client.slice(client.indexOf('function cupSpeech('), client.indexOf('/* ── The floating companion'));
const { cupSpeech, briefSpeech, lineText } = new Function('pick', `${helpers}\nreturn { cupSpeech, briefSpeech, lineText };`)(lines => lines[0]);
for (const zh of [true, false]) {
  for (const count of [0, 1, 2, 11]) {
    const line = cupSpeech(count, zh, '');
    assert.notEqual(cupSpeech(count, zh, line), line);
  }
}
const news = [
  { title: '甲新闻', link: 'https://a.example/1', source: '36氪' },
  { title: '乙新闻', link: '', source: 'Solidot' },
];
const weatherNow = { low: 6, high: 12, code: 3 };
const speech = briefSpeech({ news, weather: weatherNow }, true, '');
assert.equal(speech.lines.length, 2);
assert.match(speech.lines[0].text, /西安.*6～12°C/);
assert.equal(speech.lines[1].title, speech.headline);
assert.equal(speech.lines[1].href, 'https://a.example/1');
assert.match(speech.lines[1].before, /我还捞到一条今天的消息/);
assert.match(speech.lines[1].after, /36氪/);
const second = briefSpeech({ news, weather: weatherNow }, true, speech.headline);
assert.notEqual(second.headline, speech.headline, 'the next bubble avoids repeating the last headline');
const plain = briefSpeech({ news: [news[1]], weather: weatherNow }, true, '');
assert.equal(plain.lines[1].href, '', 'a headline without a link stays plain text');
assert.match(lineText(plain.lines[1]), /乙新闻/);
assert.match(briefSpeech(null, true, '').lines[0].text, /还没捞到/);
assert.match(briefSpeech({ weather: chinaData }, true, '').lines[1].text, /暂时没有新消息/);
assert.match(briefSpeech({ weather: chinaData, sources: { total: 7, answered: 0 } }, true, '').lines[1].text, /一个都没连上/);
assert.match(briefSpeech({ news }, false, '').lines[0].before, /A headline from 36氪/);
const legacy = briefSpeech({ weather: chinaData, news: ['只有字符串的旧新闻'] }, true, '');
assert.equal(legacy.headline, '只有字符串的旧新闻', 'a string list from an older Host half still shows');
assert.equal(legacy.lines[1].href, '');

/* Fetch, streaming and the route need the Node 20+ web globals. */
if (typeof Response !== 'function' || typeof Request !== 'function') {
  console.log(`SKIP fetch-dependent brief checks: Node ${process.versions.node} has no Response/Request globals (Node 20+ needed).`);
  console.log('Brief parsing, merging, links and speech checks passed.');
  process.exit(0);
}

const rss = item('<![CDATA[今天的消息]]>', '2026-12-04 09:00:00 +0800', 'https://example.com/new');
let calls = 0;
const load = createBriefs(new AbortController().signal, async url => {
  calls++;
  if (url.includes('open-meteo')) {
    const params = new URL(url).searchParams;
    assert.equal(params.get('latitude'), '34.34');
    assert.equal(params.get('longitude'), '108.94');
    assert.equal(params.get('timezone'), 'Asia/Shanghai');
    return new Response(JSON.stringify(weather));
  }
  if (url.includes('weather.com.cn')) return new Response(china);
  return new Response(rss);
});
const first = await load(now);
assert.equal(first.news.length, 1);
assert.equal(first.news[0].link, 'https://example.com/new');
assert.ok(first.news[0].source, 'each headline carries a source name');
assert.deepEqual(first.weather, { low: 6, high: 12, code: 3 });
const settled = calls;
assert.deepEqual(await load(now + 60_000), first);
assert.equal(calls, settled, 'the same day is served from cache');

const backup = createBriefs(new AbortController().signal, async url => {
  if (url.includes('open-meteo')) throw new Error('offline');
  if (url.includes('weather.com.cn')) return new Response(china);
  return new Response(rss);
});
assert.deepEqual((await backup(now)).weather, chinaData);

const partial = createBriefs(new AbortController().signal, async url => {
  if (url.includes('open-meteo') || url.includes('weather.com.cn')) throw new Error('offline');
  return new Response(rss);
});
assert.equal((await partial(now)).weather, null);

const ny = { name: 'New York', lat: 40.71, lon: -74.01, tz: 'America/New_York' };
assert.equal(normalizePlace({ ...ny, lat: 100 }), null);
assert.equal(normalizePlace({ ...ny, tz: 'Invalid/Zone' }), null);
let locationCalls = 0;
const locations = createLocations(new AbortController().signal, async url => {
  locationCalls++;
  if (url.includes('ipwho.is')) return Response.json({ success: true, city: ny.name, latitude: ny.lat, longitude: ny.lon, timezone: { id: ny.tz } });
  assert.equal(new URL(url).searchParams.get('name'), 'New York');
  return Response.json({ results: [{ name: ny.name, latitude: ny.lat, longitude: ny.lon, timezone: ny.tz, country: 'United States' }] });
});
assert.deepEqual(await Promise.all([locations.auto(now), locations.auto(now)]), [ny, ny]);
assert.deepEqual(await locations.auto(now + 1000), ny);
assert.equal(locationCalls, 1);
assert.deepEqual(await locations.search('New York', 'en'), [{ ...ny, label: 'New York · United States' }]);
assert.equal((await locations.search('西安市', 'zh'))[0].name, '西安');
const offline = createLocations(new AbortController().signal, async () => { throw new Error('offline'); });
assert.deepEqual(await offline.auto(now), XIAN);
assert.equal((await offline.search('北京市', 'zh'))[0].name, '北京');
assert.equal((await offline.search('Chengdu', 'en'))[0].name, 'Chengdu');
await assert.rejects(offline.search('宁德', 'zh'), /offline/);
const forecastCities = [];
const switching = createBriefs(new AbortController().signal, async url => {
  if (url.includes('weather.com.cn')) return new Response('');
  if (!url.includes('open-meteo')) return new Response(rss);
  const params = new URL(url).searchParams;
  const tz = params.get('timezone');
  forecastCities.push(tz);
  if (tz === ny.tz) assert.equal(params.get('latitude'), '40.71');
  return Response.json({ ...weather, daily: { ...weather.daily, time: [tz === ny.tz ? '2026-12-03' : day] } });
});
assert.equal((await switching(now, XIAN)).location, '西安');
const localBrief = await switching(now, ny);
assert.equal(localBrief.day, day, 'news stays on Beijing time');
assert.equal(localBrief.location, 'New York');
assert.equal(localBrief.weather.low, 6, 'weather is validated against the city’s own day');
assert.match(briefSpeech(localBrief, false, '').lines[0].text, /New York/);
assert.deepEqual(forecastCities, ['Asia/Shanghai', 'America/New_York']);

const { apply } = await import('../index.js');
let handler, dispose;
apply({
  effect: setup => { dispose = setup(); },
  webServer: { register: route => { handler = route.resource; return () => {}; } },
  connection: {
    browserPeer: { id: 'browser' },
    admit: req => req.headers.get('x-test-peer') ? { peer: { id: 'browser' } } : { rejection: 401 },
  },
});
assert.equal((await handler(new Request('http://localhost/_dsh-local/whale-water-reminder/copy?mode=brief'))).status, 401);
const cityResponse = await handler(new Request(`http://localhost/_dsh-local/whale-water-reminder/copy?mode=city&lang=zh&q=${encodeURIComponent('北京市')}`, { headers: { 'x-test-peer': '1' } }));
assert.equal(cityResponse.status, 200);
assert.equal((await cityResponse.json()).places[0].name, '北京');
dispose();

console.log('Brief parsing, merging, links, cache, fallback and route admission passed.');
