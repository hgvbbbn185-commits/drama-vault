// Local persistence (IndexedDB + localStorage fallback), schema v2 (movies + ticket stubs + TV/anime + playlists + ledger)

const DB_NAME = 'drama_vault_db';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const DATA_KEY = 'shows_dataset';

const LS_FALLBACK_KEY = 'drama_vault_dataset_fallback';
const LS_GH_CONFIG_KEY = 'drama_vault_gh_config';
const LS_PREFS_KEY = 'drama_vault_prefs';

// Curated cinema color pairs for Color Spectrum Wall fallback when remote poster lacks CORS
const SPECTRUM_PALETTE = [
  ['#2b3a55', '#ce7777'],
  ['#1d2d44', '#748cab'],
  ['#3d1e2a', '#c96f53'],
  ['#1e352f', '#73a580'],
  ['#2c2440', '#9b72aa'],
  ['#3a2d1b', '#d9a05b'],
  ['#173753', '#6daedb'],
  ['#3b1c32', '#a64d79'],
  ['#222831', '#f0a500'],
  ['#1b3b36', '#4fb3a2'],
  ['#4a2511', '#e08e45'],
  ['#26293d', '#8e9aaf'],
];

export function hashString(str) {
  let h = 2166136261;
  const s = String(str || 'film');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function fallbackColorsForTitle(title) {
  const idx = hashString(title) % SPECTRUM_PALETTE.length;
  return SPECTRUM_PALETTE[idx];
}

export function createEmptyDataset() {
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    items: [],
    physicalTickets: [],
    collections: [],
    companionsList: [],
    deletedIds: {},
  };
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export async function loadDataset() {
  try {
    const db = await openDB();
    const raw = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(DATA_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (raw && Array.isArray(raw.items)) {
      return normalizeDataset(raw);
    }
  } catch {
    // fallback below
  }

  try {
    const text = localStorage.getItem(LS_FALLBACK_KEY);
    if (text) {
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.items)) {
        return normalizeDataset(parsed);
      }
    }
  } catch {
    // ignore corrupt fallback
  }

  return createEmptyDataset();
}

export async function saveDataset(dataset) {
  const normalized = normalizeDataset(dataset);
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(normalized, DATA_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(normalized));
    } catch {
      throw new Error('本地存储空间不足，请先导出备份或精简本地上传的大图。');
    }
  }
  return normalized;
}

