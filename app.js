import {
  compressPosterFile,
  createEmptyDataset,
  getSampleShows,
  loadDataset,
  loadGitHubConfig,
  loadPrefs,
  normalizeDataset,
  normalizeItem,
  saveDataset,
  saveGitHubConfig,
  savePrefs,
} from './storage.js';
import {
  isGitHubConfigured,
  mergeDatasets,
  syncWithGitHub,
  verifyRepository,
} from './sync.js';
import { enrichSearchResult, searchShowsOnline } from './search.js';

const CATEGORY_LABELS = {
  tv: '电视剧',
  anime: '动漫',
  cartoon: '动画片',
};

const STATUS_LABELS = {
  watching: '在看',
  watched: '看过',
  wish: '想看',
};

const state = {
  dataset: createEmptyDataset(),
  ghConfig: loadGitHubConfig(),
  prefs: loadPrefs(),
  activeTab: 'watching', // 'watching' | 'watched' | 'all' | 'settings'
  categoryFilter: 'all', // 'all' | 'tv' | 'anime' | 'cartoon'
  allSubStatus: 'all', // 'all' | 'watching' | 'watched' | 'wish'
  searchQuery: '',
  selectedShowId: null,
  syncState: 'idle', // 'idle' | 'syncing' | 'synced' | 'error'
  onlineResults: [],
  deferredInstallPrompt: null,
  confirmResolve: null,
  toastTimer: null,
};

// DOM shortcut
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeImageSrc(url) {
  const s = String(url || '').trim();
  return /^(https?:\/\/|data:image\/)/i.test(s);
}

function formatRating(r) {
  const num = Number(r) || 0;
  if (num <= 0) return '未评分';
  return Number.isInteger(num) ? `${num}.0` : num.toFixed(1);
}

function formatDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderStarsHtml(rating, interactive = false) {
  const val = Number(rating) || 0;
  const out = [];
  for (let i = 1; i <= 5; i++) {
    const fullThreshold = i * 2;
    const halfThreshold = fullThreshold - 1;
    let cls = 'star-btn';
    if (val >= fullThreshold) cls += ' filled';
    else if (val >= halfThreshold) cls += ' half';
    if (interactive) {
      out.push(
        `<button type="button" class="${cls}" data-star-index="${i}" aria-label="设为 ${fullThreshold} 分">★</button>`
      );
    } else {
      out.push(`<span class="${cls}">★</span>`);
    }
  }
  return out.join('');
}

function renderPosterInnerHtml(show) {
  const initial = escapeHtml((show.title || '?').slice(0, 1));
  const titleEsc = escapeHtml(show.title || '');
  const catCls = `cat-${show.category || 'tv'}`;
  const fallback = `
    <div class="poster-fallback ${catCls}">
      <div class="poster-fallback-initial">${initial}</div>
      <div class="poster-fallback-title">${titleEsc}</div>
    </div>
  `;
  if (isSafeImageSrc(show.poster)) {
    return `<img class="poster-img" src="${escapeHtml(show.poster)}" alt="${titleEsc}" loading="lazy" referrerpolicy="no-referrer" data-fallback-title="${titleEsc}" data-fallback-cat="${escapeHtml(show.category)}">`;
  }
  return fallback;
}

// Toast
function showToast(message, actionLabel = '', onAction = null, duration = 2600) {
  const el = $('toast');
  clearTimeout(state.toastTimer);
  el.innerHTML = `<span>${escapeHtml(message)}</span>${actionLabel ? `<button type="button" class="toast-action">${escapeHtml(actionLabel)}</button>` : ''}`;
  if (actionLabel && typeof onAction === 'function') {
    el.querySelector('.toast-action')?.addEventListener('click', () => {
      el.classList.add('hidden');
      onAction();
    });
  }
  el.classList.remove('hidden');
  state.toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, duration);
}

// Confirm Dialog
function showConfirm({ title, message, okText = '确认删除', danger = true }) {
  return new Promise((resolve) => {
    state.confirmResolve = resolve;
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    const okBtn = $('btn-confirm-ok');
    okBtn.textContent = okText;
    okBtn.className = danger ? 'btn danger' : 'btn primary';
    $('confirm-modal').classList.remove('hidden');
  });
}

function closeConfirm(result) {
  $('confirm-modal').classList.add('hidden');
  if (state.confirmResolve) {
    const r = state.confirmResolve;
    state.confirmResolve = null;
    r(result);
  }
}

// Theme & View Mode
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('meta-theme-color').setAttribute('content', theme === 'light' ? '#f4f5f8' : '#0d0f14');
  $('icon-sun').classList.toggle('hidden', theme === 'light');
  $('icon-moon').classList.toggle('hidden', theme !== 'light');
}

function applyViewMode(mode) {
  const isList = mode === 'list';
  $('icon-view-grid').classList.toggle('hidden', isList);
  $('icon-view-list').classList.toggle('hidden', !isList);
}

// Sync UI Indicator
function updateSyncUI() {
  const configured = isGitHubConfigured(state.ghConfig);
  const dot = $('sync-dot');
  const pillText = $('sync-pill-text');
  const badge = $('gh-sync-badge');

  dot.className = 'sync-dot';
  if (!configured) {
    pillText.textContent = '本地模式';
    badge.textContent = '未连接';
  } else if (state.syncState === 'syncing') {
    dot.classList.add('syncing');
    pillText.textContent = '同步中…';
    badge.textContent = '同步中…';
  } else if (state.syncState === 'error') {
    dot.classList.add('error');
    pillText.textContent = '同步失败';
    badge.textContent = '连接异常';
  } else {
    dot.classList.add('synced');
    pillText.textContent = '已同步';
    badge.textContent = '已连接私有库';
  }

  $('gh-last-sync-text').textContent = state.ghConfig.lastSyncAt
    ? `上次同步：${formatDateShort(state.ghConfig.lastSyncAt)}`
    : '尚未与云端同步';
}

