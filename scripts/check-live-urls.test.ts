import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkGuideFiles, checkLocal, knowledgeFiles } from './check-live-urls.js';

const ownership = {
  synapseOwned: [
    'replit.md',
    'AGENTS.md',
    'UPGRADE.md',
    'INTEGRATE.md',
    'MIGRATE-SYNC.md',
    '.agents/skills/**',
    'skill/**',
  ],
  shared: [],
  builderOwned: [],
};

describe('installed kit instructions', () => {
  it('reports a missing managed guide and checks the remaining guides', () => {
    const directory = mkdtempSync(join(tmpdir(), 'synapse-guides-'));
    const missing = join(directory, 'brand.md');
    const guide = join(directory, 'AGENTS.md');
    try {
      writeFileSync(
        guide,
        'See https://github.com/noonAcademy/synapse-starter/blob/main/AGENTS.md',
      );
      expect(checkGuideFiles([missing, guide])).toEqual([
        `Missing managed guide ${missing}`,
        `${guide}:1 draws instructions from a remote file or branch`,
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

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

  it('allows a released skill to reference a different repository', () => {
    const files = new Map([
      [
        '.agents/skills/synapse-design-system/brand.md',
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

  it.each([
    'git fetch --depth=1 template main',
    'git fetch --no-tags --depth 1 template refs/heads/main',
    'git fetch --jobs 4 template main',
    'git fetch -j 4 template main',
    `git fetch --jobs 4 "template" 'main'`,
    `git fetch 'template' "refs/heads/main"`,
    'git -C "kit checkout" fetch template --depth=1 main',
    'git pull --ff-only template main',
    `git pull --ff-only 'template' "main"`,
    'git pull -s ort template main',
    'git pull -S template main',
    'git pull -X renormalize template main',
    'git pull --strategy ort template main',
    'git pull --strategy-option renormalize template main',
    'git checkout --force template/main -- UPGRADE.md',
    'git checkout -b upgrade-draft template/main',
    'git checkout -B upgrade-draft template/main',
    'git checkout --force "template/main" -- UPGRADE.md',
    `git checkout -B "upgrade-draft" 'template/main'`,
    'git show --no-color template/main:UPGRADE.md',
    'git -c color.ui=never show -c template/main:UPGRADE.md',
    'git show -c template/main:UPGRADE.md',
    'git show template/main:UPGRADE.md',
    'git show "template/main:UPGRADE.md"',
    "git show 'template/main:docs/Upgrade guide.md'",
  ])('rejects a template main ref in %s', (command) => {
    expect(checkLocal(new Map([['UPGRADE.md', `Use \`${command}\`.`]]))).toEqual(['UPGRADE.md:1']);
  });

  it.each([
    'git fetch --depth 1 builder main',
    'git fetch --jobs 4 builder main',
    'git fetch --no-tags template refs/tags/kit-2026.12.17.3',
    `git fetch 'builder' "main"`,
    `git fetch 'template' "refs/tags/kit-2026.12.17.3"`,
    'git pull --strategy ort builder main',
    'git show --no-color template/main-notes',
    'git show --no-color template/main.notes',
    'git show "template/main.notes:UPGRADE.md"',
    "git show 'template/main-notes:UPGRADE.md'",
    'git show "template/main".notes',
    'git show --no-color "$KIT_COMMIT:UPGRADE.md"',
    'git -c color.ui=never show -c HEAD:UPGRADE.md',
    'git checkout -- template/main',
    'git checkout -- "template/main"',
  ])('accepts a non-template-main operand in %s', (command) => {
    expect(checkLocal(new Map([['UPGRADE.md', `Use \`${command}\`.`]]))).toEqual([]);
  });

  it('reports the start of each continued command and the physical line of a file URL', () => {
    const guide = [
      'Guide',
      '```sh',
      'git fetch \\',
      '  --jobs 4 \\',
      `  "template" 'main' && \\`,
      '  git sh\\',
      'ow -c template/main:UPGRADE.md',
      '```',
      'Read https://github.com/noonAcademy/synapse-starter/blob/main/UPGRADE.md',
    ].join('\r\n');
    expect(checkLocal(new Map([['UPGRADE.md', guide]]))).toEqual([
      'UPGRADE.md:3',
      'UPGRADE.md:6',
      'UPGRADE.md:9',
    ]);
  });

  it('treats a literal trailing backslash and ordinary line breaks as separate lines', () => {
    const guide = ['git fetch \\\\', '  template main', 'git fetch', '  template main'].join('\n');
    expect(checkLocal(new Map([['UPGRADE.md', guide]]))).toEqual([]);
  });

  it('covers the bootstrap, active upgrade and integration guides, and every skill', () => {
    const files = knowledgeFiles(ownership);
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

  it('selects released skill guides with more specific builder and shared exceptions', () => {
    const checkedGuide = '.agents/skills/synapse-design-system/SKILL.md';
    const builderOverride = '.agents/skills/synapse-design-system/brand.md';
    const sharedOverride = '.agents/skills/synapse-chart/SKILL.md';
    const adjacentBuilderGuide = '.agents/skills/synapse-design-system/team-notes.md';
    const separateBuilderSkill = '.agents/skills/app-style/SKILL.md';
    const files = new Map(
      [
        checkedGuide,
        builderOverride,
        sharedOverride,
        adjacentBuilderGuide,
        separateBuilderSkill,
      ].map((file) => [
        file,
        'Read https://github.com/noonAcademy/synapse-starter/blob/main/AGENTS.md',
      ]),
    );
    const released = knowledgeFiles({
      ...ownership,
      shared: [sharedOverride],
      builderOwned: [builderOverride],
    });
    const selected = new Map(Array.from(files).filter(([file]) => released.includes(file)));
    expect(checkLocal(selected)).toEqual([`${checkedGuide}:1`]);
    expect(knowledgeFiles(ownership)).toContain(builderOverride);
  });

  it('honors builder ownership for root guides and still checks released root guides', () => {
    const files = new Map([
      ['AGENTS.md', 'See https://github.com/noonAcademy/synapse-starter/blob/main/AGENTS.md'],
      ['replit.md', 'See https://github.com/noonAcademy/synapse-starter/blob/main/replit.md'],
    ]);
    const released = knowledgeFiles({
      ...ownership,
      synapseOwned: ownership.synapseOwned.filter((file) => file !== 'AGENTS.md'),
      builderOwned: ['AGENTS.md'],
    });
    expect(
      checkLocal(new Map(Array.from(files).filter(([file]) => released.includes(file)))),
    ).toEqual(['replit.md:1']);
  });

  it('does not try to read unassigned, shared, or builder-owned guides when missing', () => {
    const released = knowledgeFiles({
      synapseOwned: [],
      shared: ['INTEGRATE.md'],
      builderOwned: ['AGENTS.md'],
    });
    expect(released).toEqual([]);
    expect(checkGuideFiles(released)).toEqual([]);
  });
});
