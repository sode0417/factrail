'use client';

import { useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuthStore } from '@/stores/authStore';

// 未ログインでも閲覧できるページ。/privacy と /terms は OAuth 審査で外部から
// 参照されるため、認証を挟まず公開する必要がある
const PUBLIC_PATHS = ['/login', '/auth/callback', '/privacy', '/terms'];

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, _hasHydrated } = useAuthStore();
  const isPublicPath = PUBLIC_PATHS.some((path) => pathname.startsWith(path));
  // 送り出す先が決まっているあいだは子を描かない。描くと、子の effect が
  // トークンなしの API 要求を出してしまう（Issue #290）
  const shouldRedirectToLogin = !isAuthenticated && !isPublicPath;
  const shouldRedirectHome = isAuthenticated && pathname === '/login';

  useEffect(() => {
    // hydrationが完了するまで認証チェックをスキップ
    if (!_hasHydrated) return;

    // 認証済みユーザーがログインページにアクセスした場合、ダッシュボードへリダイレクト
    if (shouldRedirectHome) {
      router.push('/');
      return;
    }

    // 未認証ユーザーが保護されたページにアクセスした場合、ログインページへリダイレクト
    if (shouldRedirectToLogin) {
      router.push('/login');
    }
  }, [_hasHydrated, shouldRedirectHome, shouldRedirectToLogin, router]);

  // hydration完了前と、リダイレクト待ちのあいだは何も表示しない
  // （画面のちらつきと、未認証のままの API 要求を防ぐ）
  if (!_hasHydrated || shouldRedirectToLogin || shouldRedirectHome) {
    return null;
  }

  return <>{children}</>;
}