let syncQueue = Promise.resolve();
function triggerSync(reason = 'Update watchlist', { silent = false } = {}) {
  if (!isGitHubConfigured(state.ghConfig)) return Promise.resolve();
  syncQueue = syncQueue.then(async () => {
    state.syncState = 'syncing';
    updateSyncUI();
    try {
      const res = await syncWithGitHub(state.ghConfig, state.dataset, reason);
      state.dataset = await saveDataset(res.dataset);
      state.ghConfig = saveGitHubConfig({
        ...state.ghConfig,
        lastSyncAt: res.syncedAt,
      });
      state.syncState = 'synced';
      updateSyncUI();
      renderAll();
      if (!silent) {
        showToast(res.pushed ? `已同步到私有仓库（共 ${res.itemCount} 部）` : `已是最新（共 ${res.itemCount} 部）`);
      }
    } catch (err) {
      state.syncState = 'error';
      updateSyncUI();
      if (!silent) {
        showToast(err.message || '同步失败', '去设置', () => switchTab('settings'), 4200);
      }
    }
  });
  return syncQueue;
}

async function persistAndMaybeSync(reason) {
  state.dataset.updatedAt = new Date().toISOString();
  state.dataset = await saveDataset(state.dataset);
  renderAll();
  if (isGitHubConfigured(state.ghConfig) && state.ghConfig.autoSync) {
    triggerSync(reason, { silent: true });
  }
}

