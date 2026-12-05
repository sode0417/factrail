#!/bin/bash
# ネイティブ部品（*.node）が N-API だけで作られているかを確かめる（#195）。
#
# なぜ: 2026-08 に better-sqlite3 が Node 25 系（ABI 141）でビルドされたまま Node 24（ABI 137）で動き、
#   browser 収集が 7 日間黙って止まった。better-sqlite3 は V8 の API を直に使うので、
#   ビルドした Node と動かす Node の NODE_MODULE_VERSION が違うと読み込めない。
#   N-API の部品（bcrypt 6・sharp・@next/swc など）は Node の版をまたいで動くので、この心配が無い。
#   better-sqlite3 は node:sqlite に替えて依存から外した。ここでは「版に縛られる部品が
#   また入ってきたこと」を CI で止める。
#
# 判定: *.node が次のどれかなら「版に縛られる」。
#   - node_register_module_v<ABI> を外に出している（NODE_MODULE_INIT の形。better-sqlite3 など）
#   - V8 か node の C++ API（_ZN2v8 / _ZNK2v8 / _ZN4node / _ZNK4node）か node_module_register を参照している
#   N-API の部品は napi_register_module_v1 を出し、napi_* だけを参照する。
#   読めないファイル（Linux で見る darwin 向けの prebuild など）は数えて飛ばす。
#   ただし名前に abi<数字> があるもの（prebuildify の版に縛られる prebuild）は、読めなくても「縛られる」に数える。
#   1 個も確かめられなかったら exit 2（nm が動いていないのに緑になるのを防ぐ）。
#   ⚠️ CI（Linux）が見るのはその OS に入る部品だけ。fsevents など macOS 専用の部品は Mac で動かして確かめる。
#
# 使い方: scripts/check-native-napi.sh [走査する node_modules の親フォルダ]（既定は repo の直下）
#   見つかったら exit 1。macOS（nm）と Linux（nm -D）の両方で動く。
#   /bin/bash 3.2 でも動くように書く（Mac mini の既定の bash）。

set -u

ROOT="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
ROOT="${ROOT%/}"   # 末尾の / を落とす（一覧の表示で ROOT を削るため）

if [ ! -d "$ROOT/node_modules" ]; then
  echo "node_modules がありません: $ROOT/node_modules（先に pnpm install）" >&2
  exit 2
fi

if ! command -v nm >/dev/null 2>&1; then
  echo "nm がありません（binutils / Xcode Command Line Tools が要ります）" >&2
  exit 2
fi

# 参照するシンボル（undefined）と外に出すシンボル（defined）を両方出す。
symbols() {
  if [ "$(uname -s)" = "Darwin" ]; then
    nm -u "$1" 2>/dev/null
    nm -gU "$1" 2>/dev/null
  else
    nm -D --undefined-only "$1" 2>/dev/null
    nm -D --defined-only "$1" 2>/dev/null
  fi
}

checked=0
skipped=0
skipped_list=""
bound=0
bound_list=""

# pnpm は node_modules/.pnpm の下に実体を置く。シンボリックリンクは辿らない（同じファイルを2度見ない）。
while IFS= read -r f; do
  [ -n "$f" ] || continue   # find が何も出さないときの空行
  syms="$(symbols "$f")"
  if [ -z "$syms" ]; then
    # 名前に abi<数字> がある（prebuildify の node.abi137.node の形）なら、中身を読めなくても版に縛られる部品。
    # Mac 向けの prebuild だけを持つ部品を Linux の CI で見逃さないため、「縛られる」に数える。
    case "${f##*/}" in
      *abi[0-9]*)
        bound=$((bound + 1))
        bound_list="$bound_list
  ${f#"$ROOT"/}（名前の abi<数字> で判定。中身は読めず）"
        continue
        ;;
    esac
    skipped=$((skipped + 1))
    skipped_list="$skipped_list
  ${f#"$ROOT"/}"
    continue
  fi
  checked=$((checked + 1))
  if printf '%s\n' "$syms" | grep -qE '_ZNK?2v8|_ZNK?4node|node_module_register|node_register_module_v'; then
    bound=$((bound + 1))
    bound_list="$bound_list
  ${f#"$ROOT"/}"
  fi
done <<EOF
$(find "$ROOT/node_modules" -type f -name '*.node' 2>/dev/null)
EOF

echo "ネイティブ部品: 確かめた ${checked} 個 / シンボルを読めずに飛ばした ${skipped} 個"
if [ "$skipped" -gt 0 ]; then
  # 別の OS・CPU 向けの prebuild のことが多いが、nm が読めない壊れたファイルも同じに見える。名前で確かめられるように出す。
  echo "飛ばした部品（別の OS・CPU 向けの prebuild か、nm が読めないもの）:${skipped_list}"
fi

# 縛られる部品が見つかったら、それを先に出す（名前で判定した分は nm が読めなくても見つかる）。
if [ "$bound" -gt 0 ]; then
  echo "::error::Node の版に縛られるネイティブ部品（N-API でないもの）が ${bound} 個あります:${bound_list}"
  echo "ビルドした Node と launchd で動かす Node の版がずれると、読み込みに失敗します（#195 の better-sqlite3 と同じ形）。"
  echo "N-API の別の部品か Node の組み込みに替えてください。どうしても使うなら、先に #195 の案 A（起動時に実際に読み込んで確かめる）か案 B（deploy.sh で ABI を突き合わせる）を入れてから、このスクリプトに除外の仕組みを作って足します（いまは除外の仕組みがありません）。"
  exit 1
fi

if [ "$checked" -eq 0 ]; then
  echo "::error::確かめられたネイティブ部品が 0 個です。nm が動いていないか、install が済んでいません（このままでは何も見張れません）。"
  exit 2
fi

echo "すべて N-API か、Node の版に縛られない形です。"