export function normalizeItem(raw = {}) {
  const now = new Date().toISOString();
  const validCategories = ['movie', 'tv', 'anime', 'cartoon'];
  const validStatuses = ['watching', 'watched', 'wish'];
  const validChannels = ['cinema', 'online'];
  const validTicketStyles = ['blend', 'frame'];

  const category = validCategories.includes(raw.category) ? raw.category : 'movie';
  let status = validStatuses.includes(raw.status) ? raw.status : category === 'movie' ? 'watched' : 'watching';
  if (category === 'movie' && status === 'watching') {
    status = 'watched';
  }

  // Convert legacy 10-point scale (> 5) gracefully into 5-star scale (0.5 - 5.0)
  let rating = Number(raw.rating);
  if (!Number.isFinite(rating) || rating < 0) rating = 0;
  if (rating > 5) rating = rating / 2;
  if (rating > 5) rating = 5;
  rating = Math.round(rating * 2) / 2;

  const totalEp = category === 'movie' ? 1 : Math.max(0, parseInt(raw.totalEp, 10) || 0);
  let currentEp = category === 'movie' ? (status === 'watched' ? 1 : 0) : Math.max(0, parseInt(raw.currentEp, 10) || 0);
  if (totalEp > 0 && currentEp > totalEp) currentEp = totalEp;

  const defaultRuntime = category === 'movie' ? 115 : category === 'tv' ? 45 : 24;
  let runtime = parseInt(raw.runtime, 10);
  if (!Number.isFinite(runtime) || runtime < 0) runtime = defaultRuntime;

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10)
    : typeof raw.tags === 'string'
      ? raw.tags
          .split(/[,，、\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 10)
      : [];

  const companions = Array.isArray(raw.companions)
    ? raw.companions.map((c) => String(c).trim()).filter(Boolean).slice(0, 8)
    : typeof raw.companions === 'string'
      ? raw.companions
          .split(/[,，、\s]+/)
          .map((c) => c.trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];

  const channel = validChannels.includes(raw.channel)
    ? raw.channel
    : category === 'movie'
      ? 'cinema'
      : 'online';

  const hall = String(raw.hall || (channel === 'cinema' ? '普通厅' : '线上')).trim().slice(0, 20);
  const cinema = String(raw.cinema || '').trim().slice(0, 40);

  let price = Number(raw.price);
  if (!Number.isFinite(price) || price < 0) price = 0;
  price = Math.round(price * 100) / 100;

  let rewatchCount = parseInt(raw.rewatchCount, 10);
  if (!Number.isFinite(rewatchCount) || rewatchCount < 1) rewatchCount = 1;

  const [fbPrimary, fbAccent] = fallbackColorsForTitle(raw.title || raw.id);
  const posterColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.posterColor || ''))
    ? raw.posterColor
    : fbPrimary;
  const posterAccent = /^#[0-9a-fA-F]{6}$/.test(String(raw.posterAccent || ''))
    ? raw.posterAccent
    : fbAccent;

  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const ticketCode =
    String(raw.ticketCode || '').trim() ||
    `MV-${String(hashString(id) % 9000 + 1000)}`;

  return {
    id,
    title: String(raw.title || '').trim(),
    originalTitle: String(raw.originalTitle || '').trim(),
    category,
    status,
    rating,
    poster: String(raw.poster || '').trim(),
    posterColor,
    posterAccent,
    summary: String(raw.summary || '').trim(),
    notes: String(raw.notes || '').trim(),
    year: String(raw.year || '').trim().slice(0, 10),
    region: String(raw.region || '').trim().slice(0, 30),
    currentEp,
    totalEp,
    runtime,
    tags,
    channel,
    hall,
    cinema,
    price,
    companions,
    rewatchCount,
    ticketStyle: validTicketStyles.includes(raw.ticketStyle) ? raw.ticketStyle : 'blend',
    ticketCode,
    sourceId: String(raw.sourceId || '').trim(),
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  };
}

export function normalizePhysicalTicket(raw = {}) {
  const now = new Date().toISOString();
  let rating = Number(raw.rating);
  if (!Number.isFinite(rating) || rating < 0) rating = 0;
  if (rating > 5) rating = rating / 2;
  rating = Math.min(5, Math.round(rating * 2) / 2);

  let price = Number(raw.price);
  if (!Number.isFinite(price) || price < 0) price = 0;

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `pt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: String(raw.title || '').trim(),
    cinema: String(raw.cinema || '').trim().slice(0, 40),
    hall: String(raw.hall || '普通厅').trim().slice(0, 20),
    rating,
    price: Math.round(price * 100) / 100,
    image: String(raw.image || '').trim(),
    note: String(raw.note || '').trim(),
    updatedAt: raw.updatedAt || now,
  };
}

export function normalizeCollection(raw = {}) {
  const now = new Date().toISOString();
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `col_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: String(raw.name || '').trim().slice(0, 30),
    itemIds: Array.isArray(raw.itemIds)
      ? [...new Set(raw.itemIds.map((x) => String(x).trim()).filter(Boolean))]
      : [],
    updatedAt: raw.updatedAt || now,
  };
}

export function normalizeDataset(raw = {}) {
  const items = Array.isArray(raw.items)
    ? raw.items.map(normalizeItem).filter((item) => item.title)
    : [];
  const physicalTickets = Array.isArray(raw.physicalTickets)
    ? raw.physicalTickets.map(normalizePhysicalTicket).filter((t) => t.title || t.image)
    : [];
  const collections = Array.isArray(raw.collections)
    ? raw.collections.map(normalizeCollection).filter((c) => c.name)
    : [];
  const companionsList = Array.isArray(raw.companionsList)
    ? [...new Set(raw.companionsList.map((c) => String(c).trim()).filter(Boolean))]
    : [];
  const deletedIds =
    raw.deletedIds && typeof raw.deletedIds === 'object' && !Array.isArray(raw.deletedIds)
      ? { ...raw.deletedIds }
      : {};

  return {
    version: 2,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    items,
    physicalTickets,
    collections,
    companionsList,
    deletedIds,
  };
}

