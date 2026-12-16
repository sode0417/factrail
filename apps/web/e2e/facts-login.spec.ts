import { test, expect, type Page, type Request } from '@playwright/test';

/**
 * ログインから /facts の一覧までの E2E テスト（Issue #180 の最初の1本）。
 *
 * 📏 API（factrail の NestJS と F2A）は立てず、page.route で作り物の応答を返す。
 *    本物の API + PostgreSQL + seed で回す形は Issue #145 の後に足す。
 *    ここで確かめるのは「Web がログインの応答を保存し、そのトークンで一覧を取り、描画する」まで。
 *
 * ⚠️ 固定データはすべて作り物。実在の題名・URL・本人のメモを置かないこと
 *    —— `sode0417/factrail` は PUBLIC なリポジトリ。
 */

const LOGIN_RESPONSE = {
  user: { id: 'e2e-user', email: 'e2e@example.test', name: 'E2E' },
  accessToken: 'e2e-access-token-from-login',
  refreshToken: 'e2e-refresh-token-from-login',
  sessionId: 'e2e-session-from-login',
};

const FACT_A = {
  id: 'fa000001-1111-4111-8111-111111111111',
  externalId: 'e2e-ext-a',
  source: 'manual',
  sourceUrl: null,
  occurredAt: '2020-01-02T03:00:00.000Z',
  title: 'E2E 用のダミーのメモ A',
  summary: null,
  content: null,
  type: 'memo',
  metadata: null,
  createdAt: '2020-01-02T03:00:00.000Z',
  childCount: 0,
};

const FACT_B = {
  ...FACT_A,
  id: 'fb000002-2222-4222-8222-222222222222',
  externalId: 'e2e-ext-b',
  source: 'github',
  sourceUrl: 'https://example.test/dummy-pr',
  occurredAt: '2020-01-03T04:00:00.000Z',
  title: 'E2E 用のダミーの出来事 B',
  type: 'pull_request',
  createdAt: '2020-01-03T04:00:00.000Z',
};

/** factrail API の /api/facts だけを拾う（Next の /facts ページとは別）。 */
const isFactsPath = (url: URL) => url.pathname === '/api/facts';

/** ログイン後に叩かれる口を作り物で埋める。届いた一覧の要求を返す。 */
async function mockApi(page: Page) {
  const factsRequests: Request[] = [];

  await page.route(isFactsPath, (route) => {
    // 一覧の取得（GET）だけを受ける。投稿（POST）は各テストで別に受ける。
    if (route.request().method() !== 'GET') return route.fallback();
    factsRequests.push(route.request());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [FACT_B, FACT_A], meta: { hasMore: false } }),
    });
  });
  // F2A のカテゴリ / プロジェクトは空で固定（取れなくても一覧は出るが、外へ出さない）。
  for (const path of ['**/api/categories', '**/api/projects']) {
    await page.route(path, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' }),
    );
  }

  return factsRequests;
}

test.describe('ログインと /facts', () => {
  test('未認証で /facts を開くと /login へ送られ、一覧を取りに行かないこと', async ({ page }) => {
    const factsRequests = await mockApi(page);

    await page.goto('/facts');

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'ようこそ' })).toBeVisible();
    // 未認証のうちは保護されたページの中身を描かないので、トークンなしの
    // GET /api/facts は1本も出ない（Issue #290）。
    expect(factsRequests).toHaveLength(0);
  });

  test('メールとパスワードでログインすると /facts に入り、API が返した Facts が出ること', async ({
    page,
  }) => {
    const factsRequests = await mockApi(page);
    let loginBody: unknown = null;
    await page.route('**/auth/login', (route) => {
      loginBody = route.request().postDataJSON();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(LOGIN_RESPONSE),
      });
    });

    await page.goto('/login');
    await page.getByPlaceholder('example@example.com').fill('e2e@example.test');
    await page.getByPlaceholder('パスワード', { exact: true }).fill('Dummy-Passw0rd');
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();

    // ログイン後は "/" → /facts へ進む。
    await expect(page).toHaveURL(/\/facts$/);
    await expect(page.getByText(FACT_A.title)).toBeVisible();
    await expect(page.getByText(FACT_B.title)).toBeVisible();
    // API は新しい順（B, A）で返し、画面は古い順（A が上）に並べる。
    const titles = page.getByText(/^E2E 用のダミーの/);
    await expect(titles).toHaveText([FACT_A.title, FACT_B.title]);

    // 入れた値がそのまま API に渡ること。
    expect(loginBody).toEqual({ email: 'e2e@example.test', password: 'Dummy-Passw0rd' });
    // 一覧は、ログインの応答で受けたトークンで取りに行くこと（保存とインターセプターの確認）。
    //    /login から始めるので、トークンなしの要求は1本もないはず。
    expect(factsRequests.length).toBeGreaterThan(0);
    expect(factsRequests.map((r) => r.headers()['authorization'])).toEqual(
      factsRequests.map(() => `Bearer ${LOGIN_RESPONSE.accessToken}`),
    );
  });
});
