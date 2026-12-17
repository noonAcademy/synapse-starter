// Agent instructions come from the installed kit. Keep live branch fetch instructions out
// of the active rulebook, bootstrap, skills, and upgrade/integration guides.
import { readdirSync, readFileSync } from 'node:fs';

export function knowledgeFiles(): string[] {
  const skills = readdirSync('.agents/skills', { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const directory = `.agents/skills/${entry.name}`;
      return readdirSync(directory)
        .filter((file) => file.endsWith('.md'))
        .map((file) => `${directory}/${file}`);
    });
  return [
    'replit.md',
    'AGENTS.md',
    'skill/SKILL.md',
    'UPGRADE.md',
    'INTEGRATE.md',
    'MIGRATE-SYNC.md',
    ...skills,
  ];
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

if (!process.env.VITEST) {
  const files = knowledgeFiles();
  const problems = checkLocal(new Map(files.map((file) => [file, readFileSync(file, 'utf8')])));
  for (const problem of problems) {
    console.error(`[check-live-urls] ${problem} draws instructions from a remote file or branch`);
  }
  if (problems.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(`[check-live-urls] local kit instructions verified across ${files.length} files`);
  }
}
