#!/bin/zsh
# 週2（月・木）で self-hosted runner の版の古さを確かめる（launchd から動かす。AI は使わない）。
#
# なぜ: GitHub は self-hosted runner が新しい版から一定の日数（30日）以内に更新されないと、
#   ジョブを配らなくなる（重大な修正ではすぐ止まる）。
#   https://github.blog/changelog/2026-06-12-github-actions-minimum-version-enforcement-timeline-for-self-hosted-runners/
#   factrail と f2a は Mac mini の runner が「main へのマージ = 本番のデプロイ」を担うので、
#   runner が古いと、マージしてもデプロイが走らないまま気づけない。
#
# 判定（runner ごと）:
#   - 遅れの日数 = 「入っている版より新しい正式版（下書き・プレリリースを除く）」のうち、
#     いちばん早く出たものの公開日から今日までの日数。新しい版が無ければ 0。
#   - 遅れが RUNNER_LAG_DAYS（既定 20）を超えた・GitHub 上で offline・版や状態が読めない、
#     のどれかなら「要対応」。
#   - 自動更新が有効か（.runner に disableUpdate が true か）も記録する。
#
# 要対応があれば: その repo に Issue を立て（同じ題の開いた Issue があれば立てない）、
#   brain（開発部）に知らせて終了コード 1。
#
# 使い方: runner-version-weekly.sh [owner/repo=runner のフォルダ ...]
#   （無ければ factrail と f2a の2つ）
#   DRY_RUN=1 で Issue と知らせを出さずに判定だけ出す。
#
# ⚠️ 置き場所は ~/Library/LaunchAgents（ログイン中の利用者として動かす）。gh のトークンは Keychain にあるので、
#   LaunchDaemon にすると読めない。再起動後にログインしていないときも読めず、「一覧が取れない」で知らせて終わる。
# ⚠️ factrail は公開 repo。Issue には版と日数だけを書き、フォルダの場所などの詳しいことはログと brain への知らせにだけ書く。
#
# ⛔ ここで runner を更新・再起動しない（launchctl を打たない）。直すのは開発部が確かめてから。
# ℹ️ launchd への登録は ops が持つ（plist は launchd/com.sode.runner-version-weekly.plist）。
set -u

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
BRAIN="$HOME/.local/bin/brain"
LAG_LIMIT="${RUNNER_LAG_DAYS:-20}"
[[ "$LAG_LIMIT" == <-> ]] || { print -r -- "RUNNER_LAG_DAYS は 0 以上の整数で（いま: $LAG_LIMIT）" >&2; exit 2; }
DRY_RUN="${DRY_RUN:-0}"
ISSUE_TITLE_PREFIX="[runner-check]"

