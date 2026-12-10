'use client';

import { Activity, useRef } from 'react';
import { ThreadList } from '@/components/threads/thread-list';
import { FileList } from '@/components/files/file-list';
import { useLayout } from './layout-context';

/**
 * The app-shell-4 second inner sidebar: a wide list panel that fills whatever
 * space the sidebar has left over after the icon rail. Each list owns its own
 * `--header-height` header, so it lines up with the rail and the detail header.
 */
export function ListPanel() {
  const { viewMode } = useLayout();
  const visited = useRef(new Set<string>());
  visited.current.add(viewMode);

  return (
    // A floating panel on the canvas: fine border, large radius, faint
    // shadow. Squeezed to zero width the border falls outside the sidebar's
    // overflow and vanishes with it.
    <div className="my-2.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-panel border bg-card shadow-panel">
      {visited.current.has('threads') && <Activity mode={viewMode === 'threads' ? 'visible' : 'hidden'}><ThreadList /></Activity>}
      {visited.current.has('files') && <Activity mode={viewMode === 'files' ? 'visible' : 'hidden'}><FileList /></Activity>}
    </div>
  );
}
