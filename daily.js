// Daily Authoritative Movie & TV Recommendation Engine (v3.2.1)
// - Live TMDB Top Rated Movies & TV (when user configures free TMDB Key)
// - Live Bangumi Top Ranked Live-Action (type=6) & Anime/Films (type=2) with real live cover URLs, scores & Chinese synopses
// - Built-in Authoritative Curated Anthology (posters resolved live via China-direct HD multi-engine fallback, zero dead URLs!)
// - Strict core-title / season-stripped / originalTitle / sourceId exclusion of ALL watched & watching works.

const BGM_API = 'https://api.bgm.tv';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG_HD = 'https://image.tmdb.org/t/p/w780';
const NATIVE_UA = 'DramaVault/3.2 (Android)';
const DAILY_CACHE_KEY = 'dv_daily_rec_v2';

const TMDB_GENRE_ZH = {
  28: '动作', 12: '冒险', 16: '动画', 35: '喜剧', 80: '犯罪', 99: '纪录片',
  18: '剧情', 10751: '家庭', 14: '奇幻', 36: '历史', 27: '恐怖', 10402: '音乐',
  9648: '悬疑', 10749: '爱情', 878: '科幻', 10770: '电视电影', 53: '惊悚',
  10752: '战争', 37: '西部', 10759: '动作冒险', 10762: '儿童', 10765: '科幻奇幻', 10768: '战争政治',
};

