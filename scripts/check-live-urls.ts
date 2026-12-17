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

const REMOTE_INSTRUCTIONS =
  /https:\/\/(?:raw\.githubusercontent\.com\/noonAcademy\/synapse-starter\/|(?:api\.)?github\.com\/(?:repos\/)?noonAcademy\/synapse-starter\/(?:blob|raw|tree|contents)\/)|git\s+(?:(?:fetch|pull)\s+template\s+(?:refs\/heads\/)?main|(?:checkout|show)\s+template\/main)/i;

export function checkLocal(files: ReadonlyMap<string, string>): string[] {
  return Array.from(files).flatMap(([file, contents]) =>
    contents
      .split('\n')
      .flatMap((line, index) => (REMOTE_INSTRUCTIONS.test(line) ? [`${file}:${index + 1}`] : [])),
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
