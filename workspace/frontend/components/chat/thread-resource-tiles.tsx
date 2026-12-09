'use client';

import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Item, ItemContent, ItemHeader, ItemTitle } from '@/components/ui/item';
import { FileTile } from '@/components/files/file-utils';
import { openArtifactPreview } from '@/lib/thread-artifacts';
import { projectDisplayName } from '@/lib/web-projects';
import type { WorkspaceFile } from '@/lib/types';
import { WithTooltip } from '@/components/ui/with-tooltip';

/** One artifact tile in the thread shelf: a preview on top, its name below. */
export function ResourceTile({ label, hint = label, pressed, onOpen, preview }: {
  label: string;
  hint?: string;
  pressed?: boolean;
  onOpen: () => void;
  preview: ReactNode;
}) {
  return (
    <li className="w-40 shrink-0 snap-start">
      <WithTooltip label={hint}>
        <Item asChild variant="outline" size="xs" className="h-full gap-1.5 bg-background p-1.5 text-left hover:bg-muted/50 aria-pressed:bg-muted">
          <button type="button" onClick={onOpen} aria-pressed={pressed}>
            <ItemHeader>{preview}</ItemHeader>
            <ItemContent className="min-w-0 px-0.5">
              <ItemTitle className="w-full truncate text-xs">{label}</ItemTitle>
            </ItemContent>
            <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
          </button>
        </Item>
      </WithTooltip>
    </li>
  );
}

export function FileResourceTile({ file, pressed }: { file: WorkspaceFile; pressed: boolean }) {
  const label = projectDisplayName(file.filename.split('/').at(-1) || file.filename, file.contentType);
  return (
    <ResourceTile label={label} pressed={pressed} onOpen={() => openArtifactPreview({ kind: 'file', id: file.id })} preview={
      <FileTile file={file} className="h-16 w-full rounded-md shadow-none" />
    } />
  );
}