// Built-in Authoritative Classics (leave unverified poster URLs blank so app auto-resolves live HD posters via Maoyan/iQIYI/Apple/Bangumi/TMDB!)
const CURATED_CLASSICS = [
  {
    id: 'curated_shawshank',
    title: '肖申克的救赎',
    originalTitle: 'The Shawshank Redemption',
    category: 'movie',
    year: '1994',
    region: '美国',
    runtime: 142,
    totalEp: 1,
    score: 9.7,
    sourceBadge: 'IMDb / 豆瓣 Top 250',
    genres: ['剧情', '犯罪', '励志'],
    summary: '银行家安迪被冤枉谋杀妻子入狱，在肖申克监狱近二十年的岁月里，他凭借冷静的头脑与不灭的希望重塑了囚犯们的精神世界，并悄然筹划了一场跨越十九年的自由救赎。',
    poster: '',
  },
  {
    id: 'curated_interstellar',
    title: '星际穿越',
    originalTitle: 'Interstellar',
    category: 'movie',
    year: '2014',
    region: '美国 / 英国',
    runtime: 169,
    totalEp: 1,
    score: 9.4,
    sourceBadge: 'IMDb / 豆瓣高分榜',
    genres: ['科幻', '冒险', '剧情'],
    summary: '近未来地球沙尘肆虐、农作物接连枯萎，前宇航员库珀告别挚爱的女儿，率队穿越土星旁的神秘虫洞，在黑洞引力与时间膨胀的极端尺度下为人类寻找新家园。',
    poster: '',
  },
  {
    id: 'curated_long_season',
    title: '漫长的季节',
    originalTitle: 'The Long Season',
    category: 'tv',
    year: '2023',
    region: '中国大陆',
    runtime: 65,
    totalEp: 12,
    score: 9.4,
    sourceBadge: '豆瓣华语剧集高分榜',
    genres: ['悬疑', '家庭', '生活'],
    summary: '东北小城桦林的秋天里，出租车司机王响因一起套牌车意外，与妹夫龚彪、退休刑警马德胜再次卷入十八年前的旧案。三条时间线交织，缓缓揭开时代洪流下小人物的命运与执念。',
    poster: '',
  },
  {
    id: 'curated_breaking_bad',
    title: '绝命毒师',
    originalTitle: 'Breaking Bad',
    category: 'tv',
    year: '2008',
    region: '美国',
    runtime: 47,
    totalEp: 62,
    score: 9.5,
    sourceBadge: 'IMDb 剧集榜 #1',
    genres: ['犯罪', '剧情', '惊悚'],
    summary: '性格木讷的高中化学老师沃尔特·怀特确诊肺癌晚期，为给家人留下遗产，他与昔日问题学生杰西联手利用高超化学知识涉足地下交易，却一步步走向失控的深渊。',
    poster: '',
  },
  {
    id: 'curated_true_detective',
    title: '真探 第一季',
    originalTitle: 'True Detective',
    category: 'tv',
    year: '2014',
    region: '美国',
    runtime: 55,
    totalEp: 8,
    score: 9.3,
    sourceBadge: 'HBO / IMDb 高分剧集',
    genres: ['悬疑', '犯罪', '惊悚'],
    summary: '1995年路易斯安那州发生一桩诡谲仪式命案，性格迥异的两位警探拉斯特与马蒂展开长达十七年的追踪与回忆。湿热压抑的南方沼泽里，人性深处的幽暗逐渐浮出水面。',
    poster: 'https://lain.bgm.tv/pic/cover/l/bd/fe/93734_KHuNK.jpg',
  },
  {
    id: 'curated_reply1988',
    title: '请回答1988',
    originalTitle: '응답하라 1988',
    category: 'tv',
    year: '2015',
    region: '韩国',
    runtime: 90,
    totalEp: 20,
    score: 9.7,
    sourceBadge: '豆瓣韩剧高分榜 #1',
    genres: ['剧情', '家庭', '喜剧'],
    summary: '1988年首尔双门洞一条普通小巷里住着五户吵闹却彼此依偎的人家。五个一起长大的孩子在青春悸动、升学压力与邻里烟火气中，书写了最温暖也最催泪的岁月情书。',
    poster: '',
  },
  {
    id: 'curated_parasite',
    title: '寄生虫',
    originalTitle: '기생충',
    category: 'movie',
    year: '2019',
    region: '韩国',
    runtime: 132,
    totalEp: 1,
    score: 8.8,
    sourceBadge: '奥斯卡最佳影片',
    genres: ['剧情', '惊悚', '黑色幽默'],
    summary: '住在半地下室的一家四口靠着机敏与伪装，陆续进入豪宅富人朴社长家中担任家教、司机与管家。然而一个暴雨夜的意外来客，瞬间撕裂了两个阶层脆弱而荒诞的共生关系。',
    poster: '',
  },
  {
    id: 'curated_chernobyl',
    title: '切尔诺贝利',
    originalTitle: 'Chernobyl',
    category: 'tv',
    year: '2019',
    region: '美国 / 英国',
    runtime: 65,
    totalEp: 5,
    score: 9.6,
    sourceBadge: 'IMDb 迷你剧高分榜',
    genres: ['历史', '剧情', '灾难'],
    summary: '真实还原1986年切尔诺贝利核电站爆炸后的惊心动魄。在层层隐瞒与无形致命辐射之间，核物理学家列加索夫与消防员、矿工、志愿者们以血肉之躯堵住灾难的缺口。',
    poster: '',
  },
  {
    id: 'curated_budapest',
    title: '布达佩斯大饭店',
    originalTitle: 'The Grand Budapest Hotel',
    category: 'movie',
    year: '2014',
    region: '美国 / 德国',
    runtime: 100,
    totalEp: 1,
    score: 8.9,
    sourceBadge: '柏林银熊奖 / IMDb Top 250',
    genres: ['喜剧', '冒险', '剧情'],
    summary: '战乱将至的欧洲山巅，传奇礼宾员古斯塔夫与门童零因一幅失窃的文艺复兴名画卷入家族遗产争夺。韦斯·安德森用极致对称的糖果色构图，拍出一部优雅又伤感的旧时代童话。',
    poster: '',
  },
  {
    id: 'curated_zootopia',
    title: '疯狂动物城',
    originalTitle: 'Zootopia',
    category: 'movie',
    year: '2016',
    region: '美国',
    runtime: 109,
    totalEp: 1,
    score: 9.2,
    sourceBadge: '奥斯卡最佳动画长片',
    genres: ['动画', '喜剧', '悬疑'],
    summary: '怀揣警察梦的兔子朱迪来到现代化大都会动物城，却只能先从开罚单做起。为了在48小时内破获一桩离奇失踪案，她不得不与油嘴滑舌的狐狸尼克组成搭档，揭穿城市深处的偏见与阴谋。',
    poster: '',
  },
  {
    id: 'curated_walle',
    title: '机器人总动员',
    originalTitle: 'WALL·E',
    category: 'movie',
    year: '2008',
    region: '美国',
    runtime: 98,
    totalEp: 1,
    score: 9.3,
    sourceBadge: '奥斯卡最佳动画长片',
    genres: ['动画', '科幻', '爱情'],
    summary: '2805年人类已撤离满目垃圾的地球，孤独的清扫机器人瓦力数百年来一边压垃圾块一边珍藏小物件。直到银白色的探测机器人伊娃降临，一段跨越星际的纯真浪漫与地球重启之旅就此展开。',
    poster: '',
  },
  {
    id: 'curated_frieren',
    title: '葬送的芙莉莲',
    originalTitle: '葬送のフリーレン',
    category: 'anime',
    year: '2023',
    region: '日本',
    runtime: 24,
    totalEp: 28,
    score: 9.4,
    sourceBadge: 'Bangumi / MAL 高分榜 #1',
    genres: ['奇幻', '冒险', '治愈'],
    summary: '打倒魔王的勇者小队凯旋后，拥有千年寿命的精灵魔法使芙莉莲在目送挚友辛美尔老去离世时，才惊觉自己从未真正了解人类。她踏上重走讨伐之路的旅程，在回忆与新伙伴中重新感受时间的重量。',
    poster: 'https://lain.bgm.tv/pic/cover/l/13/c5/400602_ZI8Y9.jpg',
  },
  {
    id: 'curated_coco',
    title: '寻梦环游记',
    originalTitle: 'Coco',
    category: 'movie',
    year: '2017',
    region: '美国',
    runtime: 105,
    totalEp: 1,
    score: 9.1,
    sourceBadge: '奥斯卡最佳动画 / 豆瓣 Top 250',
    genres: ['动画', '音乐', '家庭'],
    summary: '热爱音乐的墨西哥男孩米格出身世代禁乐的鞋匠之家，亡灵节当晚他意外闯入五彩斑斓的亡灵世界。在落魄乐手埃克托的陪伴下，他寻找家族尘封已久的秘密，也懂了“死亡不是终点，遗忘才是”。',
    poster: '',
  },
  {
    id: 'curated_inception',
    title: '盗梦空间',
    originalTitle: 'Inception',
    category: 'movie',
    year: '2010',
    region: '美国 / 英国',
    runtime: 148,
    totalEp: 1,
    score: 9.4,
    sourceBadge: 'IMDb / 豆瓣 Top 250',
    genres: ['科幻', '悬疑', '动作'],
    summary: '盗梦高手柯布擅长潜入他人潜意识窃取机密，为了洗清罪名回家与孩子团聚，他接下了一项看似不可能的任务——不是窃取，而是在层层嵌套的四重梦境深处植入一个足以改变商业帝国的念头。',
    poster: '',
  },
  {
    id: 'curated_bcs',
    title: '风骚律师',
    originalTitle: 'Better Call Saul',
    category: 'tv',
    year: '2015',
    region: '美国',
    runtime: 47,
    totalEp: 63,
    score: 9.3,
    sourceBadge: 'IMDb / 豆瓣高分美剧',
    genres: ['犯罪', '剧情', '律政'],
    summary: '在成为名声大噪的“索尔·古德曼”之前，吉米·麦吉尔只是个住在美甲店后屋、努力想得到天才律师哥哥认可的小人物。细腻克制的镜头记录了他如何在理想、亲情与现实泥潭之间一步步蜕变。',
    poster: '',
  },
  {
    id: 'curated_truman',
    title: '楚门的世界',
    originalTitle: 'The Truman Show',
    category: 'movie',
    year: '1998',
    region: '美国',
    runtime: 103,
    totalEp: 1,
    score: 9.4,
    sourceBadge: 'IMDb / 豆瓣 Top 250',
    genres: ['剧情', '科幻', '讽刺'],
    summary: '楚门从小生活在一座阳光明媚的海滨小镇，直到某天一盏天降聚光灯和接连出现的诡异破绽，让他惊觉自己三十年的全部人生竟是一场面向全球直播的真人秀，身边所有人都是演员。',
    poster: '',
  },
  {
    id: 'curated_silent_truth',
    title: '沉默的真相',
    originalTitle: 'The Long Night',
    category: 'tv',
    year: '2020',
    region: '中国大陆',
    runtime: 50,
    totalEp: 12,
    score: 9.0,
    sourceBadge: '豆瓣华语悬疑剧高分榜',
    genres: ['悬疑', '犯罪', '剧情'],
    summary: '一起地铁抛尸案的嫌疑人张超当场认罪却在庭审时突然翻供，引出十年前检察官江阳耗尽青春、前途乃至生命追查冤案的悲壮长夜。三代追光者接力，只为让真相重见天日。',
    poster: '',
  },
  {
    id: 'curated_green_book',
    title: '绿皮书',
    originalTitle: 'Green Book',
    category: 'movie',
    year: '2018',
    region: '美国',
    runtime: 130,
    totalEp: 1,
    score: 8.9,
    sourceBadge: '奥斯卡最佳影片',
    genres: ['剧情', '喜剧', '传记'],
    summary: '1962年，脾气火爆的意大利裔司机托尼受雇护送优雅孤傲的黑人钢琴家唐·雪利深入美国南方巡演。一路依赖一本《绿皮书》指南的两人，在冲突与偏见中结下跨越阶层与肤色的真挚友谊。',
    poster: '',
  },
];

