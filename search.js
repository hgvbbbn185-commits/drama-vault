// Multi-engine online search + Bulletproof Poster Resolver & Native CapacitorHttp Caching
// Focuses strictly on fast metadata + guaranteed-loadable posters (no plot summary scraping).

import { compressDataUrlImage } from './storage.js?v=300';

const BGM_API = 'https://api.bgm.tv';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
const NATIVE_UA = 'DramaVault/2.2 (Android)';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

export function isNativeApp() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

function getNativeHttpPlugin() {
  return window.Capacitor?.Plugins?.CapacitorHttp || null;
}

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
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const text = await res.text();
  return JSON.parse(text);
}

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

// ==================== BULLETPROOF POSTER RESOLVER & NATIVE CACHING ====================

/**
 * Derive fallback URL variants for known CDNs (Douban l/m/s_ratio_poster, Apple 600x900/400x600/100x100, Bangumi l/c/m).
 */
export function derivePosterVariants(url) {
  const s = String(url || '').trim();
  if (!s) return [];
  if (s.startsWith('data:image/')) return [s];

  const out = [s];
  if (/doubanio\.com/i.test(s)) {
    if (s.includes('/s_ratio_poster/')) {
      out.unshift(s.replace('/s_ratio_poster/', '/l_ratio_poster/'));
      out.splice(1, 0, s.replace('/s_ratio_poster/', '/m_ratio_poster/'));
    } else if (s.includes('/m_ratio_poster/')) {
      out.unshift(s.replace('/m_ratio_poster/', '/l_ratio_poster/'));
      out.push(s.replace('/m_ratio_poster/', '/s_ratio_poster/'));
    } else if (s.includes('/l_ratio_poster/')) {
      out.push(s.replace('/l_ratio_poster/', '/m_ratio_poster/'));
      out.push(s.replace('/l_ratio_poster/', '/s_ratio_poster/'));
    }
    // Also add .jpg variant if .webp
    const extras = [];
    for (const u of out) {
      if (u.endsWith('.webp')) extras.push(u.slice(0, -5) + '.jpg');
    }
    out.push(...extras);
  } else if (/mzstatic\.com/i.test(s)) {
    out.push(s.replace(/\d+x\d+bb\./i, '400x600bb.'));
    out.push(s.replace(/\d+x\d+bb\./i, '200x300bb.'));
  } else if (/lain\.bgm\.tv\/pic\/cover\//i.test(s)) {
    out.push(s.replace('/pic/cover/l/', '/pic/cover/c/'));
    out.push(s.replace('/pic/cover/l/', '/pic/cover/m/'));
  }

  return [...new Set(out.filter(Boolean))];
}

function buildNativeImageHeaderAttempts(url) {
  if (/doubanio\.com|douban\.com/i.test(url)) {
    return [
      { 'User-Agent': MOBILE_UA, Referer: 'https://movie.douban.com/', Accept: 'image/webp,image/*,*/*;q=0.8' },
      { 'User-Agent': MOBILE_UA, Accept: 'image/*,*/*;q=0.8' },
    ];
  }
  if (/bgm\.tv/i.test(url)) {
    return [
      { 'User-Agent': NATIVE_UA, Referer: 'https://bgm.tv/', Accept: 'image/*,*/*;q=0.8' },
      { 'User-Agent': MOBILE_UA, Accept: 'image/*,*/*;q=0.8' },
    ];
  }
  return [{ 'User-Agent': MOBILE_UA, Accept: 'image/*,*/*;q=0.8' }];
}

function detectMimeFromHeaders(headers = {}, url = '') {
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === 'content-type' && typeof v === 'string' && v.startsWith('image/')) {
      return v.split(';')[0].trim();
    }
  }
  if (/\.png(\?|$)/i.test(url)) return 'image/png';
  if (/\.webp(\?|$)/i.test(url)) return 'image/webp';
  return 'image/jpeg';
}

