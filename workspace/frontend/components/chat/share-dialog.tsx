'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogBody, DialogFooter, DialogTitle, DialogDescription } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { workspaceApi } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import { useT } from '@/lib/i18n';
import { shareOrigin } from '@/lib/share-origin';
import { threadLink } from '@/lib/thread-link';

export function ShareDialog({ open, onOpenChange, sessionId }: {
  open: boolean; onOpenChange: (open: boolean) => void; sessionId: string;
}) {
  const t = useT();
  const { workspace } = useWorkspace();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setUrl('');
    setFailed(false);
    if (open && workspace) void workspaceApi.getThreadLink(sessionId).then(link => {
      if (active) setUrl(threadLink(shareOrigin(), workspace.slug || workspace.workspaceId, link.id));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [open, sessionId, workspace?.workspaceId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('share.title')}</DialogTitle>
          <DialogDescription>{t('share.threadLinkHint')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <Input aria-label={t('share.threadLink')} readOnly value={url} className="select-all" onFocus={event => event.target.select()} />
          {failed && <Alert variant="destructive"><AlertDescription>{t('share.threadUnavailable')}</AlertDescription></Alert>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.close')}</Button>
          <Button disabled={!url} onClick={() => copyToClipboard(url)}>
            {isCopied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {t(isCopied ? 'common.copied' : 'share.copyThreadLink')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
