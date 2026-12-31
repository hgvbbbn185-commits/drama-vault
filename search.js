// Online metadata auto-fill via Bangumi public API (zero-key) + optional TMDB API

const BGM_API = 'https://api.bgm.tv';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';

function guessCategoryFromBangumi(subject) {
  if (subject.type === 6) return 'tv';
  // Type 2 = 动画: check tags/name for classic Western/Chinese cartoons vs Japanese anime
  const tagText = (subject.tags || [])
    .map((t) => (typeof t === 'string' ? t : t.name || ''))
    .join(' ');
  const combined = `${tagText} ${subject.name || ''} ${subject.name_cn || ''}`;
  if (/(欧美|美国|迪士尼|皮克斯|童年|国产动画|猫和老鼠|海绵宝宝|小猪佩奇|喜羊羊|熊出没|蜡笔小新|哆啦A梦)/.test(combined)) {
    return 'cartoon';
  }
  return 'anime';
}

function extractYear(dateStr) {
  const m = String(dateStr || '').match(/\d{4}/);
  return m ? m[0] : '';
}

function cleanSummary(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractRegionFromInfobox(infobox = []) {
  if (!Array.isArray(infobox)) return '';
  for (const row of infobox) {
    if (!row || !row.key) continue;
    if (/^(国家\/地区|制片国家\/地区|地区|语言)$/.test(row.key)) {
      if (typeof row.value === 'string') return row.value.trim();
      if (Array.isArray(row.value)) {
        return row.value.map((v) => v?.v || '').filter(Boolean).join(' / ');
      }
    }
  }
  return '';
}

async function searchBangumiV0(keyword, categoryHint) {
  const types =
    categoryHint === 'tv'
      ? [6]
      : categoryHint === 'anime' || categoryHint === 'cartoon'
        ? [2]
        : [2, 6];

  const res = await fetch(`${BGM_API}/v0/search/subjects?limit=12`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      keyword,
      filter: { type: types },
    }),
  });

  if (!res.ok) {
    throw new Error(`Bangumi v0 HTTP ${res.status}`);
  }
  const json = await res.json();
  const list = Array.isArray(json.data) ? json.data : [];
  return list.map((s) => {
    const title = (s.name_cn || s.name || '').trim();
    const originalTitle = s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : '';
    const tags = Array.isArray(s.tags)
      ? s.tags
          .slice(0, 5)
          .map((t) => (typeof t === 'string' ? t : t.name))
          .filter(Boolean)
      : [];
    return {
      source: 'bangumi',
      sourceId: `bgm:${s.id}`,
      rawId: s.id,
      title,
      originalTitle,
      category:
        categoryHint === 'cartoon' && s.type === 2
          ? 'cartoon'
          : guessCategoryFromBangumi(s),
      poster: s.images?.large || s.images?.common || s.images?.medium || '',
      summary: cleanSummary(s.summary),
      year: extractYear(s.date),
      region: '',
      totalEp: Number(s.total_episodes || s.eps || 0) || 0,
      scoreHint: s.rating?.score ? Number(s.rating.score).toFixed(1) : '',
      tags,
    };
  });
}

async function searchBangumiLegacy(keyword, categoryHint) {
  const typeParam =
    categoryHint === 'tv' ? '&type=6' : categoryHint === 'anime' || categoryHint === 'cartoon' ? '&type=2' : '';
  const url = `${BGM_API}/search/subject/${encodeURIComponent(keyword)}?responseGroup=large&max_results=12${typeParam}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Bangumi legacy HTTP ${res.status}`);
  const json = await res.json();
  const list = Array.isArray(json.list) ? json.list : [];
  return list
    .filter((s) => s.type === 2 || s.type === 6)
    .map((s) => {
      const title = (s.name_cn || s.name || '').trim();
      const originalTitle = s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : '';
      return {
        source: 'bangumi',
        sourceId: `bgm:${s.id}`,
        rawId: s.id,
        title,
        originalTitle,
        category:
          categoryHint === 'cartoon' && s.type === 2
            ? 'cartoon'
            : guessCategoryFromBangumi(s),
        poster: s.images?.large || s.images?.common || s.images?.medium || '',
        summary: cleanSummary(s.summary),
        year: extractYear(s.air_date),
        region: '',
        totalEp: Number(s.eps_count || s.eps || 0) || 0,
        scoreHint: s.rating?.score ? Number(s.rating.score).toFixed(1) : '',
        tags: [],
      };
    });
}

