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
// Only value-taking options can consume the following argument. Other flags leave the ref in place.
const GIT_VALUE_OPTION =
  /(?:-[BbCco]|--(?:git-dir|work-tree|depth|deepen|shallow-since|shallow-exclude|filter|server-option|upload-pack|orphan))/
    .source;
const GIT_OPTIONS = String.raw`(?:(?:${GIT_VALUE_OPTION}\s+${GIT_ARGUMENT}|(?!${GIT_VALUE_OPTION}\s)--?[a-z][\w-]*(?:=${GIT_ARGUMENT})?)\s+)*`;
const TEMPLATE_BRANCH_COMMAND = new RegExp(
  String.raw`\bgit\s+${GIT_OPTIONS}(?:(?:fetch|pull)\s+${GIT_OPTIONS}template\s+${GIT_OPTIONS}(?:refs/heads/)?main|(?:checkout|show)\s+${GIT_OPTIONS}template/main)(?![\w/-]|\.[\w./-])`,
  'i',
);

export function checkLocal(files: ReadonlyMap<string, string>): string[] {
  return Array.from(files).flatMap(([file, contents]) =>
    contents
      .split('\n')
      .flatMap((line, index) =>
        TEMPLATE_FILE_URL.test(line) || TEMPLATE_BRANCH_COMMAND.test(line)
          ? [`${file}:${index + 1}`]
          : [],
      ),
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
