// Fixed public sources. Weather uses approximate IP location or a selected city; no hydration or session data is sent.
const FEEDS = [
  { name: '界面新闻', url: 'https://a.jiemian.com/index.php?m=article&a=rss' },
  { name: '36氪', url: 'https://www.36kr.com/feed' },
  { name: '少数派', url: 'https://sspai.com/feed' },
  { name: 'Solidot', url: 'https://www.solidot.org/index.rss' },
  { name: 'InfoQ 中文', url: 'https://www.infoq.cn/feed' },
  { name: '爱范儿', url: 'https://www.ifanr.com/feed' },
  { name: 'cnBeta', url: 'https://www.cnbeta.com.tw/backend.php' },
];
const WEATHER = 'https://api.open-meteo.com/v1/forecast';
const IP_LOCATION = 'https://ipwho.is/?fields=success,city,latitude,longitude,timezone.id';
const CITY_SEARCH = 'https://geocoding-api.open-meteo.com/v1/search';
export const XIAN = Object.freeze({ name: '西安', lat: 34.34, lon: 108.94, tz: 'Asia/Shanghai' });
const COMMON_CITIES = [
  ['西安', 'Xi’an', 34.34, 108.94], ['北京', 'Beijing', 39.90, 116.40], ['上海', 'Shanghai', 31.23, 121.47],
  ['广州', 'Guangzhou', 23.13, 113.26], ['深圳', 'Shenzhen', 22.54, 114.06], ['成都', 'Chengdu', 30.57, 104.07],
  ['杭州', 'Hangzhou', 30.27, 120.15], ['重庆', 'Chongqing', 29.56, 106.55], ['武汉', 'Wuhan', 30.59, 114.31],
  ['南京', 'Nanjing', 32.06, 118.80], ['长沙', 'Changsha', 28.23, 112.94], ['天津', 'Tianjin', 39.12, 117.20],
  ['郑州', 'Zhengzhou', 34.75, 113.63], ['苏州', 'Suzhou', 31.30, 120.62], ['青岛', 'Qingdao', 36.07, 120.38],
  ['厦门', 'Xiamen', 24.48, 118.09], ['福州', 'Fuzhou', 26.08, 119.30], ['济南', 'Jinan', 36.67, 117.12],
  ['合肥', 'Hefei', 31.82, 117.23], ['昆明', 'Kunming', 25.04, 102.71], ['南宁', 'Nanning', 22.82, 108.37],
  ['贵阳', 'Guiyang', 26.65, 106.63], ['南昌', 'Nanchang', 28.68, 115.86], ['太原', 'Taiyuan', 37.87, 112.55],
  ['沈阳', 'Shenyang', 41.81, 123.43], ['大连', 'Dalian', 38.91, 121.62], ['哈尔滨', 'Harbin', 45.80, 126.53],
  ['长春', 'Changchun', 43.82, 125.32], ['石家庄', 'Shijiazhuang', 38.04, 114.51], ['兰州', 'Lanzhou', 36.06, 103.83],
];