export function loadGitHubConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_GH_CONFIG_KEY) || '{}');
    return {
      owner: String(raw.owner || '').trim(),
      repo: String(raw.repo || 'drama-vault-data').trim(),
      branch: String(raw.branch || 'main').trim() || 'main',
      token: String(raw.token || '').trim(),
      autoSync: raw.autoSync !== false,
      lastSyncAt: raw.lastSyncAt || '',
    };
  } catch {
    return {
      owner: '',
      repo: 'drama-vault-data',
      branch: 'main',
      token: '',
      autoSync: true,
      lastSyncAt: '',
    };
  }
}

export function saveGitHubConfig(cfg) {
  const clean = {
    owner: String(cfg.owner || '').trim(),
    repo: String(cfg.repo || 'drama-vault-data').trim(),
    branch: String(cfg.branch || 'main').trim() || 'main',
    token: String(cfg.token || '').trim(),
    autoSync: cfg.autoSync !== false,
    lastSyncAt: cfg.lastSyncAt || '',
  };
  localStorage.setItem(LS_GH_CONFIG_KEY, JSON.stringify(clean));
  return clean;
}

export function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_PREFS_KEY) || '{}');
    return {
      gridCols: [2, 3, 1].includes(Number(raw.gridCols)) ? Number(raw.gridCols) : 2,
      sortBy: ['updatedAt', 'rating', 'year', 'title'].includes(raw.sortBy)
        ? raw.sortBy
        : 'updatedAt',
      tmdbKey: String(raw.tmdbKey || '').trim(),
    };
  } catch {
    return {
      gridCols: 2,
      sortBy: 'updatedAt',
      tmdbKey: '',
    };
  }
}

export function savePrefs(prefs) {
  const merged = { ...loadPrefs(), ...prefs };
  localStorage.setItem(LS_PREFS_KEY, JSON.stringify(merged));
  return merged;
}

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Extract primary + accent hex colors from an image element (data URL or CORS-enabled image).
 */
export function extractDominantColorsFromImage(img) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 36;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 24, 36);
    const { data } = ctx.getImageData(0, 0, 24, 36);
    let r1 = 0, g1 = 0, b1 = 0, c1 = 0;
    let r2 = 0, g2 = 0, b2 = 0, c2 = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      r1 += r; g1 += g; b1 += b; c1++;
      if (sat > 38) {
        r2 += r; g2 += g; b2 += b; c2++;
      }
    }
    const primary = c1 ? rgbToHex(r1 / c1, g1 / c1, b1 / c1) : '#2b3a55';
    const accent = c2 ? rgbToHex(r2 / c2, g2 / c2, b2 / c2) : primary;
    return [primary, accent];
  } catch {
    return null;
  }
}

/**
 * Compress an uploaded image file from mobile gallery into a lightweight JPEG Data URL
 * and extract its dominant spectrum colors at the same time.
 */
