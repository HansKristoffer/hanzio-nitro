export function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
  return {
    ok: proc.exitCode === 0,
    stdout: proc.stdout.toString('utf8').trim(),
    stderr: proc.stderr.toString('utf8').trim(),
  };
}

export function getHeadGitSha(cwd: string): string {
  const res = runGit(cwd, ['rev-parse', 'HEAD']);
  if (!res.ok || !res.stdout) {
    throw new Error(`Unable to determine git HEAD SHA in ${cwd}: ${res.stderr}`);
  }
  return res.stdout;
}

export function checkGitAncestry(
  cwd: string,
  ancestorSha: string,
  descendantRef = 'HEAD',
): 'ancestor' | 'diverged' | 'missing-object' {
  const exists = runGit(cwd, ['cat-file', '-e', `${ancestorSha}^{commit}`]);
  if (!exists.ok) return 'missing-object';
  const check = runGit(cwd, ['merge-base', '--is-ancestor', ancestorSha, descendantRef]);
  return check.ok ? 'ancestor' : 'diverged';
}

/** Without the whole history of `commit`, git can miss that another commit is in it. */
export function hasFullHistory(cwd: string, commit: string): boolean {
  return (
    runGit(cwd, ['cat-file', '-e', `${commit}^{commit}`]).ok &&
    runGit(cwd, ['rev-parse', '--is-shallow-repository']).stdout === 'false'
  );
}

export function hasImpactChanges(
  cwd: string,
  base: string,
  head: string,
  impactPaths: readonly string[],
): boolean {
  const diff = runGit(cwd, ['diff', '--name-only', `${base}...${head}`]);
  if (!diff.ok) {
    // Fallback to two-dot diff if merge-base is unavailable.
    const twoDot = runGit(cwd, ['diff', '--name-only', base, head]);
    if (!twoDot.ok) return true;
    return matchAnyPrefix(twoDot.stdout.split('\n'), impactPaths);
  }
  return matchAnyPrefix(diff.stdout.split('\n'), impactPaths);
}

function matchAnyPrefix(files: readonly string[], prefixes: readonly string[]): boolean {
  const normalizedPrefixes = prefixes.map((p) => p.replace(/^\.?\//, '').replace(/\/+$/, ''));
  for (const file of files) {
    const trimmed = file.trim().replace(/^\.?\//, '');
    if (!trimmed) continue;
    for (const prefix of normalizedPrefixes) {
      if (trimmed === prefix || trimmed.startsWith(`${prefix}/`)) {
        return true;
      }
    }
  }
  return false;
}
