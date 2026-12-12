#!/usr/bin/env node
/**
 * Deploy gate helper: should we skip typecheck/lint/npm test/runtime?
 *
 * Prints `skip=true` when this SHA already has a completed CI `verify` job
 * whose «Unit and SQL tests» step concluded **success** (not skipped/lite).
 * Otherwise `skip=false` (run the suite again).
 *
 * The deploy is usually dispatched right after the merge, when the CI run for
 * the same SHA is still queued or running. Instead of answering `skip=false`
 * and repeating the whole suite, this waits for that run:
 *   - CI_WAIT_MINUTES (default 20): how long to wait for a run in progress;
 *   - CI_APPEAR_SECONDS (default 60): how long to wait for a run to show up
 *     when none exists yet for the SHA;
 *   - CI_POLL_SECONDS (default 15): interval between checks.
 * A run in progress whose «Unit and SQL tests» step was already skipped
 * (lite/panel verify) is not worth waiting for.
 *
 * Usage (Actions):
 *   GH_TOKEN=… GITHUB_REPOSITORY=owner/repo SHA=… node scripts/ci-deploy-tests-already-green.mjs
 *
 * Writes to $GITHUB_OUTPUT when set; always logs the decision.
 */
import { appendFileSync } from 'node:fs'

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
const repo = process.env.GITHUB_REPOSITORY
const sha = process.env.SHA

if (!token || !repo || !sha) {
  console.error('Need GH_TOKEN, GITHUB_REPOSITORY, and SHA')
  process.exit(2)
}

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
}

async function gh(path) {
  const res = await fetch(`https://api.github.com${path}`, { headers })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`GitHub API ${res.status} ${path}: ${body.slice(0, 400)}`)
  }
  return res.json()
}

function emit(skip, reason) {
  const line = `skip=${skip ? 'true' : 'false'}`
  console.log(`${line} — ${reason}`)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`)
  }
}

const num = (name, fallback) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v >= 0 ? v : fallback
}
const waitMs = num('CI_WAIT_MINUTES', 20) * 60_000
const appearMs = num('CI_APPEAR_SECONDS', 60) * 1000
const pollMs = Math.max(1, num('CI_POLL_SECONDS', 15)) * 1000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const short = sha.slice(0, 7)

/** 'success' | 'skipped' | 'pending' | 'other' for the verify job's unit step of one run. */
async function unitStep(run) {
  const jobs = await gh(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=50`)
  const verify = (jobs.jobs || []).find((j) => j.name === 'verify')
  if (!verify) return 'pending'
  const unit = (verify.steps || []).find((s) => s.name === 'Unit and SQL tests')
  if (unit?.conclusion === 'skipped') return 'skipped'
  if (verify.status !== 'completed') return 'pending'
  if (verify.conclusion === 'success' && unit?.conclusion === 'success') return 'success'
  return 'other'
}

/**
 * One look at the CI runs of this SHA.
 * → { skip: true, reason } | { skip: false, reason } | { wait: true, reason }
 */
async function check() {
  const runs = await gh(
    `/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&per_page=20`,
  )
  const all = runs.workflow_runs || []
  if (!all.length) return { none: true, reason: `no CI workflow run for ${short}` }

  const waiting = []
  for (const run of all) {
    if (run.status === 'completed') {
      if (run.conclusion !== 'success') continue
      const unit = await unitStep(run)
      if (unit === 'success') {
        return { skip: true, reason: `CI run ${run.id}: verify «Unit and SQL tests» success` }
      }
      if (unit === 'skipped') {
        console.log(`CI run ${run.id}: Unit and SQL tests skipped (lite/panel verify) — keep looking`)
      }
      continue
    }
    // queued / in_progress / waiting / pending
    const unit = await unitStep(run)
    if (unit === 'skipped') {
      console.log(`CI run ${run.id} (${run.status}): Unit and SQL tests skipped — not waiting for it`)
      continue
    }
    waiting.push(run.id)
  }
  if (waiting.length) return { wait: true, reason: `CI run ${waiting.join(', ')} still running for ${short}` }
  return { skip: false, reason: `no CI verify with Unit and SQL tests success for ${short}` }
}

const started = Date.now()
for (;;) {
  const r = await check()
  const elapsed = Date.now() - started
  if (r.skip === true || r.skip === false) {
    emit(r.skip, r.reason)
    break
  }
  const limit = r.none ? appearMs : waitMs
  if (elapsed + pollMs > limit) {
    emit(false, `${r.reason} after ${Math.round(elapsed / 1000)}s — not waiting longer`)
    break
  }
  console.log(`${r.reason} — waiting (${Math.round(elapsed / 1000)}s)`)
  await sleep(pollMs)
}