export function compressImageFile(file, maxWidth = 480, maxHeight = 720, quality = 0.78) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('请选择有效的图片文件'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('无法解析该图片格式'));
      img.onload = () => {
        let { width, height } = img;
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#141720';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const colors = extractDominantColorsFromImage(img);
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve({ dataUrl, colors });
        } catch {
          reject(new Error('图片压缩失败'));
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function getSampleItems() {
  const now = new Date().toISOString();
  return [
    normalizeItem({
      id: 'sample_spirited',
      title: '千与千寻',
      originalTitle: '千と千尋の神隠し',
      category: 'movie',
      status: 'watched',
      rating: 5.0,
      poster: 'https://lain.bgm.tv/pic/cover/l/9d/fc/311_GAg3x.jpg',
      posterColor: '#264653',
      posterAccent: '#e76f51',
      summary:
        '10岁少女千寻随父母误入神灵异世界，父母因贪吃变成猪，千寻在白龙的帮助下进入汤屋打工，在成长与勇气中找回名字与回家的路。',
      notes: '大银幕重映看哭了，久石让的配乐永远封神。',
      year: '2001',
      region: '日本',
      runtime: 125,
      tags: ['奇幻', '动画', '治愈'],
      channel: 'cinema',
      hall: 'IMAX',
      cinema: '万达影城',
      price: 55,
      companions: ['好友'],
      rewatchCount: 2,
      ticketStyle: 'blend',
      ticketCode: 'MV-2001',
      sourceId: 'bgm:311',
      createdAt: now,
      updatedAt: now,
    }),
    normalizeItem({
      id: 'sample_yourname',
      title: '你的名字。',
      originalTitle: '君の名は。',
      category: 'movie',
      status: 'watched',
      rating: 4.5,
      poster: 'https://lain.bgm.tv/pic/cover/l/20/15/160209_2UzU8.jpg',
      posterColor: '#1d3557',
      posterAccent: '#e63946',
      summary:
        '住在乡村小镇的少女三叶与东京少年立花泷在梦中奇妙地互换身体，彼此在日常中留下痕迹，却在彗星降临之际发现两人之间横亘着跨越时空的秘密。',
      notes: '黄昏之时的画面配色太绝了。',
      year: '2016',
      region: '日本',
      runtime: 106,
      tags: ['爱情', '奇幻', '动画'],
      channel: 'cinema',
      hall: '巨幕厅',
      cinema: 'CGV影城',
      price: 46,
      companions: ['独自观影'],
      rewatchCount: 1,
      ticketStyle: 'frame',
      ticketCode: 'MV-2016',
      sourceId: 'bgm:160209',
      createdAt: now,
      updatedAt: now,
    }),
    normalizeItem({
      id: 'sample_frieren',
      title: '葬送的芙莉莲',
      originalTitle: '葬送のフリーレン',
      category: 'anime',
      status: 'watched',
      rating: 5.0,
      poster: 'https://lain.bgm.tv/pic/cover/l/13/c5/400602_ZI8Y9.jpg',
      posterColor: '#3a5a40',
      posterAccent: '#a3b18a',
      summary:
        '打倒魔王的勇者一行人凯旋归来，精灵魔法使芙莉莲与伙伴立下五十年后再赏流星雨的约定。半世纪后昔日战友逝去，芙莉莲由此踏上重新认识人类与回忆过往的旅程。',
      notes: '配乐和留白太温柔了，每一集都值得反复品。',
      year: '2023',
      region: '日本',
      currentEp: 28,
      totalEp: 28,
      runtime: 24,
      tags: ['奇幻', '治愈', '冒险'],
      channel: 'online',
      hall: '线上',
      rewatchCount: 2,
      sourceId: 'bgm:400602',
      createdAt: now,
      updatedAt: now,
    }),
    normalizeItem({
      id: 'sample_threebody',
      title: '三体',
      originalTitle: 'Three-Body',
      category: 'tv',
      status: 'watching',
      rating: 4.5,
      poster: 'https://lain.bgm.tv/pic/cover/l/a3/57/410935_c58LD.jpg',
      posterColor: '#6b1d1d',
      posterAccent: '#d64545',
      summary:
        '2007年，地球基础科学出现异常扰动，纳米科学家汪淼与刑警史强联手调查科学家接连自杀之谜，逐步揭开“科学边界”以及四光年外三体文明的惊人真相。',
      notes: '古筝行动和三体游戏段落拍得非常扎实！',
      year: '2023',
      region: '中国大陆',
      currentEp: 14,
      totalEp: 30,
      runtime: 45,
      tags: ['科幻', '悬疑'],
      channel: 'online',
      hall: '线上',
      sourceId: 'bgm:410935',
      createdAt: now,
      updatedAt: now,
    }),
    normalizeItem({
      id: 'sample_tomjerry',
      title: '猫和老鼠',
      originalTitle: 'Tom and Jerry',
      category: 'cartoon',
      status: 'watched',
      rating: 5.0,
      poster: 'https://lain.bgm.tv/pic/cover/l/fd/60/25961_WDKz6.jpg',
      posterColor: '#8f6b24',
      posterAccent: '#e9c46a',
      summary:
        '围绕家猫汤姆与机灵小老鼠杰瑞之间永无止境的追逐与斗智展开，几乎无需对白，仅靠生动动作与古典交响配乐，缔造了一代又一代人的经典欢笑回忆。',
      notes: '童年天花板，百看不厌。',
      year: '1965',
      region: '美国',
      currentEp: 114,
      totalEp: 114,
      runtime: 8,
      tags: ['喜剧', '经典'],
      channel: 'online',
      hall: '线上',
      rewatchCount: 3,
      sourceId: 'bgm:25961',
      createdAt: now,
      updatedAt: now,
    }),
  ];
}