function commonCity(query, locale) {
  const key = value => value.toLowerCase().replace(/['’\s]/g, '');
  const match = COMMON_CITIES.find(([city, en]) => city === query || key(en) === key(query));
  if (!match) return null;
  const [city, en, lat, lon] = match;
  return { name: city === '西安' || locale === 'zh' ? city : en, lat, lon, tz: 'Asia/Shanghai',
    label: locale === 'zh' ? `${city} · 中国` : `${en}, China` };
}
const CHINA_WEATHER = 'https://www.weather.com.cn/weather/101110101.shtml';
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const LIMIT = 512 * 1024;
const NEWS_LIMIT = 300 * 1024;
/** Enough headlines to stop waiting on the slow feeds. */
const MIN_HEADLINES = 6;
const MAX_HEADLINES = 10;
const MIN_SOURCES = 3;
const PER_SOURCE = 4;
/** A feed clock a little ahead of ours must not hide its own headlines. */
const FUTURE_GRACE_MS = 15 * 60_000;
const SKIP_TITLES = /招募|报名|欢迎加入|广告|扫码|领取|优惠|直播预告/;
const USER_AGENT = 'dsh-drink/1.1 (+https://github.com/glenn5158/DSH-DRINK)';
const MAX_TITLE = 88;

async function sourceText(url, signal, fetcher, limit = LIMIT) {
  const res = await fetcher(url, {
    signal,
    credentials: 'omit',
    redirect: 'follow',
    headers: {
      'user-agent': USER_AGENT,
      accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5',
    },
  });
  if (!res.ok || !res.body) return '';
  if (res.url && !/^https?:/i.test(res.url)) return '';
  const decoder = createDecoder(/charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1]);
  const reader = res.body.getReader();
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.byteLength;
      if (length > limit) return '';
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function createDecoder(charset) {
  if (!charset) return new TextDecoder();
  const label = /^(gb2312|gbk|gb18030)$/i.test(charset) ? 'gb18030' : charset;
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder();
  }
}

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ldquo: '“', rdquo: '”', hellip: '…', mdash: '—', ndash: '–', middot: '·' };

/** A numeric entity outside the Unicode range must not throw away a whole feed. */
function codePointText(key) {
  const value = /^#x/i.test(key) ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
  if (!Number.isInteger(value) || value <= 0 || value > 0x10ffff) return '';
  if (value >= 0xd800 && value <= 0xdfff) return '';
  try {
    return String.fromCodePoint(value);
  } catch {
    return '';
  }
}

function plainText(raw) {
  let text = String(raw ?? '').trim();
  // CDATA markers may be padded with whitespace or repeated, so drop them
  // before any tag stripping: a leftover `<![CDATA[` would eat the title.
  if (text.includes('<![CDATA[')) {
    text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<!\[CDATA\[|\]\]>/g, '');
  }
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, key) => {
      const named = ENTITIES[key] ?? ENTITIES[key.toLowerCase()];
      if (named !== undefined) return named;
      return key.startsWith('#') ? codePointText(key) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Only a plain http(s) address may become a link in the bubble. */
function safeLink(raw) {
  const text = plainText(raw);
  if (text === '') return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function itemField(body, tags) {
  const names = tags.map(tag => tag.replace(/[:.]/g, '\\$&')).join('|');
  return body.match(new RegExp(`<(?:${names})\\b[^>]*>([\\s\\S]*?)</(?:${names})>`, 'i'))?.[1] ?? '';
}

/** Feeds without an offset are Beijing time; keeps the day boundary honest. */
function parseTime(raw) {
  const text = plainText(raw);
  if (text === '') return Number.NaN;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)
    ? text
    : /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(text) ? `${text.replace(' ', 'T')}+08:00` : text;
  return Date.parse(zoned);
}

/** Same-day items of one feed, newest first, with a per-feed cap. */
export function parseFeed(xml, feed, day, now) {
  const items = [];
  for (const [, , body] of String(xml).matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const time = parseTime(itemField(body, ['pubDate', 'published', 'updated', 'dc:date']));
    if (!Number.isFinite(time) || time > now + FUTURE_GRACE_MS || clock.format(time) !== day) continue;
    let title = plainText(itemField(body, ['title']));
    if (!title || SKIP_TITLES.test(title)) continue;
    if (title.length > MAX_TITLE) title = `${title.slice(0, MAX_TITLE - 1).trimEnd()}…`;
    const selfClosing = body.match(/<link\b[^>]*\bhref="([^"]+)"/i)?.[1] ?? '';
    items.push({
      title,
      link: safeLink(itemField(body, ['link'])) || safeLink(selfClosing) || safeLink(itemField(body, ['guid', 'id'])),
      source: feed.name,
      time,
    });
  }
  items.sort((a, b) => b.time - a.time);
  return items.slice(0, PER_SOURCE);
}

