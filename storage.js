// Local persistence (IndexedDB with localStorage fallback) + settings & image compression

const DB_NAME = 'drama_vault_db';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const DATA_KEY = 'shows_dataset';

const LS_FALLBACK_KEY = 'drama_vault_dataset_fallback';
const LS_GH_CONFIG_KEY = 'drama_vault_gh_config';
const LS_PREFS_KEY = 'drama_vault_prefs';

export function createEmptyDataset() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: [],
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
    // Fallback to localStorage below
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
    // Fallback to localStorage if IndexedDB fails
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(normalized));
    } catch {
      throw new Error('本地存储空间不足，请精简本地上传的海报图片或先导出备份。');
    }
  }
  return normalized;
}

export function normalizeItem(raw = {}) {
  const now = new Date().toISOString();
  const validCategories = ['tv', 'anime', 'cartoon'];
  const validStatuses = ['watching', 'watched', 'wish'];

  const category = validCategories.includes(raw.category) ? raw.category : 'tv';
  const status = validStatuses.includes(raw.status) ? raw.status : 'watching';

  let rating = Number(raw.rating);
  if (!Number.isFinite(rating) || rating < 0) rating = 0;
  if (rating > 10) rating = 10;
  rating = Math.round(rating * 2) / 2;

  const totalEp = Math.max(0, parseInt(raw.totalEp, 10) || 0);
  let currentEp = Math.max(0, parseInt(raw.currentEp, 10) || 0);
  if (totalEp > 0 && currentEp > totalEp) currentEp = totalEp;

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10)
    : typeof raw.tags === 'string'
      ? raw.tags
          .split(/[,，、\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 10)
      : [];

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `show_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: String(raw.title || '').trim(),
    originalTitle: String(raw.originalTitle || '').trim(),
    category,
    status,
    rating,
    poster: String(raw.poster || '').trim(),
    summary: String(raw.summary || '').trim(),
    notes: String(raw.notes || '').trim(),
    year: String(raw.year || '').trim().slice(0, 10),
    region: String(raw.region || '').trim().slice(0, 30),
    currentEp,
    totalEp,
    tags,
    sourceId: String(raw.sourceId || '').trim(),
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  };
}

export function normalizeDataset(raw = {}) {
  const items = Array.isArray(raw.items)
    ? raw.items.map(normalizeItem).filter((item) => item.title)
    : [];
  const deletedIds =
    raw.deletedIds && typeof raw.deletedIds === 'object' && !Array.isArray(raw.deletedIds)
      ? { ...raw.deletedIds }
      : {};
  return {
    version: 1,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    items,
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
      theme: raw.theme === 'light' ? 'light' : 'dark',
      viewMode: raw.viewMode === 'list' ? 'list' : 'grid',
      sortBy: ['updatedAt', 'rating', 'title', 'year'].includes(raw.sortBy)
        ? raw.sortBy
        : 'updatedAt',
      tmdbKey: String(raw.tmdbKey || '').trim(),
    };
  } catch {
    return {
      theme: 'dark',
      viewMode: 'grid',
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

/**
 * Compress an uploaded image file from mobile gallery into a crisp JPEG Data URL.
 * Keeps posters lightweight (~25-45KB) for fast GitHub sync and offline rendering.
 */
export function compressPosterFile(file, maxWidth = 420, maxHeight = 630, quality = 0.78) {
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
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(dataUrl);
        } catch {
          reject(new Error('图片压缩失败'));
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function getSampleShows() {
  const now = new Date().toISOString();
  return [
    normalizeItem({
      id: 'sample_frieren',
      title: '葬送的芙莉莲',
      originalTitle: '葬送のフリーレン',
      category: 'anime',
      status: 'watched',
      rating: 9.5,
      poster: 'https://lain.bgm.tv/pic/cover/l/13/c5/400602_ZI8Y9.jpg',
      summary:
        '打倒魔王的勇者一行人凯旋归来，精灵魔法使芙莉莲与伙伴们立下五十年后再同赏流星雨的约定。半个世纪后，昔日战友逐渐老去离世，长生不老的芙莉莲由此踏上重新认识人类与回忆过往的旅程。',
      notes: '配乐和留白太戳心了，每集都像在读温柔的诗。',
      year: '2023',
      region: '日本',
      currentEp: 28,
      totalEp: 28,
      tags: ['奇幻', '治愈', '冒险'],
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
      rating: 8.5,
      poster: 'https://lain.bgm.tv/pic/cover/l/a3/57/410935_c58LD.jpg',
      summary:
        '2007年，地球基础科学出现异常扰动，纳米科学家汪淼与刑警史强联手调查科学家接连自杀之谜，逐步揭开神秘组织“科学边界”以及四光年外三体文明的惊人真相。',
      notes: '目前看到古筝行动前夕，还原度非常扎实！',
      year: '2023',
      region: '中国大陆',
      currentEp: 14,
      totalEp: 30,
      tags: ['科幻', '悬疑'],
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
      rating: 10,
      poster: 'https://lain.bgm.tv/pic/cover/l/fd/60/25961_WDKz6.jpg',
      summary:
        '围绕家猫汤姆与机灵小老鼠杰瑞之间永无止境的追逐与斗智展开，几乎无需对白，仅靠夸张生动的动作表演与古典交响配乐，缔造了一代又一代人的经典欢笑回忆。',
      notes: '童年天花板，心情不好时随便点开一集都能笑出来。',
      year: '1940',
      region: '美国',
      currentEp: 114,
      totalEp: 114,
      tags: ['经典', '喜剧', '动画片'],
      sourceId: 'bgm:25961',
      createdAt: now,
      updatedAt: now,
    }),
  ];
}
