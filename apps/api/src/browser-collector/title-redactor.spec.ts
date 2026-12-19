import { REDACTED, redactVisitTitle } from './title-redactor';

describe('redactVisitTitle（#178）', () => {
  // LONG_RUN にも JWT にも当たらず、検索語の判定（isSafeSearchQuery）だけで鍵とわかる語
  const pasted = 'https://x.io/?token=abc123';
  const enc = encodeURIComponent(pasted);

  it('検索語に貼った URL の鍵を、検索の結果の画面の題名から伏せること', () => {
    expect(
      redactVisitTitle(`${pasted} - Google 検索`, `https://www.google.com/search?q=${enc}`),
    ).toBe(`${REDACTED} - Google 検索`);
  });

  it('Bing・DuckDuckGo・ほかの検索サイト（Brave・Yahoo の p）でも伏せること', () => {
    expect(redactVisitTitle(`${pasted} - 検索`, `https://www.bing.com/search?q=${enc}`)).toBe(
      `${REDACTED} - 検索`,
    );
    expect(redactVisitTitle(`${pasted} at DuckDuckGo`, `https://duckduckgo.com/?q=${enc}`)).toBe(
      `${REDACTED} at DuckDuckGo`,
    );
    expect(
      redactVisitTitle(`${pasted} - Brave Search`, `https://search.brave.com/search?q=${enc}`),
    ).toBe(`${REDACTED} - Brave Search`);
    expect(
      redactVisitTitle(`「${pasted}」の検索結果`, `https://search.yahoo.co.jp/search?p=${enc}`),
    ).toBe(`「${REDACTED}」の検索結果`);
  });

  it('q が複数あっても、大文字小文字が違っても伏せること', () => {
    expect(
      redactVisitTitle(
        `${pasted.toUpperCase()} - Google 検索`,
        `https://www.google.com/search?q=nestjs&q=${enc}`,
      ),
    ).toBe(`${REDACTED} - Google 検索`);
  });

  it('検索の結果の画面では、長い切れ目のない鍵も伏せること', () => {
    const token = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
    expect(
      redactVisitTitle(`${token} - Google 検索`, `https://www.google.com/search?q=${token}`),
    ).toBe(`${REDACTED} - Google 検索`);
  });

  it('JWT はどの題名でも伏せること', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    expect(redactVisitTitle(`debug ${jwt}`, 'https://example.com/debug')).toBe(`debug ${REDACTED}`);
  });

  it('ふつうの題名（長い技術用語・commit の SHA・ふつうの検索語）は伏せないこと', () => {
    [
      [
        'java.lang.IllegalArgumentException - Stack Overflow',
        'https://stackoverflow.com/questions/1',
      ],
      ['AbstractSingletonProxyFactoryBean (Spring Framework)', 'https://docs.spring.io/a'],
      [
        'Commit 3f786850e387550fdab836ed7e6dc881de23001b · a/b',
        'https://github.com/a/b/commit/3f78',
      ],
      ['nestjs guard - Google 検索', 'https://www.google.com/search?q=nestjs+guard'],
      ['ページ', 'https://example.com/?page=2&sort=desc'],
    ].forEach(([title, url]) => {
      expect(redactVisitTitle(title, url)).toBe(title);
    });
  });

  it('読めない URL でも、題名の JWT は伏せること', () => {
    expect(redactVisitTitle('eyJhbGciOiJIUzI1NiJ9.eyJ', 'not a url')).toBe(REDACTED);
  });

  it('検索の結果の画面では、検索語と違う形でも題名の長い鍵を伏せること（ほかの画面では伏せない）', () => {
    const token = 'ghp_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2';
    expect(redactVisitTitle(`${token} - Google 検索`, 'https://www.google.com/search?q=x')).toBe(
      `${REDACTED} - Google 検索`,
    );
    expect(redactVisitTitle(`${token} - Brave`, 'https://example.com/a?q=x')).toBe(
      `${token} - Brave`,
    );
  });

  it('題名で空白がまとめられても伏せること', () => {
    expect(
      redactVisitTitle(
        `${pasted} foo - Google 検索`,
        `https://www.google.com/search?q=${enc}++foo`,
      ),
    ).toBe(`${REDACTED} - Google 検索`);
  });

  it('# の後ろの q（google.com/#q=...）の鍵も伏せること', () => {
    expect(redactVisitTitle(`${pasted} - Google 検索`, `https://www.google.com/#q=${enc}`)).toBe(
      `${REDACTED} - Google 検索`,
    );
  });
});
