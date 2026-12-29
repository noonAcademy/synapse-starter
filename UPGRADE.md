# UPGRADE.md — Upgrade a clone of this template to the current kit

This guide is for an **AI coding agent** upgrading an app that was **cloned from
`synapse-starter`** and has since diverged: the builder — almost always non-technical — has
built their own pages, queries, and spec on top of the scaffolding. The greenfield path
(fresh clone) and the existing-app path ([`INTEGRATE.md`](INTEGRATE.md)) are not this. Here
you are a **mechanic servicing someone's car, not redesigning it**.

**A clone is NOT a fork.** You never `git merge` from the template, never rebase onto it,
never diff-and-apply wholesale. Upgrades are **recipe-driven per version**: each
[`UPGRADES.md`](UPGRADES.md) entry says exactly what to copy, run, and edit, and the
ownership map ([`.synapse/ownership.json`](.synapse/ownership.json), prose in AGENTS.md
"Who owns what") says what you may touch at all.

## The prime directive

**Every change is additive and reversible, and the builder's app is sacred.** All work
happens on a branch (or, on Replit without git, immediately after a checkpoint you can roll
back to). The app must keep booting at every step. **Builder-owned paths are untouchable** —
their pages, their `SPEC.md`, their queries, anything the template doesn't ship. And you
**NEVER push to the template repo** — the `template` remote is read-only, forever.

The only boot/verify exception is an active pending-entry compatibility group: files in the verified release
may intentionally be incomplete between its recipes, so health is required on the final assembled
tree, never the temporary states inside the group.

## Ownership in one breath

- **Synapse-owned** → copy freely from the template (overwrites, additions, deletions).
  But a pattern like `server/**` claims only files the template actually ships — a file the
  builder created under it is builder-owned, full stop.
- **Shared** (`package.json`, `server/index.ts`, the two registries, `theme.css`,
  `client/index.html`, `.replit`, the lockfile) → only the guided edits an entry spells
  out, always preserving the builder's additions. The lockfile is regenerated, never copied.
- **Builder-owned** (everything under `client/app/` and `server/queries/` except the map's
  explicit exceptions, `SPEC.md`, anything unclaimed) → never edit, never delete. Creating
  a file at a path the clone doesn't have is the one permitted write.

When in doubt about a path: it's builder-owned. Skip it and flag it in the report.

## Pre-flight gates — check in order, STOP if one fails

- [ ] **Gate 1 — Version control.** `git` is available and the working tree is **clean**
  (commit or stash first — the rollback story depends on it). No git at all? `git init` +
  commit everything as `pre-upgrade snapshot` before anything else. Then create the work
  branch: `git checkout -b kit-upgrade/<today>`.

