#!/bin/bash
# ネイティブ部品（*.node）が N-API だけで作られているかを確かめる（#195）。
#
# なぜ: 2026-08 に better-sqlite3 が Node 25 系（ABI 141）でビルドされたまま Node 24（ABI 137）で動き、
#   browser 収集が 7 日間黙って止まった。better-sqlite3 は V8 の API を直に使うので、
#   ビルドした Node と動かす Node の NODE_MODULE_VERSION が違うと読み込めない。
#   N-API の部品（bcrypt 6・sharp・prisma のエンジンなど）は Node の版をまたいで動くので、この心配が無い。
#   better-sqlite3 は node:sqlite に替えて依存から外した。ここでは「版に縛られる部品が
#   また入ってきたこと」を CI で止める。
#
# 判定: *.node が V8 の C++ API（_ZN2v8...）か node_module_register を参照していたら「版に縛られる」。
#   読めないファイル（Linux で見る darwin 向けの prebuild など）は数えて飛ばす。
#
# 使い方: scripts/check-native-napi.sh [走査する node_modules の親フォルダ]（既定は repo の直下）
#   見つかったら exit 1。macOS（nm -u）と Linux（nm -D --undefined-only）の両方で動く。
#   /bin/bash 3.2 でも動くように書く（Mac mini の既定の bash）。

set -u

ROOT="${1:-$(cd "$(dirname "$0")/.." && pwd)}"

if [ ! -d "$ROOT/node_modules" ]; then
  echo "node_modules がありません: $ROOT/node_modules（先に pnpm install）" >&2
  exit 2
fi

if ! command -v nm >/dev/null 2>&1; then
  echo "nm がありません（binutils / Xcode Command Line Tools が要ります）" >&2
  exit 2
fi

undefined_symbols() {
  if [ "$(uname -s)" = "Darwin" ]; then
    nm -u "$1" 2>/dev/null
  else
    nm -D --undefined-only "$1" 2>/dev/null
  fi
}

checked=0
skipped=0
bound=0
bound_list=""

# pnpm は node_modules/.pnpm の下に実体を置く。シンボリックリンクは辿らない（同じファイルを2度見ない）。
while IFS= read -r f; do
  syms="$(undefined_symbols "$f")"
  if [ -z "$syms" ]; then
    skipped=$((skipped + 1))
    continue
  fi
  checked=$((checked + 1))
  if printf '%s\n' "$syms" | grep -qE '_ZN2v8|node_module_register'; then
    bound=$((bound + 1))
    bound_list="$bound_list
  ${f#"$ROOT"/}"
  fi
done <<EOF
$(find "$ROOT/node_modules" -type f -name '*.node' 2>/dev/null)
EOF

echo "ネイティブ部品: 確かめた ${checked} 個 / 読めずに飛ばした ${skipped} 個（別の OS 向けなど）"

if [ "$bound" -gt 0 ]; then
  echo "::error::Node の版に縛られるネイティブ部品（N-API でないもの）が ${bound} 個あります:${bound_list}"
  echo "ビルドした Node と launchd で動かす Node の版がずれると、読み込みに失敗します（#195 の better-sqlite3 と同じ形）。"
  echo "N-API の別の部品か Node の組み込みに替えてください。どうしても使うなら、先に #195 の案 A（起動時に実際に読み込んで確かめる）か案 B（deploy.sh で ABI を突き合わせる）を入れてから、このスクリプトに除外を足します。"
  exit 1
fi

echo "すべて N-API か、Node の版に縛られない形です。"
