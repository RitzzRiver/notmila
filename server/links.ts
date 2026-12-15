const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[::1\])/i;

export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  image?: string;
  siteName?: string;
}

function decodeEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function getAttr(tag: string, attr: string): string | undefined {
  const re = new RegExp(`${attr}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(re);
  if (!match) return undefined;
  return match[2] ?? match[3] ?? match[4];
}

function parseMeta(html: string, baseUrl: string): Partial<LinkPreview> {
  const meta: Record<string, string> = {};
  for (const tag of html.match(/<meta\s+[^>]*>/gi) || []) {
    const key = (getAttr(tag, 'property') || getAttr(tag, 'name') || '').toLowerCase();
    const content = getAttr(tag, 'content');
    if (key && content && !(key in meta)) meta[key] = content;
  }
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title =
    meta['og:title'] ||
    meta['twitter:title'] ||
    (titleTag ? decodeEntities(titleTag).trim() : '') ||
    new URL(baseUrl).hostname;
  let image: string | undefined = meta['og:image'] || meta['twitter:image'] || meta['og:image:url'];
  if (image) {
    try {
      image = new URL(image, baseUrl).toString();
    } catch {
      image = undefined;
    }
  }
  return {
    title: decodeEntities(title).slice(0, 200),
    description: decodeEntities(meta['og:description'] || meta['description'] || '').slice(0, 300) || undefined,
    image,
    siteName: meta['og:site_name'] ? decodeEntities(meta['og:site_name']) : undefined,
  };
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let out = '';
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    out += decoder.decode(value, { stream: true });
  }
  try {
    await reader.cancel();
  } catch {
    /* ignore */
  }
  return out;
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreview> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('El enlace no es válido.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Solo se admiten enlaces http o https.');
  }
  if (PRIVATE_HOST.test(url.hostname)) {
    throw new Error('No se pueden previsualizar direcciones locales.');
  }
  const fallback: LinkPreview = {
    url: url.toString(),
    title: url.hostname.replace(/^www\./, ''),
    siteName: url.hostname.replace(/^www\./, ''),
  };
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: {
        'user-agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'es,en;q=0.8',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) return fallback;
    const type = response.headers.get('content-type') || '';
    if (!type.includes('html')) return fallback;
    const html = await readLimited(response, 400_000);
    return { ...fallback, ...parseMeta(html, response.url || url.toString()) };
  } catch {
    return fallback;
  }
}
