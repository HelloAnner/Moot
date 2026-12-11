'use client';

import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { Archive, ArchiveRestore, GitFork, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/workspace-context';
import type { WorkspaceSession } from '@/lib/types';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useConfirm, usePrompt } from '@/components/ui/dialogs-provider';

/** Quiet hover menu on a conversation row: rename, pin, fork, archive, delete. */
export function ThreadRowMenu({ session, projectActions }: { session: WorkspaceSession; projectActions?: ReactNode }) {
  const { updateSession, renameSession, forkSession } = useWorkspace();
  const prompt = usePrompt();
  const confirm = useConfirm();
  const t = useT();

  const rename = async () => {
    const next = await prompt({
      title: t('threads.renameTitle'),
      placeholder: t('threads.renamePlaceholder'),
      defaultValue: session.title || '',
      confirmText: t('common.rename'),
    });
    const trimmed = next?.trim();
    if (trimmed && trimmed !== session.title) renameSession(session.sessionId, trimmed);
  };

  const fork = async () => {
    const title = (await prompt({
      title: t('threads.forkTitle'),
      description: t('threads.forkDescription'),
      placeholder: t('threads.renamePlaceholder'),
      defaultValue: `${session.title || t('threads.untitled')} (fork)`,
      confirmText: t('threads.fork'),
    }))?.trim();
    if (!title) return;
    try {
      await forkSession(session.sessionId, title);
    } catch {
      toast.error(t('chat.forkThreadFailed'));
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: t('threads.deleteTitle'),
      description: t('threads.deleteDescription', { title: session.title || t('threads.untitled') }),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (ok) updateSession(session.sessionId, { status: 'deleted' });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('threads.threadActions')}
          className="rounded-full text-subtle-foreground opacity-0 transition-opacity hover:bg-hover hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuGroup>
          {projectActions}
          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); void rename(); }}>
            <Pencil />
            <span>{t('common.rename')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={(e) => {
            e.stopPropagation();
            void updateSession(session.sessionId, { pinned: !session.pinned }).catch(() => toast.error(t('threads.pinFailed')));
          }}>
            {session.pinned ? <PinOff /> : <Pin />}
            <span>{t(session.pinned ? 'threads.unpin' : 'threads.pin')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); void fork(); }}>
            <GitFork />
            <span>{t('threads.forkMenu')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={(e) => {
            e.stopPropagation();
            updateSession(session.sessionId, { status: session.status === 'archived' ? 'active' : 'archived' });
          }}>
            {session.status === 'archived'
              ? <><ArchiveRestore /><span>{t('threads.unarchive')}</span></>
              : <><Archive /><span>{t('threads.archive')}</span></>}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onClick={(e) => { e.stopPropagation(); void remove(); }}>
            <Trash2 />
            <span>{t('common.delete')}</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
