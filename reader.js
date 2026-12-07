/**
 * Reads a news page on the Host and hands back clean text.
 *
 * The browsers on this machine have no internet, but the Host does, so the
 * article is fetched here and shown inside the app instead of handing the URL
 * to a browser. Only http(s) is fetched, size and time are bounded, and the
 * result is cached briefly because the same headline is easy to click twice.
 */
const MAX_BYTES = 400 * 1024;
const MAX_PARAGRAPHS = 30;
const MAX_CHARS = 8000;
const TIMEOUT_MS = 8000;
const CACHE_MS = 10 * 60_000;
const CACHE_ENTRIES = 16;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) dsh-drink/1.1';

const BLOCK_RE = /<(p|h2|h3|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
const DROP_RE = /<(script|style|noscript|svg|iframe|form|nav|footer|aside|header)\b[^>]*>[\s\S]*?<\/\1>/gi;
const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ldquo: '“', rdquo: '”', hellip: '…', mdash: '—', ndash: '–', middot: '·' };

export function readTarget(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '' || text.length > 2048) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function plainText(raw) {
  return String(raw ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, key) => {
      const named = ENTITIES[key.toLowerCase()];
      if (named !== undefined) return named;
      if (key[0] !== '#') return whole;
      const value = /^#x/i.test(key) ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html, key) {
  const tag = html.match(new RegExp(`<meta\\b[^>]*\\b(?:property|name)=["']${key}["'][^>]*>`, 'i'))?.[0];
  return tag ? plainText(/content=["']([\s\S]*?)["']/i.exec(tag)?.[1] ?? '') : '';
}

/** Title plus the readable paragraphs of one article page. */
export function extract(html) {
  const page = String(html ?? '');
  const title = metaContent(page, 'og:title')
    || plainText(page.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const body = (page.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1]
    ?? page.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]
    ?? page.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1]
    ?? page)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(DROP_RE, ' ');
  const paragraphs = [];
  let total = 0;
  const seen = new Set();
  for (const [, , inner] of body.matchAll(BLOCK_RE)) {
    const text = plainText(inner);
    if (text.length < 12 || seen.has(text)) continue;
    seen.add(text);
    paragraphs.push(text);
    total += text.length;
    if (paragraphs.length >= MAX_PARAGRAPHS || total >= MAX_CHARS) break;
  }
  if (paragraphs.length === 0) {
    const text = plainText(body);
    for (let index = 0; index < text.length && paragraphs.length < MAX_PARAGRAPHS; index += 400) {
      paragraphs.push(text.slice(index, index + 400));
    }
  }
  return { title: title.slice(0, 160), paragraphs };
}

async function fetchPage(url, signal, fetcher) {
  const res = await fetcher(url, {
    signal,
    redirect: 'follow',
    credentials: 'omit',
    headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
  });
  if (!res.ok || !res.body) return '';
  if (res.url && !/^https?:/i.test(res.url)) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder(/charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1] ?? 'utf-8');
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.byteLength;
      if (length > MAX_BYTES) return text;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function createReader(lifetime, fetcher = fetch) {
  const cache = new Map();
  return async function readArticle(raw) {
    const url = readTarget(raw);
    if (url === null) return { ok: false, code: 'bad-url' };
    const cached = cache.get(url);
    if (cached && Date.now() < cached.until) return cached.value;
    const signal = typeof AbortSignal.any === 'function'
      ? AbortSignal.any([lifetime, AbortSignal.timeout(TIMEOUT_MS)])
      : lifetime;
    try {
      const { title, paragraphs } = extract(await fetchPage(url, signal, fetcher));
      const value = paragraphs.length === 0
        ? { ok: false, code: 'empty' }
        : { ok: true, url, title, paragraphs };
      if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      cache.set(url, { value, until: Date.now() + CACHE_MS });
      return value;
    } catch (error) {
      return { ok: false, code: 'fetch-failed', detail: String(error?.message ?? error).slice(0, 120) };
    }
  };
}