async function nativeDownloadPosterBase64(url) {
  const http = getNativeHttpPlugin();
  if (!http || !url || url.startsWith('data:image/')) return null;

  const attempts = buildNativeImageHeaderAttempts(url);
  for (const headers of attempts) {
    try {
      const res = await Promise.race([
        http.get({
          url,
          responseType: 'blob',
          headers,
          connectTimeout: 6500,
          readTimeout: 7500,
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
      ]);
      if (res && res.status >= 200 && res.status < 300 && typeof res.data === 'string' && res.data.length > 200) {
        const cleanB64 = res.data.replace(/[\r\n\s]+/g, '');
        const mime = detectMimeFromHeaders(res.headers, url);
        const rawDataUrl = `data:${mime};base64,${cleanB64}`;
        // Compress & verify it decodes as a real image (guards against HTML error pages!)
        const compressed = await compressDataUrlImage(rawDataUrl, 360, 540, 0.76);
        return compressed;
      }
    } catch {
      // try next header attempt
    }
  }
  return null;
}

function testWebImageLoads(url, timeoutMs = 6000) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(false);
      return;
    }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(false);
      }
    }, timeoutMs);
    img.onload = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(img.naturalWidth > 0);
      }
    };
    img.onerror = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(false);
      }
    };
    img.src = url;
  });
}

/**
 * Resolves a list of candidate poster URLs into a guaranteed-loadable poster:
 * - Inside Android APK: downloads natively via CapacitorHttp (zero hotlink/CORS issues),
 *   compresses into a ~30KB local JPEG Data URL (100% offline-proof forever!), and extracts true colors.
 * - On Web browser: probes each candidate URL with no-referrer until one loads cleanly.
 */
