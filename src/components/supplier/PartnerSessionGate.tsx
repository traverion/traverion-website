import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { useSupplierAuth } from '../../contexts/SupplierAuthContext';
import { partnerRedirectForSession } from '../../lib/partnerAuthState';
import { partnerRecoveryOrMarketing } from '../../lib/partnerSession';
import { PARTNER_APP_BASE } from '../../lib/partnerPortalPaths';
import { peekPartnerReturnPath, rememberPartnerReturnPath } from '../../lib/partnerReturnPath';

const PartnerPublicRoutes = lazy(() => import('./PartnerPublicRoutes'));
const SupplierLayout = lazy(() => import('./SupplierLayout'));

function normalize(pathname: string): string {
  return pathname.replace(/\/$/, '') || '/';
}

function partnerWorkspacePath(pathname: string): boolean {
  const path = normalize(pathname);
  return path === PARTNER_APP_BASE || path.startsWith(`${PARTNER_APP_BASE}/`) || path === '/supplier' || path.startsWith('/supplier/');
}

function replaceInPlace(href: string): boolean {
  const url = new URL(href, window.location.origin);
  const next = `${url.pathname}${url.search}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === next) return false;
  window.history.replaceState({}, '', next);
  window.dispatchEvent(new PopStateEvent('popstate'));
  return true;
}

function ConnectionRetry({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="min-h-screen bg-paper flex items-center justify-center px-4">
      <div className="max-w-md text-center">
        <h1 className="font-sans text-xl font-bold tracking-tight">Can’t reach Traverion</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Your sign-in is still saved on this device. The connection failed, so the workspace was not opened.
        </p>
        <button type="button" className="tv-btn-primary mt-6" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}

/**
 * Auth is decided here, before the workspace chunk or any supplier query.
 * No session goes straight to login. A saved session is refreshed quietly.
 */
export default function PartnerSessionGate() {
  const { status, retry } = useSupplierAuth();
  const [pathEpoch, setPathEpoch] = useState(0);
  // Layout, not passive: the redirect below fires in the same commit, before passive effects.
  useLayoutEffect(() => {
    const onPop = () => setPathEpoch((value) => value + 1);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  void pathEpoch;

  const pathname = typeof window === 'undefined' ? '/' : window.location.pathname;
  const search = typeof window === 'undefined' ? '' : window.location.search;
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname;
  const workspace = partnerWorkspacePath(pathname);
  const recoveryOrMarketing = partnerRecoveryOrMarketing(pathname, hostname);

  useLayoutEffect(() => {
    if (recoveryOrMarketing) return;
    if (status === 'anonymous' && workspace) {
      rememberPartnerReturnPath(pathname, search);
      const dest = partnerRedirectForSession({ kind: 'anon', pathname, hostname });
      if (dest && replaceInPlace(dest)) setPathEpoch((value) => value + 1);
      return;
    }
    if (status === 'authenticated') {
      const dest = partnerRedirectForSession({
        kind: 'partner',
        pathname,
        hostname,
        returnPath: peekPartnerReturnPath(),
      });
      if (dest && replaceInPlace(dest)) setPathEpoch((value) => value + 1);
    }
  }, [hostname, pathname, recoveryOrMarketing, search, status, workspace]);

  const openWorkspace = () => {
    void import('./SupplierLayout');
    return (
      <Suspense fallback={null}>
        <SupplierLayout />
      </Suspense>
    );
  };

  if (recoveryOrMarketing) {
    return (
      <Suspense fallback={null}>
        <PartnerPublicRoutes onAuthenticated={() => undefined} />
      </Suspense>
    );
  }

  if (status === 'hydrating' || status === 'refreshing') {
    if (status === 'hydrating') void import('./SupplierLayout');
    return null;
  }

  if (status === 'transient') return <ConnectionRetry onRetry={retry} />;

  if (status === 'anonymous') {
    // Paint login on the same commit as the URL replace. Waiting for the
    // popstate left the previous null render on screen at /login.
    void import('./PartnerPublicRoutes');
    return (
      <Suspense fallback={null}>
        <PartnerPublicRoutes onAuthenticated={() => undefined} />
      </Suspense>
    );
  }

  const destination = partnerRedirectForSession({
    kind: 'partner',
    pathname,
    hostname,
    returnPath: peekPartnerReturnPath(),
  });
  if (destination) return null;
  return openWorkspace();
}
