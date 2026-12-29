/**
 * Thin GitHub REST client on global fetch. Honours GITHUB_API_URL (GHES),
 * never fails the gate on comment problems, and treats fork PRs (read-only
 * tokens) as a graceful skip.
 */

const API_VERSION = '2022-11-28';
const USER_AGENT = 'improvement-gate-action';

export class GitHubApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
  }
}

/**
 * @param {any} ctx
 * @param {string} method
 * @param {string} path path starting with /repos/... (or absolute URL)
 * @param {{ body?: any, raw?: boolean }} [options]
 */
export async function apiRequest(ctx, method, path, options = {}) {
  const url = path.startsWith('http') ? path : `${ctx.apiUrl}${path}`;
  const headers = {
    accept: options.raw ? 'application/vnd.github.v3.raw' : 'application/vnd.github+json',
    'user-agent': USER_AGENT,
    'x-github-api-version': API_VERSION,
  };
  if (ctx.inputs.token) headers.authorization = `Bearer ${ctx.inputs.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  let response;
  try {
    response = await ctx.fetchImpl(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      redirect: 'follow',
    });
  } catch (error) {
    throw new GitHubApiError(`network error calling ${method} ${path}: ${error.message}`, 0);
  }

  if (options.raw) {
    return {
      status: response.status,
      buffer: response.ok ? Buffer.from(await response.arrayBuffer()) : null,
    };
  }
  let json = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('json')) {
    try {
      json = await response.json();
    } catch {
      json = null;
    }
  }
  return { status: response.status, json };
}

/**
 * Create or update the gate's sticky PR comment (identified by `marker` as
 * the first line of the body). Never throws.
 *
 * @returns {Promise<{ action: 'created'|'updated'|'skipped', reason?: string }>}
 */
export async function upsertStickyComment(ctx, { prNumber, marker, body, createIfMissing = true }) {
  const { owner, repo } = ctx.repo;
  try {
    let existing = null;
    for (let page = 1; page <= 3 && existing === null; page++) {
      const res = await apiRequest(
        ctx,
        'GET',
        `/repos/${owner}/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`,
      );
      if (res.status !== 200 || !Array.isArray(res.json)) {
        return { action: 'skipped', reason: `listing comments returned HTTP ${res.status}` };
      }
      existing = res.json.find((c) => typeof c?.body === 'string' && c.body.startsWith(marker)) ?? null;
      if (res.json.length < 100) break;
    }

    if (existing) {
      const res = await apiRequest(ctx, 'PATCH', `/repos/${owner}/${repo}/issues/comments/${existing.id}`, {
        body: { body },
      });
      if (res.status === 200) return { action: 'updated' };
      if (res.status !== 404) return { action: 'skipped', reason: `updating comment returned HTTP ${res.status}` };
      // fall through: comment vanished between list and update
    }

    if (!createIfMissing) return { action: 'skipped', reason: 'no existing comment to update' };

    const res = await apiRequest(ctx, 'POST', `/repos/${owner}/${repo}/issues/${prNumber}/comments`, {
      body: { body },
    });
    if (res.status === 201) return { action: 'created' };
    return {
      action: 'skipped',
      reason:
        `creating comment returned HTTP ${res.status}` +
        (res.status === 403 ? ' (fork PRs have read-only tokens — this is expected)' : ''),
    };
  } catch (error) {
    return { action: 'skipped', reason: error.message };
  }
}

/**
 * Find the newest non-expired baseline artifact for `branch` and download it.
 * Returns null when none exists; throws GitHubApiError on API failures.
 *
 * @returns {Promise<{ artifact: any, buffer: Buffer } | null>}
 */
export async function findBaselineArtifact(ctx, { name, branch }) {
  const { owner, repo } = ctx.repo;
  const res = await apiRequest(
    ctx,
    'GET',
    `/repos/${owner}/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`,
  );
  if (res.status !== 200) {
    throw new GitHubApiError(
      `listing artifacts returned HTTP ${res.status} — does the token have "actions: read" permission?`,
      res.status,
    );
  }
  const candidates = (res.json?.artifacts ?? [])
    .filter((a) => a && !a.expired && a.workflow_run?.head_branch === branch)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const artifact = candidates[0];
  if (!artifact) return null;

  const download = await apiRequest(ctx, 'GET', `/repos/${owner}/${repo}/actions/artifacts/${artifact.id}/zip`, {
    raw: true,
  });
  if (!download.buffer) {
    throw new GitHubApiError(`downloading artifact ${artifact.id} returned HTTP ${download.status}`, download.status);
  }
  return { artifact, buffer: download.buffer };
}
