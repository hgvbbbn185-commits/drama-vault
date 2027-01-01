import {
  compressImageFile,
  createEmptyDataset,
  fallbackColorsForTitle,
  getSampleItems,
  loadDataset,
  loadGitHubConfig,
  loadPrefs,
  normalizeCollection,
  normalizeDataset,
  normalizeItem,
  normalizePhysicalTicket,
  saveDataset,
  saveGitHubConfig,
  savePrefs,
} from './storage.js?v=321';
import {
  isGitHubConfigured,
  mergeDatasets,
  syncWithGitHub,
  verifyRepository,
} from './sync.js?v=321';
import {
  enrichSearchResult,
  getPosterSourceLabel,
  resolveReliablePoster,
  searchHdPostersForWork,
  searchShowsOnline,
  testTmdbConnection,
} from './search.js?v=321';
import {
  buildSpectrumModel,
  exportMovieTicketPng,
  exportNativeOrWebFile,
  exportSpectrumWallPng,
  formatCinemaTicketNo,
  generateBarcodeSvg,
} from './canvas.js?v=321';
import {
  extractCoreTitle,
  getDailyRecommendations,
  isWorkWatchedOrWatching,
} from './daily.js?v=321';

const CAT_LABELS = {
  movie: '电影',
  tv: '电视剧',
  anime: '动漫',
  cartoon: '动画片',
};

const STATUS_LABELS = {
  watching: '在看',
  watched: '看过',
  wish: '想看',
};

const SORT_LABELS = {
  updatedAt: '最近更新',
  rating: '评分最高',
  year: '年份最新',
  title: '名称排序',
};

const state = {
  dataset: createEmptyDataset(),
  ghConfig: loadGitHubConfig(),
  prefs: loadPrefs(),

  activeTab: 'library', // 'library' | 'tickets' | 'stats' | 'settings'
  libSub: 'watched', // 'watching' | 'watched' | 'wish' | 'playlists'
  ticketSub: 'wallet', // 'wallet' | 'physical'
  statsSub: 'overview', // 'overview' | 'ledger'
  statsScope: '全部', // '全部' | '电影' | '剧集'
  spectrumMode: 'flow', // 'flow' | 'barcode' | 'palette'
  spectrumSelectedId: null,

  dailyPool: [],
  dailyDateKey: '',
  dailyPageShift: 0,
  dailyIndex: 0,
  dailyFilter: 'all', // 'all' | 'movie' | 'series'
  dailyCollapsed: false,
  dailyPlotExpanded: false,
  dailyLoading: false,

  searchOpen: false,
  searchQuery: '',

  filters: {
    rating: 'all',
    year: 'all',
    category: 'all',
    channel: 'all',
    genre: 'all',
  },

  activePlaylist: null, // { id, name, isCustom, itemIds? }
  expandedTicketGroups: new Set(),
  selectedWorkId: null,
  editingPlaylistId: null,
  onlineResults: [],
  posterCandidates: [],
  activePosterCandidateUrl: '',
  syncState: 'idle',
  confirmResolve: null,
  toastTimer: null,
};

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeImg(url) {
  return /^(https?:\/\/|data:image\/)/i.test(String(url || '').trim());
}

function fmtStar(r) {
  const n = Number(r) || 0;
  return n > 0 ? n.toFixed(1) : '';
}

function fmtPrice(p) {
  const n = Number(p) || 0;
  if (n <= 0) return '¥0';
  return Number.isInteger(n) ? `¥${n}` : `¥${n.toFixed(1)}`;
}

function fmtDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderStarsHtml(rating, interactive = false) {
  const val = Number(rating) || 0;
  let html = '';
  for (let i = 1; i <= 5; i++) {
    let cls = 'star-i';
    if (val >= i) cls += ' full';
    else if (val >= i - 0.5) cls += ' half';
    if (interactive) {
      html += `<button type="button" class="${cls}" data-star-i="${i}" aria-label="${i}星">★</button>`;
    } else {
      html += `<span class="${cls}">★</span>`;
    }
  }
  return html;
}

function posterImgHtml(item, extraClass = 'poster-img') {
  const [c1, c2] = [
    item.posterColor || fallbackColorsForTitle(item.title)[0],
    item.posterAccent || fallbackColorsForTitle(item.title)[1],
  ];
  const fallback = `<div class="poster-fallback" style="background:linear-gradient(155deg,${esc(c1)},${esc(c2)})"><div class="poster-fallback-big">${esc((item.title || '?').slice(0, 1))}</div></div>`;
  if (isSafeImg(item.poster)) {
    return `<img class="${extraClass}" src="${esc(item.poster)}" alt="${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer" data-poster-src="${esc(item.poster)}" data-item-id="${esc(item.id || '')}" data-fb-title="${esc(item.title)}" data-fb-c1="${esc(c1)}" data-fb-c2="${esc(c2)}">`;
  }
  return fallback;
}

function attachImgFallbacks(rootEl) {
  rootEl.querySelectorAll('img[data-fb-title]').forEach((img) => {
    const swapToPlaceholder = () => {
      const div = document.createElement('div');
      div.className = 'poster-fallback';
      div.style.background = `linear-gradient(155deg,${img.dataset.fbC1 || '#2b3a55'},${img.dataset.fbC2 || '#748cab'})`;
      div.innerHTML = `<div class="poster-fallback-big">${esc((img.dataset.fbTitle || '?').slice(0, 1))}</div>`;
      img.replaceWith(div);
    };

    const tryHealOrSwap = async () => {
      const origSrc = img.dataset.posterSrc || img.getAttribute('src') || '';
      if (!img.dataset.healed && isSafeImg(origSrc) && !origSrc.startsWith('data:')) {
        img.dataset.healed = '1';
        try {
          const res = await resolveReliablePoster([origSrc]);
          if (res.ok && res.poster && res.poster !== origSrc) {
            img.src = res.poster;
            // Cache natively downloaded poster into IndexedDB so it loads offline forever
            const itemId = img.dataset.itemId;
            if (itemId && res.cached) {
              const target = state.dataset.items.find((x) => x.id === itemId);
              if (target && target.poster !== res.poster) {
                target.poster = res.poster;
                if (res.colors) {
                  target.posterColor = res.colors[0];
                  target.posterAccent = res.colors[1];
                }
                saveDataset(state.dataset).catch(() => {});
              }
            }
            return;
          }
        } catch {
          // fall through to placeholder
        }
      }
      swapToPlaceholder();
    };

    if (img.complete && img.naturalWidth === 0) {
      tryHealOrSwap();
    } else {
      img.addEventListener('error', tryHealOrSwap, { once: true });
    }
  });
}

