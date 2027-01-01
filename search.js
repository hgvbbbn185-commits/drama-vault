// Multi-engine HD Chinese-first online search + Smart Cross-Source Fusion + 720x1080 HD Poster Engine
// Engines:
// 1. Optional Official TMDB (zh-CN, w780 studio HD multi-posters, top priority when configured)
// 2. Maoyan mobile search (China direct, 2500px HD cinema posters + full region/runtime/type metadata)
// 3. iQIYI mobile suggest (China direct, movies/TV/anime/cartoons)
// 4. Bangumi v0 + automatic legacy fallback (Anime, Donghua, Cartoons, Asian & Western dramas/movies)
// 5. Apple iTunes Chinese catalog (HK + TW parallel, 1000x1500 studio HD cinema posters)
// 6. Douban suggest (polite cooldown + 7-day local cache when unthrottled)
// 7. TVMaze (international English TV fallback, never cuts off Chinese sources)

import { compressDataUrlImage } from './storage.js?v=310';

const BGM_API = 'https://api.bgm.tv';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG_HD = 'https://image.tmdb.org/t/p/w780';
const TMDB_IMG_MD = 'https://image.tmdb.org/t/p/w500';
const NATIVE_UA = 'DramaVault/3.1 (Android)';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const DOUBAN_COOLDOWN_KEY = 'dv_douban_cooldown_until';
const DOUBAN_CACHE_KEY = 'dv_douban_cache_v1';
const DOUBAN_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DOUBAN_COOLDOWN_MS = 15 * 60 * 1000;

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
  if (!m) return '';
  const y = parseInt(m[0], 10);
  if (y < 1900 || y > 2035) return '';
  return String(y);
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

function toHttpsUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('http://')) return `https://${s.slice(7)}`;
  return s;
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[《》「」『』【】()（）\[\]·・:：\-—_~～!！?？,，.。'’"“”\s]+/g, '');
}