export async function resolveReliablePoster(urls) {
  const flat = [];
  for (const u of Array.isArray(urls) ? urls : [urls]) {
    flat.push(...derivePosterVariants(u));
  }
  const unique = [...new Set(flat.filter(Boolean))];
  if (unique.length === 0) return { poster: '', colors: null, cached: false, ok: false };

  if (unique[0].startsWith('data:image/')) {
    return { poster: unique[0], colors: null, cached: true, ok: true };
  }

  // Native Android APK path: download & bake locally via CapacitorHttp so it NEVER breaks
  if (getNativeHttpPlugin()) {
    for (const candidateUrl of unique) {
      const result = await nativeDownloadPosterBase64(candidateUrl);
      if (result && result.dataUrl) {
        return { poster: result.dataUrl, colors: result.colors, cached: true, ok: true };
      }
    }
  }

  // Web browser path (or native fallback): verify which URL actually loads cleanly
  for (const candidateUrl of unique) {
    const ok = await testWebImageLoads(candidateUrl, 5500);
    if (ok) {
      return { poster: candidateUrl, colors: null, cached: false, ok: true };
    }
  }

  return { poster: unique[0], colors: null, cached: false, ok: false };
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
        cat = categoryHint;
      } else if (categoryHint === 'movie' && epCount <= 1) {
        cat = 'movie';
      } else if (categoryHint === 'tv' && epCount > 0) {
        cat = 'tv';
      }

      const rawImg = String(d.img || '').trim();
      const posterCandidates = derivePosterVariants(rawImg);
      return {
        source: 'douban',
        sourceLabel: '豆瓣',
        sourceId: `douban:${d.id}`,
        rawId: String(d.id),
        title: String(d.title || '').trim(),
        originalTitle:
          d.sub_title && d.sub_title !== d.title ? String(d.sub_title).trim() : '',
        category: cat,
        poster: posterCandidates[0] || rawImg,
        posterCandidates,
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
  const rawList = [];
  if (categoryHint === 'tv' || categoryHint === 'anime' || categoryHint === 'cartoon') {
    const [hkRes, usRes] = await Promise.all([
      queryItunesCountry(keyword, 'hk', 'movie', 'movie').catch(() => null),
      queryItunesCountry(keyword, 'us', 'tvShow', 'tvSeason').catch(() => null),
    ]);
    if (hkRes && Array.isArray(hkRes.results)) rawList.push(...hkRes.results);
    if (usRes && Array.isArray(usRes.results)) rawList.push(...usRes.results);
  } else {
    // Query HK first to halve Apple API rate-limit pressure; only query TW if <3 hits
    const hkRes = await queryItunesCountry(keyword, 'hk', 'movie', 'movie');
    if (hkRes && Array.isArray(hkRes.results)) rawList.push(...hkRes.results);
    if (rawList.length < 3) {
      const twRes = await queryItunesCountry(keyword, 'tw', 'movie', 'movie').catch(() => null);
      if (twRes && Array.isArray(twRes.results)) rawList.push(...twRes.results);
    }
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
    const hdPoster = rawArt ? rawArt.replace(/\d+x\d+bb\./i, '600x900bb.') : '';
    const posterCandidates = [...new Set([hdPoster, rawArt].filter(Boolean))];
    const mins = r.trackTimeMillis ? Math.round(Number(r.trackTimeMillis) / 60000) : 0;

    out.push({
      source: 'itunes',
      sourceLabel: 'Apple 影视',
      sourceId: `itunes:${id}`,
      rawId: String(id),
      title,
      originalTitle: '',
      category: cat,
      poster: posterCandidates[0] || '',
      posterCandidates,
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
    const posterCandidates = [
      s.images?.large,
      s.images?.common,
      s.images?.medium,
    ].filter(Boolean);
    return {
      source: 'bangumi',
      sourceLabel: 'Bangumi',
      sourceId: `bgm:${s.id}`,
      rawId: s.id,
      title,
      originalTitle,
      category: cat,
      poster: posterCandidates[0] || '',
      posterCandidates,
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
      const posterCandidates = [
        s.images?.large,
        s.images?.common,
        s.images?.medium,
      ].filter(Boolean);
      return {
        source: 'bangumi',
        sourceLabel: 'Bangumi',
        sourceId: `bgm:${s.id}`,
        rawId: s.id,
        title,
        originalTitle,
        category: cat,
        poster: posterCandidates[0] || '',
        posterCandidates,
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
    const posterCandidates = [show.image?.original, show.image?.medium].filter(Boolean);
    return {
      source: 'tvmaze',
      sourceLabel: 'TVMaze',
      sourceId: `tvmaze:${show.id}`,
      rawId: show.id,
      title: String(show.name || '').trim(),
      originalTitle: '',
      category: cat,
      poster: posterCandidates[0] || '',
      posterCandidates,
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
      const poster = s.poster_path ? `${TMDB_IMG}${s.poster_path}` : '';
      return {
        source: isMovie ? 'tmdb-movie' : 'tmdb-tv',
        sourceLabel: 'TMDB',
        sourceId: `tmdb:${isMovie ? 'm' : 't'}:${s.id}`,
        rawId: s.id,
        title,
        originalTitle: orig && orig !== title ? orig : '',
        category,
        poster,
        posterCandidates: poster ? [poster] : [],
        year: extractYear(s.release_date || s.first_air_date),
        region: countries.join(' / '),
        totalEp: isMovie ? 1 : 0,
        runtime: isMovie ? 115 : 45,
        tags: isAnim ? ['动画'] : isMovie ? ['电影'] : ['剧集'],
      };
    });
}

const searchCache = new Map();

function runFastParallel(namedProviders, graceMs = 2000, maxMs = 7500) {
  return new Promise((resolve) => {
    const collected = new Array(namedProviders.length).fill(null);
    const rateLimited = [];
    const timedOut = [];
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
      resolve({ merged, rateLimited, timedOut });
    };

    const maxTimer = setTimeout(finish, maxMs);

    namedProviders.forEach(({ label, promise }, idx) => {
      Promise.resolve(promise)
        .then((res) => {
          if (Array.isArray(res) && res.length > 0) {
            collected[idx] = res;
            if (!hasHits) {
              hasHits = true;
              graceTimer = setTimeout(finish, graceMs);
            }
          }
        })
        .catch((err) => {
          if (err?.status === 403 || err?.status === 429) rateLimited.push(label);
          else if (/超时|timeout/i.test(String(err?.message || ''))) timedOut.push(label);
        })
        .finally(() => {
          finishedCount++;
          if (finishedCount === namedProviders.length) finish();
        });
    });
  });
}

export async function searchShowsOnline(keyword, { categoryHint = 'all', tmdbKey = '' } = {}) {
  const q = String(keyword || '').trim();
  if (!q) return [];

  const cacheKey = `${categoryHint}|${tmdbKey ? 't' : 'n'}|${q.toLowerCase()}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey);
  }

  const providers = [];
  if (tmdbKey) providers.push({ label: 'TMDB', promise: searchTmdb(q, tmdbKey, categoryHint) });
  if (isNativeApp()) providers.push({ label: '豆瓣', promise: searchDouban(q, categoryHint) });
  providers.push({ label: 'Apple影视', promise: searchItunes(q, categoryHint) });
  providers.push({
    label: 'Bangumi',
    promise: searchBangumiV0(q, categoryHint).catch(() => searchBangumiLegacy(q, categoryHint)),
  });
  if (categoryHint !== 'movie') providers.push({ label: 'TVMaze', promise: searchTvMaze(q, categoryHint) });

  const { merged: results, rateLimited, timedOut } = await runFastParallel(providers, 2000, 7500);

  const seen = new Set();
  const deduped = results.filter((item) => {
    if (!item || !item.title) return false;
    const dedupKey = `${item.source}:${item.sourceId}`;
    if (seen.has(dedupKey)) return false;
    seen.add(dedupKey);
    return true;
  });

  const qLower = q.toLowerCase();
  const queryHasChinese = /[\u4e00-\u9fa5]/.test(q);
  const scoreItem = (item) => {
    let s = 0;
    const tLower = item.title.toLowerCase();
    if (tLower === qLower) s += 100;
    else if (tLower.includes(qLower)) s += 60;
    if (queryHasChinese && /[\u4e00-\u9fa5]/.test(item.title)) s += 40;
    if (item.source === 'douban') s += 26;
    if (item.source === 'itunes') s += 20;
    if (item.source === 'tmdb-movie' || item.source === 'tmdb-tv') s += 22;
    if (item.source === 'bangumi') s += 18;
    if (item.poster) s += 16;
    if (categoryHint !== 'all' && item.category === categoryHint) s += 15;
    return s;
  };

  deduped.sort((a, b) => scoreItem(b) - scoreItem(a));
  deduped._meta = { rateLimited, timedOut };

  if (deduped.length > 0) {
    if (searchCache.size >= 80) searchCache.delete(searchCache.keys().next().value);
    searchCache.set(cacheKey, deduped);
  }
  return deduped;
}

// ==================== LIGHTWEIGHT METADATA + POSTER ENRICHMENT ====================
export async function enrichSearchResult(candidate, tmdbKey = '') {
  if (!candidate) return candidate;
  const out = {
    ...candidate,
    posterCandidates: [...(candidate.posterCandidates || (candidate.poster ? [candidate.poster] : []))],
  };

  if (candidate.source === 'douban' && isNativeApp() && candidate.rawId) {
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
        4500
      );
      const s = abs?.subject;
      if (s) {
        if (s.region) out.region = s.region;
        if (Array.isArray(s.types) && s.types.length) out.tags = s.types.slice(0, 5);
        if (s.episodes_count) out.totalEp = Number(s.episodes_count) || out.totalEp;
        const mins = parseMinutes(s.duration);
        if (mins) out.runtime = mins;
      }
    } catch {
      // ignore, base Douban metadata + posterCandidates are already sufficient
    }
    return out;
  }

  if (candidate.source === 'bangumi' && candidate.rawId) {
    try {
      const headers = { Accept: 'application/json' };
      if (isNativeApp()) headers['User-Agent'] = NATIVE_UA;
      const s = await fetchJsonText(`${BGM_API}/v0/subjects/${candidate.rawId}`, { headers }, 5000);
      const region = extractInfoboxField(s.infobox, /^(国家\/地区|制片国家\/地区|地区|语言)$/);
      const lenStr = extractInfoboxField(s.infobox, /^(片长|时长|话数时长)$/);
      const mins = parseMinutes(lenStr);
      const tags = Array.isArray(s.tags)
        ? s.tags.slice(0, 5).map((t) => t.name).filter(Boolean)
        : out.tags;
      const extraPosters = [s.images?.large, s.images?.common, s.images?.medium].filter(Boolean);
      out.posterCandidates = [...new Set([...extraPosters, ...out.posterCandidates])];
      out.poster = out.posterCandidates[0] || out.poster;
      if (region) out.region = region;
      if (mins) out.runtime = mins;
      if (tags.length) out.tags = tags;
      if (out.category !== 'movie') {
        out.totalEp = Number(s.total_episodes || s.eps || out.totalEp || 0) || 0;
      }
    } catch {
      // ignore
    }
    return out;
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
      const s = await fetchJsonText(url, { headers }, 5000);
      out.totalEp = isMovie ? 1 : Number(s.number_of_episodes || out.totalEp || 0) || 0;
      out.runtime = isMovie
        ? Number(s.runtime) || out.runtime || 115
        : Number(s.episode_run_time?.[0]) || out.runtime || 45;
      out.region = (s.production_countries?.[0]?.name || s.origin_country?.join(' / ')) || out.region;
      if (Array.isArray(s.genres) && s.genres.length) {
        out.tags = s.genres.slice(0, 5).map((g) => g.name).filter(Boolean);
      }
    } catch {
      // ignore
    }
  }

  return out;
}
