// Multi-engine online metadata search for Movies, TV Dramas, Anime & Cartoons
// Engines:
// 1. Douban public suggest + mobile detail (Native Android APK via CapacitorHttp - China direct, zero VPN)
// 2. Apple iTunes Chinese catalog (Native APK fetch + Web JSONP - China direct, zero VPN, rich Chinese synopses)
// 3. Bangumi v0 + legacy (Anime, Donghua, Cartoons, Asian TV/Movies)
// 4. TVMaze (International TV fallback)
// 5. Optional TMDB (if user configures a free TMDB key in Settings)

const BGM_API = 'https://api.bgm.tv';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
const NATIVE_UA = 'DramaVault/2.1 (Android; +https://github.com/hgvbbbn185-commits/drama-vault)';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

function isNativeApp() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

/**
 * Promise.race timeout wrapper (works reliably in both Web browsers and CapacitorHttp native fetch).
 */
function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('请求超时'));
      }
    }, timeoutMs);

    fetch(url, options)
      .then((res) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(res);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
  });
}

async function fetchJsonText(url, options = {}, timeoutMs = 7000) {
  const res = await fetchWithTimeout(url, options, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  return JSON.parse(text);
}

/**
 * JSONP helper for Apple iTunes Search API on Web browsers (avoids CORS cleanly, works in China).
 */
function fetchJsonp(url, timeoutMs = 6500) {
  return new Promise((resolve, reject) => {
    const cbName = `__dvJsonp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const sep = url.includes('?') ? '&' : '?';
    const script = document.createElement('script');
    let done = false;

    const cleanup = () => {
      delete window[cbName];
      script.remove();
    };

    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        cleanup();
        reject(new Error('JSONP 超时'));
      }
    }, timeoutMs);

    window[cbName] = (data) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        cleanup();
        resolve(data);
      }
    };

    script.onerror = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('JSONP 加载失败'));
      }
    };

    script.src = `${url}${sep}callback=${encodeURIComponent(cbName)}`;
    document.head.appendChild(script);
  });
}

function extractYear(dateStr) {
  const m = String(dateStr || '').match(/\d{4}/);
  return m ? m[0] : '';
}

function cleanSummary(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, '')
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

function guessCategoryFromBangumi(subject, hint) {
  if (hint === 'movie') return 'movie';
  const tags = (subject.tags || []).map((t) => (typeof t === 'string' ? t : t.name || ''));
  const combined = `${tags.join(' ')} ${subject.name || ''} ${subject.name_cn || ''}`;
  const eps = Number(subject.total_episodes || subject.eps || 0);

  if (
    /(剧场版|电影|Movie|Film|动画电影)/i.test(combined) ||
    (subject.platform && /(剧场版|电影)/.test(subject.platform))
  ) {
    return 'movie';
  }
  if (subject.type === 6) {
    return eps === 1 ? 'movie' : 'tv';
  }
  if (/(欧美|美国|迪士尼|皮克斯|童年|国产动画|猫和老鼠|海绵宝宝|小猪佩奇|喜羊羊|熊出没|蜡笔小新|哆啦A梦)/.test(combined)) {
    return 'cartoon';
  }
  return 'anime';
}

// ==================== ENGINE 1: 豆瓣公开搜索 (Native Android APK, China Direct) ====================
async function searchDouban(keyword, categoryHint) {
  if (!isNativeApp()) return [];
  const url = `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(keyword)}`;
  const data = await fetchJsonText(
    url,
    {
      headers: {
        'User-Agent': MOBILE_UA,
        Referer: 'https://movie.douban.com/',
        Accept: 'application/json',
      },
    },
    6000
  );

  if (!Array.isArray(data)) return [];

  return data
    .filter((d) => d && d.id && d.title)
    .slice(0, 10)
    .map((d) => {
      const epCount = parseInt(d.episode, 10) || 0;
      let cat = epCount > 1 ? 'tv' : 'movie';
      if (categoryHint === 'anime' || categoryHint === 'cartoon') {
        cat = epCount > 1 ? categoryHint : categoryHint;
      } else if (categoryHint === 'movie' && epCount <= 1) {
        cat = 'movie';
      } else if (categoryHint === 'tv' && epCount > 0) {
        cat = 'tv';
      }

      const poster = String(d.img || '').replace('/s_ratio_poster/', '/m_ratio_poster/');
      return {
        source: 'douban',
        sourceLabel: '豆瓣',
        sourceId: `douban:${d.id}`,
        rawId: String(d.id),
        title: String(d.title || '').trim(),
        originalTitle:
          d.sub_title && d.sub_title !== d.title ? String(d.sub_title).trim() : '',
        category: cat,
        poster,
        summary: '',
        year: extractYear(d.year),
        region: '',
        totalEp: cat === 'movie' ? 1 : epCount,
        runtime: cat === 'movie' ? 115 : 45,
        tags: [],
      };
    });
}

// ==================== ENGINE 2: Apple iTunes 中文影视库 (China Direct, APK + Web) ====================
async function queryItunesCountry(keyword, country, media, entity) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(keyword)}&country=${country}&media=${media}&entity=${entity}&lang=zh_cn&limit=8`;
  if (isNativeApp()) {
    return fetchJsonText(url, { headers: { 'User-Agent': MOBILE_UA } }, 6500);
  }
  return fetchJsonp(url, 6500);
}

async function searchItunes(keyword, categoryHint) {
  const queries = [];
  if (categoryHint === 'tv' || categoryHint === 'anime' || categoryHint === 'cartoon') {
    queries.push(queryItunesCountry(keyword, 'hk', 'movie', 'movie').catch(() => null));
    queries.push(queryItunesCountry(keyword, 'us', 'tvShow', 'tvSeason').catch(() => null));
  } else {
    queries.push(queryItunesCountry(keyword, 'hk', 'movie', 'movie').catch(() => null));
    queries.push(queryItunesCountry(keyword, 'tw', 'movie', 'movie').catch(() => null));
  }

  const responses = await Promise.all(queries);
  const rawList = [];
  for (const res of responses) {
    if (res && Array.isArray(res.results)) rawList.push(...res.results);
  }

  const out = [];
  const seen = new Set();
  for (const r of rawList) {
    const id = r.trackId || r.collectionId;
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const isTv = r.wrapperType === 'collection' || r.kind === 'tv-episode';
    const title = String(r.trackName || r.collectionName || '').trim();
    if (!title) continue;

    const genre = String(r.primaryGenreName || '').trim();
    let cat = isTv ? 'tv' : 'movie';
    if (isTv && /(动画|動畫|Anime|Animation|Kids)/i.test(genre)) {
      cat = categoryHint === 'cartoon' ? 'cartoon' : 'anime';
    }
    if (categoryHint === 'movie') cat = 'movie';

    const rawArt = String(r.artworkUrl100 || r.artworkUrl60 || '');
    const poster = rawArt ? rawArt.replace(/\d+x\d+bb\./i, '600x900bb.') : '';
    const mins = r.trackTimeMillis ? Math.round(Number(r.trackTimeMillis) / 60000) : 0;

    out.push({
      source: 'itunes',
      sourceLabel: 'Apple 影视',
      sourceId: `itunes:${id}`,
      rawId: String(id),
      title,
      originalTitle: '',
      category: cat,
      poster,
      summary: cleanSummary(r.longDescription || r.shortDescription || ''),
      year: extractYear(r.releaseDate),
      region: '',
      totalEp: isTv ? Number(r.trackCount) || 0 : 1,
      runtime: mins || (cat === 'movie' ? 115 : 45),
      tags: genre ? [genre] : [],
    });
  }
  return out.slice(0, 10);
}

// ==================== ENGINE 3: Bangumi (Anime / Donghua / Cartoons / Asian TV) ====================
async function searchBangumiV0(keyword, categoryHint) {
  const types =
    categoryHint === 'tv'
      ? [6]
      : categoryHint === 'anime' || categoryHint === 'cartoon'
        ? [2]
        : [2, 6];

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (isNativeApp()) headers['User-Agent'] = NATIVE_UA;

  const json = await fetchJsonText(
    `${BGM_API}/v0/search/subjects?limit=12`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        keyword,
        filter: { type: types },
      }),
    },
    6500
  );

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
      sourceLabel: 'Bangumi',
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
  const url = `${BGM_API}/search/subject/${encodeURIComponent(keyword)}?responseGroup=large&max_results=10${typeParam}`;
  const headers = { Accept: 'application/json' };
  if (isNativeApp()) headers['User-Agent'] = NATIVE_UA;

  const json = await fetchJsonText(url, { headers }, 6500);
  const list = Array.isArray(json.list) ? json.list : [];
  return list
    .filter((s) => s.type === 2 || s.type === 6)
    .map((s) => {
      const title = (s.name_cn || s.name || '').trim();
      const originalTitle = s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : '';
      const cat = guessCategoryFromBangumi(s, categoryHint);
      return {
        source: 'bangumi',
        sourceLabel: 'Bangumi',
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

// ==================== ENGINE 4: TVMaze (International Series Fallback) ====================
async function searchTvMaze(keyword, categoryHint) {
  if (categoryHint === 'movie') return [];
  const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(keyword)}`;
  const list = await fetchJsonText(url, { headers: { Accept: 'application/json' } }, 5500);
  if (!Array.isArray(list)) return [];
  return list.slice(0, 6).map(({ show }) => {
    const genres = Array.isArray(show.genres) ? show.genres : [];
    const isAnim = show.type === 'Animation' || genres.includes('Anime');
    let cat = 'tv';
    if (isAnim) cat = show.language === 'Japanese' ? 'anime' : 'cartoon';
    return {
      source: 'tvmaze',
      sourceLabel: 'TVMaze',
      sourceId: `tvmaze:${show.id}`,
      rawId: show.id,
      title: String(show.name || '').trim(),
      originalTitle: '',
      category: cat,
      poster: show.image?.original || show.image?.medium || '',
      summary: cleanSummary(show.summary),
      year: extractYear(show.premiered),
      region: show.network?.country?.name || show.webChannel?.country?.name || '',
      totalEp: 0,
      runtime: Number(show.averageRuntime || show.runtime) || 45,
      tags: genres.slice(0, 4),
    };
  });
}

// ==================== ENGINE 5: Optional TMDB (User Key) ====================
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

  const json = await fetchJsonText(url, { headers }, 6500);
  const list = Array.isArray(json.results) ? json.results.slice(0, 10) : [];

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
        sourceLabel: 'TMDB',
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

/**
 * Fast-first multi-provider aggregator:
 * Launches all providers in parallel; as soon as any provider yields results,
 * waits at most `graceMs` for sibling fast providers to finish, then returns immediately
 * so blocked/slow overseas endpoints never hang domestic mobile searches.
 */
function runFastParallel(providers, graceMs = 1800, maxMs = 7500) {
  return new Promise((resolve) => {
    const collected = new Array(providers.length).fill(null);
    let finishedCount = 0;
    let hasHits = false;
    let resolved = false;
    let graceTimer = null;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      clearTimeout(graceTimer);
      clearTimeout(maxTimer);
      const merged = [];
      for (const arr of collected) {
        if (Array.isArray(arr)) merged.push(...arr);
      }
      resolve(merged);
    };

    const maxTimer = setTimeout(finish, maxMs);

    providers.forEach((p, idx) => {
      Promise.resolve(p)
        .then((res) => {
          if (Array.isArray(res) && res.length > 0) {
            collected[idx] = res;
            if (!hasHits) {
              hasHits = true;
              graceTimer = setTimeout(finish, graceMs);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          finishedCount++;
          if (finishedCount === providers.length) finish();
        });
    });
  });
}

export async function searchShowsOnline(keyword, { categoryHint = 'all', tmdbKey = '' } = {}) {
  const q = String(keyword || '').trim();
  if (!q) return [];

  const providers = [];

  if (tmdbKey) {
    providers.push(searchTmdb(q, tmdbKey, categoryHint));
  }

  // China-direct zero-VPN engines first for instant domestic response
  if (isNativeApp()) {
    providers.push(searchDouban(q, categoryHint));
  }
  providers.push(searchItunes(q, categoryHint));

  // Bangumi (excellent for anime/donghua/cartoons/Asian dramas)
  providers.push(
    searchBangumiV0(q, categoryHint).catch(() => searchBangumiLegacy(q, categoryHint))
  );

  // TVMaze fallback for English/Western TV
  if (categoryHint !== 'movie') {
    providers.push(searchTvMaze(q, categoryHint));
  }

  const results = await runFastParallel(providers, 1800, 7500);

  const seen = new Set();
  const deduped = results.filter((item) => {
    if (!item || !item.title) return false;
    const dedupKey = `${item.source}:${item.sourceId}`;
    if (seen.has(dedupKey)) return false;
    seen.add(dedupKey);
    return true;
  });

  // Rank exact/Chinese-matching titles & items with posters/summaries higher
  const qLower = q.toLowerCase();
  const queryHasChinese = /[\u4e00-\u9fa5]/.test(q);
  const scoreItem = (item) => {
    let s = 0;
    const tLower = item.title.toLowerCase();
    if (tLower === qLower) s += 100;
    else if (tLower.includes(qLower)) s += 60;
    if (queryHasChinese && /[\u4e00-\u9fa5]/.test(item.title)) s += 40;
    if (item.source === 'douban') s += 25;
    if (item.source === 'tmdb-movie' || item.source === 'tmdb-tv') s += 22;
    if (item.source === 'bangumi') s += 18;
    if (item.poster) s += 10;
    if (item.summary) s += 12;
    if (categoryHint !== 'all' && item.category === categoryHint) s += 15;
    return s;
  };

  deduped.sort((a, b) => scoreItem(b) - scoreItem(a));
  return deduped;
}

// ==================== DETAIL ENRICHMENT ON SELECTION ====================
async function enrichDouban(candidate) {
  const out = { ...candidate };
  if (!isNativeApp() || !candidate.rawId) return out;

  const isSeries = candidate.category !== 'movie';
  const kind = isSeries ? 'tv' : 'movie';

  // 1. Try Douban mobile rexxar API (rich Chinese intro, runtime, genres, countries, HD poster)
  try {
    const info = await fetchJsonText(
      `https://m.douban.com/rexxar/api/v2/${kind}/${candidate.rawId}`,
      {
        headers: {
          'User-Agent': MOBILE_UA,
          Referer: `https://m.douban.com/movie/subject/${candidate.rawId}/`,
          Accept: 'application/json',
        },
      },
      5500
    );
    if (info && info.title) {
      if (info.intro) out.summary = cleanSummary(info.intro);
      if (info.pic?.large || info.pic?.normal) {
        out.poster = info.pic.large || info.pic.normal;
      }
      if (Array.isArray(info.countries) && info.countries.length) {
        out.region = info.countries.join(' / ');
      }
      if (Array.isArray(info.genres) && info.genres.length) {
        out.tags = info.genres.slice(0, 5);
        if (info.genres.includes('动画')) {
          if (isSeries) {
            out.category = (info.countries || []).includes('日本') ? 'anime' : 'cartoon';
          }
        }
      }
      if (info.episodes_count) out.totalEp = Number(info.episodes_count) || out.totalEp;
      if (Array.isArray(info.durations) && info.durations.length) {
        const mins = parseMinutes(info.durations[0]);
        if (mins) out.runtime = mins;
      }
      if (info.year) out.year = extractYear(info.year) || out.year;
    }
  } catch {
    // fallback to subject_abstract below
  }

  // 2. Fallback: Douban subject_abstract endpoint
  if (!out.summary || !out.region || !out.tags.length) {
    try {
      const abs = await fetchJsonText(
        `https://movie.douban.com/j/subject_abstract?subject_id=${candidate.rawId}`,
        {
          headers: {
            'User-Agent': MOBILE_UA,
            Referer: 'https://movie.douban.com/',
            Accept: 'application/json',
          },
        },
        5000
      );
      const s = abs?.subject;
      if (s) {
        if (!out.region && s.region) out.region = s.region;
        if (!out.tags.length && Array.isArray(s.types)) out.tags = s.types.slice(0, 5);
        if (s.episodes_count) out.totalEp = Number(s.episodes_count) || out.totalEp;
        const mins = parseMinutes(s.duration);
        if (mins) out.runtime = mins;
        if (!out.summary && s.short_comment?.content) {
          const cast = [
            s.directors?.length ? `导演：${s.directors.slice(0, 2).join(' / ')}` : '',
            s.actors?.length ? `主演：${s.actors.slice(0, 4).join(' / ')}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          out.summary = cast ? `${cast}\n${s.short_comment.content}` : s.short_comment.content;
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. Cross-fill Chinese plot synopsis from Apple iTunes or Bangumi if still missing
  if (!out.summary && out.title) {
    try {
      const [itunesHits, bgmHits] = await Promise.all([
        searchItunes(out.title, out.category).catch(() => []),
        searchBangumiV0(out.title, out.category).catch(() => []),
      ]);
      const matched = [...itunesHits, ...bgmHits].find((h) => h.summary);
      if (matched) {
        out.summary = matched.summary;
        if (!out.runtime && matched.runtime) out.runtime = matched.runtime;
        if (!out.totalEp && matched.totalEp) out.totalEp = matched.totalEp;
      }
    } catch {
      // ignore
    }
  }

  return out;
}

export async function enrichSearchResult(candidate, tmdbKey = '') {
  if (!candidate) return candidate;

  if (candidate.source === 'douban') {
    return enrichDouban(candidate);
  }

  if (candidate.source === 'bangumi' && candidate.rawId) {
    try {
      const headers = { Accept: 'application/json' };
      if (isNativeApp()) headers['User-Agent'] = NATIVE_UA;
      const s = await fetchJsonText(`${BGM_API}/v0/subjects/${candidate.rawId}`, { headers }, 6000);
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
      const s = await fetchJsonText(url, { headers }, 6000);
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
    } catch {
      return candidate;
    }
  }

  return candidate;
}
