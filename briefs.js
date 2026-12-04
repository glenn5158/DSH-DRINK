// Fixed public sources. No browser location, hydration counts or session data leave the Host.
const NEWS = 'https://www.36kr.com/feed';
const WEATHER = 'https://api.open-meteo.com/v1/forecast?latitude=34.34&longitude=108.94&daily=temperature_2m_min,temperature_2m_max,weather_code&timezone=Asia%2FShanghai&forecast_days=1';
const CHINA_WEATHER = 'https://www.weather.com.cn/weather/101110101.shtml';
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const LIMIT = 512 * 1024;

async function sourceText(url, signal, fetcher) {
  const res = await fetcher(url, { signal, redirect: 'error', credentials: 'omit' });
  if (!res.ok || !res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.byteLength;
      if (length > LIMIT) return '';
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function headlines(xml, day, now) {
  const result = [];
  for (const [, item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const time = Date.parse(item.match(/<pubDate>\s*([^<]+)<\/pubDate>/i)?.[1] ?? '');
    if (!Number.isFinite(time) || time > now || clock.format(time) !== day) continue;
    const title = (item.match(/<title>\s*([\s\S]*?)<\/title>/i)?.[1] ?? '')
      .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
      .replace(/<[^>]*>/g, '').replace(/&(amp|quot|apos|lt|gt|#39);/g, (_, key) => ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', '#39': "'" })[key])
      .replace(/\s+/g, ' ').trim();
    if (!title || title.length > 110 || /招募|报名|欢迎加入|广告/.test(title) || result.includes(title)) continue;
    result.push(title);
    if (result.length === 8) break;
  }
  return result;
}

export function forecast(data, day) {
  const daily = data?.daily;
  if (daily?.time?.[0] !== day || data?.daily_units?.temperature_2m_min !== '°C' || data?.daily_units?.temperature_2m_max !== '°C') return null;
  const low = daily.temperature_2m_min?.[0], high = daily.temperature_2m_max?.[0], code = daily.weather_code?.[0];
  if (![low, high, code].every(Number.isFinite) || low < -60 || high > 60 || low > high || !Number.isInteger(code) || code < 0 || code > 99) return null;
  return { low: Math.round(low), high: Math.round(high), code };
}

export function chinaForecast(html, day) {
  // The dated headline includes the local issue date, outlook and high/low.
  const issued = html.match(/<input\b[^>]*\bid="fc_24h_internal_update_time"\s+value="(\d{8})\d{2}"/i)?.[1];
  if (issued !== day.replaceAll('-', '')) return null;
  const title = html.match(/<input\b[^>]*\bid="hidden_title"\s+value="([^"<>]+)"/i)?.[1];
  const match = title?.match(/^(\d{1,2})月(\d{1,2})日\d{1,2}时\s+周[一二三四五六日天]\s+([晴阴云雨雪雾霾冰雷阵暴大小中冻夹多转到浮尘扬沙强特极和]{1,20})\s+(-?\d{1,2})\s*\/\s*(-?\d{1,2})\s*(?:°C|℃)$/);
  if (!match || Number(match[1]) !== Number(day.slice(5, 7)) || Number(match[2]) !== Number(day.slice(8))) return null;
  const [, , , conditions, max, min] = match;
  const high = Number(max), low = Number(min);
  if (low < -60 || high > 60 || low > high) return null;
  const code = /雷/.test(conditions) ? 95 : /雪/.test(conditions) ? 73 : /雨/.test(conditions) ? 61
    : /雾/.test(conditions) ? 45 : /晴/.test(conditions) && !/阴|云/.test(conditions) ? 0 : 3;
  return { low, high, code, conditions, source: 'china-weather' };
}

function getWeather(day, signal, fetcher) {
  const completed = new AbortController();
  const shared = AbortSignal.any([signal, completed.signal]);
  function valid(data) {
    if (!data) throw new Error('No same-day forecast');
    return data;
  }
  return Promise.any([
    sourceText(WEATHER, shared, fetcher).then(text => valid(forecast(JSON.parse(text), day))),
    sourceText(CHINA_WEATHER, shared, fetcher).then(text => valid(chinaForecast(text, day))),
  ]).finally(() => completed.abort());
}

export function createBriefs(lifetime, fetcher = fetch) {
  let cached;
  let pending;
  return async function getBriefs(now = Date.now()) {
    const day = clock.format(now);
    if (cached?.day === day && now < cached.until) return cached.data;
    if (pending?.day === day) return pending.result;
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(6500)]);
    const flight = { day, result: Promise.allSettled([
      sourceText(NEWS, signal, fetcher).then(text => headlines(text, day, now)),
      getWeather(day, signal, fetcher),
    ]).then(([news, weather]) => {
      const data = { day, news: news.value ?? [], weather: weather.value ?? null };
      if (pending === flight) {
        cached = { day, data, until: now + (data.news.length && data.weather ? 10 * 60_000 : 60_000) };
        pending = undefined;
      }
      return data;
    }) };
    pending = flight;
    return flight.result;
  };
}
