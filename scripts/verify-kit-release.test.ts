import { describe, expect, it, vi } from 'vitest';
import { verifyKitRelease } from './verify-kit-release.js';

const version = '2026.12.16.5';
const tag = `kit-${version}`;
const tagObject = 'a'.repeat(40);
const commit = 'b'.repeat(40);
const metadata = { tag_name: tag, immutable: true, draft: false, prerelease: false };

function mockRelease(release: unknown, values: string[] = []) {
  const run = vi.fn<(program: string, args: string[]) => string>();
  for (const value of [JSON.stringify(release), ...values]) run.mockReturnValueOnce(value);
  return run;
}

describe('verified kit release', () => {
  it('checks the published release, attests its fetched tag, and returns the exact commit', () => {
    const run = mockRelease(metadata, [tagObject, '', tagObject, commit, version]);
    expect(verifyKitRelease(version, '2026.12.16', run)).toBe(commit);
    expect(run.mock.calls[2]).toEqual([
      'git',
      [
        'fetch',
        '--no-tags',
        'https://github.com/noonAcademy/synapse-starter.git',
        `refs/tags/${tag}`,
      ],
    ]);
    expect(run.mock.calls.at(-1)).toEqual(['git', ['show', `${commit}:TEMPLATE_VERSION`]]);
  });

  it.each([
    { ...metadata, immutable: false },
    { ...metadata, draft: true },
    { ...metadata, prerelease: true },
    { ...metadata, tag_name: 'kit-2026.12.16.3' },
  ])('rejects unpublished, mutable, or different releases before fetching', (release) => {
    const run = mockRelease(release);
    expect(() => verifyKitRelease(version, '2026.12.16', run)).toThrow(
      'published, stable and immutable',
    );
    expect(run).toHaveBeenCalledOnce();
  });

  it('does not read release files when the fetched tag does not match the attestation', () => {
    const run = mockRelease(metadata, [tagObject, '', commit, commit]);
    expect(() => verifyKitRelease(version, '2026.12.16', run)).toThrow('does not match');
    expect(run).toHaveBeenCalledTimes(5);
  });

  it('also accepts an attestation of the commit peeled from an annotated tag', () => {
    const run = mockRelease(metadata, [commit, '', tagObject, commit, version]);
    expect(verifyKitRelease(version, null, run)).toBe(commit);
  });

  it('stops on missing attestation or version drift', () => {
    expect(() => verifyKitRelease(version, null, mockRelease(metadata, ['']))).toThrow('no Git ID');
    const run = mockRelease(metadata, [tagObject, '', tagObject, commit, '2026.12.16.3']);
    expect(() => verifyKitRelease(version, null, run)).toThrow('does not match the release tag');
  });

  it('won’t select an installed or older kit', () => {
    const run = mockRelease(metadata);
    expect(() => verifyKitRelease(version, '2026.12.16.10', run)).toThrow('newer');
    expect(() => verifyKitRelease(version, version, run)).toThrow('newer');
    expect(run).not.toHaveBeenCalled();
  });
});
