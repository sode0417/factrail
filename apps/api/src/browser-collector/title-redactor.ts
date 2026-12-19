/**
 * 題名・要約の文字から鍵を伏せる（#178）。取り込み（chrome-history.service）と、
 * 保存済みの分を洗う history-scrubber の両方がここを使う（基準を二重に持たないため）。
 */
import {
  isSafeSearchQuery,
  isSearchResultPage,
  LONG_RUN,
  TOKEN_PART_LENGTH,
} from './url-sanitizer';

export const REDACTED = '（伏せた鍵）';

/** これより短い語は、ふつうの言葉を壊しうるので置き換えない */
const MIN_REDACT_LENGTH = 6;
const JWT_LIKE = /eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]*)*/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 語を探す正規表現。題名（document.title）は続いた空白を 1 つにまとめるので、空白の並びはどの長さでも当てる */
function termPattern(term: string): RegExp {
  return new RegExp(term.split(/\s+/).map(escapeRegExp).join('\\s+'), 'gi');
}

/**
 * URL のクエリと # の後ろ（google.com/#q=... の形）の値をすべて返す。鍵の候補にする。
 * 読めない URL は空（そういう URL は sanitizeVisitUrl が取り込まない）
 */
export function urlParamValues(url: string): string[] {
  try {
    const parsed = new URL(url);
    const hash = parsed.hash.slice(1);
    return [
      ...parsed.searchParams.values(),
      ...(hash.includes('=') ? new URLSearchParams(hash).values() : []),
    ];
  } catch {
    return [];
  }
}

export interface RedactOptions {
  /**
   * 区切りの間が長い並び（LONG_RUN）も鍵とみなして伏せるか（既定は伏せる）。
   * ⚠️ ふつうの題名（java.lang.IllegalArgumentException・長いクラス名・commit の SHA）も当たるので、
   *    取り込みでは検索語がそのまま入る題名（検索の結果の画面）にだけ使う
   */
  longRuns?: boolean;
}

/** 鍵の形の語を、大文字小文字を区別せず、長いものから伏せる */
export function redact(text: string, secretTerms: string[], options: RedactOptions = {}): string {
  let out = text;
  for (const term of secretTerms) {
    out = out.replace(termPattern(term), REDACTED);
  }
  out = out.replace(JWT_LIKE, REDACTED);
  if (options.longRuns === false) return out;
  // 取り込みの isSafeSearchQuery と同じ基準: 区切りの間が長い並びは鍵とみなす（途中で切れた鍵にも効く）
  return out.replace(LONG_RUN, (run) =>
    run.split(/[-._/]/).some((part) => part.length >= TOKEN_PART_LENGTH) ? REDACTED : run,
  );
}

/** 鍵の形の語を集める（重複は大文字小文字を区別せずに除き、長いものから並べる） */
export function collectSecretTerms(candidates: unknown[]): string[] {
  const terms = new Map<string, string>();
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const term = candidate.trim();
    if (term.length < MIN_REDACT_LENGTH || isSafeSearchQuery(term)) continue;
    terms.set(term.toLowerCase(), term);
  }
  return [...terms.values()].sort((a, b) => b.length - a.length);
}

/**
 * 取り込みのとき、訪問の題名から鍵を伏せる。
 * ⭐ 検索の結果の画面の題名は「<検索語> - Google 検索」なので、sanitizeVisitUrl が URL から落とした鍵が題名に残る。
 *    そこで生の URL のクエリと # の後ろの値をすべて（q が複数でも、検索サイトが Brave・Yahoo などでも）候補にし、
 *    鍵の形のもの（isSafeSearchQuery が偽）を題名から伏せる。JWT はどの題名でも伏せる。
 * ⚠️ 長い並び（LONG_RUN）は検索の結果の画面の題名にだけかける（ふつうの技術の題名を壊さないため）
 */
export function redactVisitTitle(title: string, rawUrl: string): string {
  return redact(title, collectSecretTerms(urlParamValues(rawUrl)), {
    longRuns: isSearchResultUrl(rawUrl),
  });
}

/** 検索の結果の画面の URL か（読めない URL は偽） */
export function isSearchResultUrl(url: string): boolean {
  try {
    return isSearchResultPage(new URL(url));
  } catch {
    return false;
  }
}
