import type { Metadata, Viewport } from 'next';
import { Toaster } from 'sonner';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@/styles/globals.css';
import '@/styles/studio.css';

export const metadata: Metadata = {
  title: 'Moot · 产研协作工作台',
  description: '协调多人快速实现一个系统的产研协作工作台，由全局架构助手 Moot 统筹 PRD、领域架构与无冲突任务工作项。',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body
        className="min-h-screen overflow-hidden bg-[#f7f8fa] text-[#18181b] antialiased selection:bg-[#3f76ff]/20"
        suppressHydrationWarning
      >
        {children}
        <Toaster
          position="bottom-left"
          toastOptions={{
            style: {
              background: '#ffffff',
              border: '1px solid #e4e4e7',
              color: '#18181b',
              fontSize: '13px',
              boxShadow: '0 8px 24px -6px rgba(16, 24, 40, 0.12)',
            },
          }}
        />
      </body>
    </html>
  );
}
