/** Installation metadata only. No project state, API calls, navigation or caches. */
export function initCustomerAppShell(): void {
  const root = `${import.meta.env.BASE_URL}customer`.replace(/\/+$/, '');
  const path = window.location.pathname.replace(/\/+$/, '');
  // Preview/test and developer screens must never advertise themselves as this app.
  if (path !== root && path !== `${root}/start`) return;

  document.documentElement.setAttribute('data-nn-customer-app', '');
  const meta = (name: string, content: string) => {
    let node = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    if (!node) { node = document.createElement('meta'); node.name = name; document.head.append(node); }
    node.content = content;
  };
  const link = (rel: string, href: string, sizes?: string) => {
    const node = document.createElement('link');
    node.rel = rel; node.href = href;
    if (sizes) node.setAttribute('sizes', sizes);
    document.head.append(node);
  };
  meta('application-name', 'North + Neighbor');
  meta('theme-color', '#fbf8ef');
  meta('apple-mobile-web-app-capable', 'yes');
  meta('mobile-web-app-capable', 'yes');
  meta('apple-mobile-web-app-title', 'NN');
  meta('apple-mobile-web-app-status-bar-style', 'default');
  meta('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1, viewport-fit=cover');
  document.head.querySelectorAll('link[rel="icon"]').forEach(node => node.remove());
  link('manifest', `${root}/manifest.webmanifest`);
  link('apple-touch-icon', `${root}/icons/apple-touch-icon.png`, '180x180');
  link('icon', `${root}/icons/icon-192.png`, '192x192');
  // Safari needs no service worker for Add to Home Screen. Deliberately register
  // none: the existing online APIs and fresh project state stay authoritative.
}