function isNativeApp() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

function getTodayDateKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daySeedNumber(dateKey) {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function extractCoreTitle(raw) {
  let s = String(raw || '').toLowerCase().trim();
  if (!s) return '';
  // Remove bracketed annotations like （重映）, (2015), [国语]
  s = s.replace(/[（(\[【][^）)\]】]{1,24}[）)\]】]/g, '');
  // Remove season / part / edition suffixes
  s = s
    .replace(/第[一二三四五六七八九十百\d]+[季部集期话卷篇]/g, '')
    .replace(/\b(season|series|part|vol|volume)\s*\d+\b/gi, '')
    .replace(/\bs\d{1,2}\b/gi, '')
    .replace(/(剧场版|电影版|完整版|加长版|重映版|导演剪辑版|未删减版|网剧|全集|最终季|完结篇|imax|3d|4d|hd)/gi, '');
  // Strip all punctuation & whitespace
  s = s.replace(/[《》「」『』【】()（）\[\]·・:：\-—_~～!！?？,，.。'’"“”\s]+/g, '');
  return s;
}

/**
 * Strictly checks whether a recommendation matches ANY watched or watching work
 * in the user's library (by sourceId, full title, season-stripped core title, or originalTitle).
 */
export function isWorkWatchedOrWatching(rec, libraryItems = []) {
  if (!rec || !Array.isArray(libraryItems) || libraryItems.length === 0) return false;

  const recId = String(rec.id || '').trim();
  const recCore = extractCoreTitle(rec.title);
  const recOrig = extractCoreTitle(rec.originalTitle);
  const recKeys = [recCore, recOrig].filter(Boolean);

  for (const item of libraryItems) {
    if (!item || (item.status !== 'watched' && item.status !== 'watching')) continue;
    if (recId && item.sourceId && recId === item.sourceId) return true;

    const itemCore = extractCoreTitle(item.title);
    const itemOrig = extractCoreTitle(item.originalTitle);
    const itemKeys = [itemCore, itemOrig].filter(Boolean);

    for (const rk of recKeys) {
      for (const ik of itemKeys) {
        if (rk === ik) return true;
        // Catch subtle subtitle variants when core title is >= 3 chars (e.g. "唐人街探案" vs "唐人街探案网剧")
        if (rk.length >= 3 && ik.length >= 3 && (rk.includes(ik) || ik.includes(rk))) {
          const minLen = Math.min(rk.length, ik.length);
          const maxLen = Math.max(rk.length, ik.length);
          const longer = rk.length >= ik.length ? rk : ik;
          const shorter = rk.length >= ik.length ? ik : rk;
          const diff = longer.replace(shorter, '');
          // Avoid blocking numbered sequels like "流浪地球" vs "流浪地球2" / "The Wandering Earth II"
          if (minLen / maxLen >= 0.55 && !/^(\d+|ii|iii|iv|v|vi)$/i.test(diff)) return true;
        }
      }
    }
  }
  return false;
}

function toHttpsUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('http://')) return `https://${s.slice(7)}`;
  return s;
}

