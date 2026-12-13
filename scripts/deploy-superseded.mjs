#!/usr/bin/env node
/**
 * Deploy publish guard: has a newer Deploy run for the same target taken over?
 *
 * Staging (and production) is one shared Worker: the newest dispatch is the one
 * that should end up live. Runs no longer queue behind each other for the whole
 * workflow (tests run in parallel, an older test phase is cancelled by a newer
 * one), so an older run can reach the publish step after a newer run. This
 * prints `superseded=true` when a Deploy run for the same target with a higher
 * run id is still queued/running or already succeeded; the caller then skips
 * migrate, smoke and deploy so an older commit never lands on top of a newer one.
 *
 * A newer run that failed or was cancelled does not count: the older run
 * publishes, so staging is not left further behind.
 *
 * Runs are matched by `run-name` («Deploy <target> · <ref>», deploy.yml).
 *
 * Usage (Actions):
 *   GH_TOKEN=… GITHUB_REPOSITORY=owner/repo RUN_ID=… TARGET=staging \
 *     node scripts/deploy-superseded.mjs
 */
import { appendFileSync } from 'node:fs'

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
const repo = process.env.GITHUB_REPOSITORY
const runId = Number(process.env.RUN_ID)
const target = process.env.TARGET

if (!token || !repo || !runId || !target) {
  console.error('Need GH_TOKEN, GITHUB_REPOSITORY, RUN_ID and TARGET')
  process.exit(2)
}

const res = await fetch(
  `https://api.github.com/repos/${repo}/actions/workflows/deploy.yml/runs?per_page=50`,
  {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  },
)
if (!res.ok) {
  console.error(`GitHub API ${res.status}: ${(await res.text()).slice(0, 400)}`)
  process.exit(1)
}
const { workflow_runs: runs = [] } = await res.json()

const prefix = `Deploy ${target} `
const newer = runs.filter(
  (r) =>
    r.id > runId &&
    (r.display_title || '').startsWith(prefix) &&
    (r.status !== 'completed' || r.conclusion === 'success'),
)

const line = `superseded=${newer.length ? 'true' : 'false'}`
if (newer.length) {
  const list = newer.map((r) => `${r.id} (${r.status === 'completed' ? r.conclusion : r.status}: ${r.display_title})`)
  console.log(`${line} — newer ${target} deploy: ${list.join('; ')}`)
} else {
  console.log(`${line} — no newer ${target} deploy queued, running or published`)
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`)
