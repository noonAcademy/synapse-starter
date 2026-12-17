import { describe, expect, it } from 'vitest';
import { checkLocal, knowledgeFiles } from './check-live-urls.js';

describe('installed kit instructions', () => {
  it('accepts local guides and a link to the release catalog', () => {
    expect(
      checkLocal(
        new Map([
          ['replit.md', 'Read the local [rulebook](AGENTS.md).'],
          ['UPGRADE.md', 'See https://github.com/noonAcademy/synapse-starter/releases.'],
        ]),
      ),
    ).toEqual([]);
  });

  it('allows a builder skill to reference a different repository', () => {
    const files = new Map([
      [
        '.agents/skills/app-style/SKILL.md',
        'See https://raw.githubusercontent.com/example/team-guide/main/style.md and https://raw.githubusercontent.com/noonAcademy/synapse-starter-examples/main/README.md',
      ],
    ]);
    expect(checkLocal(files)).toEqual([]);
  });

  it('rejects a live file URL or branch checkout at the line where it appears', () => {
    const files = new Map([
      [
        'AGENTS.md',
        'Rulebook\nFetch https://raw.githubusercontent.com/noonAcademy/synapse-starter/main/AGENTS.md',
      ],
      ['replit.md', 'Read https://github.com/noonAcademy/synapse-starter/blob/main/AGENTS.md'],
      [
        'UPGRADE.md',
        'Run git fetch template main.\nThen git checkout template/main -- server/kit.ts.',
      ],
      [
        'INTEGRATE.md',
        'Fetch https://api.github.com/repos/noonAcademy/synapse-starter/contents/AGENTS.md',
      ],
    ]);
    expect(checkLocal(files)).toEqual([
      'AGENTS.md:2',
      'replit.md:1',
      'UPGRADE.md:1',
      'UPGRADE.md:2',
      'INTEGRATE.md:1',
    ]);
  });

  it('covers the bootstrap, active upgrade and integration guides, and every skill', () => {
    const files = knowledgeFiles();
    expect(files).toContain('replit.md');
    expect(files).toContain('AGENTS.md');
    expect(files).toContain('UPGRADE.md');
    expect(files).toContain('INTEGRATE.md');
    expect(files).toContain('skill/SKILL.md');
    expect(files).toContain('.agents/skills/synapse-design-system/brand.md');
    expect(
      files.filter((file) => file.startsWith('.agents/skills/')).length,
    ).toBeGreaterThanOrEqual(11);
  });
});