// Toast & Confirm
function showToast(msg, actionLabel = '', onAction = null, ms = 2500) {
  const el = $('toast');
  clearTimeout(state.toastTimer);
  el.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button type="button" class="toast-act">${esc(actionLabel)}</button>` : ''}`;
  if (actionLabel && onAction) {
    el.querySelector('.toast-act')?.addEventListener('click', () => {
      el.classList.add('hidden');
      onAction();
    });
  }
  el.classList.remove('hidden');
  state.toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function showConfirm({ title, message, okText = '确认删除' }) {
  return new Promise((resolve) => {
    state.confirmResolve = resolve;
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    $('btn-confirm-ok').textContent = okText;
    $('confirm-modal').classList.remove('hidden');
  });
}

function closeConfirm(val) {
  $('confirm-modal').classList.add('hidden');
  if (state.confirmResolve) {
    const fn = state.confirmResolve;
    state.confirmResolve = null;
    fn(val);
  }
}

// ==================== SYNC & PERSISTENCE ====================
function updateSyncUI() {
  const cfg = state.ghConfig;
  const ok = isGitHubConfigured(cfg);
  const dot = $('sync-dot');
  const label = $('sync-label');
  const badge = $('gh-sync-badge');

  dot.className = 'sync-dot';
  if (!ok) {
    label.textContent = '本地';
    badge.textContent = '未连接';
  } else if (state.syncState === 'syncing') {
    dot.classList.add('syncing');
    label.textContent = '同步中';
    badge.textContent = '同步中…';
  } else if (state.syncState === 'error') {
    dot.classList.add('error');
    label.textContent = '异常';
    badge.textContent = '同步失败';
  } else {
    dot.classList.add('synced');
    label.textContent = '已同步';
    badge.textContent = '已连私有库';
  }

  $('gh-last-sync-text').textContent = cfg.lastSyncAt
    ? `上次同步：${fmtDateShort(cfg.lastSyncAt)}`
    : '尚未与云端同步';
}

let syncChain = Promise.resolve();
function triggerSync(reason = 'Sync', { silent = false } = {}) {
  if (!isGitHubConfigured(state.ghConfig)) return Promise.resolve();
  syncChain = syncChain.then(async () => {
    state.syncState = 'syncing';
    updateSyncUI();
    try {
      const res = await syncWithGitHub(state.ghConfig, state.dataset, reason, (progressMsg) => {
        $('gh-last-sync-text').textContent = progressMsg;
        $('sync-label').textContent = '同步中';
      });
      state.dataset = await saveDataset(res.dataset);
      state.ghConfig = saveGitHubConfig({ ...state.ghConfig, lastSyncAt: res.syncedAt });
      state.syncState = 'synced';
      updateSyncUI();
      renderCurrentTab();
      if (!silent) {
        const extra = res.uploadedPosters > 0 ? `（含 ${res.uploadedPosters} 张新海报）` : '';
        showToast(res.pushed ? `已同步私有库 · 共 ${res.itemCount} 部${extra}` : `已是最新（共 ${res.itemCount} 部）`);
      }
    } catch (err) {
      state.syncState = 'error';
      updateSyncUI();
      $('gh-last-sync-text').textContent = `同步中断：${err.message || '请稍后重试'}`;
      if (!silent) showToast(err.message || '同步失败', '去设置', () => switchTab('settings'), 4500);
    }
  });
  return syncChain;
}

async function persistAndSync(reason, { skipDetailRerender = false } = {}) {
  state.dataset.updatedAt = new Date().toISOString();
  state.dataset = await saveDataset(state.dataset);
  renderCurrentTab();
  if (!skipDetailRerender && state.selectedWorkId && !$('detail-modal').classList.contains('hidden')) {
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    if (item) renderDetailModal(item);
  }
  if (isGitHubConfigured(state.ghConfig) && state.ghConfig.autoSync) {
    triggerSync(reason, { silent: true });
  }
}

// ==================== TAB & HEADER NAVIGATION ====================
function switchTab(tab) {
  state.activeTab = tab;
  document.body.setAttribute('data-tab-bg', tab);

  document.querySelectorAll('.dock-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  const titles = { library: '片库', tickets: '票根', stats: '统计', settings: '设置' };
  $('page-title').textContent = titles[tab] || '片库';

  $('subtabs-library').classList.toggle('hidden', tab !== 'library');
  $('subtabs-tickets').classList.toggle('hidden', tab !== 'tickets');
  $('subtabs-stats').classList.toggle('hidden', tab !== 'stats');

  $('view-library').classList.toggle('hidden', tab !== 'library');
  $('view-tickets').classList.toggle('hidden', tab !== 'tickets');
  $('view-stats').classList.toggle('hidden', tab !== 'stats');
  $('view-settings').classList.toggle('hidden', tab !== 'settings');

  // Update contextual header extra icon & accessible label
  const extraBtn = $('btn-header-extra');
  if (tab === 'tickets') {
    extraBtn.title = '上传实体票';
    extraBtn.setAttribute('aria-label', '上传实体票');
    extraBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h3l2-2h6l2 2h3a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 4 7z"/><circle cx="12" cy="13.5" r="3.2"/></svg>`;
  } else if (tab === 'stats') {
    extraBtn.title = '管理常一起看的人';
    extraBtn.setAttribute('aria-label', '管理常一起看的人');
    extraBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
  } else if (tab === 'settings') {
    extraBtn.title = '立即同步私有库';
    extraBtn.setAttribute('aria-label', '立即同步私有库');
    extraBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-15.4 6.4L3 16"/><path d="M3 12a9 9 0 0 1 15.4-6.4L21 8"/><polyline points="3 21 3 16 8 16"/><polyline points="21 3 21 8 16 8"/></svg>`;
  } else {
    extraBtn.title = '新建片单';
    extraBtn.setAttribute('aria-label', '新建片单');
    extraBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.2"/><circle cx="6" cy="17" r="2.2"/><circle cx="18" cy="17" r="2.2"/><line x1="10.9" y1="6.9" x2="7.1" y2="15.1"/><line x1="13.1" y1="6.9" x2="16.9" y2="15.1"/><line x1="8.2" y1="17" x2="15.8" y2="17"/></svg>`;
  }

  renderCurrentTab();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderCurrentTab() {
  if (state.activeTab === 'library') renderLibrary();
  else if (state.activeTab === 'tickets') renderTickets();
  else if (state.activeTab === 'stats') renderStats();
  else updateSyncUI();
}

// ==================== VIEW 1: 片库 & 片单 ====================
function getSmartPlaylists() {
  const items = state.dataset.items;
  const defs = [
    { id: 'smart_imax', name: 'IMAX', match: (x) => x.hall === 'IMAX', kindLabel: '片单' },
    { id: 'smart_online', name: '线上', match: (x) => x.channel === 'online', kindLabel: '片单' },
    { id: 'smart_4d', name: '4D', match: (x) => x.hall === '4D', kindLabel: '片单' },
    { id: 'smart_3d', name: '3D', match: (x) => x.hall === '3D', kindLabel: '片单' },
    { id: 'smart_cinema', name: '线下', match: (x) => x.channel === 'cinema', kindLabel: '片单' },
    { id: 'smart_perfect', name: '满分', match: (x) => Number(x.rating) >= 5, kindLabel: '' },
    { id: 'smart_rewatch', name: '重看过', match: (x) => Number(x.rewatchCount) > 1, kindLabel: '' },
    { id: 'smart_giant', name: '巨幕厅', match: (x) => x.hall === '巨幕厅' || x.hall === '杜比厅', kindLabel: '' },
    { id: 'smart_anime', name: '动漫收藏', match: (x) => x.category === 'anime' || x.category === 'cartoon', kindLabel: '' },
    { id: 'smart_tv', name: '电视剧', match: (x) => x.category === 'tv', kindLabel: '' },
  ];

  const smart = defs
    .map((d) => {
      const matched = items.filter(d.match);
      return {
        id: d.id,
        name: d.name,
        isCustom: false,
        kindLabel: d.kindLabel,
        items: matched,
      };
    })
    .filter((pl) => pl.items.length > 0 || ['smart_cinema', 'smart_online', 'smart_perfect', 'smart_imax'].includes(pl.id));

  const custom = state.dataset.collections.map((c) => {
    const idSet = new Set(c.itemIds);
    return {
      id: c.id,
      name: c.name,
      isCustom: true,
      kindLabel: '自定义片单',
      items: items.filter((x) => idSet.has(x.id)),
    };
  });

  return [...custom, ...smart];
}

function getFilteredLibraryItems() {
  let list = [...state.dataset.items];

  if (state.activePlaylist) {
    const allPl = getSmartPlaylists();
    const found = allPl.find((p) => p.id === state.activePlaylist.id);
    list = found ? [...found.items] : [];
  } else {
    list = list.filter((x) => x.status === state.libSub);
  }

  const f = state.filters;
  if (f.rating !== 'all') {
    if (f.rating === '5') list = list.filter((x) => x.rating >= 5);
    else if (f.rating === '4.5') list = list.filter((x) => x.rating >= 4.5);
    else if (f.rating === '4') list = list.filter((x) => x.rating >= 4);
    else if (f.rating === '3') list = list.filter((x) => x.rating >= 3);
    else if (f.rating === 'unrated') list = list.filter((x) => !x.rating);
  }
  if (f.year !== 'all') {
    list = list.filter((x) => x.year === f.year);
  }
  if (f.category !== 'all') {
    list = list.filter((x) => x.category === f.category);
  }
  if (f.channel !== 'all') {
    if (f.channel === 'cinema' || f.channel === 'online') {
      list = list.filter((x) => x.channel === f.channel);
    } else {
      list = list.filter((x) => x.hall === f.channel);
    }
  }
  if (f.genre !== 'all') {
    list = list.filter((x) => (x.tags || []).includes(f.genre));
  }

  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((x) =>
      [x.title, x.originalTitle, x.notes, x.cinema, x.hall, x.region, x.year, ...(x.tags || [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }

  const sortBy = state.prefs.sortBy;
  list.sort((a, b) => {
    if (sortBy === 'rating') {
      if ((b.rating || 0) !== (a.rating || 0)) return (b.rating || 0) - (a.rating || 0);
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    }
    if (sortBy === 'year') {
      const diff = (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0);
      if (diff !== 0) return diff;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    }
    if (sortBy === 'title') {
      return (a.title || '').localeCompare(b.title || '', 'zh-CN');
    }
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  return list;
}

function updateFilterBarLabels() {
  const f = state.filters;
  const ratingMap = { all: '评分', '5': '满分', '4.5': '4.5★+', '4': '4★+', '3': '3★+', unrated: '未评' };
  const catMap = { all: '类型', ...CAT_LABELS };
  const chMap = { all: '渠道', cinema: '线下影院', online: '线上', IMAX: 'IMAX', 巨幕厅: '巨幕厅', '3D': '3D', '4D': '4D' };

  $('fl-rating').textContent = ratingMap[f.rating] || '评分';
  $('fl-year').textContent = f.year === 'all' ? '年份' : f.year;
  $('fl-category').textContent = catMap[f.category] || '类型';
  $('fl-channel').textContent = chMap[f.channel] || f.channel;
  $('fl-genre').textContent = f.genre === 'all' ? '流派' : f.genre;

  document.querySelectorAll('.filter-trigger').forEach((btn) => {
    const k = btn.dataset.filterKey;
    btn.classList.toggle('filtered', f[k] !== 'all');
  });

  const activeDesc = [];
  if (f.rating !== 'all') activeDesc.push(ratingMap[f.rating]);
  if (f.year !== 'all') activeDesc.push(`${f.year}年`);
  if (f.category !== 'all') activeDesc.push(catMap[f.category]);
  if (f.channel !== 'all') activeDesc.push(chMap[f.channel] || f.channel);
  if (f.genre !== 'all') activeDesc.push(f.genre);

  const strip = $('active-filter-strip');
  if (activeDesc.length > 0) {
    $('active-filter-summary').textContent = `当前筛选：${activeDesc.join(' · ')}（${SORT_LABELS[state.prefs.sortBy]}）`;
    strip.classList.remove('hidden');
  } else {
    strip.classList.add('hidden');
  }
}

// ==================== DAILY AUTHORITATIVE RECOMMENDATION ====================
const dailyPosterCache = new Map();
const dailyPosterPending = new Set();
const dailyPosterTried = new Set();

function getFilteredDailyList() {
  // Dynamically exclude ALL watched or watching works on every render (even after GitHub sync!)
  let list = state.dailyPool.filter((x) => !isWorkWatchedOrWatching(x, state.dataset.items));
  if (state.dailyFilter === 'movie') list = list.filter((x) => x.category === 'movie');
  else if (state.dailyFilter === 'series') list = list.filter((x) => x.category !== 'movie');
  return list;
}

async function ensureDailyPosterResolved(rec, { prewarmNext = true } = {}) {
  if (!rec || !rec.id) return;
  if (dailyPosterCache.has(rec.id) || dailyPosterPending.has(rec.id) || dailyPosterTried.has(rec.id)) return;
  dailyPosterPending.add(rec.id);

  try {
    let resolvedUrl = '';
    // Step 1: Fast-try primary poster URL (soft 3.8s timeout so slow Bangumi hosts don't stall China 5G)
    if (isSafeImg(rec.poster)) {
      const r1 = await Promise.race([
        resolveReliablePoster([rec.poster]),
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, poster: '' }), 3800)),
      ]);
      if (r1 && r1.ok && r1.poster) resolvedUrl = r1.poster;
    }
    // Step 2: If missing, 404, or stalled, auto-search China-direct HD multi-engine posters (Maoyan/iQIYI/Apple/Bangumi/TMDB)
    if (!resolvedUrl) {
      let foundUrls = await searchHdPostersForWork(rec.title, {
        categoryHint: rec.category || 'all',
        tmdbKey: state.prefs.tmdbKey,
        year: rec.year || '',
      });
      if (foundUrls.length === 0 && rec.originalTitle) {
        foundUrls = await searchHdPostersForWork(rec.originalTitle, {
          categoryHint: rec.category || 'all',
          tmdbKey: state.prefs.tmdbKey,
          year: rec.year || '',
        });
      }
      if (foundUrls.length > 0) {
        const r2 = await resolveReliablePoster(foundUrls);
        if (r2.ok && r2.poster) resolvedUrl = r2.poster;
      }
    }
    if (resolvedUrl) {
      dailyPosterCache.set(rec.id, resolvedUrl);
    } else {
      dailyPosterTried.add(rec.id);
    }
    // Refresh poster box if this exact recommendation is still visible on screen
    const visibleList = getFilteredDailyList();
    const cur = visibleList.length ? visibleList[state.dailyIndex % visibleList.length] : null;
    if (cur && cur.id === rec.id && resolvedUrl) {
      const posterBox = $('daily-rec-container')?.querySelector('.daily-rec-poster');
      if (posterBox) {
        posterBox.innerHTML = `<img src="${esc(resolvedUrl)}" alt="${esc(rec.title)}" referrerpolicy="no-referrer">`;
      }
    }
    // Pre-warm the next unseen card poster so tapping "换一部" feels instant
    if (prewarmNext && visibleList.length > 1) {
      const nextRec = visibleList[(state.dailyIndex + 1) % visibleList.length];
      if (nextRec && nextRec.id !== rec.id && !dailyPosterCache.has(nextRec.id) && !dailyPosterTried.has(nextRec.id)) {
        ensureDailyPosterResolved(nextRec, { prewarmNext: false });
      }
    }
  } catch {
    dailyPosterTried.add(rec.id);
  } finally {
    dailyPosterPending.delete(rec.id);
  }
}

async function loadDailyRecommendations({ forceRefresh = false, bumpPage = false } = {}) {
  if (bumpPage) state.dailyPageShift = (state.dailyPageShift + 1) % 6;
  if (forceRefresh || bumpPage) dailyPosterTried.clear();
  state.dailyLoading = true;
  renderDailyRecCard();
  try {
    const res = await getDailyRecommendations({
      tmdbKey: state.prefs.tmdbKey,
      libraryItems: state.dataset.items,
      forceRefresh: forceRefresh || bumpPage,
      pageShift: state.dailyPageShift,
    });
    state.dailyPool = res.pool || [];
    state.dailyDateKey = res.dateKey || '';
    state.dailyIndex = 0;
  } catch {
    // ignore
  } finally {
    state.dailyLoading = false;
    renderDailyRecCard();
  }
}

function renderDailyRecCard() {
  const box = $('daily-rec-container');
  if (!box) return;
  const shouldHide =
    state.activeTab !== 'library' ||
    state.libSub === 'playlists' ||
    Boolean(state.activePlaylist) ||
    Boolean(state.searchQuery.trim());
  if (shouldHide) {
    box.classList.add('hidden');
    return;
  }

  const list = getFilteredDailyList();
  if (list.length === 0) {
    if (state.dailyLoading) {
      box.classList.remove('hidden', 'collapsed');
      box.innerHTML = `<div class="daily-rec-head"><span class="daily-rec-kicker">✨ 今日权威佳片推荐</span><span class="daily-rec-mini-summary">正在为你筛选未看高分佳片…</span></div>`;
    } else if (state.dailyPool.length > 0) {
      box.classList.remove('hidden', 'collapsed');
      box.innerHTML = `
        <div class="daily-rec-head">
          <div class="daily-rec-title-group">
            <span class="daily-rec-kicker">✨ 今日权威佳片</span>
            <span class="daily-rec-mini-summary">本批推荐你都已看过或在看！</span>
          </div>
          <button type="button" class="daily-btn primary" data-daily-more>换一批未看</button>
        </div>
      `;
    } else {
      box.classList.add('hidden');
    }
    return;
  }

  const rec = list[state.dailyIndex % list.length];
  const recCore = extractCoreTitle(rec.title);
  const inWish = state.dataset.items.some(
    (x) => x.status === 'wish' && extractCoreTitle(x.title) === recCore
  );

  // Trigger bulletproof native/multi-engine poster resolver in background if not cached yet
  const cachedPoster = dailyPosterCache.get(rec.id);
  const displayPoster = cachedPoster || (isSafeImg(rec.poster) && !window.Capacitor?.isNativePlatform?.() ? rec.poster : '');
  if (!dailyPosterCache.has(rec.id)) {
    ensureDailyPosterResolved(rec);
  }

  box.classList.remove('hidden');
  box.classList.toggle('collapsed', state.dailyCollapsed);

  if (state.dailyCollapsed) {
    box.innerHTML = `
      <div class="daily-rec-head">
        <div class="daily-rec-title-group">
          <span class="daily-rec-kicker">✨ 今日推荐</span>
          <span class="daily-rec-mini-summary">《${esc(rec.title)}》★ ${esc(rec.score)} · ${CAT_LABELS[rec.category] || '影视'}</span>
        </div>
        <button type="button" class="daily-toggle-btn" data-daily-toggle>展开 ⌄</button>
      </div>
    `;
    return;
  }

  const [c1, c2] = fallbackColorsForTitle(rec.title);
  const genreHtml = (rec.genres || [])
    .slice(0, 4)
    .map((g) => `<span class="daily-genre-tag">${esc(g)}</span>`)
    .join('');

  box.innerHTML = `
    <div class="daily-rec-head">
      <div class="daily-rec-title-group">
        <span class="daily-rec-kicker">✨ 今日权威佳片</span>
      </div>
      <div class="daily-rec-head-right">
        <div class="daily-filter-pills">
          <button type="button" class="daily-filter-btn ${state.dailyFilter === 'all' ? 'active' : ''}" data-daily-filter="all">全部</button>
          <button type="button" class="daily-filter-btn ${state.dailyFilter === 'movie' ? 'active' : ''}" data-daily-filter="movie">电影</button>
          <button type="button" class="daily-filter-btn ${state.dailyFilter === 'series' ? 'active' : ''}" data-daily-filter="series">剧集</button>
        </div>
        <button type="button" class="daily-toggle-btn" data-daily-toggle>收起 ⌃</button>
      </div>
    </div>
    <div class="daily-rec-body">
      <div class="daily-rec-poster">
        ${
          isSafeImg(displayPoster)
            ? `<img src="${esc(displayPoster)}" alt="${esc(rec.title)}" referrerpolicy="no-referrer" data-poster-src="${esc(displayPoster)}" data-fb-title="${esc(rec.title)}" data-fb-c1="${esc(c1)}" data-fb-c2="${esc(c2)}">`
            : `<div class="poster-fallback" style="background:linear-gradient(145deg,${esc(c1)},${esc(c2)})"><div class="poster-fallback-big">${esc((rec.title || '影')[0])}</div></div>`
        }
      </div>
      <div class="daily-rec-info">
        <div class="daily-rec-name-row">
          <h3 class="daily-rec-name">${esc(rec.title)}</h3>
          <span class="daily-rec-score">★ ${esc(rec.score)}</span>
        </div>
        <div class="daily-rec-meta">
          <span>${CAT_LABELS[rec.category] || '影视'}${rec.year ? ` · ${esc(rec.year)}` : ''}</span>
          ${genreHtml}
        </div>
        <p class="daily-rec-plot ${state.dailyPlotExpanded ? 'expanded' : ''}" data-daily-plot-toggle title="点击展开或收起情节介绍">${esc(rec.summary)}</p>
      </div>
    </div>
    <div class="daily-rec-actions">
      <span class="daily-rec-source">${esc(rec.sourceBadge || '权威高分榜')}</span>
      <div class="daily-rec-btns">
        <button type="button" class="daily-btn" data-daily-next>换一部</button>
        <button type="button" class="daily-btn ${inWish ? 'saved' : 'primary'}" data-daily-wish ${inWish ? 'disabled' : ''}>${inWish ? '✓ 已在想看' : '+ 加入想看'}</button>
      </div>
    </div>
  `;
  attachImgFallbacks(box);
}

async function addCurrentDailyRecToWish() {
  const list = getFilteredDailyList();
  const rec = list[state.dailyIndex % list.length];
  if (!rec) return;
  const recCore = extractCoreTitle(rec.title);
  const exists = state.dataset.items.some((x) => extractCoreTitle(x.title) === recCore);
  if (exists) {
    showToast(`《${rec.title}》已在你的片库中`);
    return;
  }

  showToast(`正在收藏《${rec.title}》到想看…`);
  let finalPoster = dailyPosterCache.get(rec.id) || rec.poster || '';
  let colors = null;
  if (!finalPoster || !finalPoster.startsWith('data:')) {
    const candidates = finalPoster ? [finalPoster] : [];
    if (candidates.length === 0) {
      const found = await searchHdPostersForWork(rec.title, {
        categoryHint: rec.category || 'all',
        tmdbKey: state.prefs.tmdbKey,
        year: rec.year || '',
      });
      candidates.push(...found);
    }
    if (candidates.length > 0) {
      const resolved = await resolveReliablePoster(candidates);
      if (resolved.ok && resolved.poster) {
        finalPoster = resolved.poster;
        colors = resolved.colors;
      }
    }
  }

  const item = normalizeItem({
    title: rec.title,
    originalTitle: rec.originalTitle || '',
    category: rec.category || 'movie',
    status: 'wish',
    rating: 0,
    poster: finalPoster,
    posterColor: colors?.[0],
    posterAccent: colors?.[1],
    year: rec.year || '',
    region: rec.region || '',
    totalEp: rec.category === 'movie' ? 1 : Number(rec.totalEp) || 0,
    currentEp: 0,
    runtime: Number(rec.runtime) || (rec.category === 'movie' ? 115 : 45),
    tags: rec.genres || [],
    channel: rec.category === 'movie' ? 'cinema' : 'online',
    hall: rec.category === 'movie' ? '普通厅' : '线上',
    sourceId: rec.id || '',
  });
  state.dataset.items.unshift(item);
  delete state.dataset.deletedIds[item.id];
  await persistAndSync(`Wish from daily: ${item.title}`);
  renderDailyRecCard();
  showToast(`已将《${item.title}》加入「想看」`);
}

function renderPlaylistsGrid() {
  const pls = getSmartPlaylists();
  const grid = $('playlists-grid');
  grid.innerHTML = pls
    .map((pl) => {
      const postered = [];
      const seenUrl = new Set();
      for (const x of pl.items) {
        if (isSafeImg(x.poster) && !seenUrl.has(x.poster)) {
          seenUrl.add(x.poster);
          postered.push(x);
          if (postered.length >= 4) break;
        }
      }
      const [c1, c2] = fallbackColorsForTitle(pl.name);
      let bgHtml = '';
      if (postered.length >= 2) {
        const countCls = postered.length === 2 ? 'count-2' : postered.length === 3 ? 'count-3' : 'count-4';
        bgHtml = `<div class="playlist-mosaic ${countCls}">${postered
          .map(
            (x) =>
              `<div class="playlist-mosaic-cell"><img src="${esc(x.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-poster-src="${esc(x.poster)}" data-item-id="${esc(x.id)}" data-fb-title="${esc(x.title)}" data-fb-c1="${esc(c1)}" data-fb-c2="${esc(c2)}"></div>`
          )
          .join('')}</div>`;
      } else if (postered.length === 1) {
        const x = postered[0];
        bgHtml = `<img src="${esc(x.poster)}" alt="${esc(pl.name)}" loading="lazy" referrerpolicy="no-referrer" data-poster-src="${esc(x.poster)}" data-item-id="${esc(x.id)}" data-fb-title="${esc(pl.name)}" data-fb-c1="${esc(c1)}" data-fb-c2="${esc(c2)}">`;
      } else {
        bgHtml = `<div class="poster-fallback" style="background:linear-gradient(145deg,${esc(c1)},${esc(c2)})"></div>`;
      }
      const badgeHtml = pl.isCustom
        ? `<span class="playlist-kind-badge custom">自定义</span>`
        : `<span class="playlist-kind-badge">自动片单</span>`;
      return `
        <article class="playlist-card" data-open-playlist="${esc(pl.id)}">
          ${bgHtml}
          ${badgeHtml}
          <div class="playlist-scrim">
            <div class="playlist-name">${esc(pl.name)}</div>
            <div class="playlist-count">${pl.items.length} 部作品</div>
          </div>
        </article>
      `;
    })
    .join('');
  attachImgFallbacks(grid);
}

function renderLibrary() {
  renderDailyRecCard();
  const isPlaylistsHome = state.libSub === 'playlists' && !state.activePlaylist;
  $('playlists-panel').classList.toggle('hidden', !isPlaylistsHome);
  $('library-filter-bar').classList.toggle('hidden', isPlaylistsHome);
  $('playlist-active-bar').classList.toggle('hidden', !state.activePlaylist);

  if (isPlaylistsHome) {
    $('active-filter-strip').classList.add('hidden');
    $('library-grid').classList.add('hidden');
    $('library-empty').classList.add('hidden');
    renderPlaylistsGrid();
    return;
  }

  if (state.activePlaylist) {
    const pl = getSmartPlaylists().find((p) => p.id === state.activePlaylist.id);
    $('playlist-active-title').textContent = pl ? pl.name : state.activePlaylist.name;
    $('playlist-active-count').textContent = pl ? `${pl.items.length} 部` : '0 部';
    $('playlist-custom-actions').classList.toggle('hidden', !state.activePlaylist.isCustom);
  }

  updateFilterBarLabels();
  const list = getFilteredLibraryItems();
  const grid = $('library-grid');
  const empty = $('library-empty');

  if (list.length === 0) {
    grid.classList.add('hidden');
    empty.classList.remove('hidden');
    const hasAny = state.dataset.items.length > 0;
    $('btn-empty-sample').classList.toggle('hidden', hasAny);
    $('library-empty-title').textContent = hasAny ? '当前条件下暂无作品' : '片库还是空的';
    $('library-empty-desc').textContent = hasAny
      ? '试试切换上方筛选条件，或点右下角「+」录入新作品。'
      : '点右下角「+」记录电影（海报+票根）或追更电视剧、动漫与动画片。';
    return;
  }

  empty.classList.add('hidden');
  grid.classList.remove('hidden');
  const cols = state.prefs.gridCols || 2;
  grid.className = `poster-wall cols-${cols}`;

  if (cols === 1) {
    grid.innerHTML = list
      .map((item) => {
        const meta = [
          item.year,
          CAT_LABELS[item.category],
          item.category === 'movie'
            ? item.hall
            : item.totalEp > 0
              ? `${item.currentEp}/${item.totalEp}集`
              : item.currentEp > 0
                ? `第${item.currentEp}集`
                : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return `
          <article class="list-glass-card" data-work-id="${esc(item.id)}">
            <div class="list-thumb">${posterImgHtml(item)}</div>
            <div class="list-content">
              <div class="list-top">
                <h3 class="list-title">${esc(item.title)}</h3>
                ${item.rating > 0 ? `<span class="list-rate">★ ${fmtStar(item.rating)}</span>` : ''}
              </div>
              <div class="list-sub">${esc(meta)}</div>
              ${item.notes ? `<p class="list-plot">${esc(item.notes)}</p>` : item.tags?.length ? `<p class="list-plot">${esc(item.tags.map((t) => `#${t}`).join(' '))}</p>` : ''}
            </div>
          </article>
        `;
      })
      .join('');
  } else {
    grid.innerHTML = list
      .map((item) => {
        const isSeriesWatching = item.category !== 'movie' && item.status === 'watching';
        const pct =
          item.totalEp > 0 ? Math.min(100, Math.round((item.currentEp / item.totalEp) * 100)) : 0;
        const subLine = [item.year, CAT_LABELS[item.category]].filter(Boolean).join(' · ');
        const epBadgeText =
          item.totalEp > 0 ? `${item.currentEp} / ${item.totalEp} 集` : `第 ${item.currentEp} 集`;
        const topLeft =
          item.category === 'movie'
            ? `<span class="wall-pill">🎟️ ${esc(item.hall || '电影')}</span>`
            : item.status === 'watching'
              ? `<span class="wall-pill watching">在看</span>`
              : `<span></span>`;
        return `
          <article class="wall-card" data-work-id="${esc(item.id)}">
            ${posterImgHtml(item)}
            <div class="wall-card-top">
              ${topLeft}
              ${item.rating > 0 ? `<span class="wall-pill rating">★ ${fmtStar(item.rating)}</span>` : ''}
            </div>
            <div class="wall-scrim">
              <h3 class="wall-title">${esc(item.title)}</h3>
              <div class="wall-meta-row">
                <span class="wall-sub">${esc(subLine)}</span>
              </div>
              ${
                isSeriesWatching
                  ? `<div class="wall-watching-row">
                      <span class="wall-ep-badge">${esc(epBadgeText)}</span>
                      <button type="button" class="quick-ep-pill" data-quick-ep="${esc(item.id)}">+1 集</button>
                    </div>`
                  : ''
              }
              ${isSeriesWatching && item.totalEp > 0 ? `<div class="wall-progress"><div class="wall-progress-fill" style="width:${pct}%"></div></div>` : ''}
            </div>
          </article>
        `;
      })
      .join('');
  }

  attachImgFallbacks(grid);
}

// ==================== VIEW 2: 票根 (电影专属：3 套票面 + 实体票) ====================
function isSoloCompanionName(name) {
  return /^(独自观影|独自|一个人|自己)$/.test(String(name || '').trim());
}

function formatCompanionText(companions = []) {
  const list = (companions || []).map((c) => String(c).trim()).filter(Boolean);
  if (list.length === 0) return '';
  if (list.every(isSoloCompanionName)) return '独自观影';
  const people = list.filter((c) => !isSoloCompanionName(c));
  return people.length ? `与 ${people.join('·')}` : '独自观影';
}

function renderMovieTicketCardHtml(movie, { showQuickStyle = false } = {}) {
  const starHtml = movie.rating > 0 ? `<span class="ticket-star">★ ${fmtStar(movie.rating)}</span>` : '';
  const venue = movie.cinema || (movie.channel === 'cinema' ? '影院观影' : '线上观影');
  const compText = formatCompanionText(movie.companions);
  const stubExtra = [movie.price > 0 ? fmtPrice(movie.price) : '', compText].filter(Boolean).join(' · ');
  const barcode = generateBarcodeSvg(movie.ticketCode || movie.id);
  const ticketNo = formatCinemaTicketNo(movie);
  const runtimeMeta = [
    movie.runtime > 0 ? `${movie.runtime} 分钟` : '',
    movie.tags?.slice(0, 2).join(' / '),
  ]
    .filter(Boolean)
    .join(' · ');
  const styleCycleBtn = showQuickStyle
    ? `<button type="button" class="ticket-style-mini-btn" data-cycle-ticket-style="${esc(movie.id)}" title="切换票面样式">换票面</button>`
    : '';

  if (movie.ticketStyle === 'vintage') {
    return `
      <article class="ticket-card style-vintage" data-work-id="${esc(movie.id)}">
        <div class="ticket-vintage-inner">
          <div class="ticket-vintage-poster">${posterImgHtml(movie)}</div>
          <div class="ticket-frame-body">
            <div class="ticket-row-top">
              <span class="ticket-kicker">${esc(ticketNo)} · ${esc(movie.hall || '普通厅')}</span>
              ${starHtml}
            </div>
            <h3 class="ticket-title">${esc(movie.title)}</h3>
            ${movie.originalTitle ? `<div class="ticket-orig">${esc(movie.originalTitle)}</div>` : ''}
            <div class="ticket-meta-chips">
              <span class="ticket-vintage-badge">★ ADMIT ONE</span>
              ${runtimeMeta ? `<span>· ${esc(runtimeMeta)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="ticket-tear-line"></div>
        <div class="ticket-stub-footer">
          <div class="ticket-stub-left">
            <span class="ticket-venue">${esc(venue)}</span>
            ${stubExtra ? `<span class="ticket-stub-extra">${esc(stubExtra)}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px">${styleCycleBtn}${barcode}</div>
        </div>
      </article>
    `;
  }

  if (movie.ticketStyle === 'frame') {
    return `
      <article class="ticket-card style-frame" data-work-id="${esc(movie.id)}">
        <div class="ticket-sprockets"></div>
        <div class="ticket-frame-top">
          <div class="ticket-mini-poster">${posterImgHtml(movie)}</div>
          <div class="ticket-frame-body">
            <div class="ticket-row-top">
              <span class="ticket-kicker">${esc(ticketNo)} · ${esc(movie.hall || '普通厅')}</span>
              ${starHtml}
            </div>
            <h3 class="ticket-title">${esc(movie.title)}</h3>
            ${movie.originalTitle ? `<div class="ticket-orig">${esc(movie.originalTitle)}</div>` : ''}
            <div class="ticket-meta-chips">
              ${runtimeMeta ? `<span>${esc(runtimeMeta)}</span>` : `<span>${esc(venue)}</span>`}
            </div>
          </div>
        </div>
        <div class="ticket-tear-line"></div>
        <div class="ticket-stub-footer">
          <div class="ticket-stub-left">
            <span class="ticket-venue">${esc(venue)}</span>
            ${stubExtra ? `<span class="ticket-stub-extra">${esc(stubExtra)}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px">${styleCycleBtn}${barcode}</div>
        </div>
        <div class="ticket-sprockets" style="margin:0 14px 8px"></div>
      </article>
    `;
  }

  // Default Style A: Poster-Blend Ticket
  return `
    <article class="ticket-card style-blend" data-work-id="${esc(movie.id)}">
      <div class="ticket-blend-top">
        <div class="ticket-blend-poster-wrap">${posterImgHtml(movie)}</div>
        <div class="ticket-blend-body">
          <div>
            <div class="ticket-row-top">
              <span class="ticket-kicker">${esc(movie.hall || '普通厅')} · ${esc(ticketNo)}</span>
              ${starHtml}
            </div>
            <h3 class="ticket-title">${esc(movie.title)}</h3>
            ${movie.originalTitle ? `<div class="ticket-orig">${esc(movie.originalTitle)}</div>` : ''}
          </div>
          <div class="ticket-meta-chips">
            ${runtimeMeta ? `<span>${esc(runtimeMeta)}</span>` : `<span>${esc(movie.year || '')}</span>`}
          </div>
        </div>
      </div>
      <div class="ticket-tear-line"></div>
      <div class="ticket-stub-footer">
        <div class="ticket-stub-left">
          <span class="ticket-venue">${esc(venue)}</span>
          ${stubExtra ? `<span class="ticket-stub-extra">${esc(stubExtra)}</span>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:8px">${styleCycleBtn}${barcode}</div>
      </div>
    </article>
  `;
}

function renderTickets() {
  const isPhysical = state.ticketSub === 'physical';
  $('tickets-wallet-panel').classList.toggle('hidden', isPhysical);
  $('tickets-physical-panel').classList.toggle('hidden', !isPhysical);

  if (isPhysical) {
    renderPhysicalTickets();
    return;
  }

  const q = state.searchQuery.trim().toLowerCase();
  let movies = state.dataset.items.filter((x) => x.category === 'movie');
  if (q) {
    movies = movies.filter((x) =>
      [x.title, x.originalTitle, x.cinema, x.hall, x.year, x.notes].join(' ').toLowerCase().includes(q)
    );
  }

  const container = $('ticket-groups-container');
  const empty = $('tickets-empty');

  if (movies.length === 0) {
    container.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  // Group movies by release year (strictly no watch date!)
  const groups = new Map();
  for (const m of movies) {
    const key = m.year || '未标年份';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }

  const sortedKeys = [...groups.keys()].sort((a, b) => {
    const na = parseInt(a, 10) || 0;
    const nb = parseInt(b, 10) || 0;
    return nb - na;
  });

  // Auto-expand first group when total movies <= 4 so first-time users immediately see multiple styles
  if (state.expandedTicketGroups.size === 0 && movies.length <= 4 && sortedKeys.length > 0) {
    state.expandedTicketGroups.add(sortedKeys[0]);
  }

  container.innerHTML = sortedKeys
    .map((yearKey) => {
      const list = groups.get(yearKey);
      const isExpanded = state.expandedTicketGroups.has(yearKey) || list.length <= 1;
      const visibleList = isExpanded ? list : [list[0]];
      const stackCls = !isExpanded && list.length > 1 ? 'ticket-deck stacked' : 'ticket-deck';
      const toggleBtn =
        list.length > 1
          ? `<button type="button" class="ticket-toggle-btn" data-toggle-ticket-group="${esc(yearKey)}">${isExpanded ? '收起 ⌃' : '展开票叠 ⌄'}</button>`
          : '';
      return `
        <section class="ticket-group">
          <div class="ticket-group-head">
            <div class="ticket-group-left">
              <span class="ticket-year-label">${esc(yearKey)}</span>
              <span class="ticket-count-label">${list.length} 张</span>
            </div>
            ${toggleBtn}
          </div>
          <div class="${stackCls}">
            ${visibleList.map((m) => renderMovieTicketCardHtml(m, { showQuickStyle: true })).join('')}
          </div>
        </section>
      `;
    })
    .join('');

  attachImgFallbacks(container);
}

function renderPhysicalTickets() {
  const list = state.dataset.physicalTickets || [];
  const grid = $('physical-tickets-grid');
  const empty = $('physical-empty');
  $('btn-add-physical-ticket')?.classList.toggle('hidden', list.length === 0);

  if (list.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  grid.innerHTML = list
    .map(
      (pt) => `
      <article class="physical-card">
        <div class="physical-photo-wrap">
          ${isSafeImg(pt.image) ? `<img src="${esc(pt.image)}" alt="${esc(pt.title)}">` : `<div class="poster-fallback"><div class="poster-fallback-big">🎟️</div></div>`}
        </div>
        <div class="physical-card-info">
          <div class="physical-card-head">
            <span class="physical-card-title">${esc(pt.title || '纸质票根')}</span>
            ${pt.rating > 0 ? `<span class="list-rate">★ ${fmtStar(pt.rating)}</span>` : ''}
          </div>
          <div class="physical-card-sub">
            <span>${esc([pt.cinema, pt.hall, pt.price > 0 ? fmtPrice(pt.price) : ''].filter(Boolean).join(' · ') || '实体票')}</span>
            <button type="button" class="physical-del-btn" data-del-physical="${esc(pt.id)}">删除</button>
          </div>
        </div>
      </article>
    `
    )
    .join('');
}

// ==================== VIEW 3: 统计 (概览 + 色彩光谱墙 + 账本，不含日期) ====================
function computeHours(items) {
  let mins = 0;
  for (const x of items) {
    const rw = Math.max(1, Number(x.rewatchCount) || 1);
    if (x.category === 'movie') {
      if (x.status === 'watched') mins += (Number(x.runtime) || 115) * rw;
    } else {
      const eps = x.status === 'watched' ? x.totalEp || x.currentEp || 1 : x.currentEp || 0;
      const perEp = Number(x.runtime) || (x.category === 'tv' ? 45 : 24);
      mins += eps * perEp * rw;
    }
  }
  return Math.round(mins / 60);
}

function getScopedStatsItems() {
  const watchedOrWatching = state.dataset.items.filter((x) => x.status !== 'wish');
  if (state.statsScope === '电影') return watchedOrWatching.filter((x) => x.category === 'movie');
  if (state.statsScope === '剧集') return watchedOrWatching.filter((x) => x.category !== 'movie');
  return watchedOrWatching;
}

function renderStats() {
  const isLedger = state.statsSub === 'ledger';
  $('stats-overview-panel').classList.toggle('hidden', isLedger);
  $('stats-ledger-panel').classList.toggle('hidden', !isLedger);

  if (isLedger) {
    renderLedger();
    return;
  }

  const scoped = getScopedStatsItems();
  const hours = computeHours(scoped);
  $('btn-stats-scope').innerHTML = `<span>${esc(state.statsScope)}</span><span class="stats-scope-chev">⌄</span>`;
  $('stats-hero-sub').innerHTML = `累计共看 <strong>${scoped.length}</strong> 部作品，累计 <strong>${hours}</strong> 小时`;

  // Artistic 3-Mode Color Spectrum Wall
  const wall = $('spectrum-wall');
  $('spectrum-mode-pills')
    ?.querySelectorAll('[data-spec-mode]')
    .forEach((b) => b.classList.toggle('active', b.dataset.specMode === state.spectrumMode));

  if (scoped.length === 0) {
    wall.innerHTML = `<div class="spectrum-empty">收藏作品后将自动生成你的专属电影光影光谱</div>`;
  } else {
    const model = buildSpectrumModel(scoped);
    let stageHtml = '';

    if (state.spectrumMode === 'palette') {
      const tiles = model.clusters
        .slice(0, 6)
        .map(
          (c) => `
          <button type="button" class="mood-tile" data-spec-work="${esc(c.repId)}">
            <span class="mood-orb" style="background:radial-gradient(circle,${esc(c.hi)} 0%,${esc(c.hex)} 55%,transparent 78%)"></span>
            <div class="mood-tile-top">
              <span class="mood-name-wrap">
                <span class="swatch-dot" style="background:${esc(c.hex)}"></span>
                <span class="mood-name">${esc(c.name)}</span>
              </span>
              <span class="mood-pct">${c.pct}%</span>
            </div>
            <div class="mood-tile-sub">代表：《${esc(c.repTitle)}》· ${c.count} 部</div>
          </button>
        `
        )
        .join('');
      stageHtml = `<div class="spectrum-mood-grid">${tiles}</div>`;
    } else if (state.spectrumMode === 'barcode') {
      const cols = model.pillars
        .map((e) => {
          const sel = state.spectrumSelectedId === e.item.id ? ' selected' : '';
          return `<button type="button" class="spectrum-pillar${sel}" data-spec-pick="${esc(e.item.id)}" style="background:linear-gradient(to bottom,${esc(e.primary.hi)},${esc(e.primary.hex)} 56%,${esc(e.primary.lo)})" aria-label="${esc(e.item.title)}"></button>`;
        })
        .join('');
      stageHtml = `<div class="spectrum-stage"><div class="spectrum-barcode-stage">${cols}</div></div>`;
    } else {
      // Mode 1: Continuous Fluid Cinema Ribbon
      const stops = model.pillars
        .map((e, i) => {
          const pct = model.pillars.length === 1 ? 50 : Math.round((i / (model.pillars.length - 1)) * 100);
          return `${e.primary.hex} ${pct}%`;
        })
        .join(', ');
      const slices = model.pillars
        .map((e) => {
          const sel = state.spectrumSelectedId === e.item.id ? ' selected' : '';
          return `<button type="button" class="spectrum-hit-slice${sel}" data-spec-pick="${esc(e.item.id)}" aria-label="${esc(e.item.title)}"></button>`;
        })
        .join('');
      stageHtml = `
        <div class="spectrum-stage">
          <div class="spectrum-flow-stage">
            <div class="spectrum-flow-bg" style="background:linear-gradient(90deg,${stops})"></div>
            <div class="spectrum-flow-sheen"></div>
            <div class="spectrum-flow-hits">${slices}</div>
          </div>
        </div>
      `;
    }

    const swatchesHtml =
      state.spectrumMode !== 'palette' && model.clusters.length > 0
        ? `<div class="spectrum-swatches">${model.clusters
            .slice(0, 5)
            .map(
              (c) => `
              <button type="button" class="swatch-chip" data-spec-work="${esc(c.repId)}">
                <span class="swatch-dot" style="background:${esc(c.hex)}"></span>
                <span>${esc(c.name)} ${c.pct}%</span>
              </button>
            `
            )
            .join('')}</div>`
        : '';

    const picked = state.spectrumSelectedId
      ? scoped.find((x) => x.id === state.spectrumSelectedId)
      : null;
    const focusHtml = picked
      ? `
        <div class="spectrum-focus-pill">
          <div class="spectrum-focus-left">
            <span class="swatch-dot" style="background:${esc(picked.posterColor || '#ffd166')}"></span>
            <span class="spectrum-focus-title">《${esc(picked.title)}》${picked.rating > 0 ? ` · ★ ${fmtStar(picked.rating)}` : ''}</span>
          </div>
          <button type="button" class="text-link" data-spec-work="${esc(picked.id)}">查看详情 ›</button>
        </div>
      `
      : '';

    wall.innerHTML = `${stageHtml}${focusHtml}${swatchesHtml}`;
  }

  // Hero Big Counters
  const allNonWish = state.dataset.items.filter((x) => x.status !== 'wish');
  const movieCnt = allNonWish.filter((x) => x.category === 'movie').length;
  const seriesCnt = allNonWish.filter((x) => x.category !== 'movie').length;
  const cinemaVisits =
    allNonWish
      .filter((x) => x.channel === 'cinema')
      .reduce((sum, x) => sum + Math.max(1, Number(x.rewatchCount) || 1), 0) +
    (state.dataset.physicalTickets?.length || 0);

  $('cnt-movies').textContent = String(movieCnt);
  $('cnt-series').textContent = String(seriesCnt);
  $('cnt-cinema').textContent = String(cinemaVisits);

  // Companions Ranking (exclude solo entries)
  const counts = new Map();
  for (const x of allNonWish) {
    for (const c of x.companions || []) {
      if (isSoloCompanionName(c)) continue;
      counts.set(c, (counts.get(c) || 0) + 1);
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const compEl = $('companions-rank-list');
  if (ranked.length === 0) {
    compEl.innerHTML = `<div class="companion-empty-text">没有同行记录</div>`;
  } else {
    compEl.innerHTML = ranked
      .map(
        ([name, count]) => `
        <div class="companion-row">
          <span class="companion-name">${esc(name)}</span>
          <span class="companion-count">一起看 ${count} 部</span>
        </div>
      `
      )
      .join('');
  }
}

function renderLedger() {
  const entries = [];
  for (const m of state.dataset.items) {
    if (Number(m.price) > 0) {
      entries.push({
        title: m.title,
        hall: m.hall || '普通厅',
        cinema: m.cinema || (m.channel === 'cinema' ? '影院' : '线上'),
        price: Number(m.price),
      });
    }
  }
  for (const pt of state.dataset.physicalTickets || []) {
    if (Number(pt.price) > 0) {
      entries.push({
        title: `${pt.title}（实体票）`,
        hall: pt.hall || '普通厅',
        cinema: pt.cinema || '影院',
        price: Number(pt.price),
      });
    }
  }

  const total = entries.reduce((s, e) => s + e.price, 0);
  const avg = entries.length ? total / entries.length : 0;

  $('ledger-total').textContent = fmtPrice(total);
  $('ledger-avg').textContent = fmtPrice(avg);
  $('ledger-count').textContent = `${entries.length} 张`;

  // Hall breakdown (normalized to % of total spend + ticket count!)
  const hallStats = new Map();
  for (const e of entries) {
    const prev = hallStats.get(e.hall) || { sum: 0, count: 0 };
    prev.sum += e.price;
    prev.count += 1;
    hallStats.set(e.hall, prev);
  }
  const hallArr = [...hallStats.entries()].sort((a, b) => b[1].sum - a[1].sum);

  $('ledger-hall-bars').innerHTML =
    hallArr.length === 0
      ? `<div class="companion-empty-text">记录电影票价后将自动统计各影厅支出</div>`
      : hallArr
          .map(([hall, info]) => {
            const pct = total > 0 ? Math.max(1, Math.round((info.sum / total) * 100)) : 0;
            return `
          <div class="hall-bar-row">
            <div class="hall-bar-top"><span>${esc(hall)} · ${info.count}张 (${pct}%)</span><strong>${fmtPrice(info.sum)}</strong></div>
            <div class="hall-bar-track"><div class="hall-bar-fill" style="width:${Math.max(6, pct)}%"></div></div>
          </div>
        `;
          })
          .join('');

  $('ledger-items-list').innerHTML =
    entries.length === 0
      ? `<div class="companion-empty-text">暂无购票消费记录</div>`
      : entries
          .map(
            (e) => `
          <div class="ledger-item">
            <div>
              <div class="ledger-item-title">${esc(e.title)}</div>
              <div class="ledger-item-meta">${esc(e.cinema)} · ${esc(e.hall)}</div>
            </div>
            <span class="ledger-item-price">${fmtPrice(e.price)}</span>
          </div>
        `
          )
          .join('');
}

// ==================== FILTER PICKER BOTTOM SHEET ====================
function openFilterPicker(key) {
  const items = state.dataset.items;
  let title = '筛选';
  let options = [];

  if (key === 'rating') {
    title = '按个人评分筛选';
    options = [
      { value: 'all', label: '全部评分' },
      { value: '5', label: '5.0 满分' },
      { value: '4.5', label: '4.5★ 及以上' },
      { value: '4', label: '4.0★ 及以上' },
      { value: '3', label: '3.0★ 及以上' },
      { value: 'unrated', label: '尚未评分' },
    ];
  } else if (key === 'year') {
    title = '按作品上映 / 首播年份';
    const years = [...new Set(items.map((x) => x.year).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    options = [{ value: 'all', label: '全部年份' }, ...years.map((y) => ({ value: y, label: `${y} 年` }))];
  } else if (key === 'category') {
    title = '按作品类型筛选';
    options = [
      { value: 'all', label: '全部类型' },
      { value: 'movie', label: '电影（含票根）' },
      { value: 'tv', label: '电视剧' },
      { value: 'anime', label: '动漫' },
      { value: 'cartoon', label: '动画片' },
    ];
  } else if (key === 'channel') {
    title = '按观影渠道 / 影厅筛选';
    options = [
      { value: 'all', label: '全部渠道' },
      { value: 'cinema', label: '线下影院' },
      { value: 'online', label: '线上观影' },
      { value: 'IMAX', label: 'IMAX' },
      { value: '巨幕厅', label: '巨幕厅' },
      { value: '3D', label: '3D' },
      { value: '4D', label: '4D' },
      { value: '杜比厅', label: '杜比厅' },
    ];
  } else if (key === 'genre') {
    title = '按流派标签筛选';
    const tags = [...new Set(items.flatMap((x) => x.tags || []).filter(Boolean))];
    options = [{ value: 'all', label: '全部流派' }, ...tags.map((t) => ({ value: t, label: t }))];
  }

  $('filter-sheet-title').textContent = title;
  const box = $('filter-sheet-options');
  box.innerHTML = options
    .map(
      (opt) =>
        `<button type="button" class="picker-chip ${state.filters[key] === opt.value ? 'active' : ''}" data-pick-fk="${esc(key)}" data-pick-fv="${esc(opt.value)}">${esc(opt.label)}</button>`
    )
    .join('');

  $('filter-sheet-modal').classList.remove('hidden');
}

// ==================== DETAIL MODAL ====================
function openDetailModal(id) {
  const item = state.dataset.items.find((x) => x.id === id);
  if (!item) return;
  state.selectedWorkId = id;
  renderDetailModal(item);
  $('detail-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function renderDetailModal(item) {
  const isMovie = item.category === 'movie';
  $('detail-hero-bg').style.backgroundImage = isSafeImg(item.poster)
    ? `url("${item.poster.replace(/"/g, '%22')}")`
    : `linear-gradient(135deg,${item.posterColor},${item.posterAccent})`;

  const posterBox = $('detail-poster-box');
  posterBox.innerHTML = posterImgHtml(item);
  attachImgFallbacks(posterBox);

  $('detail-badges').innerHTML = `
    <span class="wall-pill">${CAT_LABELS[item.category]}</span>
    <span class="wall-pill ${item.status === 'watching' ? 'watching' : ''}">${STATUS_LABELS[item.status]}</span>
  `;
  $('detail-title').textContent = item.title;
  $('detail-orig').textContent = item.originalTitle || '';
  $('detail-orig').classList.toggle('hidden', !item.originalTitle);

  const metaParts = [
    item.year,
    item.region,
    isMovie && item.runtime ? `${item.runtime} 分钟` : !isMovie && item.totalEp ? `共 ${item.totalEp} 集` : '',
    item.rewatchCount > 1 ? `已看 ${item.rewatchCount} 遍` : '',
  ].filter(Boolean);
  $('detail-meta').textContent = metaParts.join(' · ');

  // Movie Ticket Preview vs Series Episode Stepper
  $('detail-movie-ticket-block').classList.toggle('hidden', !isMovie);
  if (isMovie) {
    const preview = $('detail-ticket-preview');
    preview.innerHTML = renderMovieTicketCardHtml(item, { showQuickStyle: false });
    attachImgFallbacks(preview);
    const activeStyle = item.ticketStyle || 'blend';
    $('detail-ticket-style-seg')
      ?.querySelectorAll('[data-pick-tstyle]')
      .forEach((b) => b.classList.toggle('active', b.dataset.pickTstyle === activeStyle));
  }

  $('seg-watching-btn').classList.toggle('hidden', isMovie);
  $('detail-status-seg')
    .querySelectorAll('[data-set-status]')
    .forEach((b) => b.classList.toggle('active', b.dataset.setStatus === item.status));

  $('detail-ep-row').classList.toggle('hidden', isMovie);
  $('detail-ep-text').textContent =
    item.totalEp > 0 ? `${item.currentEp} / ${item.totalEp} 集` : `第 ${item.currentEp} 集`;

  const compText = formatCompanionText(item.companions);
  const movieMetaParts = [
    item.channel === 'cinema' ? '线下影院' : '线上观影',
    item.hall,
    item.cinema,
    item.price > 0 ? fmtPrice(item.price) : '',
    compText,
  ].filter(Boolean);
  $('detail-movie-meta-row').classList.toggle('hidden', !isMovie || movieMetaParts.length === 0);
  $('detail-movie-meta-val').innerHTML = movieMetaParts
    .map((p) => `<span class="nowrap-chip">${esc(p)}</span>`)
    .join(' · ');

  // 5-Star Rating
  $('detail-rating-val').textContent = item.rating > 0 ? `★ ${fmtStar(item.rating)} / 5.0` : '未评分';
  $('detail-stars').innerHTML = renderStarsHtml(item.rating, true);
  $('detail-rating-slider').value = String(item.rating || 0);

  // Genres
  const gWrap = $('detail-genres');
  if (item.tags && item.tags.length > 0) {
    gWrap.innerHTML = item.tags.map((t) => `<span class="tag-item"># ${esc(t)}</span>`).join('');
    gWrap.classList.remove('hidden');
  } else {
    gWrap.classList.add('hidden');
  }

  if (item.notes) {
    $('detail-notes').textContent = item.notes;
    $('detail-notes-wrap').classList.remove('hidden');
  } else {
    $('detail-notes-wrap').classList.add('hidden');
  }
}

function closeDetailModal() {
  $('detail-modal').classList.add('hidden');
  state.selectedWorkId = null;
  if ($('editor-modal').classList.contains('hidden')) document.body.style.overflow = '';
}

// ==================== ADD / EDIT WORK MODAL ====================
function syncEditorCategoryUI(cat) {
  $('f-category').value = cat;
  $('editor-cat-pills')
    .querySelectorAll('[data-pick-cat]')
    .forEach((b) => b.classList.toggle('active', b.dataset.pickCat === cat));

  const isMovie = cat === 'movie';
  $('movie-extra-fields').classList.toggle('hidden', !isMovie);
  $('series-extra-fields').classList.toggle('hidden', isMovie);

  const watchingOpt = $('f-status').querySelector('option[value="watching"]');
  if (watchingOpt) watchingOpt.disabled = isMovie;
  if (isMovie && $('f-status').value === 'watching') {
    $('f-status').value = 'watched';
  }
}

let posterVerifySeq = 0;

function setPosterStatus(text = '', kind = '') {
  const el = $('poster-load-status');
  if (!text) {
    el.textContent = '';
    el.className = 'poster-status-hint hidden';
    return;
  }
  el.textContent = text;
  el.className = `poster-status-hint ${kind}`;
}

function updateEditorPosterPreview(url) {
  const box = $('editor-poster-preview');
  if (isSafeImg(url)) {
    box.innerHTML = `<img src="${esc(url)}" alt="预览" referrerpolicy="no-referrer">`;
    box.querySelector('img')?.addEventListener(
      'error',
      () => {
        box.innerHTML = `<span>图片无法加载</span>`;
        setPosterStatus('⚠️ 图片无法直接加载，正在尝试修复或请换图', 'warn');
      },
      { once: true }
    );
  } else {
    box.innerHTML = `<span>海报预览</span>`;
    setPosterStatus('');
  }
}

function renderPosterGallery(urls = [], selectedUrl = '') {
  const wrap = $('poster-gallery-wrap');
  const strip = $('poster-gallery-strip');
  const titleEl = $('poster-gallery-title');
  const clean = [...new Set((urls || []).filter((u) => isSafeImg(u) && !u.startsWith('data:')))];
  state.posterCandidates = clean;
  if (clean.length === 0) {
    wrap.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }
  titleEl.textContent = `发现 ${clean.length} 张候选海报，点击切换高清版本`;
  strip.innerHTML = clean
    .map(
      (u, idx) => `
      <button type="button" class="poster-gallery-item ${u === selectedUrl ? 'active' : ''}" data-pick-poster-i="${idx}" title="${esc(getPosterSourceLabel(u))}">
        <img src="${esc(u)}" alt="" referrerpolicy="no-referrer">
        <span class="poster-gallery-badge">${esc(getPosterSourceLabel(u))}</span>
      </button>
    `
    )
    .join('');
  wrap.classList.remove('hidden');
}

async function resolveAndCacheEditorPoster(candidates) {
  const seq = ++posterVerifySeq;
  const list = (Array.isArray(candidates) ? candidates : [candidates]).filter(Boolean);
  if (list.length === 0) {
    updateEditorPosterPreview('');
    return;
  }
  $('f-poster').value = list[0];
  updateEditorPosterPreview(list[0]);
  setPosterStatus('⏳ 正在拉取并缓存高清海报…');
  const res = await resolveReliablePoster(list);
  if (seq !== posterVerifySeq) return; // superseded by newer selection

  if (res.ok && res.poster) {
    $('f-poster').value = res.poster;
    if (res.colors) {
      $('f-color').value = res.colors[0];
      $('f-accent').value = res.colors[1];
    }
    updateEditorPosterPreview(res.poster);
    const dimTag = res.width && res.height ? `${res.width}×${res.height} ` : '';
    const isLowRes = res.width > 0 && res.width < 340;
    if (isLowRes) {
      setPosterStatus(
        `⚠️ 当前海报偏小（${dimTag.trim()}），建议点「换高清海报」或「相册选图」`,
        'warn'
      );
    } else {
      setPosterStatus(
        res.cached ? `✓ ${dimTag}高清海报已缓存至本机` : `✓ ${dimTag}海报验证可正常加载`,
        'ok'
      );
    }
  } else {
    $('f-poster').value = list[0];
    updateEditorPosterPreview(list[0]);
    setPosterStatus('⚠️ 该海报源当前无法访问，建议点「换高清海报」或「相册选图」', 'warn');
  }
}

async function handleFindHdPosters() {
  const kw = ($('f-title').value || $('online-search-input').value || '').trim();
  if (!kw) {
    showToast('请先输入片名或剧名');
    return;
  }
  const btn = $('btn-pick-hd-poster');
  const prevText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ 搜图中…';
  setPosterStatus('⏳ 正在跨库检索高清竖版海报…');
  try {
    const urls = await searchHdPostersForWork(kw, {
      categoryHint: $('f-category').value,
      tmdbKey: state.prefs.tmdbKey,
      year: $('f-year').value.trim(),
    });
    if (urls.length === 0) {
      setPosterStatus('未找到更多在线海报，可缩短片名或点「相册选图」', 'warn');
      showToast('暂未搜到更多候选海报');
      return;
    }
    renderPosterGallery(urls, state.activePosterCandidateUrl);
    setPosterStatus(`✓ 找到 ${urls.length} 张候选海报，点下方缩略图即可高清替换`, 'ok');
  } catch {
    setPosterStatus('搜图超时，请稍后重试或点「相册选图」', 'warn');
  } finally {
    btn.disabled = false;
    btn.textContent = prevText;
  }
}

function updateEditorRatingUI(val) {
  const n = Number(val) || 0;
  $('f-rating').value = String(n);
  $('editor-rating-text').textContent = n > 0 ? `★ ${fmtStar(n)}` : '未评分';
  $('editor-stars-preview').innerHTML = renderStarsHtml(n, false);
  document.querySelectorAll('[data-qrate]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.qrate) === n);
  });
}

function openEditorModal(item = null, presetCategory = null) {
  const isEdit = Boolean(item);
  $('editor-title').textContent = isEdit ? '编辑作品' : '添加收藏';
  $('btn-editor-delete').classList.toggle('hidden', !isEdit);

  $('online-search-input').value = item ? item.title : '';
  $('online-search-results').innerHTML = '';
  $('online-search-results').classList.add('hidden');
  $('online-search-status').classList.add('hidden');
  state.onlineResults = [];
  state.posterCandidates = [];
  state.activePosterCandidateUrl = '';
  $('poster-gallery-wrap').classList.add('hidden');
  $('poster-gallery-strip').innerHTML = '';

  const cat = item
    ? item.category
    : presetCategory || (state.activeTab === 'tickets' ? 'movie' : state.libSub === 'watching' ? 'tv' : 'movie');

  $('f-id').value = item ? item.id : '';
  $('f-source-id').value = item ? item.sourceId || '' : '';
  $('f-color').value = item ? item.posterColor || '' : '';
  $('f-accent').value = item ? item.posterAccent || '' : '';
  $('f-poster').value = item ? item.poster || '' : '';
  $('f-title').value = item ? item.title : '';
  $('f-orig-title').value = item ? item.originalTitle || '' : '';
  $('f-status').value = item
    ? item.status
    : cat === 'movie'
      ? 'watched'
      : state.libSub === 'watching'
        ? 'watching'
        : 'watched';
  $('f-year').value = item ? item.year || '' : '';
  $('f-channel').value = item ? item.channel || 'cinema' : cat === 'movie' ? 'cinema' : 'online';
  $('f-hall').value = item ? item.hall || '普通厅' : '普通厅';
  $('f-cinema').value = item ? item.cinema || '' : '';
  $('f-price').value = item && item.price > 0 ? String(item.price) : '';
  $('f-ticket-style').value = item ? item.ticketStyle || 'blend' : 'blend';
  $('f-runtime-movie').value = String(item ? item.runtime || 115 : 115);
  $('f-cur-ep').value = String(item ? item.currentEp || 0 : 0);
  $('f-tot-ep').value = String(item ? item.totalEp || 0 : 0);
  $('f-runtime-series').value = String(item ? item.runtime || (cat === 'tv' ? 45 : 24) : cat === 'tv' ? 45 : 24);
  $('f-companions').value = item && item.companions ? item.companions.join(' ') : '';
  $('f-rewatch').value = String(item ? item.rewatchCount || 1 : 1);
  $('f-region').value = item ? item.region || '' : '';
  $('f-tags').value = item && item.tags ? item.tags.join(' ') : '';
  $('f-notes').value = item ? item.notes || '' : '';

  syncEditorCategoryUI(cat);
  posterVerifySeq++;
  updateEditorPosterPreview(item ? item.poster : '');
  setPosterStatus(
    item?.poster?.startsWith('data:image/') ? '✓ 海报已缓存在本机' : '',
    item?.poster?.startsWith('data:image/') ? 'ok' : ''
  );
  updateEditorRatingUI(item ? item.rating : 0);

  $('editor-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeEditorModal() {
  $('editor-modal').classList.add('hidden');
  if ($('detail-modal').classList.contains('hidden')) document.body.style.overflow = '';
}

async function handleSaveWork(e) {
  e.preventDefault();
  const title = $('f-title').value.trim();
  if (!title) {
    showToast('请填写片名 / 剧名');
    $('f-title').focus();
    return;
  }

  const existingId = $('f-id').value.trim();
  const existing = existingId ? state.dataset.items.find((x) => x.id === existingId) : null;
  const cat = $('f-category').value;
  const isMovie = cat === 'movie';
  const status = $('f-status').value;

  let curEp = isMovie ? 1 : parseInt($('f-cur-ep').value, 10) || 0;
  const totEp = isMovie ? 1 : parseInt($('f-tot-ep').value, 10) || 0;
  if (!isMovie && status === 'watched' && totEp > 0 && curEp === 0) curEp = totEp;

  const channel = isMovie ? $('f-channel').value : 'online';
  const hall = isMovie ? (channel === 'online' ? '线上' : $('f-hall').value) : '线上';

  const item = normalizeItem({
    id: existing ? existing.id : undefined,
    title,
    originalTitle: $('f-orig-title').value,
    category: cat,
    status,
    rating: Number($('f-rating').value) || 0,
    poster: $('f-poster').value.trim(),
    posterColor: $('f-color').value || existing?.posterColor,
    posterAccent: $('f-accent').value || existing?.posterAccent,
    notes: $('f-notes').value,
    year: $('f-year').value,
    region: $('f-region').value,
    currentEp: curEp,
    totalEp: totEp,
    runtime: isMovie
      ? parseInt($('f-runtime-movie').value, 10) || 115
      : parseInt($('f-runtime-series').value, 10) || 45,
    tags: $('f-tags').value,
    channel,
    hall,
    cinema: isMovie ? $('f-cinema').value : '',
    price: isMovie ? Number($('f-price').value) || 0 : 0,
    companions: $('f-companions').value,
    rewatchCount: parseInt($('f-rewatch').value, 10) || 1,
    ticketStyle: isMovie ? $('f-ticket-style').value : 'blend',
    ticketCode: existing?.ticketCode,
    sourceId: $('f-source-id').value,
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  // Also remember any newly typed companion names
  for (const c of item.companions) {
    if (!state.dataset.companionsList.includes(c)) {
      state.dataset.companionsList.push(c);
    }
  }

  if (existing) {
    const idx = state.dataset.items.findIndex((x) => x.id === existing.id);
    state.dataset.items[idx] = item;
  } else {
    state.dataset.items.unshift(item);
    delete state.dataset.deletedIds[item.id];
  }

  closeEditorModal();
  await persistAndSync(existing ? `Edit: ${item.title}` : `Add: ${item.title}`);
  showToast(existing ? `已更新《${item.title}》` : isMovie ? `已收录电影《${item.title}》并生成票根` : `已添加《${item.title}》`);
}

async function deleteWorkById(id) {
  const item = state.dataset.items.find((x) => x.id === id);
  if (!item) return;
  const ok = await showConfirm({
    title: '删除这条记录？',
    message: `确定删除《${item.title}》吗？同步到私有仓库时也会一并删除。`,
    okText: '确认删除',
  });
  if (!ok) return;

  state.dataset.items = state.dataset.items.filter((x) => x.id !== id);
  state.dataset.deletedIds[id] = new Date().toISOString();
  closeDetailModal();
  closeEditorModal();
  await persistAndSync(`Delete: ${item.title}`);
  showToast(`已删除《${item.title}》`);
}

async function incrementEpisode(id, delta = 1) {
  const item = state.dataset.items.find((x) => x.id === id);
  if (!item || item.category === 'movie') return;
  let next = Math.max(0, (item.currentEp || 0) + delta);
  if (item.totalEp > 0 && next > item.totalEp) next = item.totalEp;
  item.currentEp = next;
  item.updatedAt = new Date().toISOString();
  await persistAndSync(`Progress: ${item.title} EP ${next}`);
  if (delta > 0 && item.totalEp > 0 && next >= item.totalEp && item.status === 'watching') {
    showToast(`《${item.title}》已看到最后一集！`, '移入看过', async () => {
      item.status = 'watched';
      item.updatedAt = new Date().toISOString();
      await persistAndSync(`Finished: ${item.title}`);
    }, 4500);
  }
}

// ==================== ONLINE SEARCH ====================
async function handleOnlineSearch() {
  const kw = $('online-search-input').value.trim();
  if (!kw) {
    showToast('请输入要搜索的片名或剧名');
    return;
  }
  const statusEl = $('online-search-status');
  const listEl = $('online-search-results');
  const btn = $('btn-online-search');

  statusEl.textContent = '正在检索中文影视与海报…';
  statusEl.classList.remove('hidden');
  listEl.classList.add('hidden');
  btn.disabled = true;

  try {
    const res = await searchShowsOnline(kw, {
      categoryHint: $('f-category').value,
      tmdbKey: state.prefs.tmdbKey,
    });
    state.onlineResults = res;
    if (res.length === 0) {
      const meta = res._meta || {};
      if (!navigator.onLine) {
        statusEl.textContent = '当前设备处于离线状态，联网后再搜索，或直接手动填写。';
      } else if (meta.rateLimited && meta.rateLimited.length > 0) {
        statusEl.textContent = `⚠️ 连续搜片触发接口临时限流（${meta.rateLimited.join('/')}），切换 Wi-Fi / 5G 流量换个网络，或稍等 10 分钟后再试。`;
      } else if (meta.timedOut && meta.timedOut.length >= 2) {
        statusEl.textContent = '⚠️ 当前网络访问影视库较慢或超时，可切换网络重试或直接手动填写。';
      } else {
        statusEl.textContent = '未搜到匹配项，可缩短关键词（如去掉年份/副标题）重试，或直接手动填写。';
      }
      return;
    }
    statusEl.textContent = `找到 ${res.length} 条结果，点击自动填充海报与信息：`;
    listEl.innerHTML = res
      .map(
        (r, i) => `
        <button type="button" class="online-row" data-online-i="${i}">
          ${
            isSafeImg(r.poster)
              ? `<img class="online-thumb" src="${esc(r.poster)}" alt="" referrerpolicy="no-referrer" data-poster-src="${esc(r.poster)}" data-fb-title="${esc(r.title)}" data-fb-c1="#2b3a55" data-fb-c2="#748cab">`
              : `<div class="online-thumb"></div>`
          }
          <div class="online-meta">
            <div class="online-title">${esc(r.title)}</div>
            ${r.originalTitle ? `<div class="online-sub">${esc(r.originalTitle)}</div>` : ''}
            <div class="online-sub">${CAT_LABELS[r.category]} ${r.year ? `· ${esc(r.year)}` : ''} · ${esc(r.sourceLabel || '在线库')}</div>
          </div>
        </button>
      `
      )
      .join('');
    attachImgFallbacks(listEl);
    listEl.classList.remove('hidden');
  } catch (err) {
    statusEl.textContent = `联网检索失败（${err.message || '网络不可用'}），仍可手动填写。`;
  } finally {
    btn.disabled = false;
  }
}

async function applyOnlineCandidate(idx) {
  const c = state.onlineResults[idx];
  if (!c) return;
  $('online-search-status').textContent = `正在获取《${c.title}》的高清海报与信息…`;
  const full = await enrichSearchResult(c, state.prefs.tmdbKey);
  $('f-source-id').value = full.sourceId || '';
  $('f-title').value = full.title || '';
  $('f-orig-title').value = full.originalTitle || '';
  $('f-year').value = full.year || '';
  $('f-region').value = full.region || '';
  if (full.tags?.length) $('f-tags').value = full.tags.join(' ');

  const targetCat = $('f-category').value === 'movie' ? 'movie' : full.category;
  syncEditorCategoryUI(targetCat);
  if (targetCat === 'movie') {
    if (full.runtime) $('f-runtime-movie').value = String(full.runtime);
  } else {
    if (full.totalEp) $('f-tot-ep').value = String(full.totalEp);
    if (full.runtime) $('f-runtime-series').value = String(full.runtime);
  }

  $('online-search-results').classList.add('hidden');
  const candidates = full.posterCandidates?.length ? full.posterCandidates : full.poster ? [full.poster] : [];
  state.activePosterCandidateUrl = candidates[0] || '';
  if (candidates.length >= 2) renderPosterGallery(candidates, state.activePosterCandidateUrl);
  else $('poster-gallery-wrap').classList.add('hidden');
  await resolveAndCacheEditorPoster(candidates);
  $('online-search-status').textContent =
    candidates.length >= 2
      ? `已自动填入《${full.title}》，下方共 ${candidates.length} 张高清海报可切换。`
      : `已自动填入《${full.title}》，可直接打分保存。`;
  showToast(`已填充《${full.title}》`);
}

// ==================== PLAYLISTS MODAL ====================
function openPlaylistModal(editId = null) {
  state.editingPlaylistId = editId;
  const existing = editId ? state.dataset.collections.find((c) => c.id === editId) : null;
  $('playlist-modal-title').textContent = existing ? `收录作品到「${existing.name}」` : '新建片单';
  $('playlist-name-field').classList.toggle('hidden', Boolean(existing));
  $('pl-name-input').value = existing ? existing.name : '';

  const checkedSet = new Set(existing ? existing.itemIds : []);
  const box = $('pl-works-checklist');
  if (state.dataset.items.length === 0) {
    box.innerHTML = `<div class="companion-empty-text">暂无可收录作品，先建片单后随时再添加。</div>`;
  } else {
    box.innerHTML = state.dataset.items
      .map(
        (x) => `
        <label class="check-work-row">
          <input type="checkbox" value="${esc(x.id)}" ${checkedSet.has(x.id) ? 'checked' : ''}>
          <span>${esc(x.title)}（${CAT_LABELS[x.category]}）</span>
        </label>
      `
      )
      .join('');
  }
  $('playlist-modal').classList.remove('hidden');
}

async function savePlaylistModal() {
  const checkedIds = [...$('pl-works-checklist').querySelectorAll('input:checked')].map((i) => i.value);
  if (state.editingPlaylistId) {
    const col = state.dataset.collections.find((c) => c.id === state.editingPlaylistId);
    if (col) {
      col.itemIds = checkedIds;
      col.updatedAt = new Date().toISOString();
    }
  } else {
    const name = $('pl-name-input').value.trim();
    if (!name) {
      showToast('请输入片单名称');
      return;
    }
    const col = normalizeCollection({ name, itemIds: checkedIds });
    state.dataset.collections.unshift(col);
    delete state.dataset.deletedIds[col.id];
  }
  $('playlist-modal').classList.add('hidden');
  await persistAndSync('Update playlist');
  showToast('片单已保存');
}

// ==================== COMPANIONS MODAL ====================
function renderCompanionsManageModal() {
  const allNames = new Set(state.dataset.companionsList || []);
  for (const x of state.dataset.items) {
    for (const c of x.companions || []) allNames.add(c);
  }
  const el = $('companions-manage-list');
  if (allNames.size === 0) {
    el.innerHTML = `<span class="companion-empty-text">还没有同行人标签，可在上方添加。</span>`;
    return;
  }
  el.innerHTML = [...allNames]
    .map(
      (name) =>
        `<span class="tag-item">${esc(name)} <button type="button" data-rm-comp="${esc(name)}" aria-label="移除">×</button></span>`
    )
    .join('');
}

// ==================== SETTINGS & BACKUP ====================
function updateTmdbBadge() {
  const hasKey = Boolean(state.prefs.tmdbKey);
  const badge = $('tmdb-status-badge');
  if (badge) {
    badge.textContent = hasKey ? '已启用' : '未配置';
    badge.className = hasKey ? 'glass-tag connected' : 'glass-tag';
  }
  const statusEl = $('tmdb-status-text');
  if (statusEl && !statusEl.dataset.tested) {
    statusEl.textContent = hasKey
      ? '已保存 TMDB Key，搜片时将优先提供官方高清中文片库与多海报'
      : '未配置时默认使用国内多源并行检索';
  }
}

function hydrateSettings() {
  $('gh-owner').value = state.ghConfig.owner;
  $('gh-repo').value = state.ghConfig.repo;
  $('gh-branch').value = state.ghConfig.branch;
  $('gh-token').value = state.ghConfig.token;
  $('gh-autosync').checked = state.ghConfig.autoSync;
  $('tmdb-key-input').value = state.prefs.tmdbKey;
  updateTmdbBadge();
  updateSyncUI();
}

async function exportJsonBackup() {
  showToast('正在打包本地备份文件…');
  const filename = `drama-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const textData = JSON.stringify(state.dataset, null, 2);
  const res = await exportNativeOrWebFile({
    filename,
    textData,
    mimeType: 'application/json;charset=utf-8',
    title: `剧影匣备份（${state.dataset.items.length} 部）`,
  });
  if (res.ok) {
    if (res.mode === 'native-share') showToast(`已生成备份（${state.dataset.items.length} 部），请选择保存或发送`);
    else if (res.mode === 'web-download') showToast(`已导出 ${state.dataset.items.length} 部作品到下载目录`);
  } else {
    showToast(`导出失败：${res.error || '请重试'}`);
  }
}

// ==================== EVENT BINDINGS ====================
function bindEvents() {
  // Bottom floating dock
  document.querySelectorAll('.dock-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('btn-dock-add').addEventListener('click', () => openEditorModal(null));
  $('btn-empty-add').addEventListener('click', () => openEditorModal(null));
  $('btn-empty-add-movie').addEventListener('click', () => openEditorModal(null, 'movie'));

  // Sync pill
  $('btn-sync-indicator').addEventListener('click', () => {
    if (isGitHubConfigured(state.ghConfig)) triggerSync('Manual sync');
    else {
      switchTab('settings');
      showToast('在此配置 GitHub 私有仓库同步');
    }
  });

  // Topbar contextual buttons
  $('btn-header-extra').addEventListener('click', () => {
    if (state.activeTab === 'tickets') openPhysicalModal();
    else if (state.activeTab === 'stats') {
      renderCompanionsManageModal();
      $('companions-modal').classList.remove('hidden');
    } else if (state.activeTab === 'settings') {
      if (isGitHubConfigured(state.ghConfig)) triggerSync('Manual sync');
      else showToast('请先填写私有仓库同步信息');
    } else {
      openPlaylistModal(null);
    }
  });

  $('btn-header-search').addEventListener('click', () => {
    state.searchOpen = !state.searchOpen;
    $('global-search-bar').classList.toggle('hidden', !state.searchOpen);
    if (state.searchOpen) $('global-search-input').focus();
    else {
      state.searchQuery = '';
      $('global-search-input').value = '';
      $('btn-clear-global-search').classList.add('hidden');
      renderCurrentTab();
    }
  });

  $('global-search-input').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    $('btn-clear-global-search').classList.toggle('hidden', !state.searchQuery);
    renderCurrentTab();
  });
  $('btn-clear-global-search').addEventListener('click', () => {
    state.searchQuery = '';
    $('global-search-input').value = '';
    $('btn-clear-global-search').classList.add('hidden');
    renderCurrentTab();
  });

  // Sub-tabs
  $('subtabs-library').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lib-sub]');
    if (!b) return;
    state.libSub = b.dataset.libSub;
    state.activePlaylist = null;
    $('subtabs-library').querySelectorAll('.subtab').forEach((x) => x.classList.toggle('active', x === b));
    renderLibrary();
  });

  $('subtabs-tickets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ticket-sub]');
    if (!b) return;
    state.ticketSub = b.dataset.ticketSub;
    $('subtabs-tickets').querySelectorAll('.subtab').forEach((x) => x.classList.toggle('active', x === b));
    renderTickets();
  });

  $('subtabs-stats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-stats-sub]');
    if (!b) return;
    state.statsSub = b.dataset.statsSub;
    $('subtabs-stats').querySelectorAll('.subtab').forEach((x) => x.classList.toggle('active', x === b));
    renderStats();
  });

  // Library Filter Triggers & Sort & Grid density
  document.querySelectorAll('.filter-trigger').forEach((btn) => {
    btn.addEventListener('click', () => openFilterPicker(btn.dataset.filterKey));
  });
  $('filter-sheet-options').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-pick-fk]');
    if (!chip) return;
    state.filters[chip.dataset.pickFk] = chip.dataset.pickFv;
    $('filter-sheet-modal').classList.add('hidden');
    renderLibrary();
  });
  $('btn-close-filter-sheet').addEventListener('click', () => $('filter-sheet-modal').classList.add('hidden'));
  $('filter-sheet-modal').addEventListener('click', (e) => {
    if (e.target === $('filter-sheet-modal')) $('filter-sheet-modal').classList.add('hidden');
  });

  $('btn-reset-filters').addEventListener('click', () => {
    state.filters = { rating: 'all', year: 'all', category: 'all', channel: 'all', genre: 'all' };
    renderLibrary();
  });

  $('btn-lib-sort').addEventListener('click', () => {
    const order = ['updatedAt', 'rating', 'year', 'title'];
    const next = order[(order.indexOf(state.prefs.sortBy) + 1) % order.length];
    state.prefs = savePrefs({ sortBy: next });
    showToast(`排序：${SORT_LABELS[next]}`);
    renderLibrary();
  });

  $('btn-lib-grid').addEventListener('click', () => {
    const cycle = [2, 3, 1];
    const next = cycle[(cycle.indexOf(state.prefs.gridCols) + 1) % cycle.length];
    state.prefs = savePrefs({ gridCols: next });
    showToast(next === 2 ? '双列大图海报墙' : next === 3 ? '三列紧凑海报墙' : '详情列表视图');
    renderLibrary();
  });

  // Library cards & Playlists clicks
  $('library-grid').addEventListener('click', (e) => {
    const epBtn = e.target.closest('[data-quick-ep]');
    if (epBtn) {
      e.stopPropagation();
      incrementEpisode(epBtn.dataset.quickEp, 1);
      return;
    }
    const card = e.target.closest('[data-work-id]');
    if (card) openDetailModal(card.dataset.workId);
  });

  $('playlists-grid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-open-playlist]');
    if (!card) return;
    const pl = getSmartPlaylists().find((p) => p.id === card.dataset.openPlaylist);
    if (!pl) return;
    state.activePlaylist = { id: pl.id, name: pl.name, isCustom: pl.isCustom };
    renderLibrary();
  });

  $('btn-playlist-back').addEventListener('click', () => {
    state.activePlaylist = null;
    renderLibrary();
  });
  $('btn-new-playlist').addEventListener('click', () => openPlaylistModal(null));
  $('btn-playlist-add-works').addEventListener('click', () => {
    if (state.activePlaylist?.isCustom) openPlaylistModal(state.activePlaylist.id);
  });
  $('btn-playlist-delete').addEventListener('click', async () => {
    if (!state.activePlaylist?.isCustom) return;
    const ok = await showConfirm({
      title: '删除这个片单？',
      message: `删除自定义片单「${state.activePlaylist.name}」（不会删除片单里的电影和剧集）。`,
    });
    if (!ok) return;
    const delId = state.activePlaylist.id;
    state.dataset.collections = state.dataset.collections.filter((c) => c.id !== delId);
    state.dataset.deletedIds[delId] = new Date().toISOString();
    state.activePlaylist = null;
    await persistAndSync('Delete playlist');
    showToast('已删除片单');
  });

  // Daily Authoritative Recommendation interactions
  $('daily-rec-container').addEventListener('click', (e) => {
    if (e.target.closest('[data-daily-more]')) {
      loadDailyRecommendations({ forceRefresh: true, bumpPage: true });
      return;
    }
    if (e.target.closest('[data-daily-toggle]')) {
      state.dailyCollapsed = !state.dailyCollapsed;
      renderDailyRecCard();
      return;
    }
    const fBtn = e.target.closest('[data-daily-filter]');
    if (fBtn) {
      state.dailyFilter = fBtn.dataset.dailyFilter;
      state.dailyIndex = 0;
      state.dailyPlotExpanded = false;
      renderDailyRecCard();
      return;
    }
    if (e.target.closest('[data-daily-plot-toggle]')) {
      state.dailyPlotExpanded = !state.dailyPlotExpanded;
      renderDailyRecCard();
      return;
    }
    if (e.target.closest('[data-daily-next]')) {
      const list = getFilteredDailyList();
      if (list.length > 0) {
        if (state.dailyIndex + 1 >= list.length) {
          loadDailyRecommendations({ forceRefresh: true, bumpPage: true });
        } else {
          state.dailyIndex += 1;
          state.dailyPlotExpanded = false;
          renderDailyRecCard();
        }
      }
      return;
    }
    if (e.target.closest('[data-daily-wish]')) {
      addCurrentDailyRecToWish();
    }
  });

  // Ticket Wallet & Physical Tickets
  $('ticket-groups-container').addEventListener('click', async (e) => {
    const styleBtn = e.target.closest('[data-cycle-ticket-style]');
    if (styleBtn) {
      e.stopPropagation();
      const item = state.dataset.items.find((x) => x.id === styleBtn.dataset.cycleTicketStyle);
      if (!item) return;
      const order = ['blend', 'frame', 'vintage'];
      const labels = { blend: '海报融合票根', frame: '胶片画框票根', vintage: '复古奶油纸质票' };
      item.ticketStyle = order[(order.indexOf(item.ticketStyle || 'blend') + 1) % order.length];
      item.updatedAt = new Date().toISOString();
      await persistAndSync(`Ticket style: ${item.title}`);
      showToast(`已切换为「${labels[item.ticketStyle]}」`);
      return;
    }
    const toggle = e.target.closest('[data-toggle-ticket-group]');
    if (toggle) {
      const key = toggle.dataset.toggleTicketGroup;
      if (state.expandedTicketGroups.has(key)) state.expandedTicketGroups.delete(key);
      else state.expandedTicketGroups.add(key);
      renderTickets();
      return;
    }
    const card = e.target.closest('[data-work-id]');
    if (card) openDetailModal(card.dataset.workId);
  });

  $('btn-add-physical-ticket').addEventListener('click', openPhysicalModal);
  $('btn-empty-add-physical').addEventListener('click', openPhysicalModal);
  $('physical-tickets-grid').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-physical]');
    if (!del) return;
    const ok = await showConfirm({ title: '删除实体票？', message: '确定删除这张纸质票根照片吗？' });
    if (!ok) return;
    const id = del.dataset.delPhysical;
    state.dataset.physicalTickets = state.dataset.physicalTickets.filter((p) => p.id !== id);
    state.dataset.deletedIds[id] = new Date().toISOString();
    await persistAndSync('Delete physical ticket');
    showToast('已删除实体票');
  });

  // Stats actions
  $('btn-stats-scope').addEventListener('click', () => {
    const scopes = ['全部', '电影', '剧集'];
    state.statsScope = scopes[(scopes.indexOf(state.statsScope) + 1) % scopes.length];
    renderStats();
  });

  $('spectrum-mode-pills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-spec-mode]');
    if (!btn) return;
    state.spectrumMode = btn.dataset.specMode;
    state.spectrumSelectedId = null;
    renderStats();
  });

  $('spectrum-wall').addEventListener('click', (e) => {
    const workBtn = e.target.closest('[data-spec-work]');
    if (workBtn) {
      openDetailModal(workBtn.dataset.specWork);
      return;
    }
    const pickBtn = e.target.closest('[data-spec-pick]');
    if (pickBtn) {
      state.spectrumSelectedId = pickBtn.dataset.specPick;
      renderStats();
    }
  });

  $('btn-export-spectrum').addEventListener('click', async () => {
    const items = getScopedStatsItems();
    if (items.length === 0) {
      showToast('先收藏几部作品再导出色彩光谱墙');
      return;
    }
    showToast('正在生成高清光谱艺术图…');
    const res = await exportSpectrumWallPng(items, state.statsScope, state.spectrumMode);
    if (res.ok && res.mode !== 'cancelled') showToast('已生成色彩光谱墙图片');
    else if (!res.ok) showToast('导出失败');
  });

  $('btn-manage-companions').addEventListener('click', () => {
    renderCompanionsManageModal();
    $('companions-modal').classList.remove('hidden');
  });

  // Detail modal controls
  $('btn-close-detail').addEventListener('click', closeDetailModal);
  $('detail-modal').addEventListener('click', (e) => {
    if (e.target === $('detail-modal')) closeDetailModal();
  });
  $('btn-detail-edit').addEventListener('click', () => {
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    if (item) {
      closeDetailModal();
      openEditorModal(item);
    }
  });
  $('btn-detail-delete').addEventListener('click', () => {
    if (state.selectedWorkId) deleteWorkById(state.selectedWorkId);
  });

  $('detail-ticket-style-seg')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pick-tstyle]');
    if (!b) return;
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    if (!item || item.category !== 'movie') return;
    const nextStyle = b.dataset.pickTstyle;
    if (item.ticketStyle === nextStyle) return;
    item.ticketStyle = nextStyle;
    item.updatedAt = new Date().toISOString();
    // Local partial update ONLY -> zero hero poster flicker!
    const preview = $('detail-ticket-preview');
    preview.innerHTML = renderMovieTicketCardHtml(item, { showQuickStyle: false });
    attachImgFallbacks(preview);
    $('detail-ticket-style-seg')
      .querySelectorAll('[data-pick-tstyle]')
      .forEach((btn) => btn.classList.toggle('active', btn.dataset.pickTstyle === nextStyle));
    await persistAndSync(`Ticket style: ${item.title}`, { skipDetailRerender: true });
    const labels = { blend: '海报融合票根', frame: '胶片画框票根', vintage: '复古奶油纸质票' };
    showToast(`已切换为「${labels[nextStyle]}」`);
  });

  $('btn-save-ticket-png').addEventListener('click', async () => {
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    if (!item) return;
    showToast('正在生成高清票根图片…');
    const res = await exportMovieTicketPng(item);
    if (res.ok && res.mode !== 'cancelled') showToast('已生成票根图片');
    else if (!res.ok) showToast('保存失败');
  });

  $('detail-status-seg').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-set-status]');
    if (!b || !state.selectedWorkId) return;
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    if (!item) return;
    item.status = b.dataset.setStatus;
    if (item.category !== 'movie' && item.status === 'watched' && item.totalEp > 0 && item.currentEp < item.totalEp) {
      item.currentEp = item.totalEp;
    }
    item.updatedAt = new Date().toISOString();
    await persistAndSync(`Status: ${item.title}`);
    showToast(`已标记为「${STATUS_LABELS[item.status]}」`);
  });

  $('btn-detail-ep-minus').addEventListener('click', () => {
    if (state.selectedWorkId) incrementEpisode(state.selectedWorkId, -1);
  });
  $('btn-detail-ep-plus').addEventListener('click', () => {
    if (state.selectedWorkId) incrementEpisode(state.selectedWorkId, 1);
  });

  const setDetailRating = async (val) => {
    if (!state.selectedWorkId) return;
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    if (!item) return;
    item.rating = Math.max(0, Math.min(5, Math.round(val * 2) / 2));
    item.updatedAt = new Date().toISOString();
    await persistAndSync(`Rate ${item.rating}: ${item.title}`);
  };
  $('detail-stars').addEventListener('click', (e) => {
    const b = e.target.closest('[data-star-i]');
    if (!b || !state.selectedWorkId) return;
    const item = state.dataset.items.find((x) => x.id === state.selectedWorkId);
    const full = Number(b.dataset.starI);
    setDetailRating(item && item.rating === full ? full - 0.5 : full);
  });
  $('detail-rating-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value) || 0;
    $('detail-rating-val').textContent = v > 0 ? `★ ${fmtStar(v)} / 5.0` : '未评分';
    $('detail-stars').innerHTML = renderStarsHtml(v, true);
  });
  $('detail-rating-slider').addEventListener('change', (e) => setDetailRating(Number(e.target.value) || 0));
  $('btn-detail-rate-minus').addEventListener('click', () => setDetailRating((Number($('detail-rating-slider').value) || 0) - 0.5));
  $('btn-detail-rate-plus').addEventListener('click', () => setDetailRating((Number($('detail-rating-slider').value) || 0) + 0.5));

  // Editor modal controls
  $('editor-cat-pills').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick-cat]');
    if (b) syncEditorCategoryUI(b.dataset.pickCat);
  });
  $('btn-close-editor').addEventListener('click', closeEditorModal);
  $('btn-editor-cancel').addEventListener('click', closeEditorModal);
  $('editor-modal').addEventListener('click', (e) => {
    if (e.target === $('editor-modal')) closeEditorModal();
  });
  $('btn-editor-delete').addEventListener('click', () => {
    const id = $('f-id').value.trim();
    if (id) deleteWorkById(id);
  });
  $('work-form').addEventListener('submit', handleSaveWork);

  let posterInputTimer = null;
  $('f-poster').addEventListener('input', (e) => {
    const val = e.target.value.trim();
    updateEditorPosterPreview(val);
    clearTimeout(posterInputTimer);
    if (isSafeImg(val) && !val.startsWith('data:')) {
      posterInputTimer = setTimeout(() => resolveAndCacheEditorPoster([val]), 700);
    }
  });
  $('btn-pick-hd-poster').addEventListener('click', handleFindHdPosters);
  $('btn-close-poster-gallery').addEventListener('click', () => $('poster-gallery-wrap').classList.add('hidden'));
  $('poster-gallery-strip').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pick-poster-i]');
    if (!btn) return;
    const url = state.posterCandidates[Number(btn.dataset.pickPosterI)];
    if (!url) return;
    state.activePosterCandidateUrl = url;
    $('poster-gallery-strip')
      .querySelectorAll('.poster-gallery-item')
      .forEach((el) => el.classList.toggle('active', el === btn));
    await resolveAndCacheEditorPoster([url]);
  });
  $('btn-clear-poster').addEventListener('click', () => {
    posterVerifySeq++;
    $('f-poster').value = '';
    updateEditorPosterPreview('');
    setPosterStatus('');
  });
  $('btn-upload-poster').addEventListener('click', () => $('poster-file-input').click());
  $('poster-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { dataUrl, colors, width, height } = await compressImageFile(file, 720, 1080, 0.88);
      posterVerifySeq++;
      $('f-poster').value = dataUrl;
      if (colors) {
        $('f-color').value = colors[0];
        $('f-accent').value = colors[1];
      }
      updateEditorPosterPreview(dataUrl);
      setPosterStatus(`✓ ${width}×${height} 本地高清海报已载入（离线稳定显示）`, 'ok');
      showToast('已载入高清海报并提取光谱配色');
    } catch (err) {
      showToast(err.message || '图片处理失败');
    }
  });

  $('f-rating').addEventListener('input', (e) => updateEditorRatingUI(e.target.value));
  document.querySelectorAll('[data-qrate]').forEach((b) => {
    b.addEventListener('click', () => updateEditorRatingUI(b.dataset.qrate));
  });

  $('f-channel').addEventListener('change', (e) => {
    if (e.target.value === 'online') $('f-hall').value = '线上';
    else if ($('f-hall').value === '线上') $('f-hall').value = '普通厅';
  });

  $('btn-online-search').addEventListener('click', handleOnlineSearch);
  $('online-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      handleOnlineSearch();
    }
  });
  $('online-search-results').addEventListener('click', (e) => {
    const r = e.target.closest('[data-online-i]');
    if (r) applyOnlineCandidate(Number(r.dataset.onlineI));
  });

  // Physical Ticket Modal
  $('btn-close-physical').addEventListener('click', () => $('physical-modal').classList.add('hidden'));
  $('btn-cancel-physical').addEventListener('click', () => $('physical-modal').classList.add('hidden'));
  $('physical-upload-preview').addEventListener('click', () => $('physical-file-input').click());
  $('physical-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { dataUrl } = await compressImageFile(file, 720, 960, 0.8);
      $('pt-image').value = dataUrl;
      $('physical-upload-preview').innerHTML = `<img src="${esc(dataUrl)}" alt="实体票预览">`;
    } catch (err) {
      showToast(err.message || '图片处理失败');
    }
  });
  $('physical-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('pt-title').value.trim();
    if (!title) return;
    const pt = normalizePhysicalTicket({
      title,
      cinema: $('pt-cinema').value,
      hall: $('pt-hall').value,
      rating: Number($('pt-rating').value) || 0,
      price: Number($('pt-price').value) || 0,
      image: $('pt-image').value,
      note: $('pt-note').value,
    });
    state.dataset.physicalTickets.unshift(pt);
    $('physical-modal').classList.add('hidden');
    await persistAndSync(`Add physical ticket: ${pt.title}`);
    showToast(`已收藏实体票《${pt.title}》`);
  });

  // Playlist Modal
  $('btn-close-playlist-modal').addEventListener('click', () => $('playlist-modal').classList.add('hidden'));
  $('btn-cancel-playlist-modal').addEventListener('click', () => $('playlist-modal').classList.add('hidden'));
  $('btn-save-playlist-modal').addEventListener('click', savePlaylistModal);

  // Companions Modal
  $('btn-close-companions').addEventListener('click', () => $('companions-modal').classList.add('hidden'));
  $('btn-add-companion').addEventListener('click', async () => {
    const name = $('companion-add-input').value.trim();
    if (!name) return;
    if (!state.dataset.companionsList.includes(name)) {
      state.dataset.companionsList.push(name);
      await persistAndSync('Add companion');
    }
    $('companion-add-input').value = '';
    renderCompanionsManageModal();
  });
  $('companions-manage-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-rm-comp]');
    if (!btn) return;
    const target = btn.dataset.rmComp;
    state.dataset.companionsList = state.dataset.companionsList.filter((c) => c !== target);
    await persistAndSync('Remove companion');
    renderCompanionsManageModal();
  });

  // Settings & Samples
  $('gh-sync-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    state.ghConfig = saveGitHubConfig({
      owner: $('gh-owner').value,
      repo: $('gh-repo').value || 'drama-vault-data',
      branch: $('gh-branch').value || 'main',
      token: $('gh-token').value,
      autoSync: $('gh-autosync').checked,
      lastSyncAt: state.ghConfig.lastSyncAt,
    });
    if (!isGitHubConfigured(state.ghConfig)) {
      showToast('请填全用户名、私有仓库名与 Token');
      updateSyncUI();
      return;
    }
    const btn = $('btn-gh-save-sync');
    btn.disabled = true;
    btn.textContent = '验证并同步中…';
    try {
      const info = await verifyRepository(state.ghConfig);
      $('gh-privacy-warning').classList.toggle('hidden', info.isPrivate);
      await triggerSync('Connect & sync', { silent: false });
    } catch (err) {
      state.syncState = 'error';
      updateSyncUI();
      showToast(err.message || '连接失败', '', null, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = '保存并立即同步';
    }
  });

  $('btn-toggle-token').addEventListener('click', () => {
    const inp = $('gh-token');
    const isPwd = inp.type === 'password';
    inp.type = isPwd ? 'text' : 'password';
    $('btn-toggle-token').textContent = isPwd ? '隐藏' : '显示';
  });

  $('btn-gh-clear').addEventListener('click', () => {
    state.ghConfig = saveGitHubConfig({ ...state.ghConfig, token: '', lastSyncAt: '' });
    $('gh-token').value = '';
    $('gh-privacy-warning').classList.add('hidden');
    state.syncState = 'idle';
    updateSyncUI();
    showToast('已清除本机 Token');
  });

  $('btn-toggle-tmdb').addEventListener('click', () => {
    const inp = $('tmdb-key-input');
    const isPwd = inp.type === 'password';
    inp.type = isPwd ? 'text' : 'password';
    $('btn-toggle-tmdb').textContent = isPwd ? '隐藏' : '显示';
  });

  $('btn-clear-tmdb').addEventListener('click', () => {
    $('tmdb-key-input').value = '';
    state.prefs = savePrefs({ tmdbKey: '' });
    delete $('tmdb-status-text').dataset.tested;
    updateTmdbBadge();
    showToast('已清空 TMDB Key');
  });

  $('btn-save-tmdb').addEventListener('click', async () => {
    const key = $('tmdb-key-input').value.trim();
    state.prefs = savePrefs({ tmdbKey: key });
    updateTmdbBadge();
    if (!key) {
      delete $('tmdb-status-text').dataset.tested;
      updateTmdbBadge();
      showToast('已清空 TMDB Key');
      return;
    }
    const btn = $('btn-save-tmdb');
    const statusEl = $('tmdb-status-text');
    btn.disabled = true;
    btn.textContent = '测试连接中…';
    statusEl.textContent = '正在测试 TMDB 中文高清库连通性…';
    try {
      const res = await testTmdbConnection(key);
      statusEl.dataset.tested = '1';
      statusEl.textContent = res.message;
      showToast(res.ok ? 'TMDB 高清中文库已就绪' : '已保存 TMDB 配置', '', null, 3600);
    } finally {
      btn.disabled = false;
      btn.textContent = '保存并测试连接';
    }
  });

  const loadSamples = async () => {
    const samples = getSampleItems();
    const existingIds = new Set(state.dataset.items.map((x) => x.id));
    let added = 0;
    for (const s of samples) {
      if (!existingIds.has(s.id)) {
        state.dataset.items.push(s);
        delete state.dataset.deletedIds[s.id];
        added++;
      }
    }
    if (added > 0) {
      await persistAndSync('Import sample works');
      showToast(`已导入 ${added} 部电影与剧集示例`);
    } else {
      showToast('示例作品已存在');
    }
  };
  $('btn-empty-sample').addEventListener('click', loadSamples);
  $('btn-load-samples').addEventListener('click', loadSamples);

  $('btn-export-json').addEventListener('click', exportJsonBackup);
  $('btn-import-json').addEventListener('click', () => $('import-file-input').click());
  $('import-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = Array.isArray(parsed) ? normalizeDataset({ items: parsed }) : normalizeDataset(parsed);
      state.dataset = mergeDatasets(state.dataset, incoming);
      await persistAndSync('Import JSON backup');
      showToast(`导入成功，当前共 ${state.dataset.items.length} 部作品`);
    } catch {
      showToast('JSON 备份格式无效');
    }
  });

  $('btn-clear-local').addEventListener('click', async () => {
    const ok = await showConfirm({
      title: '清空本机缓存？',
      message: '仅清除当前设备里的本地数据（不影响云端私有仓库），确定继续？',
      okText: '确认清空',
    });
    if (!ok) return;
    state.dataset = await saveDataset(createEmptyDataset());
    renderCurrentTab();
    showToast('已清空本机缓存');
  });

  // Confirm modal
  $('btn-confirm-cancel').addEventListener('click', () => closeConfirm(false));
  $('btn-confirm-ok').addEventListener('click', () => closeConfirm(true));
  $('confirm-modal').addEventListener('click', (e) => {
    if (e.target === $('confirm-modal')) closeConfirm(false);
  });

  window.addEventListener('online', () => {
    if (isGitHubConfigured(state.ghConfig) && state.ghConfig.autoSync) {
      triggerSync('Auto-sync online', { silent: true });
    }
  });
}

function openPhysicalModal() {
  $('pt-image').value = '';
  $('pt-title').value = '';
  $('pt-cinema').value = '';
  $('pt-hall').value = '普通厅';
  $('pt-rating').value = '4.5';
  $('pt-price').value = '';
  $('pt-note').value = '';
  $('physical-upload-preview').innerHTML = `<span>点击拍摄或从相册选择实体票照片</span>`;
  $('physical-modal').classList.remove('hidden');
}

async function init() {
  state.dataset = await loadDataset();
  hydrateSettings();
  bindEvents();

  // Register Service Worker only on Web/PWA (skip inside native Capacitor APK)
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  if (!isNative && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  switchTab('library');
  loadDailyRecommendations();

  if (isGitHubConfigured(state.ghConfig) && state.ghConfig.autoSync && navigator.onLine) {
    triggerSync('Pull on launch', { silent: true });
  }
}

init();
