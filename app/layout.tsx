import type { Metadata, Viewport } from 'next';
import { AdaptiveProvider } from '@/lib/adaptive/adaptive-provider';
import { identifyRequestDevice } from '@/lib/adaptive/request-device';
import { cookies, headers } from 'next/headers';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';
import '@openmaic/renderer/fonts.css';
import 'animate.css';
import 'katex/dist/katex.min.css';
import { ThemeProvider } from '@/lib/hooks/use-theme';
import { I18nProvider } from '@/lib/hooks/use-i18n';
import { Toaster } from '@/components/ui/sonner';
import { AgentRegistryInit } from '@/components/agent-registry-init';
import { ModelSettingsInit } from '@/components/model-settings-init';
import { StorageHealthNotice } from '@/components/storage-health-notice';
import { BackendStatusBanner } from '@/components/backend-status-banner';
import { AccessCodeGuard } from '@/components/access-code-guard';
import { AuthSessionProvider } from '@/components/auth/auth-session-provider';
import { loadLocaleResource } from '@/lib/i18n/load-resource';
import { LOCALE_COOKIE, resolveRequestLocale } from '@/lib/i18n/resolve-locale';
import { NativeChatContext } from '@/components/classroom/native-chat-context';
import { isExporterSdkEnabled, isPiNativeChildRuntimeEnabled } from '@/lib/config/feature-flags';
import { ExporterSdkProvider } from '@/lib/export/exporter-sdk-provider';

// The UI font is loaded from @fontsource's stylesheet rather than next/font,
// because only the stylesheet carries the per-subset `unicode-range`
// declarations. Pointing next/font at `inter-latin-wght-normal.woff2` loaded
// exactly one subset, so every character outside Latin — Cyrillic for ru-RU,
// tone-marked letters for vi-VN — fell back to an arbitrary OS font and
// rendered in a different typeface mid-word.
//
// Declaring the other subset files as sibling faces of the same family does not
// fix it either: faces with identical descriptors and no `unicode-range` do not
// fall through per glyph, so the browser simply picks one.
//
// `--font-sans` moves to globals.css since the family no longer comes from
// next/font's generated class.
import '@fontsource-variable/inter';
// Every font the slide font picker offers, by the names it writes (see configs/font.ts),
// on every page: a slide renders its picked font outside the editor too.
import './slide-fonts';

/**
 * Applies the dark theme before the first paint. `ThemeProvider` resolves the
 * theme (the `theme` key in localStorage, else the system preference) only
 * once the page's scripts run, so a server-rendered page would otherwise be
 * painted light and flip to dark afterwards. Keep in step with
 * `lib/hooks/use-theme.tsx`.
 */
const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem('theme');if(t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

// Keep the browser's default cutout avoidance: full-screen routes such as
// classroom do not yet pad their controls for edge-to-edge rendering.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://kelaska.riau.ai'),
  title: 'Kelas KA',
  description:
    'Platform pembelajaran interaktif berbasis AI Kelas KA. Unggah PDF untuk menghasilkan pengalaman belajar imersif secara instan.',
  // No raster og:image ships in the repo yet (the share wordmark is SVG, which
  // crawlers do not render). The metadata below still gives every platform a
  // correct link preview: title, description, site name and locale.
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Kelas Kecerdasan Artifisial',
    title: 'Kelas KA',
    description:
      'Platform pembelajaran interaktif berbasis AI Kelas KA. Unggah PDF untuk menghasilkan pengalaman belajar imersif secara instan.',
    locale: 'id_ID',
  },
  twitter: {
    card: 'summary',
    title: 'Kelas KA',
    description:
      'Platform pembelajaran interaktif berbasis AI Kelas KA. Unggah PDF untuk menghasilkan pengalaman belajar imersif secara instan.',
  },
  icons: {
    icon: '/favicon.png',
    shortcut: '/favicon.ico',
    apple: '/apple-icon.png',
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The client hydrates with this same locale and bundle instead of detecting
  // its own, so the first render matches the server's HTML.
  //
  // A static export (Vercel) has no request at render time: `cookies()` and
  // `headers()` are unavailable, so the build pins the default locale and the
  // desktop-first layout. The browser can still switch language/theme after
  // hydration through the existing providers.
  const staticUi = process.env.STATIC_UI === '1';
  let locale = resolveRequestLocale({ cookie: undefined, acceptLanguage: null });
  let initialMobileLayout = false;
  if (!staticUi) {
    const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
    locale = resolveRequestLocale({
      cookie: cookieStore.get(LOCALE_COOKIE)?.value,
      acceptLanguage: headerStore.get('accept-language'),
    });
    initialMobileLayout = identifyRequestDevice(headerStore.get('user-agent')).initialMobileLayout;
  }
  const resources = await loadLocaleResource(locale);

  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        className={`${GeistSans.variable} ${GeistMono.variable} antialiased`}
        suppressHydrationWarning
      >
        <AdaptiveProvider initialMobileLayout={initialMobileLayout}>
          <ThemeProvider>
            <I18nProvider initialLocale={locale} initialResources={resources}>
              <ModelSettingsInit />
              <AgentRegistryInit />
              {/* The signed-in account, and the workspace shell's host
                  extension slots it fills (identity, account menu). On a
                  deployment without accounts it renders the shell exactly as
                  upstream does. `AuthSessionProvider` renders
                  `WorkbenchShellExtensionsProvider` internally, so only the
                  exporter SDK provider is added here. */}
              <AuthSessionProvider>
                <ExporterSdkProvider enabled={isExporterSdkEnabled()}>
                  <NativeChatContext value={isPiNativeChildRuntimeEnabled()}>
                    <AccessCodeGuard>{children}</AccessCodeGuard>
                  </NativeChatContext>
                </ExporterSdkProvider>
              </AuthSessionProvider>
              <Toaster position="top-center" />
              {/* After the Toaster: this one raises a toast on mount when
                persistence is already broken, and a toast raised before its
                host exists has nowhere to go. */}
              <StorageHealthNotice />
              <BackendStatusBanner />
            </I18nProvider>
          </ThemeProvider>
        </AdaptiveProvider>
      </body>
    </html>
  );
}
