const MAX_RESPONSE_BYTES = 1024 * 1024;

function firstText(value, limit = 300) {
  return Array.isArray(value) && typeof value[0] === 'string' ? value[0].replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

function cleanAbstract(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim().slice(0, 1500);
}

function publishedDate(item) {
  const date = item?.['published-print']?.['date-parts']?.[0] ||
    item?.['published-online']?.['date-parts']?.[0] ||
    item?.created?.['date-parts']?.[0];
  if (!Array.isArray(date) || !date.length) return '';
  return date.map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
}

export function createResearchTools(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = Math.max(1_000, Math.min(30_000, Number(options.timeoutMs) || 15_000));
  return [{
    name: 'research.crossref.search',
    description: 'Search public scholarly metadata through the Crossref works API. Returns titles, authors, publication dates, DOI links and short abstracts.',
    permission: 'network',
    schema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2, maxLength: 160 },
        limit: { type: 'integer', minimum: 1, maximum: 10 }
      },
      required: ['query'],
      additionalProperties: false
    },
    approvalSummary: ({ query, limit }) => 'Search Crossref scholarly metadata for: ' + query.trim().slice(0, 160) + ' (up to ' + (limit || 5) + ' results)',
    handler: async ({ query, limit = 5 }, context) => {
      if (typeof query !== 'string' || query.trim().length < 2 || query.trim().length > 160) {
        throw new Error('Research query must contain 2–160 characters.');
      }
      const rows = Math.max(1, Math.min(10, Math.floor(Number(limit) || 5)));
      const url = new URL('https://api.crossref.org/works');
      url.searchParams.set('query', query.trim());
      url.searchParams.set('rows', String(rows));
      url.searchParams.set('select', 'DOI,title,author,published-print,published-online,created,URL,container-title,abstract,type');
      const signal = context.signal
        ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      let response;
      try {
        response = await fetchImpl(url.toString(), {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'AFA-Engineering-Hub/1.0' },
          signal
        });
      } catch {
        throw new Error('Crossref research request failed or timed out.');
      }
      if (!response.ok) throw new Error('Crossref research service returned an unsuccessful response.');
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > MAX_RESPONSE_BYTES) throw new Error('Crossref response exceeded the size limit.');
      const raw = await response.text();
      if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) throw new Error('Crossref response exceeded the size limit.');
      let data;
      try { data = JSON.parse(raw); }
      catch { throw new Error('Crossref returned invalid JSON.'); }
      const sourceItems = Array.isArray(data?.message?.items) ? data.message.items : [];
      const items = sourceItems.slice(0, rows).map(item => ({
        title: firstText(item.title),
        authors: Array.isArray(item.author) ? item.author.slice(0, 8).map(author =>
          [author.given, author.family].filter(value => typeof value === 'string').join(' ').slice(0, 100)
        ).filter(Boolean) : [],
        published: publishedDate(item),
        doi: typeof item.DOI === 'string' ? item.DOI.slice(0, 128) : '',
        url: typeof item.URL === 'string' && item.URL.startsWith('https://') ? item.URL.slice(0, 500) : '',
        journal: firstText(item['container-title'], 200),
        abstract: cleanAbstract(item.abstract),
        type: typeof item.type === 'string' ? item.type.slice(0, 80) : ''
      })).filter(item => item.title);
      return { query: query.trim(), count: items.length, items };
    }
  }, {
    name: 'research.arxiv.search',
    description: 'Search public arXiv preprint metadata for scientific and engineering papers. Returns titles, authors, publication dates, abstracts and arXiv links.',
    permission: 'network',
    schema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2, maxLength: 120 },
        limit: { type: 'integer', minimum: 1, maximum: 10 }
      },
      required: ['query'],
      additionalProperties: false
    },
    approvalSummary: ({ query, limit }) => 'Search arXiv preprints for: ' + query.trim().slice(0, 120) + ' (up to ' + (limit || 5) + ' results)',
    handler: async ({ query, limit = 5 }, context) => {
      if (typeof query !== 'string' || query.trim().length < 2 || query.trim().length > 120 ||
          !/^[a-zA-Z0-9\\s-]+$/.test(query.trim())) {
        throw new Error('arXiv query must use 2–120 letters, numbers, spaces or hyphens.');
      }
      const rows = Math.max(1, Math.min(10, Math.floor(Number(limit) || 5)));
      const url = new URL('https://export.arxiv.org/api/query');
      url.searchParams.set('search_query', 'all:' + query.trim());
      url.searchParams.set('start', '0');
      url.searchParams.set('max_results', String(rows));
      const signal = context.signal
        ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      let response;
      try {
        response = await fetchImpl(url.toString(), {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/atom+xml', 'user-agent': 'AFA-Engineering-Hub/1.0' },
          signal
        });
      } catch {
        throw new Error('arXiv research request failed or timed out.');
      }
      if (!response.ok) throw new Error('arXiv research service returned an unsuccessful response.');
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > MAX_RESPONSE_BYTES) throw new Error('arXiv response exceeded the size limit.');
      const raw = await response.text();
      if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) throw new Error('arXiv response exceeded the size limit.');
      if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error('arXiv response contains unsupported XML declarations.');
      const decode = value => value
        .replace(/<[^>]*>/g, ' ')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
          const code = Number.parseInt(hex, 16);
          return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
        })
        .replace(/&#(\\d+);/g, (_, decimal) => {
          const code = Number(decimal);
          return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
        })
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/\\s+/g, ' ').trim();
      const tag = (block, name) => {
        const match = new RegExp('<' + name + '(?:\\\\s[^>]*)?>([\\\\s\\\\S]*?)</' + name + '>', 'i').exec(block);
        return match ? decode(match[1]) : '';
      };
      const entries = [...raw.matchAll(/<entry(?:\\s[^>]*)?>([\\\\s\\\\S]*?)</entry>/gi)].slice(0, rows);
      const items = entries.map(match => {
        const block = match[1];
        const id = tag(block, 'id');
        const published = tag(block, 'published').slice(0, 10);
        const authors = [...block.matchAll(/<author(?:\\s[^>]*)?>[\\\\s\\\\S]*?<name(?:\\s[^>]*)?>([\\\\s\\\\S]*?)</name>[\\\\s\\\\S]*?</author>/gi)]
          .slice(0, 8).map(author => decode(author[1]).slice(0, 100));
        return {
          title: tag(block, 'title').slice(0, 300),
          summary: tag(block, 'summary').slice(0, 1500),
          authors,
          published,
          url: id.startsWith('https://arxiv.org/abs/') ? id.slice(0, 300) : ''
        };
      }).filter(item => item.title && item.url);
      return { query: query.trim(), count: items.length, items };
    }
  }];
}
