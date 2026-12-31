// Online metadata search for Movies, TV Dramas, Anime & Cartoons
// Built-in zero-key Bangumi API + optional TMDB multi-search (movie + tv)

const BGM_API = 'https://api.bgm.tv';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';

function guessCategoryFromBangumi(subject, hint) {
  if (hint === 'movie') return 'movie';
  const tags = (subject.tags || []).map((t) => (typeof t === 'string' ? t : t.name || ''));
  const tagText = tags.join(' ');
  const combined = `${tagText} ${subject.name || ''} ${subject.name_cn || ''}`;
  const eps = Number(subject.total_episodes || subject.eps || 0);

  if (/(剧场版|电影|Movie|Film|动画电影)/i.test(combined) || (subject.platform && /(剧场版|电影)/.test(subject.platform))) {
    return 'movie';
  }
  if (subject.type === 6) {
    if (eps === 1) return 'movie';
    return 'tv';
  }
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

function extractInfoboxField(infobox = [], regex) {
  if (!Array.isArray(infobox)) return '';
  for (const row of infobox) {
    if (!row || !row.key) continue;
    if (regex.test(row.key)) {
      if (typeof row.value === 'string') return row.value.trim();
      if (Array.isArray(row.value)) {
        return row.value.map((v) => v?.v || '').filter(Boolean).join(' / ');
      }
    }
  }
  return '';
}

function parseMinutes(str) {
  const m = String(str || '').match(/(\d{1,3})\s*(分钟|分|min)/i);
  return m ? parseInt(m[1], 10) : 0;
}

async function searchBangumiV0(keyword, categoryHint) {
  const types =
    categoryHint === 'tv'
      ? [6]
      : categoryHint === 'anime' || categoryHint === 'cartoon'
        ? [2]
        : [2, 6];

  const res = await fetch(`${BGM_API}/v0/search/subjects?limit=14`, {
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

  if (!res.ok) throw new Error(`Bangumi HTTP ${res.status}`);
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
    const cat = guessCategoryFromBangumi(s, categoryHint);
    return {
      source: 'bangumi',
      sourceId: `bgm:${s.id}`,
      rawId: s.id,
      title,
      originalTitle,
      category: cat,
      poster: s.images?.large || s.images?.common || s.images?.medium || '',
      summary: cleanSummary(s.summary),
      year: extractYear(s.date),
      region: '',
      totalEp: cat === 'movie' ? 1 : Number(s.total_episodes || s.eps || 0) || 0,
      runtime: cat === 'movie' ? 115 : cat === 'tv' ? 45 : 24,
      tags,
    };
  });
}

async function searchBangumiLegacy(keyword, categoryHint) {
  const typeParam =
    categoryHint === 'tv'
      ? '&type=6'
      : categoryHint === 'anime' || categoryHint === 'cartoon'
        ? '&type=2'
        : '';
  const url = `${BGM_API}/search/subject/${encodeURIComponent(keyword)}?responseGroup=large&max_results=14${typeParam}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Bangumi legacy HTTP ${res.status}`);
  const json = await res.json();
  const list = Array.isArray(json.list) ? json.list : [];
  return list
    .filter((s) => s.type === 2 || s.type === 6)
    .map((s) => {
      const title = (s.name_cn || s.name || '').trim();
      const originalTitle = s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : '';
      const cat = guessCategoryFromBangumi(s, categoryHint);
      return {
        source: 'bangumi',
        sourceId: `bgm:${s.id}`,
        rawId: s.id,
        title,
        originalTitle,
        category: cat,
        poster: s.images?.large || s.images?.common || s.images?.medium || '',
        summary: cleanSummary(s.summary),
        year: extractYear(s.air_date),
        region: '',
        totalEp: cat === 'movie' ? 1 : Number(s.eps_count || s.eps || 0) || 0,
        runtime: cat === 'movie' ? 115 : cat === 'tv' ? 45 : 24,
        tags: [],
      };
    });
}

