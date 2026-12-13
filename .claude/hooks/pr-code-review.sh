#!/usr/bin/env bash
# PostToolUse (Bash): quando a sessão acaba de abrir um PR com `gh pr create`,
# pede à própria sessão que rode o /code-review nesse PR.
# Entrada: JSON do hook no stdin. Saída: JSON com additionalContext, ou nada.
set -euo pipefail

input="$(cat)"
cmd="$(jq -r '.tool_input.command // ""' <<<"$input")"

# Só reage a `gh pr create` (o `if` do settings já filtra; isto cobre cadeias como `git push && gh pr create`).
grep -Eq '(^|[;&|[:space:]])gh[[:space:]]+pr[[:space:]]+create' <<<"$cmd" || exit 0

out="$(jq -r '[.tool_response.stdout // "", .tool_response.stderr // ""] | join("\n")' <<<"$input")"
url="$(grep -Eo 'https://github\.com/[^[:space:]]+/pull/[0-9]+' <<<"$out" | tail -n1 || true)"
[ -n "$url" ] || exit 0
num="${url##*/}"

msg="O PR ${url} acabou de ser aberto nesta sessão. Antes de encerrar o turno, invoque o skill code-review (Skill tool, skill \"code-review\", args \"medium --comment ${num}\") nesta mesma sessão e relate os achados ao usuário. Não corrija nada sem o usuário pedir."

jq -n --arg m "$msg" '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $m}}'
