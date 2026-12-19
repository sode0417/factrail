/**
 * Chrome の履歴の URL から、認証の情報を取り除く（#178）。
 *
 * ⭐ 履歴を読んだ直後の 1 か所で通す。ここより後のセッション分割・LLM への入力・Fact の保存は、
 *    すべてこの結果だけを見る。
 * ⭐ クエリは「残すキーを決めて、ほかは全部落とす」形にする。機微なキーの名前を並べる形だと、
 *    知らない名前のトークンが残るため。
 */

/**
 * パスの 1 区切りがこれに一致したら、認証の画面やその戻り先、秘密の入ったリンクとみなす
 * （拡張子は無視する）
 */
const AUTH_PATH_SEGMENT =
  /^(oauth2?|(oauth2?|auth)[-_]?callback|callback|authorize|log[-_]?in|sign[-_]?in|signin[-_]oidc|saml2?|sso|reset[-_]?password|password[-_]?reset|forgot[-_]?password|magic[-_]?link)(\.[a-z0-9]+)?$/i;

/**
 * 一回限りの鍵や webhook の鍵をパスに入れるリンクの目印の区切り
 * （/reset/<uid>/<token>/・/verify-email/<token>・/api/webhooks/<id>/<key> など。#263）。
 * 複数形・合成語（verify-email・accept-invite・webhook-test）と拡張子も含める
 */
const ONE_TIME_LINK_SEGMENT =
  /^((accept|shared)[-_]?)?(reset|verify|verification|confirm|confirmation|invite|invitation|activate|activation|unsubscribe|webhook)(s|[-_][a-z]+)?(\.[a-z0-9]+)?$/i;

/**
 * 鍵の形の区切り: 数字を含む 6 文字以上か、区切り記号の無い 24 文字以上。
 * ⭐ 目印の後ろにこれがあるときだけ捨てる。資料の頁の slug（webhook-events-and-payloads・v2・
 *    index.html など）は残すため
 */
function isKeyLikeSegment(segment: string): boolean {
  return (segment.length >= 6 && /\d/.test(segment)) || /^[^-_.]{24,}$/.test(segment);
}

