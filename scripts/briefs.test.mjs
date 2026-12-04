import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBriefs, headlines, forecast, chinaForecast } from '../briefs.js';
import { apply } from '../index.js';

const day = '2026-12-04';
const now = Date.parse(`${day}T10:00:00+08:00`);
const item = (title, date) => `<item><title>${title}</title><pubDate>${date}</pubDate></item>`;
const xml = item('昨天的消息', '2026-12-03 23:59:59 +0800')
  + item('<![CDATA[今天的消息 &amp; 变化]]>', '2026-12-04 09:00:00 +0800')
  + item('假设的未来内容', '2026-12-04 23:00:00 +0800')
  + item('活动招募', '2026-12-04 09:00:00 +0800');
const weather = { daily: { time: [day], temperature_2m_min: [6.1], temperature_2m_max: [11.8], weather_code: [3] }, daily_units: { temperature_2m_min: '°C', temperature_2m_max: '°C' } };
const expected = { day, news: ['今天的消息 & 变化'], weather: { low: 6, high: 12, code: 3 } };
assert.deepEqual(headlines(xml, day, now), expected.news);
assert.deepEqual(forecast(weather, day), expected.weather);
assert.equal(forecast(weather, '2026-12-05'), null);
let calls = 0;
const load = createBriefs(new AbortController().signal, async url => {
  calls++;
  if (!url.includes('open-meteo')) return new Response(xml);
  const params = new URL(url).searchParams;
  assert.equal(params.get('latitude'), '34.34');
  assert.equal(params.get('longitude'), '108.94');
  assert.equal(params.get('timezone'), 'Asia/Shanghai');
  return new Response(JSON.stringify(weather));
});
assert.deepEqual(await Promise.all([load(now), load(now)]), [expected, expected]);
assert.deepEqual(await load(now + 60_000), expected);
assert.equal(calls, 3);
const china = '<input type="hidden" id="hidden_title" value="12月04日08时 周五  阴  15/6°C" /><input type="hidden" id="fc_24h_internal_update_time" value="2026120408"/>';
const chinaData = { low: 6, high: 15, code: 3, conditions: '阴', source: 'china-weather' };
assert.deepEqual(chinaForecast(china, day), chinaData);
assert.equal(chinaForecast(china, '2026-12-05'), null);
const backup = createBriefs(new AbortController().signal, async url => {
  if (url.includes('open-meteo')) throw new Error('offline');
  if (url.includes('weather.com.cn')) {
    assert.match(url, /\/101110101\.shtml$/);
    return new Response(china);
  }
  return new Response(xml);
});
assert.deepEqual(await backup(now), { ...expected, weather: chinaData });
const partial = createBriefs(new AbortController().signal, async url => {
  if (url.includes('open-meteo')) throw new Error('offline');
  return new Response(xml);
});
assert.deepEqual(await partial(now), { ...expected, weather: null });
let handler, dispose;
apply({
  effect: setup => { dispose = setup(); },
  webServer: { register: route => { handler = route.resource; return () => {}; } },
  connection: { admit: () => ({ rejection: 401 }) },
});
assert.equal((await handler(new Request('http://localhost/_dsh-local/whale-water-reminder/copy?mode=brief'))).status, 401);
dispose();

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const helpers = client.slice(client.indexOf('function cupSpeech('), client.indexOf('/* ── The floating companion'));
const { cupSpeech, briefSpeech } = new Function('pick', `${helpers}\nreturn { cupSpeech, briefSpeech };`)(lines => lines[0]);
for (const zh of [true, false]) {
  for (const count of [0, 1, 2, 11]) {
    const line = cupSpeech(count, zh, '');
    assert.notEqual(cupSpeech(count, zh, line), line);
  }
}
const first = briefSpeech(expected, true, '');
assert.equal(first.lines.length, 2);
assert.match(first.lines[0], /西安.*6～12°C.*Open-Meteo/);
assert.match(first.lines[1], /36氪/);
const second = briefSpeech({ ...expected, news: [...expected.news, '另一条新闻'], weather: chinaData }, true, first.headline);
assert.match(second.lines[0], /西安.*阴.*中国天气网/);
assert.equal(second.headline, '另一条新闻');
assert.match(briefSpeech(null, true, '').lines[0], /还没捞到/);
assert.match(briefSpeech({ weather: chinaData }, false, '').lines[0], /Xi’an.*Weather China/);
assert.match(briefSpeech({ news: expected.news }, true, '').lines[1], /天气预报.*没捞到/);
assert.match(briefSpeech({ weather: chinaData }, true, '').lines[1], /新消息.*没捞到/);
console.log('Brief sources, cache, fallback, route admission, and non-repeating speech passed.');