// Filtering & Sorting
function getFilteredShows() {
  let list = [...state.dataset.items];

  if (state.activeTab === 'watching') {
    list = list.filter((s) => s.status === 'watching');
  } else if (state.activeTab === 'watched') {
    list = list.filter((s) => s.status === 'watched');
  } else if (state.activeTab === 'all' && state.allSubStatus !== 'all') {
    list = list.filter((s) => s.status === state.allSubStatus);
  }

  if (state.categoryFilter !== 'all') {
    list = list.filter((s) => s.category === state.categoryFilter);
  }

  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((s) => {
      const hay = [
        s.title,
        s.originalTitle,
        s.summary,
        s.notes,
        s.region,
        s.year,
        ...(s.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  const sortBy = state.prefs.sortBy;
  list.sort((a, b) => {
    if (sortBy === 'rating') {
      if ((b.rating || 0) !== (a.rating || 0)) return (b.rating || 0) - (a.rating || 0);
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    }
    if (sortBy === 'year') {
      const ya = parseInt(a.year, 10) || 0;
      const yb = parseInt(b.year, 10) || 0;
      if (yb !== ya) return yb - ya;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    }
    if (sortBy === 'title') {
      return (a.title || '').localeCompare(b.title || '', 'zh-CN');
    }
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  return list;
}

function updateBadgesAndStats() {
  const items = state.dataset.items;
  const watchingCount = items.filter((s) => s.status === 'watching').length;
  const watchedCount = items.filter((s) => s.status === 'watched').length;
  const wishCount = items.filter((s) => s.status === 'wish').length;

  const badgeW = $('badge-watching');
  badgeW.textContent = watchingCount > 99 ? '99+' : String(watchingCount);
  badgeW.classList.toggle('hidden', watchingCount === 0);

  const badgeD = $('badge-watched');
  badgeD.textContent = watchedCount > 99 ? '99+' : String(watchedCount);
  badgeD.classList.toggle('hidden', watchedCount === 0);

  // Category counts for current tab scope
  let scoped = items;
  if (state.activeTab === 'watching') scoped = items.filter((s) => s.status === 'watching');
  else if (state.activeTab === 'watched') scoped = items.filter((s) => s.status === 'watched');
  else if (state.activeTab === 'all' && state.allSubStatus !== 'all') {
    scoped = items.filter((s) => s.status === state.allSubStatus);
  }

  document.querySelector('[data-count-cat="all"]').textContent = String(scoped.length);
  document.querySelector('[data-count-cat="tv"]').textContent = String(
    scoped.filter((s) => s.category === 'tv').length
  );
  document.querySelector('[data-count-cat="anime"]').textContent = String(
    scoped.filter((s) => s.category === 'anime').length
  );
  document.querySelector('[data-count-cat="cartoon"]').textContent = String(
    scoped.filter((s) => s.category === 'cartoon').length
  );

  // Stats dashboard
  $('stat-total').textContent = String(items.length);
  $('stat-watching').textContent = String(watchingCount);
  $('stat-watched').textContent = String(watchedCount);
  $('stat-wish').textContent = String(wishCount);

  const rated = items.filter((s) => Number(s.rating) > 0);
  const avg =
    rated.length > 0
      ? (rated.reduce((sum, s) => sum + Number(s.rating), 0) / rated.length).toFixed(1)
      : '--';
  $('stat-avg-rating').textContent = `均分 ${avg}`;

  const tvN = items.filter((s) => s.category === 'tv').length;
  const animeN = items.filter((s) => s.category === 'anime').length;
  const cartoonN = items.filter((s) => s.category === 'cartoon').length;
  $('stat-tv').textContent = String(tvN);
  $('stat-anime').textContent = String(animeN);
  $('stat-cartoon').textContent = String(cartoonN);

  const sumCat = tvN + animeN + cartoonN;
  if (sumCat > 0) {
    $('bar-tv').style.width = `${(tvN / sumCat) * 100}%`;
    $('bar-anime').style.width = `${(animeN / sumCat) * 100}%`;
    $('bar-cartoon').style.width = `${(cartoonN / sumCat) * 100}%`;
  } else {
    $('bar-tv').style.width = '33.3%';
    $('bar-anime').style.width = '33.3%';
    $('bar-cartoon').style.width = '33.4%';
  }
}

function renderShows() {
  const container = $('shows-container');
  const emptyEl = $('empty-state');
  const list = getFilteredShows();

  if (list.length === 0) {
    container.innerHTML = '';
    emptyEl.classList.remove('hidden');
    const hasAny = state.dataset.items.length > 0;
    if (hasAny) {
      $('empty-title').textContent =
        state.searchQuery.trim()
          ? '没有匹配的剧集'
          : state.activeTab === 'watching'
            ? '目前没有正在追的剧'
            : state.activeTab === 'watched'
              ? '还没有标记为「看过」的作品'
              : '当前筛选下暂无记录';
      $('empty-desc').textContent =
        state.searchQuery.trim()
          ? '试试换个关键词，或者点「＋」直接新增这部剧。'
          : '点击底部「＋」按钮添加新剧，或切换分类查看全部收藏。';
      $('btn-empty-sample').classList.add('hidden');
    } else {
      $('empty-title').textContent = '还没有收藏剧集';
      $('empty-desc').textContent =
        '点底部「+」按钮搜索剧名，自动填入海报封面与情节介绍，记录你的个人追剧清单。';
      $('btn-empty-sample').classList.remove('hidden');
    }
    return;
  }

  emptyEl.classList.add('hidden');
  const isList = state.prefs.viewMode === 'list';
  container.className = isList ? 'shows-list' : 'shows-grid';

  if (isList) {
    container.innerHTML = list
      .map((show) => {
        const epText =
          show.totalEp > 0
            ? `${show.currentEp}/${show.totalEp} 集`
            : show.currentEp > 0
              ? `看到第 ${show.currentEp} 集`
              : '';
        const ratingHtml =
          show.rating > 0
            ? `<span class="list-rating-inline">★ ${formatRating(show.rating)}</span>`
            : '';
        return `
          <article class="show-card-list" data-show-id="${escapeHtml(show.id)}">
            <div class="list-poster-frame">
              ${renderPosterInnerHtml(show)}
            </div>
            <div class="list-info">
              <div class="list-head-row">
                <h3 class="list-title">${escapeHtml(show.title)}</h3>
                ${ratingHtml}
              </div>
              <div class="list-meta-tags">
                <span class="status-badge ${escapeHtml(show.status)}">${STATUS_LABELS[show.status]}</span>
                <span>${CATEGORY_LABELS[show.category]}</span>
                ${show.year ? `<span>· ${escapeHtml(show.year)}</span>` : ''}
                ${show.region ? `<span>· ${escapeHtml(show.region)}</span>` : ''}
              </div>
              <p class="list-summary">${escapeHtml(show.summary || show.notes || '暂无情节介绍')}</p>
              <div class="list-foot-row">
                <span>${escapeHtml(epText || '点击查看详情')}</span>
                ${show.status === 'watching' ? `<button type="button" class="quick-ep-btn" data-quick-plus="${escapeHtml(show.id)}">+1 集</button>` : ''}
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  } else {
    container.innerHTML = list
      .map((show) => {
        const pct =
          show.totalEp > 0
            ? Math.min(100, Math.round((show.currentEp / show.totalEp) * 100))
            : 0;
        const epText =
          show.status === 'watching'
            ? show.totalEp > 0
              ? `第 ${show.currentEp}/${show.totalEp} 集`
              : show.currentEp > 0
                ? `第 ${show.currentEp} 集`
                : '追剧中'
            : show.totalEp > 0
              ? `全 ${show.totalEp} 集`
              : '';
        return `
          <article class="show-card" data-show-id="${escapeHtml(show.id)}">
            <div class="poster-frame">
              ${renderPosterInnerHtml(show)}
              <div class="poster-top-overlay">
                <span class="status-badge ${escapeHtml(show.status)}">${STATUS_LABELS[show.status]}</span>
                ${show.rating > 0 ? `<span class="rating-badge">★ ${formatRating(show.rating)}</span>` : ''}
              </div>
              ${
                epText || (show.status === 'watching' && show.totalEp > 0)
                  ? `
                <div class="poster-bottom-overlay">
                  ${epText ? `<div class="ep-pill">${escapeHtml(epText)}</div>` : ''}
                  ${show.status === 'watching' && show.totalEp > 0 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
                </div>`
                  : ''
              }
            </div>
            <div class="card-body">
              <h3 class="card-title">${escapeHtml(show.title)}</h3>
              <div class="card-meta-row">
                <span>${CATEGORY_LABELS[show.category]}${show.year ? ` · ${escapeHtml(show.year)}` : ''}</span>
                ${show.status === 'watching' ? `<button type="button" class="quick-ep-btn" data-quick-plus="${escapeHtml(show.id)}">+1</button>` : ''}
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // Attach graceful image error fallbacks (handles both async error and already-failed cached images)
  container.querySelectorAll('img.poster-img').forEach((img) => {
    const applyFallback = () => {
      const title = img.dataset.fallbackTitle || '';
      const cat = img.dataset.fallbackCat || 'tv';
      const div = document.createElement('div');
      div.className = `poster-fallback cat-${cat}`;
      div.innerHTML = `<div class="poster-fallback-initial">${escapeHtml(title.slice(0, 1) || '?')}</div><div class="poster-fallback-title">${escapeHtml(title)}</div>`;
      img.replaceWith(div);
    };
    if (img.complete && img.naturalWidth === 0) {
      applyFallback();
    } else {
      img.addEventListener('error', applyFallback, { once: true });
    }
  });
}

function renderAll() {
  updateBadgesAndStats();
  renderShows();
  if (state.selectedShowId) {
    const stillExists = state.dataset.items.find((s) => s.id === state.selectedShowId);
    if (stillExists && !$('detail-modal').classList.contains('hidden')) {
      renderDetailModal(stillExists);
    }
  }
}

// Navigation
function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  const isSettings = tab === 'settings';
  $('view-library').classList.toggle('hidden', isSettings);
  $('view-settings').classList.toggle('hidden', !isSettings);
  $('all-status-chips').classList.toggle('hidden', tab !== 'all');

  const subtitles = {
    watching: '当前正在追的作品',
    watched: '已经看过的收藏记录',
    all: '全部电视剧 · 动漫 · 动画片',
    settings: '统计 · 私有仓库同步 · 备份',
  };
  $('topbar-subtitle').textContent = subtitles[tab] || '个人追剧收藏';

  if (!isSettings) {
    renderAll();
  } else {
    updateBadgesAndStats();
    updateSyncUI();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// Quick +1 Episode
async function incrementEpisode(id, delta = 1) {
  const show = state.dataset.items.find((s) => s.id === id);
  if (!show) return;
  let nextEp = Math.max(0, (show.currentEp || 0) + delta);
  if (show.totalEp > 0 && nextEp > show.totalEp) nextEp = show.totalEp;
  show.currentEp = nextEp;
  show.updatedAt = new Date().toISOString();
  await persistAndMaybeSync(`Update progress: ${show.title} EP ${nextEp}`);

  if (delta > 0 && show.totalEp > 0 && nextEp >= show.totalEp && show.status === 'watching') {
    showToast(`《${show.title}》已看到最后一集！`, '标为看过', async () => {
      show.status = 'watched';
      show.updatedAt = new Date().toISOString();
      await persistAndMaybeSync(`Finished: ${show.title}`);
      showToast(`已移入「看过」`);
    }, 4500);
  }
}

// Detail Modal
function openDetailModal(id) {
  const show = state.dataset.items.find((s) => s.id === id);
  if (!show) return;
  state.selectedShowId = id;
  renderDetailModal(show);
  $('detail-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  try {
    if (!window.history.state || window.history.state.modal !== 'detail') {
      window.history.pushState({ modal: 'detail' }, '');
    }
  } catch {}
}

function renderDetailModal(show) {
  const heroBg = $('detail-hero-bg');
  heroBg.style.backgroundImage = isSafeImageSrc(show.poster)
    ? `url("${show.poster.replace(/"/g, '%22')}")`
    : 'linear-gradient(135deg, #27324a, #111520)';

  const posterWrap = $('detail-poster-wrap');
  posterWrap.innerHTML = renderPosterInnerHtml(show);
  const img = posterWrap.querySelector('img.poster-img');
  if (img) {
    img.addEventListener(
      'error',
      () => {
        const div = document.createElement('div');
        div.className = `poster-fallback cat-${show.category || 'tv'}`;
        div.innerHTML = `<div class="poster-fallback-initial">${escapeHtml(show.title.slice(0, 1))}</div>`;
        img.replaceWith(div);
      },
      { once: true }
    );
  }

  $('detail-badges').innerHTML = `
    <span class="status-badge ${escapeHtml(show.status)}">${STATUS_LABELS[show.status]}</span>
    <span class="detail-cat-pill">${CATEGORY_LABELS[show.category]}</span>
  `;
  $('detail-title').textContent = show.title;
  $('detail-orig-title').textContent = show.originalTitle || '';
  $('detail-orig-title').classList.toggle('hidden', !show.originalTitle);

  const metaParts = [show.year, show.region, show.totalEp > 0 ? `共 ${show.totalEp} 集` : '']
    .filter(Boolean);
  $('detail-meta-line').textContent = metaParts.join(' · ');

  // Status buttons
  $('detail-status-switch')
    .querySelectorAll('[data-set-status]')
    .forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.setStatus === show.status);
    });

  // Episode readout
  $('detail-ep-readout').textContent =
    show.totalEp > 0 ? `${show.currentEp} / ${show.totalEp} 集` : `第 ${show.currentEp} 集`;

  // Rating controls
  $('detail-rating-text').textContent =
    show.rating > 0 ? `${formatRating(show.rating)} / 10` : '未评分';
  $('detail-stars').innerHTML = renderStarsHtml(show.rating, true);
  $('detail-rating-slider').value = String(show.rating || 0);

  // Tags
  const tagsBlock = $('detail-tags-block');
  if (show.tags && show.tags.length > 0) {
    tagsBlock.innerHTML = show.tags
      .map((t) => `<span class="tag-pill"># ${escapeHtml(t)}</span>`)
      .join('');
    tagsBlock.classList.remove('hidden');
  } else {
    tagsBlock.classList.add('hidden');
  }

  $('detail-summary').textContent = show.summary || '暂无情节介绍，点击下方「编辑信息」可补充或联网自动获取。';

  const notesBlock = $('detail-notes-block');
  if (show.notes) {
    $('detail-notes').textContent = show.notes;
    notesBlock.classList.remove('hidden');
  } else {
    notesBlock.classList.add('hidden');
  }

  $('detail-timestamps').textContent = `更新于 ${formatDateShort(show.updatedAt)}`;
}

function closeDetailModal() {
  $('detail-modal').classList.add('hidden');
  state.selectedShowId = null;
  if ($('editor-modal').classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

// Editor Modal (Add / Edit)
function updateEditorPosterPreview(url) {
  const box = $('editor-poster-preview');
  if (isSafeImageSrc(url)) {
    box.innerHTML = `<img src="${escapeHtml(url)}" alt="海报预览" referrerpolicy="no-referrer">`;
    const img = box.querySelector('img');
    img.addEventListener(
      'error',
      () => {
        box.innerHTML = `<span class="poster-placeholder-text">图片无法加载</span>`;
      },
      { once: true }
    );
  } else {
    box.innerHTML = `<span class="poster-placeholder-text">海报预览</span>`;
  }
}

function updateEditorRatingDisplay(val) {
  const num = Number(val) || 0;
  $('field-rating').value = String(num);
  $('editor-rating-label').textContent = num > 0 ? `${formatRating(num)} 分` : '未评分';
  $('editor-stars-preview').innerHTML = renderStarsHtml(num, false);
  document.querySelectorAll('[data-quick-score]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.quickScore) === num);
  });
}

function openEditorModal(show = null) {
  const isEdit = Boolean(show);
  $('editor-modal-title').textContent = isEdit ? '编辑剧集信息' : '添加收藏';
  $('btn-editor-delete').classList.toggle('hidden', !isEdit);

  // Reset online search pane
  $('online-search-input').value = show ? show.title : '';
  $('online-search-results').innerHTML = '';
  $('online-search-results').classList.add('hidden');
  $('online-search-status').classList.add('hidden');
  state.onlineResults = [];

  const defaultStatus =
    state.activeTab === 'watched' ? 'watched' : state.activeTab === 'watching' ? 'watching' : 'watching';
  const defaultCat = state.categoryFilter !== 'all' ? state.categoryFilter : 'tv';

  $('field-id').value = show ? show.id : '';
  $('field-source-id').value = show ? show.sourceId || '' : '';
  $('field-title').value = show ? show.title : '';
  $('field-orig-title').value = show ? show.originalTitle || '' : '';
  $('field-category').value = show ? show.category : defaultCat;
  $('field-status').value = show ? show.status : defaultStatus;
  $('field-poster').value = show ? show.poster || '' : '';
  $('field-current-ep').value = String(show ? show.currentEp || 0 : 0);
  $('field-total-ep').value = String(show ? show.totalEp || 0 : 0);
  $('field-year').value = show ? show.year || '' : '';
  $('field-region').value = show ? show.region || '' : '';
  $('field-tags').value = show && show.tags ? show.tags.join(' ') : '';
  $('field-summary').value = show ? show.summary || '' : '';
  $('field-notes').value = show ? show.notes || '' : '';

  updateEditorPosterPreview(show ? show.poster : '');
  updateEditorRatingDisplay(show ? show.rating : 0);

  $('editor-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  try {
    if (!window.history.state || window.history.state.modal !== 'editor') {
      window.history.pushState({ modal: 'editor' }, '');
    }
  } catch {}
}

function closeEditorModal() {
  $('editor-modal').classList.add('hidden');
  if ($('detail-modal').classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

async function handleSaveShowForm(e) {
  e.preventDefault();
  const title = $('field-title').value.trim();
  if (!title) {
    showToast('请先填写剧名');
    $('field-title').focus();
    return;
  }

  const existingId = $('field-id').value.trim();
  const existing = existingId
    ? state.dataset.items.find((s) => s.id === existingId)
    : null;

  const status = $('field-status').value;
  let totalEp = Math.max(0, parseInt($('field-total-ep').value, 10) || 0);
  let currentEp = Math.max(0, parseInt($('field-current-ep').value, 10) || 0);
  if (status === 'watched' && totalEp > 0 && currentEp === 0) {
    currentEp = totalEp;
  }

  const item = normalizeItem({
    id: existing ? existing.id : undefined,
    title,
    originalTitle: $('field-orig-title').value,
    category: $('field-category').value,
    status,
    rating: Number($('field-rating').value) || 0,
    poster: $('field-poster').value.trim(),
    summary: $('field-summary').value,
    notes: $('field-notes').value,
    year: $('field-year').value,
    region: $('field-region').value,
    currentEp,
    totalEp,
    tags: $('field-tags').value,
    sourceId: $('field-source-id').value,
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  if (existing) {
    const idx = state.dataset.items.findIndex((s) => s.id === existing.id);
    state.dataset.items[idx] = item;
  } else {
    state.dataset.items.unshift(item);
    delete state.dataset.deletedIds[item.id];
  }

  closeEditorModal();
  await persistAndMaybeSync(existing ? `Edit: ${item.title}` : `Add: ${item.title}`);
  showToast(existing ? `已更新《${item.title}》` : `已添加《${item.title}》`);
}

async function deleteShowById(id) {
  const show = state.dataset.items.find((s) => s.id === id);
  if (!show) return;
  const ok = await showConfirm({
    title: '删除这条记录？',
    message: `确定要删除《${show.title}》吗？删除后本地与私有仓库同步时也会移除这条记录。`,
    okText: '确认删除',
    danger: true,
  });
  if (!ok) return;

  state.dataset.items = state.dataset.items.filter((s) => s.id !== id);
  state.dataset.deletedIds[id] = new Date().toISOString();
  closeDetailModal();
  closeEditorModal();
  await persistAndMaybeSync(`Delete: ${show.title}`);
  showToast(`已删除《${show.title}》`);
}

// Online Metadata Search (Bangumi + optional TMDB)
async function handleOnlineSearch() {
  const keyword = $('online-search-input').value.trim();
  if (!keyword) {
    showToast('请输入要搜索的剧名或动漫名');
    return;
  }

  const statusEl = $('online-search-status');
  const resultsEl = $('online-search-results');
  const btn = $('btn-online-search');

  statusEl.textContent = '正在搜索剧集资料与海报…';
  statusEl.classList.remove('hidden');
  resultsEl.classList.add('hidden');
  btn.disabled = true;

  try {
    const results = await searchShowsOnline(keyword, {
      categoryHint: $('online-cat-hint').value,
      tmdbKey: state.prefs.tmdbKey,
    });
    state.onlineResults = results;

    if (results.length === 0) {
      statusEl.textContent = '未找到匹配结果，可以换个关键词或直接手动填写。';
      return;
    }

    statusEl.textContent = `找到 ${results.length} 条结果，点击任意一条自动填充：`;
    resultsEl.innerHTML = results
      .map((r, idx) => {
        const srcTag = r.source === 'tmdb' ? 'TMDB' : 'Bangumi';
        return `
          <button type="button" class="online-item" data-online-idx="${idx}">
            ${
              isSafeImageSrc(r.poster)
                ? `<img class="online-thumb" src="${escapeHtml(r.poster)}" alt="" referrerpolicy="no-referrer">`
                : `<div class="online-thumb"></div>`
            }
            <div class="online-meta">
              <div class="online-title">${escapeHtml(r.title)}</div>
              <div class="online-sub">${CATEGORY_LABELS[r.category]} ${r.year ? `· ${escapeHtml(r.year)}` : ''} ${r.totalEp ? `· ${r.totalEp}集` : ''} · ${srcTag}</div>
              <div class="online-snippet">${escapeHtml(r.summary || '点击自动拉取完整情节介绍')}</div>
            </div>
          </button>
        `;
      })
      .join('');
    resultsEl.classList.remove('hidden');
  } catch (err) {
    statusEl.textContent = `搜索失败（${err.message || '网络不可用'}），你仍可直接手动录入。`;
  } finally {
    btn.disabled = false;
  }
}

async function applyOnlineCandidate(idx) {
  const candidate = state.onlineResults[idx];
  if (!candidate) return;
  const statusEl = $('online-search-status');
  statusEl.textContent = `正在获取《${candidate.title}》的完整简介与集数…`;
  statusEl.classList.remove('hidden');

  const full = await enrichSearchResult(candidate, state.prefs.tmdbKey);
  $('field-source-id').value = full.sourceId || '';
  $('field-title').value = full.title || '';
  $('field-orig-title').value = full.originalTitle || '';
  $('field-category').value = full.category || 'tv';
  $('field-poster').value = full.poster || '';
  $('field-year').value = full.year || '';
  $('field-region').value = full.region || '';
  if (full.totalEp > 0) $('field-total-ep').value = String(full.totalEp);
  if (full.tags && full.tags.length > 0) $('field-tags').value = full.tags.join(' ');
  if (full.summary) $('field-summary').value = full.summary;

  updateEditorPosterPreview(full.poster || '');
  $('online-search-results').classList.add('hidden');
  statusEl.textContent = `已自动填入《${full.title}》的封面与简介，可继续修改或打分后保存。`;
  showToast(`已填充《${full.title}》`);
}

// Settings Form Hydration & Handlers
function hydrateSettingsForms() {
  $('gh-owner').value = state.ghConfig.owner;
  $('gh-repo').value = state.ghConfig.repo;
  $('gh-branch').value = state.ghConfig.branch;
  $('gh-token').value = state.ghConfig.token;
  $('gh-autosync').checked = state.ghConfig.autoSync;
  $('tmdb-key-input').value = state.prefs.tmdbKey;
  $('sort-select').value = state.prefs.sortBy;
  updateSyncUI();
}

async function handleSaveGitHubConfig(e) {
  e.preventDefault();
  const cfg = saveGitHubConfig({
    owner: $('gh-owner').value,
    repo: $('gh-repo').value || 'drama-vault-data',
    branch: $('gh-branch').value || 'main',
    token: $('gh-token').value,
    autoSync: $('gh-autosync').checked,
    lastSyncAt: state.ghConfig.lastSyncAt,
  });
  state.ghConfig = cfg;

  if (!isGitHubConfigured(cfg)) {
    showToast('请填全 GitHub 用户名、私有仓库名和 Token');
    updateSyncUI();
    return;
  }

  const btn = $('btn-gh-save-sync');
  btn.disabled = true;
  btn.textContent = '验证仓库并同步中…';
  try {
    const repoInfo = await verifyRepository(cfg);
    $('gh-privacy-warning').classList.toggle('hidden', repoInfo.isPrivate);
    if (!cfg.branch && repoInfo.defaultBranch) {
      state.ghConfig = saveGitHubConfig({ ...cfg, branch: repoInfo.defaultBranch });
      $('gh-branch').value = state.ghConfig.branch;
    }
    await triggerSync('Connect & sync watchlist', { silent: false });
  } catch (err) {
    state.syncState = 'error';
    updateSyncUI();
    showToast(err.message || '连接仓库失败', '', null, 4200);
  } finally {
    btn.disabled = false;
    btn.textContent = '保存并立即同步';
  }
}

// Export / Import JSON
async function exportBackupJson() {
  const payload = JSON.stringify(state.dataset, null, 2);
  const dateTag = new Date().toISOString().slice(0, 10);
  const filename = `drama-vault-backup-${dateTag}.json`;
  const isNativeAndroid = Boolean(window.Capacitor?.isNativePlatform?.());

  if (isNativeAndroid) {
    try {
      const file = new File([payload], filename, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: '剧影匣备份', files: [file] });
        showToast(`已唤起系统分享导出（共 ${state.dataset.items.length} 部）`);
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(payload);
        showToast(`已复制 JSON 备份到剪贴板（共 ${state.dataset.items.length} 部），可粘贴到备忘录保存`, '', null, 4000);
        return;
      }
    } catch {}
  }

  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`已导出 ${state.dataset.items.length} 条记录备份`);
}

async function importBackupJson(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const incoming = Array.isArray(parsed)
      ? normalizeDataset({ items: parsed })
      : normalizeDataset(parsed);
    if (!incoming.items.length) {
      showToast('备份文件中没有有效剧集记录');
      return;
    }
    const merged = mergeDatasets(state.dataset, incoming);
    state.dataset = merged;
    await persistAndMaybeSync('Import JSON backup');
    showToast(`已合并导入，当前共 ${state.dataset.items.length} 部作品`);
  } catch {
    showToast('导入失败：JSON 文件格式无效');
  }
}

// PWA Install & Service Worker
function initPWA() {
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  const isStandalone =
    isNative ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  if (isStandalone) {
    $('pwa-status-badge').textContent = isNative ? '安卓原生 App' : '已作为 App 运行';
    $('pwa-manual-guide').classList.add('hidden');
    $('pwa-install-desc').textContent = isNative
      ? '当前已通过安卓原生安装包运行，离线可用，数据仅保存在本机及你的私有仓库。'
      : '当前已通过手机桌面独立应用打开，支持离线浏览。';
  }

  if (isNative) {
    return;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('btn-install-pwa').classList.remove('hidden');
    $('pwa-status-badge').textContent = '可一键安装';
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    $('btn-install-pwa').classList.add('hidden');
    $('pwa-manual-guide').classList.add('hidden');
    $('pwa-status-badge').textContent = '已安装到桌面';
    showToast('剧影匣已安装到手机桌面！');
  });

  $('btn-install-pwa').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    $('btn-install-pwa').classList.add('hidden');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// Event Bindings
function bindEvents() {
  // Bottom nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('btn-nav-add').addEventListener('click', () => openEditorModal(null));
  $('btn-empty-add').addEventListener('click', () => openEditorModal(null));

  // Sample loader
  const loadSamplesHandler = async () => {
    const samples = getSampleShows();
    const existingIds = new Set(state.dataset.items.map((s) => s.id));
    let added = 0;
    for (const s of samples) {
      if (!existingIds.has(s.id)) {
        state.dataset.items.push(s);
        delete state.dataset.deletedIds[s.id];
        added++;
      }
    }
    if (added > 0) {
      await persistAndMaybeSync('Add sample shows');
      showToast(`已导入 ${added} 部示例作品`);
    } else {
      showToast('示例作品已存在');
    }
  };
  $('btn-empty-sample').addEventListener('click', loadSamplesHandler);
  $('btn-load-samples').addEventListener('click', loadSamplesHandler);

  // Topbar actions
  $('btn-sync-pill').addEventListener('click', () => {
    if (isGitHubConfigured(state.ghConfig)) {
      triggerSync('Manual sync', { silent: false });
    } else {
      switchTab('settings');
      showToast('在这里填入私有仓库与 Token 即可开启多端同步');
    }
  });

  $('btn-view-toggle').addEventListener('click', () => {
    const next = state.prefs.viewMode === 'grid' ? 'list' : 'grid';
    state.prefs = savePrefs({ viewMode: next });
    applyViewMode(next);
    renderShows();
  });

  $('btn-theme-toggle').addEventListener('click', () => {
    const next = state.prefs.theme === 'dark' ? 'light' : 'dark';
    state.prefs = savePrefs({ theme: next });
    applyTheme(next);
  });

  // Search & Sort
  const searchInput = $('local-search-input');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    $('btn-clear-search').classList.toggle('hidden', !state.searchQuery);
    renderShows();
  });
  $('btn-clear-search').addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    $('btn-clear-search').classList.add('hidden');
    renderShows();
  });
  $('sort-select').addEventListener('change', (e) => {
    state.prefs = savePrefs({ sortBy: e.target.value });
    renderShows();
  });

  // Category chips
  $('category-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-category]');
    if (!chip) return;
    state.categoryFilter = chip.dataset.category;
    $('category-chips')
      .querySelectorAll('.chip')
      .forEach((c) => c.classList.toggle('active', c === chip));
    renderShows();
  });

  // All-tab status sub-chips
  $('all-status-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-substatus]');
    if (!chip) return;
    state.allSubStatus = chip.dataset.substatus;
    $('all-status-chips')
      .querySelectorAll('.chip')
      .forEach((c) => c.classList.toggle('active', c === chip));
    renderAll();
  });

  // Show card delegation (+1 ep or open detail)
  $('shows-container').addEventListener('click', (e) => {
    const plusBtn = e.target.closest('[data-quick-plus]');
    if (plusBtn) {
      e.stopPropagation();
      incrementEpisode(plusBtn.dataset.quickPlus, 1);
      return;
    }
    const card = e.target.closest('[data-show-id]');
    if (card) {
      openDetailModal(card.dataset.showId);
    }
  });

  // Detail modal controls
  $('btn-close-detail').addEventListener('click', closeDetailModal);
  $('detail-modal').addEventListener('click', (e) => {
    if (e.target === $('detail-modal')) closeDetailModal();
  });

  $('detail-status-switch').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-set-status]');
    if (!btn || !state.selectedShowId) return;
    const show = state.dataset.items.find((s) => s.id === state.selectedShowId);
    if (!show) return;
    show.status = btn.dataset.setStatus;
    if (show.status === 'watched' && show.totalEp > 0 && show.currentEp < show.totalEp) {
      show.currentEp = show.totalEp;
    }
    show.updatedAt = new Date().toISOString();
    await persistAndMaybeSync(`Status -> ${show.status}: ${show.title}`);
    showToast(`已标记为「${STATUS_LABELS[show.status]}」`);
  });

  $('btn-detail-ep-minus').addEventListener('click', () => {
    if (state.selectedShowId) incrementEpisode(state.selectedShowId, -1);
  });
  $('btn-detail-ep-plus').addEventListener('click', () => {
    if (state.selectedShowId) incrementEpisode(state.selectedShowId, 1);
  });

  const updateSelectedRating = async (newVal) => {
    if (!state.selectedShowId) return;
    const show = state.dataset.items.find((s) => s.id === state.selectedShowId);
    if (!show) return;
    const clamped = Math.max(0, Math.min(10, Math.round(newVal * 2) / 2));
    show.rating = clamped;
    show.updatedAt = new Date().toISOString();
    await persistAndMaybeSync(`Rate ${clamped}: ${show.title}`);
  };

  $('detail-stars').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-star-index]');
    if (!btn || !state.selectedShowId) return;
    const show = state.dataset.items.find((s) => s.id === state.selectedShowId);
    const full = Number(btn.dataset.starIndex) * 2;
    // Tap same full star toggles half-star (e.g. 10 -> 9 -> 10)
    const next = show && show.rating === full ? full - 1 : full;
    updateSelectedRating(next);
  });

  $('detail-rating-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value) || 0;
    $('detail-rating-text').textContent = v > 0 ? `${formatRating(v)} / 10` : '未评分';
    $('detail-stars').innerHTML = renderStarsHtml(v, true);
  });
  $('detail-rating-slider').addEventListener('change', (e) => {
    updateSelectedRating(Number(e.target.value) || 0);
  });
  $('btn-rating-minus').addEventListener('click', () => {
    const cur = Number($('detail-rating-slider').value) || 0;
    updateSelectedRating(cur - 0.5);
  });
  $('btn-rating-plus').addEventListener('click', () => {
    const cur = Number($('detail-rating-slider').value) || 0;
    updateSelectedRating(cur + 0.5);
  });

  $('btn-detail-edit').addEventListener('click', () => {
    const show = state.dataset.items.find((s) => s.id === state.selectedShowId);
    if (show) {
      closeDetailModal();
      openEditorModal(show);
    }
  });
  $('btn-detail-delete').addEventListener('click', () => {
    if (state.selectedShowId) deleteShowById(state.selectedShowId);
  });

  // Editor modal controls
  $('btn-close-editor').addEventListener('click', closeEditorModal);
  $('btn-editor-cancel').addEventListener('click', closeEditorModal);
  $('editor-modal').addEventListener('click', (e) => {
    if (e.target === $('editor-modal')) closeEditorModal();
  });
  $('btn-editor-delete').addEventListener('click', () => {
    const id = $('field-id').value.trim();
    if (id) deleteShowById(id);
  });
  $('show-form').addEventListener('submit', handleSaveShowForm);

  // Poster preview & mobile gallery upload
  $('field-poster').addEventListener('input', (e) => {
    updateEditorPosterPreview(e.target.value);
  });
  $('btn-clear-poster').addEventListener('click', () => {
    $('field-poster').value = '';
    updateEditorPosterPreview('');
  });
  $('btn-upload-poster').addEventListener('click', () => {
    $('poster-file-input').click();
  });
  $('poster-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressPosterFile(file);
      $('field-poster').value = dataUrl;
      updateEditorPosterPreview(dataUrl);
      showToast('已压缩并载入本地海报');
    } catch (err) {
      showToast(err.message || '图片处理失败');
    }
  });

  // Editor rating controls
  $('field-rating').addEventListener('input', (e) => {
    updateEditorRatingDisplay(e.target.value);
  });
  document.querySelectorAll('[data-quick-score]').forEach((btn) => {
    btn.addEventListener('click', () => updateEditorRatingDisplay(btn.dataset.quickScore));
  });

  // Online search
  $('btn-online-search').addEventListener('click', handleOnlineSearch);
  $('online-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleOnlineSearch();
    }
  });
  $('online-search-results').addEventListener('click', (e) => {
    const item = e.target.closest('[data-online-idx]');
    if (item) {
      applyOnlineCandidate(Number(item.dataset.onlineIdx));
    }
  });

  // Settings actions
  $('gh-sync-form').addEventListener('submit', handleSaveGitHubConfig);
  $('btn-toggle-token').addEventListener('click', () => {
    const input = $('gh-token');
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    $('btn-toggle-token').textContent = hidden ? '隐藏' : '显示';
  });
  $('btn-gh-clear').addEventListener('click', () => {
    state.ghConfig = saveGitHubConfig({ ...state.ghConfig, token: '', lastSyncAt: '' });
    $('gh-token').value = '';
    $('gh-privacy-warning').classList.add('hidden');
    state.syncState = 'idle';
    updateSyncUI();
    showToast('已清除本机保存的 GitHub Token');
  });

  $('btn-save-tmdb').addEventListener('click', () => {
    state.prefs = savePrefs({ tmdbKey: $('tmdb-key-input').value.trim() });
    showToast(state.prefs.tmdbKey ? '已保存 TMDB 搜索增强配置' : '已清空 TMDB Key，恢复仅 Bangumi 搜索');
  });

  $('btn-export-json').addEventListener('click', exportBackupJson);
  $('btn-import-json').addEventListener('click', () => $('import-file-input').click());
  $('import-file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    importBackupJson(file);
  });

  $('btn-clear-local').addEventListener('click', async () => {
    const ok = await showConfirm({
      title: '清空本机缓存数据？',
      message: '此操作只清空当前浏览器里的本地数据（不会删除云端私有仓库），确认继续？',
      okText: '确认清空',
      danger: true,
    });
    if (!ok) return;
    state.dataset = await saveDataset(createEmptyDataset());
    renderAll();
    showToast('已清空本机缓存');
  });

  // Confirm modal
  $('btn-confirm-cancel').addEventListener('click', () => closeConfirm(false));
  $('btn-confirm-ok').addEventListener('click', () => closeConfirm(true));
  $('confirm-modal').addEventListener('click', (e) => {
    if (e.target === $('confirm-modal')) closeConfirm(false);
  });

  // Android hardware back gesture closes open modals cleanly
  window.addEventListener('popstate', () => {
    if (!$('confirm-modal').classList.contains('hidden')) closeConfirm(false);
    else if (!$('editor-modal').classList.contains('hidden')) closeEditorModal();
    else if (!$('detail-modal').classList.contains('hidden')) closeDetailModal();
  });

  // Keyboard Escape
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('confirm-modal').classList.contains('hidden')) closeConfirm(false);
    else if (!$('editor-modal').classList.contains('hidden')) closeEditorModal();
    else if (!$('detail-modal').classList.contains('hidden')) closeDetailModal();
  });

  // Re-sync automatically when returning online
  window.addEventListener('online', () => {
    if (isGitHubConfigured(state.ghConfig) && state.ghConfig.autoSync) {
      triggerSync('Auto-sync on reconnect', { silent: true });
    }
  });
}

async function init() {
  applyTheme(state.prefs.theme);
  applyViewMode(state.prefs.viewMode);
  state.dataset = await loadDataset();
  hydrateSettingsForms();
  bindEvents();
  initPWA();

  // Default to "all" tab only if user has watched items but no watching items yet
  if (
    state.dataset.items.length > 0 &&
    !state.dataset.items.some((s) => s.status === 'watching')
  ) {
    switchTab('watched');
  } else {
    switchTab('watching');
  }

  // Pull latest from private GitHub repo silently on launch if configured
  if (isGitHubConfigured(state.ghConfig) && state.ghConfig.autoSync && navigator.onLine) {
    triggerSync('Pull on launch', { silent: true });
  }
}

init();