- [ ] **Gate 2 — The app is healthy BEFORE you start.** A broken app gets **fixed first,
  not upgraded** — otherwise you can't tell your breakage from theirs.
  - If `npm run verify` exists: it must be green.
  - If it doesn't exist yet (clones that predate the verify tooling): the gate is
    **the app boots** (`npm run start` logs `[synapse-starter] listening`, secrets or not)
    **and `npx tsc --noEmit` passes**.
  - Known exception: a pre-vendoring clone with no `node_modules` can't even
    `npm install` without a `GITHUB_TOKEN`. If install is the only thing failing, and it's
    failing on GitHub Packages auth, proceed — the vendoring step of the catch-up entry is
    the cure — and run this gate's boot check immediately after that entry's install step.
  - Known exception: Replit blocks package versions with known vulnerabilities, so an older
    lockfile can fail `npm install` with a 403. If that 403 is the only failure, do Gate 3 next,
    then follow the [blocked dependency repair](UPGRADES.md#blocked-dependency-repair) in the
    verified release's `UPGRADES.md`. It runs this gate in full before any pending entry starts.
    If it does not cover the package, stop and report it.

- [ ] **Gate 3 — Verify and pin an immutable release.** Select the desired stable version
  from the [template releases](https://github.com/noonAcademy/synapse-starter/releases). Use an
  authenticated GitHub CLI that supports `gh release verify`. Match the selected tag
  `kit-<version>` to its verified Git object and check that the peeled commit contains the same
  version in `TEMPLATE_VERSION` before reading any release instructions or changing clone files.
  Record the tag and full commit in the upgrade report and keep using that commit if interrupted.

  Choose one verification method before you start:

  - **Local verifier**: when `scripts/verify-kit-release.ts` exists and
    `node_modules/.bin/tsx -e 0` succeeds. Run
    `npx --no-install tsx scripts/verify-kit-release.ts <version>` from the clone root and use its
    output as `KIT_COMMIT`.
  - **Shell commands**: when the clone has no verifier, or its dependencies are not installed (for
    example after a blocked `npm install`). First compare the selected version with the clone's
    `TEMPLATE_VERSION` numerically, part by part, and continue only if it is newer; a missing file
    counts as older. Then run the [shell verification commands](#verify-the-release-source) inside
    the existing clone. They make the same release, attestation and version checks.

  Set `KIT_COMMIT` to the recorded full hash in each new shell.

  Stop if any step fails, or if the selected version is not newer than the clone's installed kit.
  A failed verification is final: never retry it with the other method.
  Fetch and verification do not install or execute kit code. A clone's `origin` should point to
  the builder's repository. If it still points to the template, rename it to `template` before
  upgrading to prevent accidental pushes. You can fetch a release from the canonical URL without
  creating a remote, and an upgrade never pushes to the template.

## Fresh release setup

Use this path to start a new app or copy SDK files into an existing non-Synapse app. Pick a
published stable kit from the [template releases](https://github.com/noonAcademy/synapse-starter/releases).
Start in a new local directory and initialize a temporary Git repository:

```sh
git init synapse-release-check
cd synapse-release-check
```

Run the [shell verification commands](#verify-the-release-source) below. They verify the selected
release without an installed-version comparison. After they pass, run
`git switch --detach "${KIT_COMMIT:?}"` to check out the verified source. Use that revision to
create the separate new app repository or copy the SDK files required by your integration.

### Verify the release source

Run these commands from the initialized Git directory with an authenticated GitHub CLI that supports
`gh release verify`. Set `kit_version` to the numeric version you selected. Stop if any command
fails. These steps only fetch and verify Git objects.

```sh
kit_version=2026.12.17.3
kit_tag="kit-$kit_version"
kit_repo=github.com/noonAcademy/synapse-starter
immutable=$(gh api --hostname github.com "repos/noonAcademy/synapse-starter/releases/tags/$kit_tag" \
  --jq '.immutable == true and .draft == false and .prerelease == false') &&
test "$immutable" = true &&
attested=$(gh release verify "$kit_tag" --repo "$kit_repo" --format json \
  --jq '.verificationResult.statement.subject[] | select(.name == null or .name == "") | .digest | .sha1 // .sha256') &&
git fetch --no-tags "https://$kit_repo.git" "refs/tags/$kit_tag" &&
fetched=$(git rev-parse --verify FETCH_HEAD) &&
KIT_COMMIT=$(git rev-parse --verify "${fetched}^{commit}") &&
{ test "$attested" = "$fetched" || test "$attested" = "$KIT_COMMIT"; } &&
test "$(git show "${KIT_COMMIT:?}:TEMPLATE_VERSION")" = "$kit_version"
```

## The loop

1. **Read the local version.** `TEMPLATE_VERSION` at the repo root. **Missing file =
   pre-versioning clone** — your pending list starts at the oldest entry in `UPGRADES.md`
   (the catch-up entry is written for exactly this).
2. **Read the verified release's `UPGRADES.md` and ownership map** using
   `git show "${KIT_COMMIT:?}:UPGRADES.md"` and `git show "${KIT_COMMIT:?}:.synapse/ownership.json"`.
   Check the clone's installed ownership map as well. Keep an existing builder-owned path unless
   the builder explicitly approves the ownership change. Older instructions that name a template
   branch or say to fetch live mean the verified commit throughout this upgrade.
   Apply the verified release's [guide ownership rules](UPGRADES.md#guide-ownership-for-pending-recipes)
   to every pending guide copy and check, including entries outside an active compatibility group.
   Pending = entries **newer than local**. Compare versions numerically, part by part
   (`2026.07.16` → `[2026, 7, 16]`; a `.N` suffix is a fourth part; missing parts are 0).
   Never compare as strings.
3. **Check `UPGRADES.md` for an active pending-entry compatibility group.** A single-hop copy
   always lands the file from the verified release commit, regardless of the version named in the
   entry. A later release may therefore declare that a consecutive set of pending recipes must be
   applied atomically when current files depend on a later entry in that set.
   - Apply entries before the group normally.
   - Inside the group, follow every pending recipe oldest → newest, including its commands and
     guided edits, except only the steps the group explicitly marks as superseded. Do **not** run
     intermediate verification, change `TEMPLATE_VERSION`, or commit between grouped entries.
   - After all grouped recipes are present, run their Verify sections oldest → newest against the
     final working tree. Skip or replace only the checks named by the group; every other red still
     means **STOP**. Then set `TEMPLATE_VERSION` to the newest grouped entry, run the group's
     deferred version/release checks, and commit the group once. List every grouped version in the
     upgrade report.
4. **Apply other pending entries oldest → newest.** For each entry:
   - Follow its recipe steps **in order**. Every step is an "ensure" — if its guard says
     the clone already has it, skip it. Copies come from the one verified commit
     (`git checkout "${KIT_COMMIT:?}" -- <path>`); that's the single-hop rule, so a copy step
     repeated by a later entry is a harmless no-op.
   - Run the entry's **Verify** section (or `npm run verify` once it exists). **Any red:
     STOP.** Fix only what the upgrade itself broke; if the failure is pre-existing or
     unclear, roll back to the branch point and report instead.
   - If an install in a recipe or group fails only because Replit blocks a package with a 403, use
     the [blocked dependency repair](UPGRADES.md#blocked-dependency-repair).
   - On green: set `TEMPLATE_VERSION` to that entry's version and commit the entry as one
     commit (`kit upgrade: <version>`). A later failure then resumes from here, not from
     scratch.
5. **Never widen the blast radius.** If a recipe step conflicts with something the builder
   built (a copy target they modified, a guided edit that won't reconcile), do **not**
   force it: skip the step, keep their version, note it in the report. An imperfect upgrade
   that respects the app beats a perfect one that breaks it.

## End state — all of these, observed not assumed

- [ ] `TEMPLATE_VERSION` equals the newest applied entry.
- [ ] `npm run verify` green.
- [ ] The app boots — with and without secrets set.
- [ ] `git status` clean, work committed on the upgrade branch.
- [ ] Builder-owned paths byte-identical to the branch point
  (`git diff <branch-point> -- client/app server/queries SPEC.md` shows only files the
  recipes were allowed to create).

Then write the report:

```markdown
# Kit upgrade report — <app name>

- **From → to:** <old TEMPLATE_VERSION or "pre-versioning"> → <new>
- **Entries applied:** <versions, one line each: what it brought this app>
- **Steps skipped (already satisfied):** <ensure-guards that short-circuited>
- **Steps skipped (conflict — kept the builder's version):** <path: why — none is the goal>
- **Flagged for the builder:** <optional follow-ups, e.g. shell footer link; secrets to
  delete/add per the entries — GITHUB_TOKEN, GOOGLE_CLIENT_ID out; APP_* in for deploys>
- **Verify:** green (secret scan · typecheck · lint · tests) · boots with/without secrets
```

## Rollback

Trivial by construction: the branch (or Replit checkpoint) IS the rollback. Nothing outside
the working tree is modified — no secrets were changed, and the template repo was never
written to. Drop the branch, or restore the checkpoint, and the app is exactly what it was.