function extractYear(dateStr) {
  const m = String(dateStr || '').match(/\d{4}/);
  return m ? m[0] : '';
}

function cleanPlotSummary(text) {
  const s = String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return s.length > 220 ? `${s.slice(0, 218)}…` : s;
}

function fetchJsonTimeout(url, options = {}, timeoutMs = 6500) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('timeout'));
      }
    }, timeoutMs);
    fetch(url, options)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((txt) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(JSON.parse(txt));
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

async function fetchTmdbTopPool(tmdbKey, seed, pageShift = 0) {
  if (!tmdbKey) return [];
  const key = String(tmdbKey).trim();
  const isBearer = key.length > 40 || key.startsWith('eyJ');
  const headers = { Accept: 'application/json' };
  if (isBearer) headers.Authorization = `Bearer ${key}`;
  const pageM = ((seed + pageShift) % 8) + 1;
  const pageT = (((seed >> 3) + pageShift) % 8) + 1;

  const mkUrl = (path) =>
    isBearer ? `${TMDB_API}/${path}` : `${TMDB_API}/${path}&api_key=${encodeURIComponent(key)}`;

  const [moviesRes, tvRes] = await Promise.all([
    fetchJsonTimeout(mkUrl(`movie/top_rated?language=zh-CN&page=${pageM}`), { headers }, 6500).catch(() => null),
    fetchJsonTimeout(mkUrl(`tv/top_rated?language=zh-CN&page=${pageT}`), { headers }, 6500).catch(() => null),
  ]);

  const out = [];
  for (const m of (moviesRes?.results || []).slice(0, 18)) {
    const summary = cleanPlotSummary(m.overview);
    if (!m.title || !summary || !m.poster_path) continue;
    const genres = (m.genre_ids || []).map((id) => TMDB_GENRE_ZH[id]).filter(Boolean).slice(0, 4);
    out.push({
      id: `tmdb:m:${m.id}`,
      title: m.title.trim(),
      originalTitle: m.original_title && m.original_title !== m.title ? m.original_title.trim() : '',
      category: 'movie',
      year: extractYear(m.release_date),
      region: '',
      runtime: 120,
      totalEp: 1,
      score: Number(m.vote_average || 0) ? Math.round(Number(m.vote_average) * 10) / 10 : 8.2,
      sourceBadge: 'TMDB 全球高分电影榜',
      genres: genres.length ? genres : ['电影'],
      summary,
      poster: `${TMDB_IMG_HD}${m.poster_path}`,
    });
  }

  for (const t of (tvRes?.results || []).slice(0, 18)) {
    const summary = cleanPlotSummary(t.overview);
    if (!t.name || !summary || !t.poster_path) continue;
    const gIds = Array.isArray(t.genre_ids) ? t.genre_ids : [];
    const genres = gIds.map((id) => TMDB_GENRE_ZH[id]).filter(Boolean).slice(0, 4);
    const countries = Array.isArray(t.origin_country) ? t.origin_country : [];
    let category = 'tv';
    if (gIds.includes(16)) category = countries.includes('JP') ? 'anime' : 'cartoon';
    out.push({
      id: `tmdb:t:${t.id}`,
      title: t.name.trim(),
      originalTitle: t.original_name && t.original_name !== t.name ? t.original_name.trim() : '',
      category,
      year: extractYear(t.first_air_date),
      region: countries.join(' / '),
      runtime: category === 'tv' ? 45 : 24,
      totalEp: 0,
      score: Number(t.vote_average || 0) ? Math.round(Number(t.vote_average) * 10) / 10 : 8.3,
      sourceBadge: 'TMDB 全球高分剧集榜',
      genres: genres.length ? genres : ['剧集'],
      summary,
      poster: `${TMDB_IMG_HD}${t.poster_path}`,
    });
  }
  return out;
}

async function fetchBangumiTopPool(seed, pageShift = 0) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (isNativeApp()) headers['User-Agent'] = NATIVE_UA;

  const offReal = ((seed + pageShift * 3) % 10) * 16;
  const offAnim = (((seed >> 2) + pageShift * 3) % 10) * 16;

  const [realRes, animRes] = await Promise.all([
    fetchJsonTimeout(
      `${BGM_API}/v0/search/subjects?limit=24&offset=${offReal}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          keyword: '',
          sort: 'rank',
          filter: { type: [6], rating: ['>=7.5'], rank: ['>0', '<=320'], nsfw: false },
        }),
      },
      6500
    ).catch(() => null),
    fetchJsonTimeout(
      `${BGM_API}/v0/search/subjects?limit=20&offset=${offAnim}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          keyword: '',
          sort: 'rank',
          filter: { type: [2], rating: ['>=7.8'], rank: ['>0', '<=280'], nsfw: false },
        }),
      },
      6500
    ).catch(() => null),
  ]);

  const out = [];
  const parseSubject = (s, isReal) => {
    const title = String(s.name_cn || s.name || '').trim();
    const summary = cleanPlotSummary(s.summary);
    const poster = toHttpsUrl(s.images?.large || s.images?.common || '');
    if (!title || summary.length < 18 || !poster) return null;
    const rawTags = Array.isArray(s.tags)
      ? s.tags.map((t) => (typeof t === 'string' ? t : t.name || '')).filter(Boolean)
      : [];
    const genreTags = rawTags
      .filter((t) => t.length >= 2 && t.length <= 6 && !/^\d{4}/.test(t) && !/TV|WEB|OVA|漫改|原创|小说改|日剧|美剧|英剧/.test(t))
      .slice(0, 4);
    const eps = Number(s.eps || s.total_episodes || 0) || 0;
    const platform = String(s.platform || '');
    let category = isReal ? (eps === 1 || /电影|剧场版/.test(platform) ? 'movie' : 'tv') : 'anime';
    if (!isReal && (/剧场版|电影/.test(`${platform} ${rawTags.join(' ')}`) || eps === 1)) {
      category = 'movie';
    }
    const score = Number(s.rating?.score || 0) ? Math.round(Number(s.rating.score) * 10) / 10 : 8.0;
    return {
      id: `bgm:${s.id}`,
      title,
      originalTitle: s.name_cn && s.name && s.name !== s.name_cn ? s.name.trim() : '',
      category,
      year: extractYear(s.date || s.air_date),
      region: '',
      runtime: category === 'movie' ? 115 : category === 'tv' ? 45 : 24,
      totalEp: category === 'movie' ? 1 : eps,
      score,
      sourceBadge: isReal ? 'Bangumi 高分影视榜' : 'Bangumi 高分动画榜',
      genres: genreTags.length ? genreTags : rawTags.slice(0, 3),
      summary,
      poster,
    };
  };

  for (const s of realRes?.data || []) {
    const item = parseSubject(s, true);
    if (item) out.push(item);
  }
  for (const s of animRes?.data || []) {
    const item = parseSubject(s, false);
    if (item) out.push(item);
  }
  return out;
}

