'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Tree, Tooltip, type TreeDataNode } from 'antd';
import { ChevronDown, Database, Folder, FolderOpen, RefreshCw } from 'lucide-react';
import { isAborted, knowledgeApi, knowledgeError } from '@/services/knowledge.service';
import { appendKnowledgePage, breadcrumbParts, readKnowledgePage } from './folder-state';
import { useKnowledge } from './KnowledgeProvider';
import styles from './library-workspace.module.css';

const nodeKey = (prefix: string) => 'folder:' + prefix;
export function LibraryFolderTree({ prefix, onSelect }: { prefix: string; onSelect: (prefix: string) => void }) {
  const { root, revision, folderPages, remember } = useKnowledge();
  const [expanded, setExpanded] = useState<React.Key[]>([nodeKey(root)]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(new Map<string, Promise<void>>());
  const controllers = useRef(new Set<AbortController>());
  useEffect(() => () => { for (const controller of controllers.current) controller.abort(); }, []);

  async function load(folder: string, more = false) {
    if (pending.current.has(folder)) return pending.current.get(folder);
    const previous = folderPages[folder];
    if (previous && !more) return;
    const controller = new AbortController(); controllers.current.add(controller);
    const request = (async () => {
      setError(''); setBusy(folder);
      try {
        const page = await readKnowledgePage(knowledgeApi, folder, more ? previous?.nextContinuationToken ?? undefined : undefined, controller.signal);
        if (!controller.signal.aborted) remember(more && previous ? appendKnowledgePage(previous, page) : page);
      } catch (failure) { if (!isAborted(failure) && !controller.signal.aborted) { setError(knowledgeError(failure)); throw failure; } }
      finally { controllers.current.delete(controller); if (!controller.signal.aborted) { pending.current.delete(folder); setBusy(null); } }
    })();
    pending.current.set(folder, request); return request;
  }
  useEffect(() => {
    // An upload can invalidate an ancestor while an earlier listing is in flight.
    for (const controller of controllers.current) controller.abort();
    controllers.current.clear(); pending.current.clear(); setBusy(null);
    const ancestors = [root, ...breadcrumbParts(root, prefix).map(part => part.prefix)];
    setExpanded(previous => Array.from(new Set([...previous, ...ancestors.map(nodeKey)])));
    for (const folder of ancestors) void load(folder)?.catch(() => {});
  }, [prefix, root, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  function branch(folder: string, title: string): TreeDataNode {
    const page = folderPages[folder];
    const children: TreeDataNode[] | undefined = page ? page.folders.map(child => branch(child.prefix, child.name)) : undefined;
    if (page?.nextContinuationToken) children?.push({ key: 'more:' + folder, selectable: false, isLeaf: true,
      title: <Button type="link" size="small" loading={busy === folder} onClick={event => { event.stopPropagation(); void load(folder, true).catch(() => {}); }}>Load more folders</Button> });
    const open = expanded.includes(nodeKey(folder));
    return { key: nodeKey(folder), title: <Tooltip title={title} placement="right"><span className={styles.treeTitle}>{title}</span></Tooltip>,
      icon: folder === root ? <Database size={15} /> : open ? <FolderOpen size={15} /> : <Folder size={15} />,
      isLeaf: Boolean(page && !page.folders.length && !page.nextContinuationToken), children,
    };
  }
  return <div aria-label="Folder navigation">
    <div className={styles.treeHeading}><span><FolderOpen size={15} />Folders</span>
      <Tooltip title="Refresh folders"><Button type="text" size="small" aria-label="Refresh folders" icon={<RefreshCw size={14} />} loading={busy === root}
        onClick={async () => {
          const controller = new AbortController(); controllers.current.add(controller); setBusy(root); setError('');
          try { const page = await readKnowledgePage(knowledgeApi, root, undefined, controller.signal); if (!controller.signal.aborted) remember(page); }
          catch (failure) { if (!controller.signal.aborted) setError(knowledgeError(failure)); }
          finally { controllers.current.delete(controller); if (!controller.signal.aborted) setBusy(null); }
        }} /></Tooltip>
    </div>
    <div className={styles.tree}>
      <Tree blockNode showIcon showLine={{ showLeafIcon: false }} switcherIcon={<ChevronDown size={12} />} virtual={false}
        treeData={[branch(root, 'All documents')]} expandedKeys={expanded} selectedKeys={[nodeKey(prefix)]}
        loadedKeys={Object.keys(folderPages).map(nodeKey)} onExpand={keys => setExpanded(keys)}
        loadData={node => load(String(node.key).slice('folder:'.length))}
        onSelect={keys => { const key = String(keys[0] ?? ''); if (key.startsWith('folder:')) onSelect(key.slice('folder:'.length)); }} />
    </div>
    {error && <Alert type="error" showIcon title="Could not load folders" description={error} action={<Button size="small" onClick={() => void load(prefix).catch(() => {})}>Retry</Button>} />}
    <p className={styles.treeNote}>Browse folders in your knowledge library. Changes are saved to R2.</p>
  </div>;
}