const EMBEDDED_QUERY_PAIR = /[?#&][^=]*=/;

/** 区切りをまたぐ、パスワードの再設定のリンク */
const PASSWORD_RESET_PATH = /\/password\/reset(\/|$)/i;

/** accounts.google.com の認証の画面（上の区切りに当たらないもの） */
const GOOGLE_ACCOUNTS_AUTH_PATH = /^\/(b\/\d+\/)?(o\/oauth2|servicelogin|interactivelogin)(\/|$)/i;

/** 開くだけで認証の画面になる、または URL そのものが秘密のホスト */
const AUTH_HOSTS = new Set([
  'login.microsoftonline.com',
  'login.live.com',
  'hooks.slack.com',
  'hooks.zapier.com',
  'maker.ifttt.com',
  'webhook.site',
  'api.telegram.org', // /bot<token>/… の形で、bot の鍵がパスに入る
]);
/** ホストの形で決まる受け口（Teams・Make・Pipedream） */
const AUTH_HOST_PATTERNS = [
  /\.webhook\.office\.com$/,
  /^hook\.[a-z0-9-]+\.make\.com$/,
  /\.m\.pipedream\.net$/,
];

const DISCORD_HOST = /^((ptb|canary)\.)?discord(app)?\.com$/;
const DISCORD_WEBHOOK_PATH = /^\/api\/(v\d+\/)?webhooks(\/|$)/i;

/**
 * github.com はパスにリポジトリの中身が並ぶので（src/login/index.ts など）、
 * 認証の画面と決まっている場所だけを除く
 */
const GITHUB_AUTH_FIRST_SEGMENT = new Set(['login', 'session', 'sessions', 'password_reset']);
const GITHUB_AUTH_PATH =
  /^\/((orgs|enterprises)\/[^/]+\/(sso|saml)|users\/[^/]+\/emails\/[^/]+\/confirm_verification)(\/|$)/i;

const GOOGLE_SEARCH_HOST = /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/;
const BING_SEARCH_HOST = /^([a-z]{2}\.|www\.)?bing\.com$/;
const BING_SEARCH_PATH = /^\/((images|videos|news)\/)?search\/?$/;
const DUCKDUCKGO_SEARCH_HOST = /^(www\.|html\.|lite\.|start\.)?duckduckgo\.com$/;
const DUCKDUCKGO_SEARCH_PATH = /^\/((html|lite)\/?)?$/;
const YOUTUBE_HOST = /^(www\.|m\.|music\.)?youtube\.com$/;

/** ⚠️ 下の正規表現は長い入力で遅くなるので、先に長さで切る */
const MAX_SEARCH_QUERY_LENGTH = 256;
const HAS_URL = /[a-z][a-z0-9+.-]*:\/\//i;
const HAS_JWT = /\beyJ[A-Za-z0-9_-]{8,}/;
const HAS_QUERY_PAIR = /[?&][^=\s]+=/;
export const LONG_RUN = /[A-Za-z0-9_\-.+/=]{32,}/g;
/** 長い技術用語（spring-boot-starter-... など）と区別するため、切れ目のない長さで見る */
export const TOKEN_PART_LENGTH = 24;

const YOUTUBE_ID = /^[\w-]{1,64}$/;
const NUMERIC_ID = /^\d+$/;

/** 検索語に貼り付けられた URL・JWT・長いトークンは、検索語として残さない */
export function isSafeSearchQuery(query: string): boolean {
  if (query.length > MAX_SEARCH_QUERY_LENGTH) return false;
  if (HAS_URL.test(query) || HAS_JWT.test(query) || HAS_QUERY_PAIR.test(query)) return false;
  return !(query.match(LONG_RUN) ?? []).some((run) =>
    run.split(/[-._/]/).some((part) => part.length >= TOKEN_PART_LENGTH),
  );
}

/** 二重・三重のエンコード（%253F など）も解く回数。これで解き切れないものは読めないとみなす */
const MAX_DECODE_ROUNDS = 3;

/**
 * 区切りを、もう変わらなくなるまで decode する。解き切れなければ null。
 * ⚠️ 1 回目に読めない区切りは例外を投げる。2 回目以降に読めないのは 100%25 のような文字の % なので、そこで止める
 */
function decodeFully(raw: string): string | null {
  let current = decodeURIComponent(raw);
  for (let round = 1; round <= MAX_DECODE_ROUNDS; round++) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return current;
    }
    if (next === current) return current;
    if (round === MAX_DECODE_ROUNDS) return null;
    current = next;
  }
  return current;
}

/** パスを、判定できる区切りの並びにする。読めない区切りがあれば null */
function decodePathSegments(pathname: string): string[] | null {
  const segments: string[] = [];
  for (const raw of pathname.split('/')) {
    try {
      const decoded = decodeFully(raw);
      if (decoded === null) return null;
      segments.push(...decoded.split('/'));
    } catch {
      return null;
    }
  }
  return segments.map((segment) => segment.trim()).filter((segment) => segment !== '');
}

function isAuthUrl(parsed: URL): boolean {
  const hostname = parsed.hostname.replace(/\.$/, '');
  if (AUTH_HOSTS.has(hostname)) return true;
  if (AUTH_HOST_PATTERNS.some((pattern) => pattern.test(hostname))) return true;

  const segments = decodePathSegments(parsed.pathname);
  if (segments === null) return true; // 中身を確かめられないので取り込まない
  // %3F・%23 でパスに入った ?token=… や #access_token=… は、クエリと同じように落とせないため。
  // C%23 や Who%3F のような普通の頁は残すので、「キー=」の形まで見る
  if (segments.some((s) => EMBEDDED_QUERY_PAIR.test(s))) return true;
  const path = `/${segments.join('/')}`;

  if (hostname === 'accounts.google.com' && GOOGLE_ACCOUNTS_AUTH_PATH.test(path)) return true;
  if (DISCORD_HOST.test(hostname) && DISCORD_WEBHOOK_PATH.test(path)) return true;

  if (hostname === 'github.com') {
    return (
      GITHUB_AUTH_FIRST_SEGMENT.has((segments[0] ?? '').toLowerCase()) ||
      GITHUB_AUTH_PATH.test(path)
    );
  }
  return (
    PASSWORD_RESET_PATH.test(path) ||
    segments.some((s) => AUTH_PATH_SEGMENT.test(s)) ||
    hasOneTimeKeyInPath(segments)
  );
}