log() { print -r -- "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

notify_brain() {
  if [[ "$DRY_RUN" == 1 ]]; then log "(DRY_RUN) brain への知らせ: $1"; return 0; fi
  [[ -x "$BRAIN" ]] || { log "brain が無いので知らせられない"; return 0; }
  local out
  if out="$(BRAIN_HOME="$HOME/.brain-dev" "$BRAIN" submit --from runner-version-weekly "$1" 2>&1)"; then
    log "brain に知らせた"
  else
    log "brain への知らせが失敗した (exit $?): ${out:0:300}"
  fi
}

# "2.338.2" と "2.339.0" を比べる。$1 > $2 なら 0（真）を返す。
version_gt() {
  local -a a b
  a=("${(@s:.:)1}") b=("${(@s:.:)2}")
  local i x y
  for i in 1 2 3; do
    x=$(( ${a[i]:-0} + 0 )) y=$(( ${b[i]:-0} + 0 ))
    (( x > y )) && return 0
    (( x < y )) && return 1
  done
  return 1
}

# ISO 8601（UTC, 例 2026-12-10T10:41:57Z）から今日までの日数
days_since() {
  local t
  t="$(TZ=UTC date -j -f '%Y-%m-%dT%H:%M:%SZ' "$1" +%s 2>/dev/null)" || return 1
  print $(( ( $(date +%s) - t ) / 86400 ))
}

targets=("$@")
(( ${#targets} )) || targets=(
  "sode0417/factrail=$HOME/actions-runner-factrail"
  "sode0417/f2a=$HOME/actions-runner-f2a"
)

errf="$(mktemp -t runner-version-weekly)"
trap 'rm -f "$errf"' EXIT

if ! command -v gh >/dev/null 2>&1; then
  log "gh が無い"
  notify_brain "週2の runner の版の確かめ（launchd: com.sode.runner-version-weekly）で、gh が見つかりませんでした。ログ: ~/Library/Logs/runner-version-weekly.log。"
  exit 1
fi

# 正式版の一覧（"版 公開日" の行）。並びの順には頼らない（API は作った順で、公開日や版の順とずれうる）。
# per_page=30 はおよそ2年分。範囲の外は遅れを少なめに数えるだけで、20日を超えるのは変わらない。
releases="$(gh api 'repos/actions/runner/releases?per_page=30' \
  --jq '.[] | select(.draft == false and .prerelease == false and .published_at != null) | "\(.tag_name | ltrimstr("v")) \(.published_at)"' 2>"$errf")"
st=$?
# 形の合わない行（版が x.y.z でない）は捨てる
releases="$(print -r -- "$releases" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+ [0-9TZ:-]+$')"
if [[ $st -ne 0 || -z "$releases" ]]; then
  log "runner の版の一覧が取れない（exit $st）: $(head -c 300 "$errf")"
  notify_brain "週2の runner の版の確かめ（launchd: com.sode.runner-version-weekly）で、actions/runner の版の一覧が取れませんでした（ネット・gh の認証・ログインしていないので Keychain が読めない、のどれか）。ログ: ~/Library/Logs/runner-version-weekly.log。"
  exit 1
fi
latest=""
for line in ${(f)releases}; do
  v="${line%% *}"
  [[ -z "$latest" ]] && latest="$v" && continue
  version_gt "$v" "$latest" && latest="$v"
done
log "開始: 最新の正式版 $latest・遅れの上限 ${LAG_LIMIT}日・対象 ${targets[*]}"

found=()
for t in $targets; do
  repo="${t%%=*}" dir="${t#*=}"
  problems=()

  # 入っている版（bin は今の版のフォルダを指している）
  installed="$("$dir/bin/Runner.Listener" --version 2>/dev/null | head -1 | tr -d '[:space:]')"
  [[ "$installed" == <->.<->.<-> ]] || { problems+=("版が読めない（$dir/bin/Runner.Listener）"); installed="?"; }

  # runner の名前（.runner は先頭に BOM があるので grep で読む）
  name="$(grep -o '"agentName": *"[^"]*"' "$dir/.runner" 2>/dev/null | sed 's/.*: *"//; s/"$//')"
  [[ -n "$name" ]] || { problems+=("$dir/.runner が読めない"); name="${dir:t}"; }

  # 自動更新（config.sh --disableupdate で入れると disableUpdate: true が書かれる）
  if [[ ! -r "$dir/.runner" ]]; then
    autoupdate="?"
  elif grep -q '"disableUpdate": *true' "$dir/.runner"; then
    autoupdate="無効"
    problems+=("自動更新が無効")
  else
    autoupdate="有効"
  fi

  # GitHub 上の状態
  # （runners の API は repo の admin の権限が要る。取れないときは理由をログに残す）
  if rstatus="$(gh api "repos/$repo/actions/runners" --jq ".runners[] | select(.name == \"$name\") | .status" 2>"$errf")"; then
    [[ -n "$rstatus" ]] || rstatus="（GitHub に $name が無い）"
  else
    log "$repo: runner の状態が取れない: $(head -c 300 "$errf")"
    rstatus="?（取れない）"
  fi
  [[ "$rstatus" == online ]] || problems+=("GitHub 上の状態が $rstatus")

  # 遅れの日数
  lag=0 first_newer="-"
  if [[ "$installed" != "?" ]]; then
    fdate=""
    for line in ${(f)releases}; do
      v="${line%% *}" d="${line#* }"
      # 入っている版より新しい版のうち、公開日がいちばん早いもの（ISO 8601 の UTC なので文字列で比べられる）
      if version_gt "$v" "$installed" && [[ -z "$fdate" || "$d" < "$fdate" ]]; then first_newer="$v ($d)"; fdate="$d"; fi
    done
    if [[ "$first_newer" != "-" ]]; then
      lag="$(days_since "$fdate")" || { problems+=("公開日が読めない: $fdate"); lag=0; }
    fi
    (( lag > LAG_LIMIT )) && problems+=("最新 $latest に対し ${lag}日遅れ（上限 ${LAG_LIMIT}日）")
  fi

  log "$repo: runner=$name 版=$installed 最新=$latest 遅れ=${lag}日（最初の新しい版 $first_newer） 状態=$rstatus 自動更新=$autoupdate"

  (( ${#problems} )) || continue
  summary="${(j:、:)problems}"
  log "$repo: 要対応: $summary"
  found+=("$repo（$summary）")

  title="$ISSUE_TITLE_PREFIX self-hosted runner $name の更新が要る"
  if [[ "$DRY_RUN" == 1 ]]; then log "(DRY_RUN) Issue を立てる: $repo「$title」"; continue; fi
  # 同じ題の開いた Issue があれば立てない（検索の索引ではなく、題が完全に同じかで比べる）
  if ! existing="$(gh issue list -R "$repo" --state open --limit 200 --json number,title \
      --jq ".[] | select(.title == \"$title\") | .number" 2>"$errf")"; then
    log "$repo: Issue の一覧が取れないので立てない: $(head -c 300 "$errf")"
    continue
  fi
  if [[ -n "$existing" ]]; then
    log "$repo: 開いた Issue #${existing%%$'\n'*} があるので立てない"
    continue
  fi
  # 公開 repo もあるので、本文は版と日数と状態だけ（フォルダの場所・役目は書かない）
  body="週2の runner の版の確かめ（scripts/runner-version-weekly.sh）で見つかりました。

- runner: $name
- 入っている版: $installed
- 最新の正式版: $latest
- 遅れ: ${lag}日（入っている版より新しい最初の版: $first_newer）
- GitHub 上の状態: $rstatus
- 自動更新: $autoupdate
- 要対応: ${summary//$dir/<runner のフォルダ>}

GitHub は self-hosted runner が新しい版から30日以内に更新されないと、ジョブを配らなくなります。
https://github.blog/changelog/2026-06-12-github-actions-minimum-version-enforcement-timeline-for-self-hosted-runners/"
  if url="$(gh issue create -R "$repo" --title "$title" --body "$body" --label ci-cd --label priority:high 2>&1)"; then
    log "$repo: Issue を立てた $url"
  else
    # ラベルが無い repo では付けずに立て直す
    if url="$(gh issue create -R "$repo" --title "$title" --body "$body" 2>&1)"; then
      log "$repo: Issue を立てた（ラベルなし） $url"
    else
      log "$repo: Issue を立てられなかった: ${url:0:300}"
    fi
  fi
done

if (( ${#found} )); then
  notify_brain "週2の runner の版の確かめ（launchd: com.sode.runner-version-weekly）で、要対応の self-hosted runner があります: ${found[*]}。ログ: ~/Library/Logs/runner-version-weekly.log。版を上げる手順（デプロイの枠を避けて runner を入れ替える）を報告してください。"
  exit 1
fi
log "完了: どの runner も遅れ ${LAG_LIMIT}日以内・online"