/** Merge feeds: freshest first, one copy of each headline. */
export function mergeHeadlines(lists, limit = MAX_HEADLINES) {
  const seen = new Set();
  const merged = [];
  for (const item of lists.flat()) {
    const key = item.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  merged.sort((a, b) => b.time - a.time);
  return merged.slice(0, limit).map(({ title, link, source }) => ({ title, link, source }));
}

/** Resolve once enough distinct headlines from enough feeds arrived, or every feed answered. */
function collect(promises, minimum, controller) {
  return new Promise((resolve) => {
    const pool = [];
    let open = promises.length;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      // Stop the feeds that are still streaming; their data is no longer used.
      controller.abort();
      resolve(pool);
    };
    if (open === 0) {
      close();
      return;
    }
    const ready = () => {
      const titles = new Set(pool.map(entry => entry.title.toLowerCase()));
      const sources = new Set(pool.map(entry => entry.source));
      return titles.size >= minimum && sources.size >= MIN_SOURCES;
    };
    for (const promise of promises) {
      promise.then((list) => {
        pool.push(...list);
        open -= 1;
        if (ready() || open === 0) close();
      }, () => {
        open -= 1;
        if (open === 0) close();
      });
    }
  });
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
  // Attribute order in that markup is not part of any contract, so match the id
  // first and then the value inside the same tag.
  const issuedTag = html.match(/<input\b[^>]*\bid="fc_24h_internal_update_time"[^>]*>/i)?.[0] ?? '';
  const issued = /value="(\d{8})\d{2}"/i.exec(issuedTag)?.[1];
  if (issued !== day.replaceAll('-', '')) return null;
  const titleTag = html.match(/<input\b[^>]*\bid="hidden_title"[^>]*>/i)?.[0] ?? '';
  const title = /value="([^"<>]+)"/i.exec(titleTag)?.[1];
  const match = title?.match(/^(\d{1,2})月(\d{1,2})日\d{1,2}时\s+周[一二三四五六日天]\s+([\u4e00-\u9fa5]{1,20})\s+(-?\d{1,2})\s*\/\s*(-?\d{1,2})\s*(?:°C|℃)$/);
  if (!match || Number(match[1]) !== Number(day.slice(5, 7)) || Number(match[2]) !== Number(day.slice(8))) return null;
  const [, , , conditions, max, min] = match;
  const high = Number(max), low = Number(min);
  if (low < -60 || high > 60 || low > high) return null;
  const code = /雷/.test(conditions) ? 95 : /雪/.test(conditions) ? 73 : /雨/.test(conditions) ? 61
    : /雾/.test(conditions) ? 45 : /晴/.test(conditions) && !/阴|云/.test(conditions) ? 0 : 3;
  return { low, high, code, conditions, source: 'china-weather' };
}

/** One signal that follows every input; older runtimes have no AbortSignal.any. */
function linkedSignal(signals) {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  return controller.signal;
}

export function normalizePlace(place) {
  const name = typeof place?.name === 'string' ? place.name.trim() : '';
  const { lat, lon, tz } = place ?? {};
  if (!name || name.length > 100 || !Number.isFinite(lat) || Math.abs(lat) > 90
    || !Number.isFinite(lon) || Math.abs(lon) > 180 || typeof tz !== 'string' || tz.length > 64) return null;
  try { new Intl.DateTimeFormat('sv-SE', { timeZone: tz }); } catch { return null; }
  return { name, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, tz };
}