async function searchTmdb(keyword, tmdbKey, categoryHint) {
  if (!tmdbKey) return [];
  const isBearer = tmdbKey.length > 40 || tmdbKey.startsWith('eyJ');
  const endpoint =
    categoryHint === 'movie'
      ? 'search/movie'
      : categoryHint === 'tv' || categoryHint === 'anime' || categoryHint === 'cartoon'
        ? 'search/tv'
        : 'search/multi';

  const url = isBearer
    ? `${TMDB_API}/${endpoint}?language=zh-CN&query=${encodeURIComponent(keyword)}&page=1`
    : `${TMDB_API}/${endpoint}?api_key=${encodeURIComponent(tmdbKey)}&language=zh-CN&query=${encodeURIComponent(keyword)}&page=1`;

  const headers = { Accept: 'application/json' };
  if (isBearer) headers.Authorization = `Bearer ${tmdbKey}`;

  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const json = await res.json();
  const list = Array.isArray(json.results) ? json.results.slice(0, 12) : [];

  return list
    .filter((s) => !s.media_type || s.media_type === 'movie' || s.media_type === 'tv')
    .map((s) => {
      const isMovie = endpoint === 'search/movie' || s.media_type === 'movie';
      const genres = Array.isArray(s.genre_ids) ? s.genre_ids : [];
      const isAnim = genres.includes(16);
      const countries = Array.isArray(s.origin_country) ? s.origin_country : [];
      let category = isMovie ? 'movie' : 'tv';
      if (!isMovie && isAnim) {
        category = countries.includes('JP') ? 'anime' : 'cartoon';
      }
      const title = (s.title || s.name || s.original_title || s.original_name || '').trim();
      const orig = (s.original_title || s.original_name || '').trim();
      return {
        source: isMovie ? 'tmdb-movie' : 'tmdb-tv',
        sourceId: `tmdb:${isMovie ? 'm' : 't'}:${s.id}`,
        rawId: s.id,
        title,
        originalTitle: orig && orig !== title ? orig : '',
        category,
        poster: s.poster_path ? `${TMDB_IMG}${s.poster_path}` : '',
        summary: cleanSummary(s.overview),
        year: extractYear(s.release_date || s.first_air_date),
        region: countries.join(' / '),
        totalEp: isMovie ? 1 : 0,
        runtime: isMovie ? 115 : 45,
        tags: isAnim ? ['动画'] : isMovie ? ['电影'] : ['剧集'],
      };
    });
}

export async function searchShowsOnline(keyword, { categoryHint = 'all', tmdbKey = '' } = {}) {
  const q = String(keyword || '').trim();
  if (!q) return [];

  const tasks = [];
  if (tmdbKey) {
    tasks.push(searchTmdb(q, tmdbKey, categoryHint).catch(() => []));
  }
  tasks.push(
    searchBangumiV0(q, categoryHint).catch(() => searchBangumiLegacy(q, categoryHint))
  );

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
  if (results.length === 0 && hadError) throw hadError;

  const seen = new Set();
  return results.filter((item) => {
    if (!item.title || seen.has(item.sourceId)) return false;
    seen.add(item.sourceId);
    return true;
  });
}

export async function enrichSearchResult(candidate, tmdbKey = '') {
  if (!candidate) return candidate;

  if (candidate.source === 'bangumi' && candidate.rawId) {
    try {
      const res = await fetch(`${BGM_API}/v0/subjects/${candidate.rawId}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const s = await res.json();
        const region = extractInfoboxField(s.infobox, /^(国家\/地区|制片国家\/地区|地区|语言)$/);
        const lenStr = extractInfoboxField(s.infobox, /^(片长|时长|话数时长)$/);
        const mins = parseMinutes(lenStr);
        const tags = Array.isArray(s.tags)
          ? s.tags.slice(0, 5).map((t) => t.name).filter(Boolean)
          : candidate.tags;
        const isMovie =
          candidate.category === 'movie' ||
          (s.platform && /(剧场版|电影)/.test(s.platform));
        return {
          ...candidate,
          category: isMovie ? 'movie' : candidate.category,
          title: (s.name_cn || s.name || candidate.title).trim(),
          originalTitle:
            s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : candidate.originalTitle,
          poster: s.images?.large || s.images?.common || s.images?.medium || candidate.poster,
          summary: cleanSummary(s.summary) || candidate.summary,
          year: extractYear(s.date) || candidate.year,
          region: region || (s.type === 2 ? '日本' : ''),
          totalEp: isMovie ? 1 : Number(s.total_episodes || s.eps || candidate.totalEp || 0) || 0,
          runtime: mins || candidate.runtime || (isMovie ? 115 : 24),
          tags: tags.length ? tags : candidate.tags,
        };
      }
    } catch {
      return candidate;
    }
  }

  if ((candidate.source === 'tmdb-movie' || candidate.source === 'tmdb-tv') && candidate.rawId && tmdbKey) {
    try {
      const isMovie = candidate.source === 'tmdb-movie';
      const isBearer = tmdbKey.length > 40 || tmdbKey.startsWith('eyJ');
      const path = isMovie ? `movie/${candidate.rawId}` : `tv/${candidate.rawId}`;
      const url = isBearer
        ? `${TMDB_API}/${path}?language=zh-CN`
        : `${TMDB_API}/${path}?api_key=${encodeURIComponent(tmdbKey)}&language=zh-CN`;
      const headers = { Accept: 'application/json' };
      if (isBearer) headers.Authorization = `Bearer ${tmdbKey}`;
      const res = await fetch(url, { headers });
      if (res.ok) {
        const s = await res.json();
        return {
          ...candidate,
          summary: cleanSummary(s.overview) || candidate.summary,
          totalEp: isMovie ? 1 : Number(s.number_of_episodes || candidate.totalEp || 0) || 0,
          runtime: isMovie
            ? Number(s.runtime) || candidate.runtime || 115
            : Number(s.episode_run_time?.[0]) || candidate.runtime || 45,
          region:
            (s.production_countries?.[0]?.name || s.origin_country?.join(' / ')) ||
            candidate.region,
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