async function searchTmdb(keyword, tmdbKey, categoryHint) {
  if (!tmdbKey) return [];
  const isBearer = tmdbKey.length > 40 || tmdbKey.startsWith('eyJ');
  const url = isBearer
    ? `${TMDB_API}/search/tv?language=zh-CN&query=${encodeURIComponent(keyword)}&page=1`
    : `${TMDB_API}/search/tv?api_key=${encodeURIComponent(tmdbKey)}&language=zh-CN&query=${encodeURIComponent(keyword)}&page=1`;

  const headers = { Accept: 'application/json' };
  if (isBearer) headers.Authorization = `Bearer ${tmdbKey}`;

  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const json = await res.json();
  const list = Array.isArray(json.results) ? json.results.slice(0, 10) : [];

  return list.map((s) => {
    const genres = Array.isArray(s.genre_ids) ? s.genre_ids : [];
    const isAnim = genres.includes(16);
    const countries = Array.isArray(s.origin_country) ? s.origin_country : [];
    let category = 'tv';
    if (isAnim) {
      category = countries.includes('JP') ? 'anime' : 'cartoon';
    }
    if (categoryHint === 'tv' || categoryHint === 'anime' || categoryHint === 'cartoon') {
      // keep guessed category if consistent, otherwise trust API
    }
    return {
      source: 'tmdb',
      sourceId: `tmdb:${s.id}`,
      rawId: s.id,
      title: (s.name || s.original_name || '').trim(),
      originalTitle:
        s.original_name && s.original_name !== s.name ? s.original_name.trim() : '',
      category,
      poster: s.poster_path ? `${TMDB_IMG}${s.poster_path}` : '',
      summary: cleanSummary(s.overview),
      year: extractYear(s.first_air_date),
      region: countries.join(' / '),
      totalEp: 0,
      scoreHint: s.vote_average ? Number(s.vote_average).toFixed(1) : '',
      tags: isAnim ? ['动画'] : ['剧集'],
    };
  });
}

/**
 * Search across Bangumi (always available) + optional TMDB (if key configured).
 */
export async function searchShowsOnline(keyword, { categoryHint = 'all', tmdbKey = '' } = {}) {
  const q = String(keyword || '').trim();
  if (!q) return [];

  const tasks = [];

  tasks.push(
    searchBangumiV0(q, categoryHint).catch(() => searchBangumiLegacy(q, categoryHint))
  );

  if (tmdbKey) {
    tasks.push(searchTmdb(q, tmdbKey, categoryHint).catch(() => []));
  }

  const settled = await Promise.allSettled(tasks);
  const results = [];
  let hadError = null;

  for (const r of settled) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      results.push(...r.value);
    } else if (r.status === 'rejected') {
      hadError = r.reason;
    }
  }

  if (results.length === 0 && hadError) {
    throw hadError;
  }

  // Deduplicate loosely by sourceId
  const seen = new Set();
  return results.filter((item) => {
    if (!item.title || seen.has(item.sourceId)) return false;
    seen.add(item.sourceId);
    return true;
  });
}

/**
 * Fetch richer metadata (full summary, total episodes, region, tags) when a user selects a search result.
 */
export async function enrichSearchResult(candidate, tmdbKey = '') {
  if (!candidate) return candidate;

  if (candidate.source === 'bangumi' && candidate.rawId) {
    try {
      const res = await fetch(`${BGM_API}/v0/subjects/${candidate.rawId}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const s = await res.json();
        const region = extractRegionFromInfobox(s.infobox) || candidate.region;
        const tags = Array.isArray(s.tags)
          ? s.tags.slice(0, 5).map((t) => t.name).filter(Boolean)
          : candidate.tags;
        return {
          ...candidate,
          title: (s.name_cn || s.name || candidate.title).trim(),
          originalTitle:
            s.name_cn && s.name && s.name !== s.name_cn
              ? s.name.trim()
              : candidate.originalTitle,
          poster:
            s.images?.large ||
            s.images?.common ||
            s.images?.medium ||
            candidate.poster,
          summary: cleanSummary(s.summary) || candidate.summary,
          year: extractYear(s.date) || candidate.year,
          region: region || (s.type === 2 ? '日本' : ''),
          totalEp: Number(s.total_episodes || s.eps || candidate.totalEp || 0) || 0,
          tags: tags.length ? tags : candidate.tags,
        };
      }
    } catch {
      return candidate;
    }
  }

  if (candidate.source === 'tmdb' && candidate.rawId && tmdbKey) {
    try {
      const isBearer = tmdbKey.length > 40 || tmdbKey.startsWith('eyJ');
      const url = isBearer
        ? `${TMDB_API}/tv/${candidate.rawId}?language=zh-CN`
        : `${TMDB_API}/tv/${candidate.rawId}?api_key=${encodeURIComponent(tmdbKey)}&language=zh-CN`;
      const headers = { Accept: 'application/json' };
      if (isBearer) headers.Authorization = `Bearer ${tmdbKey}`;
      const res = await fetch(url, { headers });
      if (res.ok) {
        const s = await res.json();
        return {
          ...candidate,
          summary: cleanSummary(s.overview) || candidate.summary,
          totalEp: Number(s.number_of_episodes || candidate.totalEp || 0) || 0,
          region:
            (s.origin_country && s.origin_country.join(' / ')) || candidate.region,
          tags: Array.isArray(s.genres)
            ? s.genres.slice(0, 5).map((g) => g.name).filter(Boolean)
            : candidate.tags,
        };
      }
    } catch {
      return candidate;
    }
  }

  return candidate;
}
