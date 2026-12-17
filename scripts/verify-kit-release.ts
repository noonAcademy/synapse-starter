import { execFileSync } from 'node:child_process';
import { isNewer, parseVersion, readTemplateVersion } from '../server/kit.js';

const TEMPLATE_REPO = 'github.com/noonAcademy/synapse-starter';
const RELEASE_ENDPOINT = 'repos/noonAcademy/synapse-starter/releases/tags';
const VERSION_PATTERN = /^\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/;
const GIT_OBJECT_PATTERN = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

type Run = (program: string, args: string[]) => string;
const runCommand: Run = (program, args) =>
  execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function verifyKitRelease(
  version: string,
  installed: string | null,
  run: Run = runCommand,
): string {
  if (!VERSION_PATTERN.test(version) || !parseVersion(version)) {
    throw new Error('Supply a kit version such as 2026.12.17.3');
  }
  if (installed !== null && !isNewer(version, installed)) {
    throw new Error('Select a release newer than the installed kit');
  }
  const tag = `kit-${version}`;
  const metadata: unknown = JSON.parse(
    run('gh', ['api', '--hostname', 'github.com', `${RELEASE_ENDPOINT}/${tag}`]),
  );
  if (typeof metadata !== 'object' || metadata === null) {
    throw new Error('The kit release metadata is unavailable');
  }
  const release = metadata as Record<string, unknown>;
  if (
    release.tag_name !== tag ||
    release.immutable !== true ||
    release.prerelease !== false ||
    release.draft !== false
  ) {
    throw new Error('The selected kit release must be published, stable and immutable');
  }

  const attested = run('gh', [
    'release',
    'verify',
    tag,
    '--repo',
    TEMPLATE_REPO,
    '--format',
    'json',
    '--jq',
    '.verificationResult.statement.subject[] | select(.name == null or .name == "") | .digest | .sha1 // .sha256',
  ]);
  if (!GIT_OBJECT_PATTERN.test(attested)) throw new Error('The release attestation has no Git ID');

  run('git', ['fetch', '--no-tags', `https://${TEMPLATE_REPO}.git`, `refs/tags/${tag}`]);
  const fetched = run('git', ['rev-parse', '--verify', 'FETCH_HEAD']);
  if (!GIT_OBJECT_PATTERN.test(fetched)) throw new Error('The fetched release tag has no Git ID');
  const commit = run('git', ['rev-parse', '--verify', `${fetched}^{commit}`]);
  if (!GIT_OBJECT_PATTERN.test(commit))
    throw new Error('The attested tag does not resolve to a commit');
  if (fetched !== attested && commit !== attested) {
    throw new Error('The fetched tag does not match the release attestation');
  }
  if (run('git', ['show', `${commit}:TEMPLATE_VERSION`]) !== version) {
    throw new Error('TEMPLATE_VERSION in the verified commit does not match the release tag');
  }
  return commit;
}

if (!process.env.VITEST) {
  try {
    const version = process.argv[2] ?? '';
    console.log(verifyKitRelease(version, readTemplateVersion('TEMPLATE_VERSION')?.trim() ?? null));
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error) {
      console.error(
        'Could not verify the kit release. Check GitHub CLI access and the release tag.',
      );
    } else {
      console.error(error instanceof Error ? error.message : 'Could not verify the kit release.');
    }
    process.exitCode = 1;
  }
}
