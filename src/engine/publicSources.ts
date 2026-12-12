import { redactSecrets, validatePublicUrl } from '../core/securityGuard';

const MAX_DIGEST_CHARS = 3900;
const MAX_MANIFEST_FILES = 6;

interface GitTreeEntry {
  path?: string;
  type?: string;
}

interface GitTreeResponse {
  tree?: GitTreeEntry[];
}

interface GitRepoMetaResponse {
  default_branch?: string;
}

interface ParsedGitHubTarget {
  kind: 'repo' | 'doc';
  owner: string;
  repo: string;
  explicitBranch: string | null;
  subdir: string;
  normalizedUrl: string;
}

const HIGH_SIGNAL_PATTERNS: RegExp[] = [
  /^(?:.*\/)?(?:docker-)?compose\.ya?ml$/i,
  /^(?:.*\/)?wrangler\.(jsonc|json|toml)$/i,
  /^(?:.*\/)?prisma\/schema\.prisma$/i,
  /^(?:frontend\/|backend\/|api\/|web\/|server\/)?package\.json$/i,
  /^(?:backend\/|api\/)?pyproject\.toml$/i,
  /^(?:backend\/|api\/)?requirements\.txt$/i,
  /^(?:.*\/)?go\.mod$/i,
  /^(?:.*\/)?Cargo\.toml$/i,
  /^(?:.*\/)?pom\.xml$/i,
  /^(?:.*\/)?build\.gradle(?:\.kts)?$/i,
  /^(?:.*\/)?Dockerfile$/i,
  /^(?:.*\/)?(?:src|app)\/(?:index|main|app|server)\.(ts|tsx|js|mjs|py|go|rs)$/i,
  /^(?:index|main|app|server)\.(ts|js|py|go|rs)$/i,
];

const FALLBACK_MANIFEST_PATHS = [
  'compose.yml',
  'compose.yaml',
  'docker-compose.yml',
  'docker-compose.yaml',
  'wrangler.jsonc',
  'wrangler.toml',
  'prisma/schema.prisma',
  'package.json',
  'vite.config.ts',
  'README.md',
  'frontend/package.json',
  'backend/pyproject.toml',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
  'pom.xml',
  'Dockerfile',
];

const SHORTHAND_REPO_REGEX =
  /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/tree\/[^\s#?]+)?$/;

function normalizeTargetInput(rawInput: string): ParsedGitHubTarget {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) {
    throw new Error('Please enter a GitHub repository (owner/repo or URL) or HTTPS doc URL.');
  }

  const candidateUrl =
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && SHORTHAND_REPO_REGEX.test(trimmed)
      ? `https://github.com/${trimmed}`
      : trimmed;

  const parsed = validatePublicUrl(candidateUrl);
  const host = parsed.hostname.toLowerCase();

  if (host !== 'github.com') {
    return {
      kind: 'doc',
      owner: '',
      repo: '',
      explicitBranch: null,
      subdir: '',
      normalizedUrl: parsed.href,
    };
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new Error('GitHub URL must include both owner and repository name.');
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');

  if (segments[2] === 'blob' && segments[3]) {
    return {
      kind: 'doc',
      owner,
      repo,
      explicitBranch: segments[3],
      subdir: segments.slice(4).join('/'),
      normalizedUrl: parsed.href,
    };
  }

  let explicitBranch: string | null = null;
  let subdir = '';
  if (segments[2] === 'tree' && segments[3]) {
    explicitBranch = segments[3];
    subdir = segments.slice(4).join('/').replace(/^\/+|\/+$/g, '');
  }

  return {
    kind: 'repo',
    owner,
    repo,
    explicitBranch,
    subdir,
    normalizedUrl: `https://github.com/${owner}/${repo}${explicitBranch ? `/tree/${explicitBranch}${subdir ? `/${subdir}` : ''}` : ''}`,
  };
}

function getSessionCache(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function setSessionCache(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors
  }
}

function isComposePath(path: string): boolean {
  return /(?:^|\/)(?:docker-)?compose\.ya?ml$/i.test(path);
}

/**
 * Preserves all services, depends_on, links, ports, image/build, and service-host env refs
 * in large docker-compose.yml / compose.yml files so bottom services are never truncated.
 */
function compactComposeYaml(rawYaml: string, maxChars = 2200): string {
  if (rawYaml.length <= maxChars) return rawYaml;

  const servicesMatch = rawYaml.match(/^([ \t]*)services\s*:\s*$/m);
  if (!servicesMatch) return rawYaml.slice(0, maxChars);

  const lines = rawYaml.split(/\r?\n/);
  const kept: string[] = [];
  let inServices = false;
  let baseIndent = 0;
  let svcIndent: number | null = null;
  let keepSubBlockIndent: number | null = null;

  for (const line of lines) {
    if (!inServices) {
      if (/^[ \t]*services\s*:\s*$/.test(line)) {
        inServices = true;
        baseIndent = line.match(/^([ \t]*)/)?.[1].length ?? 0;
        kept.push(line);
      }
      continue;
    }

    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.match(/^([ \t]*)/)?.[1].length ?? 0;
    if (indent <= baseIndent && /^[ \t]*[A-Za-z0-9_-]+\s*:/.test(line)) {
      break;
    }

    if (svcIndent === null && indent > baseIndent) {
      svcIndent = indent;
    }

    if (svcIndent !== null && indent === svcIndent) {
      keepSubBlockIndent = null;
      kept.push(line);
      continue;
    }

    if (keepSubBlockIndent !== null) {
      if (indent > keepSubBlockIndent) {
        if (
          /^\s*-\s/.test(line) ||
          /^\s*[A-Za-z0-9_.-]+\s*:/.test(line)
        ) {
          if (/DATABASE|POSTGRES|MYSQL|MONGO|REDIS|KAFKA|RABBIT|URL|HOST|condition:|^[ \t]*[A-Za-z0-9_.-]+\s*:\s*(?:#.*)?$/i.test(line)) {
            kept.push(line);
          }
        }
        continue;
      }
      keepSubBlockIndent = null;
    }

    if (/^\s*(?:image|build|ports)\s*:/.test(line)) {
      kept.push(line);
      continue;
    }

    if (/^\s*(?:depends_on|links|environment)\s*:/.test(line)) {
      kept.push(line);
      keepSubBlockIndent = indent;
    }
  }

  const compacted = kept.join('\n');
  return compacted.length <= maxChars ? compacted : compacted.slice(0, maxChars);
}

function extractFolderTopology(blobPaths: string[], subdir: string): string {
  const prefix = subdir ? `${subdir}/` : '';
  const scoped = prefix
    ? blobPaths.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length))
    : blobPaths;

  const folders = new Set<string>();
  for (const p of scoped) {
    const slashIdx = p.indexOf('/');
    if (slashIdx > 0) {
      folders.add(`${p.slice(0, slashIdx)}/`);
      if (folders.size >= 14) break;
    }
  }

  return folders.size > 0 ? `Folders: ${Array.from(folders).join(', ')}` : '';
}

