import type { Metadata, Viewport } from 'next';
import { ThemeProvider } from 'next-themes';
import { Toaster } from '@/components/ui/sonner';
import { WorkspaceAuthProvider } from '@/lib/workspace-auth-context';
import { DialogsProvider } from '@/components/ui/dialogs-provider';
import { I18nProvider } from '@/lib/i18n';
import { getServerTranslations, resolveLocale } from '@/lib/i18n/server';
// Inter for Latin text (Chinese falls through to the platform face, see
// --font-sans in styles/globals.css) and JetBrains Mono for code. Bundled
// from npm, so self-hosted builds and offline installs need no font CDN.
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@/styles/globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslations();
  return {
    title: t('metadata.title'),
    description: t('metadata.description'),
    ...staticMetadata,
  };
}

const staticMetadata: Metadata = {
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  manifest: '/site.webmanifest',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Resolved per request from the persisted cookie, then `Accept-Language`,
  // then the edge geo header. Doing it here — rather than detecting in the
  // browser — means the first paint is already in the right language and SSR
  // and hydration agree on the markup.
  const { locale, hasStoredLocale } = await resolveLocale();

  return (
    <html lang={locale} suppressHydrationWarning>
      <head />
      {/* `suppressHydrationWarning` here is for the browser, not for us:
          extensions routinely stamp attributes onto <body> (cz-shortcut-listen,
          grammarly-*, …) before React hydrates, and each one raises a mismatch
          that buries real warnings. Scoped to this element — children still
          report normally. */}
      <body
        className="bg-background font-sans text-foreground"
        suppressHydrationWarning
      >
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <I18nProvider initialLocale={locale} hasStoredLocale={hasStoredLocale}>
            <WorkspaceAuthProvider>
              <DialogsProvider>
                {children}
              </DialogsProvider>
            </WorkspaceAuthProvider>
            <Toaster />
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
