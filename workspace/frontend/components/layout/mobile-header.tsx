'use client';

import { ArrowLeft, Cpu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MootMark } from '@/components/brand/moot-mark';
import { UserMenu } from './user-menu';
import { useLayout } from './layout-context';
import { useWorkspace } from '@/lib/workspace-context';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function MobileHeader() {
  const { viewMode, mobilePane, openView, openMobileList } = useLayout();
  const { workspace, agents } = useWorkspace();
  const t = useT();
  const onlineCount = agents.filter((a) => a.status === 'online').length;
  const showBack = viewMode === 'connect' || mobilePane === 'detail';

  return (
    <header className="fixed start-0 end-0 top-0 z-50 flex h-[var(--header-height-mobile)] shrink-0 items-center border-b border-line bg-background/90 backdrop-blur-md">
      <div className="flex grow items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-2">
          {showBack ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-full text-muted-foreground"
              aria-label={t('common.back')}
              onClick={() => {
                if (viewMode === 'connect') openView('threads');
                openMobileList();
              }}
            >
              <ArrowLeft className="size-4" />
            </Button>
          ) : (
            <MootMark size={26} />
          )}
          <span className="truncate text-[14.5px] font-medium tracking-[-0.01em]">
            {workspace?.name || t('nav.workspaceFallback')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openView(viewMode === 'connect' ? 'threads' : 'connect')}
            className={cn(
              'h-8 gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-hover hover:text-foreground',
              viewMode === 'connect' && 'bg-selected text-foreground',
            )}
          >
            <span className={cn('size-1.5 rounded-full', onlineCount > 0 ? 'bg-success' : 'bg-subtle-foreground/40')} />
            <Cpu className="size-3.5" />
            <span>{onlineCount > 0 ? onlineCount : t('nav.connectAgent')}</span>
          </Button>
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