export function createLocations(lifetime, fetcher = fetch) {
  let cached, pending;
  const signal = () => linkedSignal([lifetime, AbortSignal.timeout(2500)]);
  return {
    async auto(now = Date.now()) {
      if (cached && now < cached.until) return cached.place;
      if (pending) return pending;
      pending = sourceText(IP_LOCATION, signal(), fetcher, 32 * 1024)
        .then(JSON.parse)
        .then(data => data.success === true ? normalizePlace({ name: data.city, lat: data.latitude, lon: data.longitude, tz: data.timezone?.id }) : null)
        .catch(() => null)
        .then(place => {
          cached = { place: place ?? XIAN, until: now + (place ? 60 : 5) * 60_000 };
          pending = undefined;
          return cached.place;
        });
      return pending;
    },
    async search(query, locale) {
      const input = String(query ?? '').trim();
      if (input.length < 2 || input.length > 80) return [];
      const name = input.replace(/^([\p{Script=Han}]{2,})市$/u, '$1');
      const local = commonCity(name, locale);
      if (local) return [local];
      const url = new URL(CITY_SEARCH);
      url.search = new URLSearchParams({ name, count: '8', language: locale === 'zh' ? 'zh' : 'en' });
      const data = JSON.parse(await sourceText(url.href, linkedSignal([lifetime, AbortSignal.timeout(6000)]), fetcher, 64 * 1024));
      return (Array.isArray(data.results) ? data.results : []).slice(0, 8).flatMap(row => {
        const place = normalizePlace({ name: row?.name, lat: row?.latitude, lon: row?.longitude, tz: row?.timezone });
        if (!place) return [];
        const label = [...new Set([place.name, row.admin1, row.country].filter(value => typeof value === 'string' && value.length <= 100))].join(' · ');
        return [{ ...place, label }];
      });
    },
  };
}

function getWeather(place, day, signal, fetcher) {
  const isXian = place.lat === XIAN.lat && place.lon === XIAN.lon && place.tz === XIAN.tz;
  const url = new URL(WEATHER);
  url.search = new URLSearchParams({ latitude: place.lat, longitude: place.lon,
    daily: 'temperature_2m_min,temperature_2m_max,weather_code', timezone: place.tz, forecast_days: '1' });
  const completed = new AbortController();
  const shared = linkedSignal([signal, completed.signal]);
  function valid(data) {
    if (!data) throw new Error('No same-day forecast');
    return data;
  }
  return Promise.any([
    sourceText(url.href, shared, fetcher).then(text => valid(forecast(JSON.parse(text), day))),
    ...(isXian ? [sourceText(CHINA_WEATHER, shared, fetcher).then(text => valid(chinaForecast(text, day)))] : []),
  ]).finally(() => completed.abort());
}

export function createBriefs(lifetime, fetcher = fetch) {
  let cached;
  let pending;
  return async function getBriefs(now = Date.now(), place = XIAN) {
    const day = clock.format(now);
    const weatherDay = new Intl.DateTimeFormat('sv-SE', { timeZone: place.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const key = JSON.stringify([day, weatherDay, place]);
    if (cached?.key === key && now < cached.until) return cached.data;
    if (pending?.key === key) return pending.result;
    const signal = linkedSignal([lifetime, AbortSignal.timeout(6500)]);
    const newsStop = new AbortController();
    const newsSignal = linkedSignal([signal, newsStop.signal]);
    // Who answered before the cutoff: enough to tell "no news today" from
    // "the network never reached any feed".
    const answered = [];
    const news = collect(FEEDS.map(feed => sourceText(feed.url, newsSignal, fetcher, NEWS_LIMIT)
      .then(xml => parseFeed(xml, feed, day, now))
      .then((list) => {
        answered.push(feed.name);
        return list;
      })
      .catch((error) => {
        // Cancelled feeds are the early return working, not a broken source.
        if (!newsStop.signal.aborted) {
          console.warn(`[whale-water-reminder] news source skipped: ${feed.name}`, error?.message ?? error);
        }
        return [];
      })), MIN_HEADLINES, newsStop)
      .then(lists => mergeHeadlines(lists));
    const flight = { key, result: Promise.allSettled([news, getWeather(place, weatherDay, signal, fetcher)])
      .then(([headlines, weather]) => {
        const data = {
          day,
          location: place.name,
          news: headlines.value ?? [],
          weather: weather.value ?? null,
          sources: { total: FEEDS.length, answered: answered.length },
        };
        if (pending === flight) {
          // A complete answer holds for 10 minutes; a partial one for 5, so a
          // flaky source does not turn every click into nine outbound calls.
          const ttl = data.news.length && data.weather ? 10 * 60_000 : 5 * 60_000;
          cached = { key, data, until: now + ttl };
          pending = undefined;
        }
        return data;
      }) };
    pending = flight;
    return flight.result;
  };
}
