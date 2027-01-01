// GitHub Private Repository v3 Incremental Sync:
// - Lightweight shows.json (~60-100KB for 200+ works -> sub-second sync!)
// - Posters stored individually in posters/{id}.jpg (only missing/changed posters uploaded in small 12-item batches)
// - Seamless zero-loss migration from legacy monolithic shows.json (e.g., 14.5MB inline Base64)
// - Strict timeouts on every request so sync NEVER hangs indefinitely on "同步中"

import { createEmptyDataset, normalizeDataset } from './storage.js?v=310';

const DATA_FILE_PATH = 'shows.json';
const POSTER_REF_PREFIX = 'poster:';
const API_BASE = 'https://api.github.com';

function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        reject(new Error('同步请求超时，请确认网络畅通后重试'));
      }
    }, timeoutMs);
    fetch(url, options)
      .then((res) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(res);
        }
      })
      .catch((err) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      });
  });
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function authHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function explainGitHubError(status, bodyText, cfg) {
  if (status === 401) return 'Token 无效或已过期（401），请重新生成并填入。';
  if (status === 403) return '权限不足（403），请确认 Token 已勾选该私有库 Contents: Read and write 权限。';
  if (status === 404) return `未找到仓库 ${cfg.owner}/${cfg.repo}（404），请检查用户名、仓库名和授权范围。`;
  if (status === 409 || status === 422) return '云端数据刚刚有更新（冲突），请再点一次同步。';
  return `GitHub 同步失败（HTTP ${status}）${bodyText ? `：${bodyText.slice(0, 120)}` : ''}`;
}

export function isGitHubConfigured(cfg) {
  return Boolean(cfg && cfg.owner && cfg.repo && cfg.token);
}

export async function verifyRepository(cfg) {
  if (!isGitHubConfigured(cfg)) throw new Error('请先填写 GitHub 用户名、私有仓库名和 Token。');
  const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
  const res = await fetchWithTimeout(url, { headers: authHeaders(cfg.token) }, 15000);
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(explainGitHubError(res.status, txt, cfg));
  }
  const info = await res.json();
  return {
    fullName: info.full_name,
    isPrivate: Boolean(info.private),
    defaultBranch: info.default_branch || cfg.branch || 'main',
  };
}

async function ghJson(cfg, method, endpoint, bodyObj = null, timeoutMs = 25000) {
  const url = `${API_BASE}/${endpoint}`;
  const opts = {
    method,
    headers: {
      ...authHeaders(cfg.token),
      ...(bodyObj ? { 'Content-Type': 'application/json' } : {}),
    },
  };
  if (bodyObj) opts.body = JSON.stringify(bodyObj);
  const res = await fetchWithTimeout(url, opts, timeoutMs);
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    const err = new Error(explainGitHubError(res.status, txt, cfg));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function shortBase64Hash(str) {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(str.length / 256));
  for (let i = 0; i < str.length; i += step) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 6);
}