function prioritizeRepoFiles(paths: string[], subdir: string): string[] {
  const selected: string[] = [];
  const used = new Set<string>();
  const prefix = subdir ? `${subdir}/` : '';

  const scopes = prefix
    ? [paths.filter((p) => p.startsWith(prefix)), paths]
    : [paths];

  for (const scopePaths of scopes) {
    for (const pattern of HIGH_SIGNAL_PATTERNS) {
      for (const p of scopePaths) {
        if (used.has(p)) continue;
        const relative = prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p;
        if (pattern.test(relative) || pattern.test(p)) {
          used.add(p);
          selected.push(p);
          if (selected.length >= MAX_MANIFEST_FILES) return selected;
        }
      }
    }
  }

  return selected;
}

async function resolveDefaultBranch(
  owner: string,
  repo: string
): Promise<{ branch: string | null; rateLimited: boolean }> {
  const metaUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  try {
    const res = await fetch(metaUrl, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      throw new Error(`Repository ${owner}/${repo} was not found or is private.`);
    }
    if (res.status === 403 || res.status === 429) {
      return { branch: null, rateLimited: true };
    }
    if (!res.ok) {
      return { branch: 'HEAD', rateLimited: false };
    }
    const data = (await res.json()) as GitRepoMetaResponse;
    return {
      branch: data.default_branch?.trim() || 'HEAD',
      rateLimited: false,
    };
  } catch (err) {
    if (err instanceof Error && /was not found/.test(err.message)) {
      throw err;
    }
    return { branch: null, rateLimited: true };
  }
}