/**
 * 目印の区切りより後ろに、鍵の形の区切りがあるか（#263）。
 * ⚠️ 長いパスでも遅くならないよう、鍵の形の最後の位置を先に求めて 1 回だけ見る
 */
function hasOneTimeKeyInPath(segments: string[]): boolean {
  let lastKeyIndex = -1;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (isKeyLikeSegment(segments[i])) {
      lastKeyIndex = i;
      break;
    }
  }
  for (let i = 0; i < lastKeyIndex; i++) {
    if (ONE_TIME_LINK_SEGMENT.test(segments[i])) return true;
  }
  return false;
}

/** 検索の結果の画面か（題名が「<検索語> - Google 検索」の形になる画面） */
export function isSearchResultPage(parsed: URL): boolean {
  const { hostname, pathname } = parsed;
  return (
    (GOOGLE_SEARCH_HOST.test(hostname) && /^\/search\/?$/.test(pathname)) ||
    (BING_SEARCH_HOST.test(hostname) && BING_SEARCH_PATH.test(pathname)) ||
    (DUCKDUCKGO_SEARCH_HOST.test(hostname) && DUCKDUCKGO_SEARCH_PATH.test(pathname))
  );
}

interface AllowedParam {
  key: string;
  isSafe: (value: string) => boolean;
}

/**
 * この URL で残してよいクエリのキーと、値の条件。
 * ⚠️ 検索の q はセッション分割が検索語として読むので残す。検索の結果の画面だけに絞るのは、
 *    google.com/url?q=... の q には飛び先の URL がそのまま入るため。
 */
function allowedParam(parsed: URL): AllowedParam | null {
  const { hostname, pathname } = parsed;
  if (isSearchResultPage(parsed)) return { key: 'q', isSafe: isSafeSearchQuery };

  const matches = (id: RegExp) => (value: string) => id.test(value);
  if (YOUTUBE_HOST.test(hostname) && pathname === '/watch') {
    return { key: 'v', isSafe: matches(YOUTUBE_ID) };
  }
  if (YOUTUBE_HOST.test(hostname) && pathname === '/playlist') {
    return { key: 'list', isSafe: matches(YOUTUBE_ID) };
  }
  if (hostname === 'news.ycombinator.com' && pathname === '/item') {
    return { key: 'id', isSafe: matches(NUMERIC_ID) };
  }
  return null;
}

/**
 * 保存してよい形の URL を返す。取り込まない URL は null を返す。
 * 読めない URL と http(s) 以外の URL は、中身を確かめられないので取り込まない。
 */
export function sanitizeVisitUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  // /app;jsessionid=... のように、パスの区切りの後ろにも秘密が入ることがある
  parsed.pathname = parsed.pathname
    .split('/')
    .map((segment) => segment.split(/;|%3B/i)[0])
    .join('/');

  if (isAuthUrl(parsed)) return null;

  const kept = new URLSearchParams();
  const allowed = allowedParam(parsed);
  if (allowed) {
    for (const value of parsed.searchParams.getAll(allowed.key)) {
      if (allowed.isSafe(value.trim())) kept.append(allowed.key, value);
    }
  }

  parsed.search = kept.toString();
  parsed.hash = ''; // #access_token=... のように、トークンが入ることがある
  parsed.username = '';
  parsed.password = '';
  return parsed.toString();
}
