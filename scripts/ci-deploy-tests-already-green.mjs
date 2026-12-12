#!/usr/bin/env node
/**
 * Deploy gate helper: should we skip typecheck/lint/npm test/runtime?
 *
 * Prints `skip=true` when this SHA already has a completed CI `verify` job
 * whose «Unit and SQL tests» step concluded **success**, or when it is a
 * docs/site/help-only commit on main (CI took the lite path, «Lite verify
 * smoke» success) on top of such a commit: the walk follows first parents over
 * lite pushes to main, at most CI_LITE_CHAIN_MAX (30), until the commit whose
 * tests ran. The lite verdict is the CI's own (scope step in ci.yml); there is
 * no second list of paths here. A panel-only PR verify never counts.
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

const maxLite = num('CI_LITE_CHAIN_MAX', 30)
const step = (job, name) => (job.steps || []).find((s) => s.name === name)

/**
 * What the CI runs of one commit say about it:
 *   'green' — a finished run whose verify ran «Unit and SQL tests» with success;
 *   'lite'  — a finished push run on main that took the lite path («Lite verify
 *             smoke» success): the push changed only docs/site/help/meta, so the
 *             tested tree is the parent's;
 *   'wait'  — a run that may still become one of the two is queued or running;
 *   'none'  — no CI run at all;
 *   'no'    — anything else (failed, cancelled, panel-only PR verify, …).
 */
async function verdict(commit) {
  const runs = await gh(
    `/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(commit)}&per_page=20`,
  )
  const all = runs.workflow_runs || []
  if (!all.length) return { kind: 'none' }

  let lite = null
  const waiting = []
  for (const run of all) {
    const done = run.status === 'completed'
    if (done && run.conclusion !== 'success') continue
    const onMain = run.event === 'push' && run.head_branch === 'main'
    const jobs = await gh(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=50`)
    const verify = (jobs.jobs || []).find((j) => j.name === 'verify')
    const unit = verify && step(verify, 'Unit and SQL tests')
    if (done) {
      if (verify?.conclusion !== 'success') continue
      if (unit?.conclusion === 'success') return { kind: 'green', run: run.id }
      if (onMain && step(verify, 'Lite verify smoke')?.conclusion === 'success') lite = run.id
      continue
    }
    // queued / in_progress: a run that already skipped the unit step can only
    // end as lite, and that only counts for a push to main.
    if (unit?.conclusion === 'skipped' && !onMain) {
      console.log(`CI run ${run.id} (${run.status}): Unit and SQL tests skipped — not waiting for it`)
      continue
    }
    waiting.push(run.id)
  }
  if (waiting.length) return { kind: 'wait', run: waiting.join(', ') }
  if (lite) return { kind: 'lite', run: lite }
  return { kind: 'no' }
}

/**
 * One look at this SHA, walking back over lite commits on main to the commit
 * whose tests actually ran.
 * → { skip: true|false, reason } | { wait: true, reason } | { none: true, reason }
 */
async function check() {
  let commit = sha
  const chain = []
  for (let depth = 0; depth <= maxLite; depth++) {
    const at = commit.slice(0, 7)
    const v = await verdict(commit)
    const via = chain.length ? ` (same tested tree as ${short}: ${chain.join(' → ')} lite on main)` : ''
    if (v.kind === 'green') {
      return { skip: true, reason: `CI run ${v.run} on ${at}: verify «Unit and SQL tests» success${via}` }
    }
    if (v.kind === 'wait') return { wait: true, reason: `CI run ${v.run} still running for ${at}${via}` }
    if (v.kind === 'none' && depth === 0) return { none: true, reason: `no CI workflow run for ${short}` }
    if (v.kind !== 'lite') {
      return { skip: false, reason: `no CI verify with Unit and SQL tests success for ${at}${via}` }
    }
    console.log(`CI run ${v.run} on ${at}: lite verify on main — looking at its parent`)
    chain.push(at)
    const parents = (await gh(`/repos/${repo}/commits/${commit}`)).parents || []
    if (!parents.length) break
    commit = parents[0].sha
  }
  return { skip: false, reason: `no tested commit within ${maxLite} lite commits before ${short}` }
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
