// Agent instructions come from the installed kit. Keep live branch fetch instructions out
// of the active rulebook, bootstrap, skills, and upgrade/integration guides.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { classify, type OwnershipMap } from './check-template-version.js';

const ACTIVE_GUIDES = ['replit.md', 'AGENTS.md', 'UPGRADE.md', 'INTEGRATE.md', 'MIGRATE-SYNC.md'];
const RELEASED_SKILL_GUIDES = [
  '.agents/skills/synapse-access-control/SKILL.md',
  '.agents/skills/synapse-add-page/SKILL.md',
  '.agents/skills/synapse-arabic-rtl/SKILL.md',
  '.agents/skills/synapse-chart/SKILL.md',
  '.agents/skills/synapse-design-system/SKILL.md',
  '.agents/skills/synapse-design-system/brand.md',
  '.agents/skills/synapse-error-report/SKILL.md',
  '.agents/skills/synapse-event-design/SKILL.md',
  '.agents/skills/synapse-plan-first/SKILL.md',
  '.agents/skills/synapse-scheduled-job/SKILL.md',
  '.agents/skills/synapse-upgrade/SKILL.md',
  '.agents/skills/synapse-verify-numbers/SKILL.md',
  '.agents/skills/synapse-workflow/SKILL.md',
  'skill/SKILL.md',
];

export function knowledgeFiles(ownership: OwnershipMap): string[] {
  return [...ACTIVE_GUIDES, ...RELEASED_SKILL_GUIDES].filter(
    (file) => classify(file, ownership, 'synapse-owned') !== 'builder-owned',
  );
}

function templateKnowledgeFiles(): string[] {
  const trackedSkills = execFileSync('git', ['ls-files', '-z', '--', '.agents/skills', 'skill'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => file.endsWith('.md'));
  const unlisted = trackedSkills.filter((file) => !RELEASED_SKILL_GUIDES.includes(file));
  const absent = RELEASED_SKILL_GUIDES.filter((file) => !trackedSkills.includes(file));
  if (unlisted.length || absent.length) {
    throw new Error(
      `Update the released skill inventory for ${[...unlisted, ...absent].join(', ')}`,
    );
  }
  return [...ACTIVE_GUIDES, ...RELEASED_SKILL_GUIDES];
}

const TEMPLATE_FILE_URL =
  /https:\/\/(?:raw\.githubusercontent\.com\/noonAcademy\/synapse-starter\/|(?:api\.)?github\.com\/(?:repos\/)?noonAcademy\/synapse-starter\/(?:blob|raw|tree|contents)\/)/i;

const GIT_ARGUMENT = /(?:"[^"]*"|'[^']*'|[^\s"'`;&|()<>]+)/.source;
function gitOptions(...valueOptions: RegExp[]): string {
  const option = `(?:${valueOptions.map((pattern) => pattern.source).join('|')})`;
  return String.raw`(?:(?:${option}\s+${GIT_ARGUMENT}|(?!${option}\s)--?[a-zA-Z][\w-]*(?:=${GIT_ARGUMENT})?)\s+)*`;
}

const FETCH_VALUE_OPTIONS =
  /-[jo]|--(?:jobs|depth|deepen|shallow-since|shallow-exclude|filter|server-option|upload-pack)/;
const GLOBAL_OPTIONS = gitOptions(/-[Cc]|--(?:git-dir|work-tree)/);
const FETCH_OPTIONS = gitOptions(FETCH_VALUE_OPTIONS);
const PULL_OPTIONS = gitOptions(FETCH_VALUE_OPTIONS, /-[sX]|--strategy(?:-option)?/);
const CHECKOUT_OPTIONS = gitOptions(/-[Bb]|--orphan/);
const SHOW_OPTIONS = gitOptions(/-n|--max-count/);
const TEMPLATE_REMOTE = /(?:template|"template"|'template')/.source;

function branchOperand(ref: string): string {
  const bare = String.raw`${ref}(?![\w/-]|\.[\w./-])`;
  const quoted = `(?:"${ref}(?:[:~^][^"]*)?"|'${ref}(?:[:~^][^']*)?')`;
  const quotedEnd = /(?=$|[\s`;&|()<>,!?\]]|\.(?![\w./-]))/.source;
  return `(?:${bare}|${quoted}${quotedEnd})`;
}

const FETCH_REF = branchOperand('(?:refs/heads/)?main');
const TEMPLATE_REF = branchOperand('template/main');
const TEMPLATE_BRANCH_OPERANDS = [
  String.raw`fetch\s+${FETCH_OPTIONS}${TEMPLATE_REMOTE}\s+${FETCH_OPTIONS}${FETCH_REF}`,
  String.raw`pull\s+${PULL_OPTIONS}${TEMPLATE_REMOTE}\s+${PULL_OPTIONS}${FETCH_REF}`,
  String.raw`checkout\s+${CHECKOUT_OPTIONS}${TEMPLATE_REF}`,
  String.raw`show\s+${SHOW_OPTIONS}${TEMPLATE_REF}`,
].join('|');
const TEMPLATE_BRANCH_COMMAND = new RegExp(
  String.raw`\bgit\s+${GLOBAL_OPTIONS}(?:${TEMPLATE_BRANCH_OPERANDS})`,
  'g',
);
const CONTINUATION = /(?<!\\)(?:\\\\)*\\$/;

function problemLines(contents: string): number[] {
  const problems = new Set<number>();
  const lines = contents.split(/\r?\n/);
  const starts: { offset: number; line: number }[] = [];
  let command = '';

  for (const [index, line] of lines.entries()) {
    if (TEMPLATE_FILE_URL.test(line)) problems.add(index + 1);
    starts.push({ offset: command.length, line: index + 1 });
    if (index + 1 < lines.length && CONTINUATION.test(line)) {
      command += line.slice(0, -1);
      continue;
    }

    command += line;
    for (const match of command.matchAll(TEMPLATE_BRANCH_COMMAND)) {
      const nextStart = starts.findIndex(({ offset }) => offset > match.index);
      const start = starts.at(nextStart === -1 ? -1 : nextStart - 1);
      if (start) problems.add(start.line);
    }
    command = '';
    starts.length = 0;
  }

  return [...problems].sort((left, right) => left - right);
}

export function checkLocal(files: ReadonlyMap<string, string>): string[] {
  return Array.from(files).flatMap(([file, contents]) =>
    problemLines(contents).map((line) => `${file}:${line}`),
  );
}

export function checkGuideFiles(files: readonly string[]): string[] {
  const sources = new Map<string, string>();
  const missing: string[] = [];
  for (const file of files) {
    try {
      sources.set(file, readFileSync(file, 'utf8'));
    } catch (error) {
      if (!(error instanceof Error) || (error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error;
      missing.push(`Missing managed guide ${file}`);
    }
  }
  const policyProblems = checkLocal(sources).map(
    (problem) => `${problem} draws instructions from a remote file or branch`,
  );
  return [...missing, ...policyProblems];
}

if (!process.env.VITEST) {
  const files = process.argv.includes('--check-template-inventory')
    ? templateKnowledgeFiles()
    : knowledgeFiles(JSON.parse(readFileSync('.synapse/ownership.json', 'utf8')) as OwnershipMap);
  const problems = checkGuideFiles(files);
  for (const problem of problems) {
    console.error(`[check-live-urls] ${problem}`);
  }
  if (problems.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(`[check-live-urls] local kit instructions verified across ${files.length} files`);
  }
}