function safeAssetFilename(prefix, id, base64 = '') {
  const clean = String(id || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const tag = base64 ? `_${shortBase64Hash(base64)}` : '';
  return `posters/${prefix}_${clean}${tag}.jpg`;
}

function parseDataImageBase64(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
  if (!m) return null;
  return { mime: m[1].toLowerCase(), base64: m[2].replace(/\s+/g, '') };
}

/**
 * List existing poster paths in the private repo via 1 fast Git Tree API call.
 */
async function listRemotePosterMap(cfg) {
  const branch = cfg.branch || 'main';
  const map = new Map(); // path -> blob sha
  try {
    const tree = await ghJson(
      cfg,
      'GET',
      `repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1&_t=${Date.now()}`,
      null,
      20000
    );
    for (const node of tree.tree || []) {
      if (node.type === 'blob' && typeof node.path === 'string' && node.path.startsWith('posters/')) {
        map.set(node.path, node.sha);
      }
    }
  } catch {
    // empty repo or first sync
  }
  return map;
}

async function fetchRemotePosterDataUrl(cfg, blobSha) {
  const blob = await ghJson(
    cfg,
    'GET',
    `repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/blobs/${encodeURIComponent(blobSha)}`,
    null,
    20000
  );
  const clean = String(blob.content || '').replace(/\s+/g, '');
  if (!clean) return '';
  return `data:image/jpeg;base64,${clean}`;
}

export async function fetchRemoteDataset(cfg, onProgress = null) {
  const branch = cfg.branch || 'main';
  const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${DATA_FILE_PATH}?ref=${encodeURIComponent(branch)}&_t=${Date.now()}`;
  const res = await fetchWithTimeout(url, { headers: authHeaders(cfg.token) }, 25000);

  if (res.status === 404) {
    return { exists: false, sha: null, hadInlinePosters: false, dataset: createEmptyDataset() };
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(explainGitHubError(res.status, txt, cfg));
  }

  const file = await res.json();
  let jsonText = '';
  if (file.content) {
    jsonText = decodeBase64Utf8(file.content);
  } else if (file.git_url) {
    // Legacy large shows.json (> 1MB): allow up to 90s to pull safely once before splitting
    onProgress?.('正在下载云端历史数据（首次瘦身迁移）…');
    const blobRes = await fetchWithTimeout(file.git_url, { headers: authHeaders(cfg.token) }, 90000);
    if (!blobRes.ok) throw new Error(`读取大型云端数据失败（HTTP ${blobRes.status}）`);
    const blob = await blobRes.json();
    jsonText = decodeBase64Utf8(blob.content);
  }

  let parsed;
  try {
    parsed = jsonText.trim() ? JSON.parse(jsonText) : createEmptyDataset();
  } catch {
    throw new Error('云端 shows.json 格式损坏，无法解析。');
  }

  const dataset = normalizeDataset(parsed);
  const hadInlinePosters =
    dataset.items.some((x) => x.poster?.startsWith('data:image/')) ||
    dataset.physicalTickets.some((x) => x.image?.startsWith('data:image/'));

  return {
    exists: true,
    sha: file.sha,
    hadInlinePosters,
    dataset,
  };
}

function mergeListById(localList, remoteList, mergedDeleted) {
  const byId = new Map();
  for (const entry of remoteList) byId.set(entry.id, entry);
  for (const entry of localList) {
    const existing = byId.get(entry.id);
    if (!existing) {
      byId.set(entry.id, entry);
    } else {
      const localTs = Date.parse(entry.updatedAt || '') || 0;
      const remoteTs = Date.parse(existing.updatedAt || '') || 0;
      // Preserve real data:image poster if the winning copy only holds a poster: ref
      const winner = localTs >= remoteTs ? { ...entry } : { ...existing };
      const loser = localTs >= remoteTs ? existing : entry;
      if (winner.poster?.startsWith(POSTER_REF_PREFIX) && loser.poster?.startsWith('data:image/')) {
        winner.poster = loser.poster;
      }
      if (winner.image?.startsWith(POSTER_REF_PREFIX) && loser.image?.startsWith('data:image/')) {
        winner.image = loser.image;
      }
      byId.set(entry.id, winner);
    }
  }

  const out = [];
  for (const [id, entry] of byId.entries()) {
    const deletedAt = mergedDeleted[id];
    if (deletedAt) {
      const delTs = Date.parse(deletedAt) || 0;
      const updTs = Date.parse(entry.updatedAt || '') || 0;
      if (delTs >= updTs) continue;
      else delete mergedDeleted[id];
    }
    out.push(entry);
  }
  out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return out;
}

export function mergeDatasets(localRaw, remoteRaw) {
  const local = normalizeDataset(localRaw);
  const remote = normalizeDataset(remoteRaw);

  const mergedDeleted = {};
  const allDeletedKeys = new Set([
    ...Object.keys(local.deletedIds || {}),
    ...Object.keys(remote.deletedIds || {}),
  ]);

  const cutoffMs = Date.now() - 180 * 24 * 60 * 60 * 1000;
  for (const id of allDeletedKeys) {
    const a = local.deletedIds?.[id] || '';
    const b = remote.deletedIds?.[id] || '';
    const latest = a >= b ? a : b;
    const ts = Date.parse(latest);
    if (!Number.isNaN(ts) && ts >= cutoffMs) mergedDeleted[id] = latest;
  }

  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    items: mergeListById(local.items, remote.items, mergedDeleted),
    physicalTickets: mergeListById(local.physicalTickets, remote.physicalTickets, mergedDeleted),
    collections: mergeListById(local.collections, remote.collections, mergedDeleted),
    companionsList: [...new Set([...(remote.companionsList || []), ...(local.companionsList || [])])],
    deletedIds: mergedDeleted,
  };
}

/**
 * Commit a batch of files atomically via Git Data API (fast & reliable for incremental poster uploads).
 */
async function commitBatchToGitHub(cfg, filesToWrite, commitMessage) {
  const branch = cfg.branch || 'main';
  const ownerEnc = encodeURIComponent(cfg.owner);
  const repoEnc = encodeURIComponent(cfg.repo);

  const ref = await ghJson(cfg, 'GET', `repos/${ownerEnc}/${repoEnc}/git/ref/heads/${encodeURIComponent(branch)}`);
  const parentSha = ref.object.sha;
  const parentCommit = await ghJson(cfg, 'GET', `repos/${ownerEnc}/${repoEnc}/git/commits/${parentSha}`);
  const baseTreeSha = parentCommit.tree.sha;

  // Create blobs with concurrency=4 for crisp speed without overwhelming mobile sockets
  const treeEntries = [];
  const queue = [...filesToWrite];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length > 0) {
      const f = queue.shift();
      const blob = await ghJson(
        cfg,
        'POST',
        `repos/${ownerEnc}/${repoEnc}/git/blobs`,
        { content: f.base64, encoding: 'base64' },
        25000
      );
      treeEntries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
  });
  await Promise.all(workers);

  const tree = await ghJson(cfg, 'POST', `repos/${ownerEnc}/${repoEnc}/git/trees`, {
    base_tree: baseTreeSha,
    tree: treeEntries,
  });

  const commit = await ghJson(cfg, 'POST', `repos/${ownerEnc}/${repoEnc}/git/commits`, {
    message: commitMessage,
    tree: tree.sha,
    parents: [parentSha],
  });

  await ghJson(cfg, 'PATCH', `repos/${ownerEnc}/${repoEnc}/git/refs/heads/${encodeURIComponent(branch)}`, {
    sha: commit.sha,
  });
}

/**
 * Full v3 incremental sync:
 * 1. Pull remote shows.json + list existing posters/* in remote repo
 * 2. Merge local + remote (preserving all items, tickets, collections, companions, deletions)
 * 3. Download any missing remote posters/{id}.jpg referenced by poster: paths
 * 4. Upload ONLY missing local posters in small 12-item batches (resumable if interrupted!)
 * 5. Write slim shows.json (~60-100KB!) referencing posters/{id}.jpg -> sub-second future syncs!
 */
export async function syncWithGitHub(cfg, localDataset, reason = 'Sync watchlist', onProgress = null) {
  if (!isGitHubConfigured(cfg)) {
    throw new Error('尚未配置 GitHub 私有仓库同步信息。');
  }

  onProgress?.('正在拉取云端目录…');
  const [remote, remotePosterMap] = await Promise.all([
    fetchRemoteDataset(cfg, onProgress),
    listRemotePosterMap(cfg),
  ]);

  const merged = mergeDatasets(localDataset, remote.dataset);

  // 1. Hydrate any items/tickets that have `poster:posters/...` refs from remote blobs
  const needDownload = [];
  for (const item of merged.items) {
    if (item.poster?.startsWith(POSTER_REF_PREFIX)) {
      const pPath = item.poster.slice(POSTER_REF_PREFIX.length);
      const sha = remotePosterMap.get(pPath);
      if (sha) needDownload.push({ target: item, field: 'poster', sha });
    }
  }
  for (const pt of merged.physicalTickets) {
    if (pt.image?.startsWith(POSTER_REF_PREFIX)) {
      const pPath = pt.image.slice(POSTER_REF_PREFIX.length);
      const sha = remotePosterMap.get(pPath);
      if (sha) needDownload.push({ target: pt, field: 'image', sha });
    }
  }

  if (needDownload.length > 0) {
    let doneDl = 0;
    const dlQueue = [...needDownload];
    const dlWorkers = Array.from({ length: Math.min(4, dlQueue.length) }, async () => {
      while (dlQueue.length > 0) {
        const job = dlQueue.shift();
        try {
          const dataUrl = await fetchRemotePosterDataUrl(cfg, job.sha);
          if (dataUrl) job.target[job.field] = dataUrl;
        } catch {
          // leave ref so next sync retries
        }
        doneDl++;
        if (doneDl % 5 === 0 || doneDl === needDownload.length) {
          onProgress?.(`正在下载海报 ${doneDl}/${needDownload.length}…`);
        }
      }
    });
    await Promise.all(dlWorkers);
  }

  // 2. Collect missing local base64 posters to upload incrementally into posters/
  const postersToUpload = [];
  const slimItems = merged.items.map((item) => {
    const parsed = parseDataImageBase64(item.poster);
    if (!parsed) return item;
    const pPath = safeAssetFilename('p', item.id, parsed.base64);
    if (!remotePosterMap.has(pPath)) {
      postersToUpload.push({ path: pPath, base64: parsed.base64 });
    }
    return { ...item, poster: `${POSTER_REF_PREFIX}${pPath}` };
  });

  const slimTickets = merged.physicalTickets.map((pt) => {
    const parsed = parseDataImageBase64(pt.image);
    if (!parsed) return pt;
    const pPath = safeAssetFilename('pt', pt.id, parsed.base64);
    if (!remotePosterMap.has(pPath)) {
      postersToUpload.push({ path: pPath, base64: parsed.base64 });
    }
    return { ...pt, image: `${POSTER_REF_PREFIX}${pPath}` };
  });

  // Upload missing posters in safe 12-image batches (~350KB each -> fast & resumable!)
  const BATCH_SIZE = 12;
  let uploadedCount = 0;
  for (let i = 0; i < postersToUpload.length; i += BATCH_SIZE) {
    const batch = postersToUpload.slice(i, i + BATCH_SIZE);
    onProgress?.(`正在增量上传海报 ${Math.min(i + batch.length, postersToUpload.length)}/${postersToUpload.length}…`);
    await commitBatchToGitHub(
      cfg,
      batch,
      `chore: sync posters batch (${i + 1}-${i + batch.length}/${postersToUpload.length})`
    );
    uploadedCount += batch.length;
    for (const b of batch) remotePosterMap.set(b.path, 'uploaded');
  }

  // 3. Build slim shows.json (~60-100KB!) and push ONLY if changed or migrating legacy monolithic JSON
  const slimDataset = {
    version: 3,
    updatedAt: merged.updatedAt,
    items: slimItems,
    physicalTickets: slimTickets,
    collections: merged.collections,
    companionsList: merged.companionsList,
    deletedIds: merged.deletedIds,
  };

  const fingerprint = (d) =>
    JSON.stringify({
      items: d.items,
      physicalTickets: d.physicalTickets,
      collections: d.collections,
      companionsList: d.companionsList,
      deletedIds: d.deletedIds,
    });

  const needsJsonPush =
    !remote.exists ||
    remote.hadInlinePosters ||
    uploadedCount > 0 ||
    fingerprint(remote.dataset) !== fingerprint(slimDataset);

  if (needsJsonPush) {
    onProgress?.('正在保存轻量索引 shows.json…');
    const jsonBase64 = encodeBase64Utf8(JSON.stringify(slimDataset, null, 2) + '\n');
    await commitBatchToGitHub(
      cfg,
      [{ path: DATA_FILE_PATH, base64: jsonBase64 }],
      `${reason} (${slimItems.length} works)`
    );
  }

  return {
    dataset: merged, // Local IndexedDB keeps full offline data:image posters!
    pushed: needsJsonPush || uploadedCount > 0,
    uploadedPosters: uploadedCount,
    itemCount: merged.items.length,
    syncedAt: new Date().toISOString(),
  };
}