async function fetchRawFilesForRepo(
  owner: string,
  repo: string,
  branchCandidates: string[],
  paths: string[]
): Promise<{ snippets: string[]; resolvedBranch: string }> {
  const snippets: string[] = [];
  let resolvedBranch = branchCandidates[0] ?? 'HEAD';

  for (const branch of branchCandidates) {
    const foundForBranch: string[] = [];
    for (const path of paths) {
      const encodedPath = path
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`;
      try {
        const res = await fetch(rawUrl, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) continue;
        const rawText = redactSecrets(await res.text());
        const formatted = isComposePath(path)
          ? compactComposeYaml(rawText, 2200)
          : rawText.slice(0, 750);
        foundForBranch.push(`--- ${path} ---\n${formatted}`);
        if (foundForBranch.length >= MAX_MANIFEST_FILES) break;
      } catch {
        // Skip individual file fetch failures
      }
    }
    if (foundForBranch.length > 0) {
      snippets.push(...foundForBranch);
      resolvedBranch = branch;
      break;
    }
  }

  return { snippets, resolvedBranch };
}

export async function fetchGitHubRepoSummary(repoInput: string): Promise<string> {
  const target = normalizeTargetInput(repoInput);
  if (target.kind !== 'repo') {
    return fetchPublicDocSummary(target.normalizedUrl);
  }

  const { owner, repo, explicitBranch, subdir } = target;
  const cacheKey = `kairo_gh_${owner}_${repo}_${explicitBranch || 'default'}_${subdir || 'root'}`;
  const cached = getSessionCache(cacheKey);
  if (cached) return cached;

  let resolvedBranch = explicitBranch;
  let rateLimited = false;

  if (!resolvedBranch) {
    const branchInfo = await resolveDefaultBranch(owner, repo);
    resolvedBranch = branchInfo.branch;
    rateLimited = branchInfo.rateLimited;
  }

  let blobPaths: string[] = [];
  if (resolvedBranch && !rateLimited) {
    const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`;
    try {
      const treeRes = await fetch(treeUrl, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10000),
      });

      if (treeRes.status === 404) {
        throw new Error(`Branch or repository ${owner}/${repo}@${resolvedBranch} was not found.`);
      }
      if (treeRes.status === 403 || treeRes.status === 429) {
        rateLimited = true;
      } else if (!treeRes.ok) {
        throw new Error(`GitHub API returned HTTP ${treeRes.status}.`);
      } else {
        const treeJson = (await treeRes.json()) as GitTreeResponse;
        blobPaths = (treeJson.tree ?? [])
          .filter((entry) => entry.type === 'blob' && typeof entry.path === 'string')
          .map((entry) => entry.path as string);
      }
    } catch (err) {
      if (err instanceof Error && /was not found|HTTP \d+/.test(err.message)) {
        throw err;
      }
      rateLimited = true;
    }
  }

  const fallbackSubdirPaths = subdir
    ? [
        ...FALLBACK_MANIFEST_PATHS.map((p) => `${subdir}/${p}`),
        ...FALLBACK_MANIFEST_PATHS,
      ]
    : FALLBACK_MANIFEST_PATHS;

  const candidatePaths = rateLimited || blobPaths.length === 0
    ? fallbackSubdirPaths
    : prioritizeRepoFiles(blobPaths, subdir);

  const branchCandidates = resolvedBranch
    ? [resolvedBranch]
    : ['main', 'master'];

  const rawResult = await fetchRawFilesForRepo(owner, repo, branchCandidates, candidatePaths);
  const finalBranch = resolvedBranch || rawResult.resolvedBranch;

  if (rawResult.snippets.length === 0 && rateLimited) {
    try {
      const jinaDigest = await fetchPublicDocSummary(target.normalizedUrl);
      const digest = `Repository: ${owner}/${repo} (branch: ${finalBranch})\n\n${jinaDigest}`.slice(
        0,
        MAX_DIGEST_CHARS
      );
      setSessionCache(cacheKey, digest);
      return digest;
    } catch {
      throw new Error(
        'GitHub API unauthenticated rate limit reached (60 req/hr). Try again shortly or paste code directly.'
      );
    }
  }

  const folderLine = blobPaths.length > 0 ? extractFolderTopology(blobPaths, subdir) : '';
  const scopedTree = subdir
    ? blobPaths.filter((p) => p.startsWith(`${subdir}/`))
    : blobPaths;
  const treePreview = scopedTree.slice(0, 28).join('\n');

  const headerLines = [
    `Repository: ${owner}/${repo}${subdir ? `/${subdir}` : ''} (branch: ${finalBranch})`,
    folderLine,
  ]
    .filter(Boolean)
    .join('\n');

  // Put manifests (especially compose.yml) ahead of file-tree listing so manifests are never truncated by 3,900 cap
  const sections: string[] = [headerLines];
  if (rawResult.snippets.length > 0) {
    sections.push(rawResult.snippets.join('\n\n'));
  }
  if (treePreview) {
    sections.push(`Tree sample (${scopedTree.length} files):\n${treePreview}`);
  }

  const digest = sections.join('\n\n').slice(0, MAX_DIGEST_CHARS);

  if (!digest || (rawResult.snippets.length === 0 && blobPaths.length === 0)) {
    throw new Error(`Could not extract architectural files from ${owner}/${repo}.`);
  }

  setSessionCache(cacheKey, digest);
  return digest;
}

export async function fetchPublicDocSummary(docUrl: string): Promise<string> {
  const parsed = validatePublicUrl(docUrl);
  const cacheKey = `kairo_doc_${parsed.href}`;
  const cached = getSessionCache(cacheKey);
  if (cached) return cached;

  const targetFetchUrl =
    parsed.hostname.toLowerCase() === 'r.jina.ai'
      ? parsed.href
      : `https://r.jina.ai/${encodeURIComponent(parsed.href)}`;

  const res = await fetch(targetFetchUrl, {
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Public doc fetch failed with HTTP ${res.status}.`);
  }

  const text = redactSecrets(await res.text()).trim().slice(0, MAX_DIGEST_CHARS);
  if (!text) {
    throw new Error('Fetched document was empty.');
  }

  setSessionCache(cacheKey, text);
  return text;
}

export async function fetchPublicSourceDigest(input: string): Promise<string> {
  const target = normalizeTargetInput(input);
  if (target.kind === 'repo') {
    return fetchGitHubRepoSummary(input);
  }
  return fetchPublicDocSummary(target.normalizedUrl);
}