function guessCategoryFromBangumi(subject, hint) {
  if (hint === 'movie') return 'movie';
  const tags = (subject.tags || []).map((t) => (typeof t === 'string' ? t : t.name || ''));
  const combined = `${tags.join(' ')} ${subject.name || ''} ${subject.name_cn || ''}`;
  const eps = Number(subject.total_episodes || subject.eps || subject.eps_count || 0);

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

// ==================== HD POSTER ENGINE (720x1080 + RESOLUTION & ASPECT RANKING) ====================
export function getPosterSourceLabel(url) {
  const u = String(url || '');
  if (/image\.tmdb\.org/i.test(u)) return 'TMDB 高清';
  if (/pipi\.cn|meituan\.net|maoyan\.com/i.test(u)) return '猫眼原图';
  if (/mzstatic\.com/i.test(u)) return 'Apple 高清';
  if (/doubanio\.com/i.test(u)) return '豆瓣';
  if (/bgm\.tv/i.test(u)) return 'Bangumi';
  if (/iqiyipic\.com|qiyipic\.com/i.test(u)) return '爱奇艺';
  if (/tvmaze\.com/i.test(u)) return 'TVMaze';
  return '在线海报';
}

function getPosterSourcePriority(url) {
  const u = String(url || '');
  if (/image\.tmdb\.org\/t\/p\/(w780|original)/i.test(u)) return 100;
  if (/image\.tmdb\.org/i.test(u)) return 92;
  if (/pipi\.cn|meituan\.net|maoyan\.com/i.test(u)) return 88;
  if (/mzstatic\.com.*1000x1500/i.test(u)) return 85;
  if (/mzstatic\.com/i.test(u)) return 80;
  if (/doubanio\.com.*l_ratio_poster/i.test(u)) return 76;
  if (/lain\.bgm\.tv\/pic\/cover\/l\//i.test(u)) return 72;
  if (/doubanio\.com.*m_ratio_poster/i.test(u)) return 60;
  if (/iqiyipic\.com|qiyipic\.com/i.test(u)) return 52;
  if (/tvmaze\.com/i.test(u)) return 46;
  if (/doubanio\.com.*s_ratio_poster/i.test(u)) return 18;
  return 40;
}

export function derivePosterVariants(url) {
  const raw = String(url || '').trim();
  if (!raw) return [];
  if (raw.startsWith('data:image/')) return [raw];

  const httpsUrl = toHttpsUrl(raw);
  const out = [];

  if (/image\.tmdb\.org\/t\/p\//i.test(httpsUrl)) {
    out.push(httpsUrl.replace(/\/t\/p\/w\d+\//i, '/t/p/w780/'));
    out.push(httpsUrl.replace(/\/t\/p\/w\d+\//i, '/t/p/w500/'));
    out.push(httpsUrl);
  } else if (/pipi\.cn|meituan\.net|maoyan\.com/i.test(httpsUrl)) {
    if (httpsUrl.includes('/w.h/')) {
      out.push(httpsUrl.replace('/w.h/', '/'));
      out.push(httpsUrl.replace('/w.h/', '/720.1080/'));
    } else if (httpsUrl.includes('w.h')) {
      out.push(httpsUrl.replace('w.h', '720.1080'));
    }
    out.push(httpsUrl);
  } else if (/doubanio\.com/i.test(httpsUrl)) {
    // Strictly prefer l_ratio_poster (HD) & m_ratio_poster over tiny 100px s_ratio_poster
    const baseL = httpsUrl.replace(/\/(s|m)_ratio_poster\//, '/l_ratio_poster/');
    const baseM = httpsUrl.replace(/\/(s|l)_ratio_poster\//, '/m_ratio_poster/');
    const baseS = httpsUrl.replace(/\/(m|l)_ratio_poster\//, '/s_ratio_poster/');
    out.push(baseL);
    if (baseL.endsWith('.webp')) out.push(baseL.slice(0, -5) + '.jpg');
    out.push(baseM);
    if (baseM.endsWith('.webp')) out.push(baseM.slice(0, -5) + '.jpg');
    out.push(baseS);
  } else if (/mzstatic\.com/i.test(httpsUrl)) {
    out.push(httpsUrl.replace(/\d+x\d+bb\./i, '1000x1500bb.'));
    out.push(httpsUrl.replace(/\d+x\d+bb\./i, '600x900bb.'));
    out.push(httpsUrl);
  } else if (/iqiyipic\.com|qiyipic\.com/i.test(httpsUrl)) {
    // Try stripping small dimension suffix like _180_236.jpg or upgrading to _480_640.jpg
    const stripped = httpsUrl.replace(/_\d{2,4}_\d{2,4}(\.\w+)$/, '$1');
    if (stripped !== httpsUrl) {
      out.push(stripped);
      out.push(httpsUrl.replace(/_\d{2,4}_\d{2,4}(\.\w+)$/, '_480_640$1'));
    }
    out.push(httpsUrl);
    if (raw.startsWith('http://')) out.push(raw);
  } else if (/lain\.bgm\.tv\/pic\/cover\//i.test(httpsUrl)) {
    out.push(httpsUrl.replace(/\/pic\/cover\/[cmgs]\//, '/pic/cover/l/'));
    out.push(httpsUrl.replace(/\/pic\/cover\/[lmgs]\//, '/pic/cover/c/'));
    out.push(httpsUrl);
  } else {
    out.push(httpsUrl);
    if (raw !== httpsUrl) out.push(raw);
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
  if (/iqiyipic\.com|qiyipic\.com/i.test(url)) {
    return [
      { 'User-Agent': MOBILE_UA, Referer: 'https://www.iqiyi.com/', Accept: 'image/*,*/*;q=0.8' },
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

function scoreImageDimensions(w, h) {
  if (!w || !h) return 0;
  const isPortrait = h >= w * 1.1;
  const minDim = Math.min(w, h);
  let score = Math.min(w, 800) + Math.min(h, 1200) * 0.5;
  if (isPortrait) score += 600;
  if (minDim < 260) score -= 500;
  else if (minDim < 360) score -= 180;
  return score;
}

function isSharpPortrait(w, h) {
  return w >= 380 && h >= 520 && h >= w * 1.1;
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
          readTimeout: 8500,
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 9000)),
      ]);
      if (res && res.status >= 200 && res.status < 300 && typeof res.data === 'string' && res.data.length > 200) {
        const cleanB64 = res.data.replace(/[\r\n\s]+/g, '');
        const mime = detectMimeFromHeaders(res.headers, url);
        const rawDataUrl = `data:${mime};base64,${cleanB64}`;
        // High-definition 720x1080 @ 0.88 JPEG quality!
        const compressed = await compressDataUrlImage(rawDataUrl, 720, 1080, 0.88);
        return compressed;
      }
    } catch {
      // try next header attempt
    }
  }
  return null;
}

function probeWebImage(url, timeoutMs = 6000) {
  return new Promise((resolve) => {
    if (!url) {
      resolve({ ok: false, width: 0, height: 0 });
      return;
    }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve({ ok: false, width: 0, height: 0 });
      }
    }, timeoutMs);
    img.onload = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve({ ok: img.naturalWidth > 0, width: img.naturalWidth, height: img.naturalHeight });
      }
    };
    img.onerror = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve({ ok: false, width: 0, height: 0 });
      }
    };
    img.src = url;
  });
}

export async function resolveReliablePoster(urls) {
  const flat = [];
  for (const u of Array.isArray(urls) ? urls : [urls]) {
    flat.push(...derivePosterVariants(u));
  }
  const unique = [...new Set(flat.filter(Boolean))];
  if (unique.length === 0) return { poster: '', colors: null, cached: false, ok: false, width: 0, height: 0 };
  if (unique[0].startsWith('data:image/')) {
    const dim = await probeWebImage(unique[0], 2000);
    return { poster: unique[0], colors: null, cached: true, ok: true, width: dim.width, height: dim.height };
  }

  // Try candidates in order; immediately accept first crisp portrait (>=380x520), otherwise keep best!
  const maxTry = Math.min(unique.length, 6);
  let best = null;
  let bestScore = -1e9;

  if (getNativeHttpPlugin()) {
    for (let i = 0; i < maxTry; i++) {
      const candidateUrl = unique[i];
      const result = await nativeDownloadPosterBase64(candidateUrl);
      if (result && result.dataUrl) {
        const w = result.width || 0;
        const h = result.height || 0;
        const s = scoreImageDimensions(w, h);
        if (s > bestScore) {
          bestScore = s;
          best = { poster: result.dataUrl, colors: result.colors, cached: true, ok: true, width: w, height: h };
        }
        if (isSharpPortrait(w, h)) return best;
      }
    }
    if (best) return best;
  }

  for (let i = 0; i < maxTry; i++) {
    const candidateUrl = unique[i];
    const probe = await probeWebImage(candidateUrl, 5500);
    if (probe.ok) {
      const s = scoreImageDimensions(probe.width, probe.height);
      if (s > bestScore) {
        bestScore = s;
        best = { poster: candidateUrl, colors: null, cached: false, ok: true, width: probe.width, height: probe.height };
      }
      if (isSharpPortrait(probe.width, probe.height)) return best;
    }
  }

  if (best) return best;
  return { poster: unique[0], colors: null, cached: false, ok: false, width: 0, height: 0 };
}

// ==================== ENGINE 1: OFFICIAL TMDB (zh-CN + w780 Studio HD Multi-Posters) ====================
const TMDB_GENRE_ZH = {
  28: '动作', 12: '冒险', 16: '动画', 35: '喜剧', 80: '犯罪', 99: '纪录片',
  18: '剧情', 10751: '家庭', 14: '奇幻', 36: '历史', 27: '恐怖', 10402: '音乐',
  9648: '悬疑', 10749: '爱情', 878: '科幻', 10770: '电视电影', 53: '惊悚',
  10752: '战争', 37: '西部', 10759: '动作冒险', 10762: '儿童', 10765: '科幻奇幻', 10768: '战争政治',
};

function buildTmdbFetch(pathWithQuery, tmdbKey) {
  const key = String(tmdbKey || '').trim();
  const isBearer = key.length > 40 || key.startsWith('eyJ');
  const sep = pathWithQuery.includes('?') ? '&' : '?';
  const url = isBearer
    ? `${TMDB_API}/${pathWithQuery}`
    : `${TMDB_API}/${pathWithQuery}${sep}api_key=${encodeURIComponent(key)}`;
  const headers = { Accept: 'application/json' };
  if (isBearer) headers.Authorization = `Bearer ${key}`;
  return { url, headers };
}

export async function testTmdbConnection(tmdbKey) {
  const key = String(tmdbKey || '').trim();
  if (!key) return { ok: false, message: '请先粘贴 TMDB API Key 或 Read Access Token' };
  try {
    const { url, headers } = buildTmdbFetch('search/movie?language=zh-CN&query=%E6%B5%81%E6%B5%AA%E5%9C%B0%E7%90%83&page=1', key);
    const json = await fetchJsonText(url, { headers }, 6500);
    if (Array.isArray(json.results)) {
      return { ok: true, message: `✓ TMDB 中文高清库连接成功（示例命中 ${json.results.length} 条）` };
    }
    return { ok: false, message: 'TMDB 返回异常，请检查 Key 是否粘贴完整' };
  } catch (err) {
    if (err?.status === 401) {
      return { ok: false, message: '⚠️ API Key / Token 无效，请确认复制完整且无多余空格' };
    }
    return { ok: false, message: '⚠️ 当前网络直连 TMDB 超时（已保存配置，网络通畅时自动启用，不通时自动回退国内源）' };
  }
}

async function searchTmdb(keyword, tmdbKey, categoryHint) {
  if (!tmdbKey) return [];
  const endpoint =
    categoryHint === 'movie'
      ? 'search/movie'
      : categoryHint === 'tv' || categoryHint === 'anime' || categoryHint === 'cartoon'
        ? 'search/tv'
        : 'search/multi';

  const { url, headers } = buildTmdbFetch(
    `${endpoint}?language=zh-CN&query=${encodeURIComponent(keyword)}&page=1&include_adult=false`,
    tmdbKey
  );

  const json = await fetchJsonText(url, { headers }, 6500);
  const list = Array.isArray(json.results) ? json.results.slice(0, 12) : [];

  return list
    .filter((s) => !s.media_type || s.media_type === 'movie' || s.media_type === 'tv')
    .map((s) => {
      const isMovie = endpoint === 'search/movie' || s.media_type === 'movie';
      const genreIds = Array.isArray(s.genre_ids) ? s.genre_ids : [];
      const isAnim = genreIds.includes(16);
      const countries = Array.isArray(s.origin_country) ? s.origin_country : [];
      let category = isMovie ? 'movie' : 'tv';
      if (!isMovie && isAnim) category = countries.includes('JP') ? 'anime' : 'cartoon';
      const title = (s.title || s.name || s.original_title || s.original_name || '').trim();
      const orig = (s.original_title || s.original_name || '').trim();
      const posterHd = s.poster_path ? `${TMDB_IMG_HD}${s.poster_path}` : '';
      const posterMd = s.poster_path ? `${TMDB_IMG_MD}${s.poster_path}` : '';
      const tags = genreIds.map((id) => TMDB_GENRE_ZH[id]).filter(Boolean).slice(0, 4);

      return {
        source: isMovie ? 'tmdb-movie' : 'tmdb-tv',
        sourceLabel: 'TMDB',
        sourceId: `tmdb:${isMovie ? 'm' : 't'}:${s.id}`,
        rawId: s.id,
        title,
        originalTitle: orig && orig !== title ? orig : '',
        category,
        poster: posterHd,
        posterCandidates: [posterHd, posterMd].filter(Boolean),
        year: extractYear(s.release_date || s.first_air_date),
        region: countries.join(' / '),
        totalEp: isMovie ? 1 : 0,
        runtime: isMovie ? 115 : 45,
        tags: tags.length ? tags : isAnim ? ['动画'] : isMovie ? ['电影'] : ['剧集'],
        popularity: Number(s.popularity) || 0,
      };
    });
}

// ==================== ENGINE 2: 猫眼公开影视检索 (China Direct, 2500px HD Posters + Rich Meta) ====================
async function searchMaoyan(keyword, categoryHint) {
  if (!isNativeApp()) return [];
  const url = `https://m.maoyan.com/ajax/search?kw=${encodeURIComponent(keyword)}&cityId=1&stype=-1&limit=10`;
  const json = await fetchJsonText(
    url,
    {
      headers: {
        'User-Agent': MOBILE_UA,
        Referer: 'https://m.maoyan.com/',
        Accept: 'application/json',
      },
    },
    6000
  );

  const list = Array.isArray(json?.movies?.list) ? json.movies.list : [];
  return list
    .filter((m) => m && m.nm)
    .slice(0, 12)
    .map((m) => {
      const catText = String(m.cat || '').trim();
      const typeDesc = String(m.movieTypeDesc || '').trim();
      const tags = catText
        ? catText.split(/[,，/\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 4)
        : [];
      const isAnim = /动画|动漫/.test(`${catText} ${typeDesc}`);
      const isSeries =
        /剧|综艺/.test(typeDesc) ||
        Number(m.movieType) === 5 ||
        Number(m.type) === 2 ||
        /网剧|电视剧|剧集/.test(`${m.nm} ${m.movieAlias || ''} ${m.pubDesc || ''}`);
      let cat = isSeries ? 'tv' : 'movie';
      if (isAnim && isSeries) cat = categoryHint === 'cartoon' ? 'cartoon' : 'anime';
      else if (categoryHint === 'tv' && isSeries) cat = 'tv';

      const posterCandidates = derivePosterVariants(m.img || '');
      const origTitle =
        m.enm && m.enm !== m.nm
          ? String(m.enm).trim()
          : m.movieAlias && m.movieAlias !== m.nm
            ? String(m.movieAlias).trim()
            : '';
      return {
        source: 'maoyan',
        sourceLabel: '猫眼',
        sourceId: `maoyan:${m.id || m.nm}`,
        rawId: String(m.id || ''),
        title: String(m.nm).trim(),
        originalTitle: origTitle,
        category: cat,
        poster: posterCandidates[0] || '',
        posterCandidates,
        year: extractYear(m.rt || m.pubDesc),
        region: String(m.src || '').trim(),
        totalEp: cat === 'movie' ? 1 : 0,
        runtime: Number(m.dur) > 5 ? Number(m.dur) : cat === 'movie' ? 115 : 45,
        tags,
      };
    });
}

// ==================== ENGINE 3: 爱奇艺移动端影视检索 (China Direct) ====================
async function searchIqiyi(keyword, categoryHint) {
  if (!isNativeApp()) return [];
  const url = `https://suggest.video.iqiyi.com/?if=mobile&key=${encodeURIComponent(keyword)}`;
  const json = await fetchJsonText(
    url,
    { headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' } },
    6000
  );

  const list = Array.isArray(json?.data) ? json.data : [];
  const out = [];
  for (const d of list) {
    if (!d || !d.name) continue;
    const rawPoster = String(d.picture_url || d.presentation_element?.picture_url || '').trim();
    const hasCatalogId = Number(d.aid) > 0;
    if (!hasCatalogId && !rawPoster) continue;

    const cid = Number(d.cid) || 0;
    if (cid === 7 || cid === 10 || cid === 25 || cid === 27) continue;
    let cat = 'movie';
    if (cid === 1 || cid === 16 || d.cname === '电影' || d.cname === '网络电影') cat = 'movie';
    else if (cid === 2 || d.cname === '电视剧') cat = 'tv';
    else if (cid === 4 || d.cname === '动漫') cat = 'anime';
    else if (cid === 15 || d.cname === '儿童') cat = 'cartoon';
    else if (categoryHint !== 'all') cat = categoryHint;

    const posterCandidates = derivePosterVariants(rawPoster);
    const durMins = d.duration ? Math.round(Number(d.duration) / 60) : 0;
    out.push({
      source: 'iqiyi',
      sourceLabel: '爱奇艺',
      sourceId: `iqiyi:${d.aid || d.name}`,
      rawId: String(d.aid || ''),
      title: String(d.name).trim(),
      originalTitle: '',
      category: cat,
      poster: posterCandidates[0] || '',
      posterCandidates,
      year: extractYear(d.year),
      region: String(d.region || '').trim(),
      totalEp: cat === 'movie' ? 1 : 0,
      runtime: durMins > 5 && durMins < 400 ? durMins : cat === 'movie' ? 115 : cat === 'tv' ? 45 : 24,
      tags: d.cname ? [String(d.cname).trim()] : [],
    });
  }
  return out.slice(0, 10);
}

// ==================== ENGINE 4: 豆瓣公开检索 (Polite Cooldown + 7-Day Local Cache) ====================
function readDoubanLocalCache(qKey) {
  try {
    const map = JSON.parse(localStorage.getItem(DOUBAN_CACHE_KEY) || '{}');
    const hit = map[qKey];
    if (hit && Array.isArray(hit.items) && Date.now() - (hit.ts || 0) < DOUBAN_CACHE_TTL_MS) {
      return hit.items;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeDoubanLocalCache(qKey, items) {
  try {
    const map = JSON.parse(localStorage.getItem(DOUBAN_CACHE_KEY) || '{}');
    map[qKey] = { ts: Date.now(), items };
    const keys = Object.keys(map);
    if (keys.length > 60) {
      keys.sort((a, b) => (map[a].ts || 0) - (map[b].ts || 0));
      for (const k of keys.slice(0, keys.length - 60)) delete map[k];
    }
    localStorage.setItem(DOUBAN_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function isDoubanCoolingDown() {
  try {
    return Date.now() < Number(localStorage.getItem(DOUBAN_COOLDOWN_KEY) || 0);
  } catch {
    return false;
  }
}

function markDoubanCooldown() {
  try {
    localStorage.setItem(DOUBAN_COOLDOWN_KEY, String(Date.now() + DOUBAN_COOLDOWN_MS));
  } catch {
    // ignore
  }
}

async function searchDouban(keyword, categoryHint) {
  if (!isNativeApp()) return [];
  const qKey = `${categoryHint}|${keyword.toLowerCase()}`;
  const cached = readDoubanLocalCache(qKey);
  if (cached) return cached;
  if (isDoubanCoolingDown()) return [];

  const url = `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(keyword)}`;
  try {
    const data = await fetchJsonText(
      url,
      {
        headers: {
          'User-Agent': MOBILE_UA,
          Referer: 'https://movie.douban.com/',
          Accept: 'application/json',
        },
      },
      5000
    );

    if (!Array.isArray(data) || data.length === 0) {
      // Polite 15-min cooldown when Douban returns empty array (soft throttle)
      markDoubanCooldown();
      return [];
    }

    const parsed = data
      .filter((d) => d && d.id && d.title)
      .slice(0, 10)
      .map((d) => {
        const epCount = parseInt(d.episode, 10) || 0;
        let cat = epCount > 1 ? 'tv' : 'movie';
        if (categoryHint === 'anime' || categoryHint === 'cartoon') cat = categoryHint;
        else if (categoryHint === 'movie' && epCount <= 1) cat = 'movie';
        else if (categoryHint === 'tv' && epCount > 0) cat = 'tv';

        const posterCandidates = derivePosterVariants(d.img || '');
        return {
          source: 'douban',
          sourceLabel: '豆瓣',
          sourceId: `douban:${d.id}`,
          rawId: String(d.id),
          title: String(d.title || '').trim(),
          originalTitle: d.sub_title && d.sub_title !== d.title ? String(d.sub_title).trim() : '',
          category: cat,
          poster: posterCandidates[0] || '',
          posterCandidates,
          year: extractYear(d.year),
          region: '',
          totalEp: cat === 'movie' ? 1 : epCount,
          runtime: cat === 'movie' ? 115 : 45,
          tags: [],
        };
      });

    if (parsed.length > 0) writeDoubanLocalCache(qKey, parsed);
    return parsed;
  } catch (err) {
    if (err?.status === 403 || err?.status === 429) markDoubanCooldown();
    throw err;
  }
}

// ==================== ENGINE 5: Apple iTunes 中文影视库 (1000x1500 Studio HD Posters) ====================
async function queryItunesCountry(keyword, country, media, entity) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(keyword)}&country=${country}&media=${media}&entity=${entity}&lang=zh_cn&limit=8`;
  if (isNativeApp()) {
    return fetchJsonText(url, { headers: { 'User-Agent': MOBILE_UA } }, 6500);
  }
  return fetchJsonp(url, 6500);
}

async function searchItunes(keyword, categoryHint) {
  const tasks =
    categoryHint === 'tv' || categoryHint === 'anime' || categoryHint === 'cartoon'
      ? [
          queryItunesCountry(keyword, 'hk', 'movie', 'movie').catch(() => null),
          queryItunesCountry(keyword, 'tw', 'movie', 'movie').catch(() => null),
          queryItunesCountry(keyword, 'us', 'tvShow', 'tvSeason').catch(() => null),
        ]
      : [
          queryItunesCountry(keyword, 'hk', 'movie', 'movie').catch(() => null),
          queryItunesCountry(keyword, 'tw', 'movie', 'movie').catch(() => null),
        ];

  const responses = await Promise.all(tasks);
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
    const posterCandidates = derivePosterVariants(rawArt);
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

// ==================== ENGINE 6: Bangumi (v0 + automatic legacy fallback) ====================
async function searchBangumiV0(keyword, categoryHint) {
  const types =
    categoryHint === 'tv'
      ? [6]
      : categoryHint === 'anime' || categoryHint === 'cartoon'
        ? [2]
        : [2, 6];

  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (isNativeApp()) headers['User-Agent'] = NATIVE_UA;

  const json = await fetchJsonText(
    `${BGM_API}/v0/search/subjects?limit=12`,
    { method: 'POST', headers, body: JSON.stringify({ keyword, filter: { type: types } }) },
    6500
  );

  const list = Array.isArray(json.data) ? json.data : [];
  return list.map((s) => {
    const title = (s.name_cn || s.name || '').trim();
    const originalTitle = s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : '';
    const tags = Array.isArray(s.tags)
      ? s.tags.slice(0, 5).map((t) => (typeof t === 'string' ? t : t.name)).filter(Boolean)
      : [];
    const cat = guessCategoryFromBangumi(s, categoryHint);
    const posterCandidates = [s.images?.large, s.images?.common, s.images?.medium]
      .map(toHttpsUrl)
      .filter(Boolean);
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
  const url = `${BGM_API}/search/subject/${encodeURIComponent(keyword)}?responseGroup=large&max_results=12${typeParam}`;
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
      const posterCandidates = [s.images?.large, s.images?.common, s.images?.medium]
        .map(toHttpsUrl)
        .filter(Boolean);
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

async function searchBangumiCombined(keyword, categoryHint) {
  let v0 = [];
  try {
    v0 = await searchBangumiV0(keyword, categoryHint);
  } catch {
    // fall through to legacy
  }
  const kwLower = keyword.toLowerCase();
  const hasGoodMatch = v0.some((x) => (x.title || '').toLowerCase().includes(kwLower));
  if (v0.length >= 3 && hasGoodMatch) return v0;
  try {
    const legacy = await searchBangumiLegacy(keyword, categoryHint);
    const seen = new Set(v0.map((x) => x.sourceId));
    return [...v0, ...legacy.filter((x) => !seen.has(x.sourceId))];
  } catch {
    return v0;
  }
}

// ==================== ENGINE 7: TVMaze (International Fallback) ====================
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
    const posterCandidates = [show.image?.original, show.image?.medium].map(toHttpsUrl).filter(Boolean);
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

// ==================== CROSS-SOURCE SMART FUSION & RANKING ====================
const searchCache = new Map();

function runChineseAwareParallel(namedProviders, expectChinese, graceMs = 2400, maxMs = 7800) {
  return new Promise((resolve) => {
    const collected = new Array(namedProviders.length).fill(null);
    const rateLimited = [];
    const timedOut = [];
    let finishedCount = 0;
    let graceStarted = false;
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
            const hasChineseTitle = res.some((x) => /[\u4e00-\u9fa5]/.test(x.title || ''));
            if (!graceStarted && (!expectChinese || hasChineseTitle)) {
              graceStarted = true;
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

function sourceBaseRank(src) {
  switch (src) {
    case 'tmdb-movie':
    case 'tmdb-tv':
      return 48;
    case 'maoyan':
      return 34;
    case 'douban':
      return 30;
    case 'bangumi':
      return 24;
    case 'itunes':
      return 22;
    case 'iqiyi':
      return 20;
    default:
      return 10;
  }
}

function mergeAndDeduplicateCandidates(rawItems, keyword, categoryHint, queryHasChinese) {
  const qLower = keyword.toLowerCase();
  const scoreItem = (item) => {
    let s = sourceBaseRank(item.source);
    const tLower = (item.title || '').toLowerCase();
    if (tLower === qLower) s += 120;
    else if (tLower.startsWith(qLower)) s += 85;
    else if (tLower.includes(qLower)) s += 65;
    if (queryHasChinese && /[\u4e00-\u9fa5]/.test(item.title || '')) s += 45;
    if (item.poster) s += 24;
    if (item.year) s += 8;
    if (categoryHint !== 'all' && item.category === categoryHint) s += 22;
    return s;
  };

  // Deduplicate exact sourceId first
  const byId = new Set();
  const unique = [];
  for (const item of rawItems) {
    if (!item || !item.title) continue;
    const key = `${item.source}:${item.sourceId}`;
    if (byId.has(key)) continue;
    byId.add(key);
    unique.push({ ...item, _score: scoreItem(item) });
  }
  unique.sort((a, b) => b._score - a._score);

  // Smart cross-source fusion for same title + compatible year + compatible kind
  const fused = [];
  for (const cand of unique) {
    const tKey = normalizeTitleKey(cand.title);
    const isMovieKind = cand.category === 'movie';
    const yCand = parseInt(cand.year, 10) || 0;

    const match = tKey
      ? fused.find((existing) => {
          if (normalizeTitleKey(existing.title) !== tKey) return false;
          if ((existing.category === 'movie') !== isMovieKind) return false;
          const yEx = parseInt(existing.year, 10) || 0;
          if (yCand && yEx && Math.abs(yCand - yEx) > 1) return false;
          return true;
        })
      : null;

    if (!match) {
      const sortedPosters = [...new Set(cand.posterCandidates || (cand.poster ? [cand.poster] : []))].sort(
        (a, b) => getPosterSourcePriority(b) - getPosterSourcePriority(a)
      );
      fused.push({
        ...cand,
        poster: sortedPosters[0] || cand.poster || '',
        posterCandidates: sortedPosters,
        _sources: [cand.sourceLabel],
      });
    } else {
      // Merge richer metadata & all HD poster candidates into primary entry!
      if (!match.year && cand.year) match.year = cand.year;
      if (!match.originalTitle && cand.originalTitle) match.originalTitle = cand.originalTitle;
      if (!match.region && cand.region) match.region = cand.region;
      if ((!match.totalEp || match.totalEp <= 0) && cand.totalEp > 0) match.totalEp = cand.totalEp;
      if ((!match.tags || match.tags.length === 0) && cand.tags?.length) match.tags = cand.tags;
      if (cand.runtime && cand.runtime !== 115 && cand.runtime !== 45 && (match.runtime === 115 || match.runtime === 45)) {
        match.runtime = cand.runtime;
      }
      const allPosters = [
        ...(match.posterCandidates || []),
        ...(cand.posterCandidates || []),
        ...(cand.poster ? [cand.poster] : []),
      ];
      match.posterCandidates = [...new Set(allPosters.filter(Boolean))].sort(
        (a, b) => getPosterSourcePriority(b) - getPosterSourcePriority(a)
      );
      match.poster = match.posterCandidates[0] || match.poster;
      if (!match._sources.includes(cand.sourceLabel)) {
        match._sources.push(cand.sourceLabel);
        match.sourceLabel = match._sources.slice(0, 2).join(' · ');
      }
      match._score += 12; // Multi-engine corroborated bonus!
    }
  }

  fused.sort((a, b) => b._score - a._score);
  return fused;
}

export async function searchShowsOnline(keyword, { categoryHint = 'all', tmdbKey = '' } = {}) {
  const q = String(keyword || '').trim();
  if (!q) return [];

  const cacheKey = `${categoryHint}|${tmdbKey ? 't' : 'n'}|${q.toLowerCase()}`;
  if (searchCache.has(cacheKey)) return searchCache.get(cacheKey);

  const providers = [];
  if (tmdbKey) providers.push({ label: 'TMDB', promise: searchTmdb(q, tmdbKey, categoryHint) });
  if (isNativeApp()) {
    providers.push({ label: '猫眼', promise: searchMaoyan(q, categoryHint) });
    providers.push({ label: '爱奇艺', promise: searchIqiyi(q, categoryHint) });
    providers.push({ label: '豆瓣', promise: searchDouban(q, categoryHint) });
  }
  providers.push({ label: 'Bangumi', promise: searchBangumiCombined(q, categoryHint) });
  providers.push({ label: 'Apple影视', promise: searchItunes(q, categoryHint) });
  if (categoryHint !== 'movie') providers.push({ label: 'TVMaze', promise: searchTvMaze(q, categoryHint) });

  const queryHasChinese = /[\u4e00-\u9fa5]/.test(q);
  const { merged: results, rateLimited, timedOut } = await runChineseAwareParallel(
    providers,
    queryHasChinese,
    2400,
    7800
  );

  const fused = mergeAndDeduplicateCandidates(results, q, categoryHint, queryHasChinese);
  fused._meta = { rateLimited, timedOut };

  if (fused.length > 0) {
    if (searchCache.size >= 80) searchCache.delete(searchCache.keys().next().value);
    searchCache.set(cacheKey, fused);
  }
  return fused;
}

// ==================== LIGHTWEIGHT METADATA + MULTI-POSTER ENRICHMENT ====================
export async function enrichSearchResult(candidate, tmdbKey = '') {
  if (!candidate) return candidate;
  const out = {
    ...candidate,
    posterCandidates: [...(candidate.posterCandidates || (candidate.poster ? [candidate.poster] : []))],
  };

  if ((candidate.source === 'tmdb-movie' || candidate.source === 'tmdb-tv') && candidate.rawId && tmdbKey) {
    try {
      const isMovie = candidate.source === 'tmdb-movie';
      const path = isMovie ? `movie/${candidate.rawId}` : `tv/${candidate.rawId}`;
      const { url, headers } = buildTmdbFetch(
        `${path}?language=zh-CN&append_to_response=images&include_image_language=zh,en,null`,
        tmdbKey
      );
      const s = await fetchJsonText(url, { headers }, 5500);
      out.totalEp = isMovie ? 1 : Number(s.number_of_episodes || out.totalEp || 0) || 0;
      out.runtime = isMovie
        ? Number(s.runtime) || out.runtime || 115
        : Number(s.episode_run_time?.[0]) || out.runtime || 45;
      out.region = (s.production_countries?.[0]?.name || s.origin_country?.join(' / ')) || out.region;
      if (Array.isArray(s.genres) && s.genres.length) {
        out.tags = s.genres.slice(0, 5).map((g) => g.name).filter(Boolean);
      }
      // Pull up to 8 official studio w780 vertical posters (Chinese posters first!)
      const rawPosters = Array.isArray(s.images?.posters) ? s.images.posters : [];
      const sortedGallery = [...rawPosters]
        .sort((a, b) => {
          const langScore = (x) => (x.iso_639_1 === 'zh' ? 3 : !x.iso_639_1 ? 2 : 1);
          return langScore(b) - langScore(a) || (b.vote_average || 0) - (a.vote_average || 0);
        })
        .slice(0, 8)
        .map((p) => (p.file_path ? `${TMDB_IMG_HD}${p.file_path}` : ''))
        .filter(Boolean);
      out.posterCandidates = [...new Set([...out.posterCandidates, ...sortedGallery])];
      out.poster = out.posterCandidates[0] || out.poster;
    } catch {
      // ignore
    }
    return out;
  }

  if (candidate.source === 'douban' && isNativeApp() && candidate.rawId && !isDoubanCoolingDown()) {
    try {
      const abs = await fetchJsonText(
        `https://movie.douban.com/j/subject_abstract?subject_id=${candidate.rawId}`,
        { headers: { 'User-Agent': MOBILE_UA, Referer: 'https://movie.douban.com/', Accept: 'application/json' } },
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
      // ignore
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
      const extraPosters = [s.images?.large, s.images?.common].map(toHttpsUrl).filter(Boolean);
      out.posterCandidates = [...new Set([...out.posterCandidates, ...extraPosters])].sort(
        (a, b) => getPosterSourcePriority(b) - getPosterSourcePriority(a)
      );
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

  return out;
}

// ==================== ON-DEMAND HD POSTER FINDER (FOR ANY NEW OR EXISTING WORK) ====================
export async function searchHdPostersForWork(title, { categoryHint = 'all', tmdbKey = '', year = '' } = {}) {
  const q = String(title || '').trim();
  if (!q) return [];
  const results = await searchShowsOnline(q, { categoryHint, tmdbKey });
  const targetKey = normalizeTitleKey(q);
  const yNum = parseInt(year, 10) || 0;

  // Prefer posters from matching titles/years, plus fetch TMDB multi-poster gallery for top TMDB match
  const matched = results.filter((r) => {
    const rk = normalizeTitleKey(r.title);
    const titleClose = rk === targetKey || rk.includes(targetKey) || targetKey.includes(rk);
    const ry = parseInt(r.year, 10) || 0;
    const yearClose = !yNum || !ry || Math.abs(yNum - ry) <= 1;
    return titleClose && yearClose;
  });
  const pool = matched.length > 0 ? matched.slice(0, 5) : results.slice(0, 5);

  const urls = [];
  const topTmdb = pool.find((r) => r.source === 'tmdb-movie' || r.source === 'tmdb-tv');
  if (topTmdb && tmdbKey) {
    const enriched = await enrichSearchResult(topTmdb, tmdbKey);
    urls.push(...(enriched.posterCandidates || []));
  }
  for (const r of pool) {
    urls.push(...(r.posterCandidates || (r.poster ? [r.poster] : [])));
  }

  // Deduplicate by primary URL (skip tiny s_ratio_poster duplicates) and sort by HD source priority
  const seen = new Set();
  const clean = [];
  for (const u of urls) {
    const httpsU = toHttpsUrl(u);
    if (!httpsU || seen.has(httpsU)) continue;
    if (/doubanio\.com.*s_ratio_poster/i.test(httpsU)) continue;
    seen.add(httpsU);
    clean.push(httpsU);
  }
  clean.sort((a, b) => getPosterSourcePriority(b) - getPosterSourcePriority(a));
  return clean.slice(0, 12);
}
