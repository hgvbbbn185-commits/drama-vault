// GitHub Private Repository bidirectional sync via REST Contents API (v2: items + physicalTickets + collections + companions)
// Token stays strictly in device localStorage and is never stored inside shows.json.

import { createEmptyDataset, normalizeDataset } from './storage.js';

const DATA_FILE_PATH = 'shows.json';
const API_BASE = 'https://api.github.com';

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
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
  if (status === 401) {
    return 'Token 无效或已过期（401），请检查 Fine-grained Personal Access Token。';
  }
  if (status === 403) {
    return '权限不足（403），请确认 Token 已勾选该私有仓库的 Contents: Read and write 权限。';
  }
  if (status === 404) {
    return `未找到仓库 ${cfg.owner}/${cfg.repo}（404），请确认用户名、仓库名正确且 Token 已授权该仓库。`;
  }
  if (status === 409 || status === 422) {
    return '云端数据刚刚有其他设备更新，请重试同步。';
  }
  return `GitHub 同步请求失败（HTTP ${status}）${bodyText ? `：${bodyText.slice(0, 120)}` : ''}`;
}

export function isGitHubConfigured(cfg) {
  return Boolean(cfg && cfg.owner && cfg.repo && cfg.token);
}

export async function verifyRepository(cfg) {
  if (!isGitHubConfigured(cfg)) {
    throw new Error('请先填写 GitHub 用户名、私有仓库名和 Token。');
  }
  const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
  let res;
  try {
    res = await fetch(url, { headers: authHeaders(cfg.token) });
  } catch {
    throw new Error('网络连接失败，请检查手机网络设置。');
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(explainGitHubError(res.status, txt, cfg));
  }
  const repoInfo = await res.json();
  return {
    fullName: repoInfo.full_name,
    isPrivate: Boolean(repoInfo.private),
    defaultBranch: repoInfo.default_branch || cfg.branch || 'main',
  };
}

export async function fetchRemoteDataset(cfg) {
  const branch = cfg.branch || 'main';
  const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${DATA_FILE_PATH}?ref=${encodeURIComponent(branch)}&_t=${Date.now()}`;
  let res;
  try {
    res = await fetch(url, {
      headers: authHeaders(cfg.token),
      cache: 'no-store',
    });
  } catch {
    throw new Error('无法连接 GitHub，当前可能处于离线状态。');
  }

  if (res.status === 404) {
    return { exists: false, sha: null, dataset: createEmptyDataset() };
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
    const blobRes = await fetch(file.git_url, {
      headers: authHeaders(cfg.token),
      cache: 'no-store',
    });
    if (!blobRes.ok) {
      throw new Error(`读取大型云端数据文件失败（HTTP ${blobRes.status}）`);
    }
    const blob = await blobRes.json();
    jsonText = decodeBase64Utf8(blob.content);
  }

  let parsed;
  try {
    parsed = jsonText.trim() ? JSON.parse(jsonText) : createEmptyDataset();
  } catch {
    throw new Error('云端 shows.json 格式损坏，无法解析。');
  }

  return {
    exists: true,
    sha: file.sha,
    dataset: normalizeDataset(parsed),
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
      if (localTs >= remoteTs) byId.set(entry.id, entry);
    }
  }

  const out = [];
  for (const [id, entry] of byId.entries()) {
    const deletedAt = mergedDeleted[id];
    if (deletedAt) {
      const delTs = Date.parse(deletedAt) || 0;
      const updTs = Date.parse(entry.updatedAt || '') || 0;
      if (delTs >= updTs) {
        continue;
      } else {
        delete mergedDeleted[id];
      }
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
    if (!Number.isNaN(ts) && ts >= cutoffMs) {
      mergedDeleted[id] = latest;
    }
  }

  const items = mergeListById(local.items, remote.items, mergedDeleted);
  const physicalTickets = mergeListById(local.physicalTickets, remote.physicalTickets, mergedDeleted);
  const collections = mergeListById(local.collections, remote.collections, mergedDeleted);
  const companionsList = [...new Set([...(remote.companionsList || []), ...(local.companionsList || [])])];

  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    items,
    physicalTickets,
    collections,
    companionsList,
    deletedIds: mergedDeleted,
  };
}

async function putRemoteDataset(cfg, dataset, sha, commitMessage) {
  const branch = cfg.branch || 'main';
  const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${DATA_FILE_PATH}`;
  const contentStr = JSON.stringify(dataset, null, 2) + '\n';
  const body = {
    message: commitMessage,
    content: encodeBase64Utf8(contentStr),
    branch,
  };
  if (sha) body.sha = sha;

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      ...authHeaders(cfg.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    const err = new Error(explainGitHubError(res.status, txt, cfg));
    err.status = res.status;
    throw err;
  }
  const result = await res.json();
  return result.content?.sha || null;
}

export async function syncWithGitHub(cfg, localDataset, reason = 'Sync watchlist') {
  if (!isGitHubConfigured(cfg)) {
    throw new Error('尚未配置 GitHub 私有仓库同步信息。');
  }

  const attempt = async (retryLeft) => {
    const remote = await fetchRemoteDataset(cfg);
    const merged = mergeDatasets(localDataset, remote.dataset);

    const fingerprint = (d) =>
      JSON.stringify({
        items: d.items,
        physicalTickets: d.physicalTickets,
        collections: d.collections,
        companionsList: d.companionsList,
        deletedIds: d.deletedIds,
      });

    if (remote.exists && fingerprint(remote.dataset) === fingerprint(merged)) {
      return {
        dataset: merged,
        pushed: false,
        itemCount: merged.items.length,
        syncedAt: new Date().toISOString(),
      };
    }

    try {
      await putRemoteDataset(
        cfg,
        merged,
        remote.sha,
        `${reason} (${merged.items.length} works)`
      );
      return {
        dataset: merged,
        pushed: true,
        itemCount: merged.items.length,
        syncedAt: new Date().toISOString(),
      };
    } catch (err) {
      if ((err.status === 409 || err.status === 422) && retryLeft > 0) {
        return attempt(retryLeft - 1);
      }
      throw err;
    }
  };

  return attempt(1);
}