function deterministicShuffle(arr, seed) {
  const copy = [...arr];
  let s = seed || 1;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readDailyCache(dateKey, hasTmdb, pageShift) {
  try {
    const raw = JSON.parse(localStorage.getItem(DAILY_CACHE_KEY) || 'null');
    if (
      raw &&
      raw.dateKey === dateKey &&
      Boolean(raw.hasTmdb) === Boolean(hasTmdb) &&
      Number(raw.pageShift || 0) === Number(pageShift || 0) &&
      Array.isArray(raw.pool) &&
      raw.pool.length > 0
    ) {
      return raw.pool;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeDailyCache(dateKey, hasTmdb, pageShift, pool) {
  try {
    localStorage.setItem(
      DAILY_CACHE_KEY,
      JSON.stringify({ dateKey, hasTmdb: Boolean(hasTmdb), pageShift, pool: pool.slice(0, 72) })
    );
  } catch {
    // ignore
  }
}

/**
 * Load today's authoritative recommendation pool (cached by date YYYY-MM-DD).
 * Returns the full deduplicated pool; caller dynamically filters out watched/watching items on every render.
 */
export async function getDailyRecommendations({ tmdbKey = '', libraryItems = [], forceRefresh = false, pageShift = 0 } = {}) {
  const dateKey = getTodayDateKey();
  const seed = daySeedNumber(dateKey);
  const hasTmdb = Boolean(String(tmdbKey || '').trim());

  let pool = !forceRefresh ? readDailyCache(dateKey, hasTmdb, pageShift) : null;

  if (!pool) {
    const liveTasks = [fetchBangumiTopPool(seed, pageShift)];
    if (hasTmdb) liveTasks.unshift(fetchTmdbTopPool(tmdbKey, seed, pageShift));

    const results = await Promise.all(liveTasks);
    const livePool = results.flat().filter(Boolean);

    const combined = [
      ...deterministicShuffle(livePool, seed ^ (pageShift * 2654435761)),
      ...deterministicShuffle(CURATED_CLASSICS, (seed ^ 0x9e3779b9) + pageShift),
    ];
    const seen = new Set();
    pool = [];
    for (const item of combined) {
      const k = extractCoreTitle(item.title);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      pool.push(item);
    }

    if (livePool.length > 0) {
      writeDailyCache(dateKey, hasTmdb, pageShift, pool);
    }
  }

  const unseen = pool.filter((x) => !isWorkWatchedOrWatching(x, libraryItems));
  return {
    dateKey,
    pool,
    items: unseen,
  };
}
