import { useState, useEffect, useRef } from 'react';
import { collectionsApi } from '../lib/collections-api';
import { TYPE_CONFIG } from '../lib/icons';
import TypeIcon from './TypeIcon';
import SendToRepoModal from './SendToRepoModal';
import type { Collection, CollectionItem } from '../lib/types';
import { componentPath } from '../lib/component-url';
import { openSignIn } from '../lib/sign-in';

// ── Auth hook ────────────────────────────────────────────────────────────
function useGlobalAuth() {
  const [state, setState] = useState({ isSignedIn: false, isLoaded: false, email: '' });

  useEffect(() => {
    function check() {
      const clerk = (window as any).Clerk;
      if (clerk?.loaded) {
        const email = clerk.user?.primaryEmailAddress?.emailAddress ?? '';
        setState({ isSignedIn: !!clerk.user, isLoaded: true, email });
      }
    }
    check();
    const interval = setInterval(check, 500);
    const handleChange = () => check();
    window.addEventListener('clerk:session', handleChange);
    return () => { clearInterval(interval); window.removeEventListener('clerk:session', handleChange); };
  }, []);

  const getToken = async () => {
    const clerk = (window as any).Clerk;
    return clerk?.session?.getToken() ?? null;
  };

  return { ...state, getToken };
}

// ── Helpers ──────────────────────────────────────────────────────────────
const TYPE_FLAGS: Record<string, string> = {
  agents: '--agent', commands: '--command', settings: '--setting',
  hooks: '--hook', mcps: '--mcp', skills: '--skill', templates: '--template',
};

function cleanPath(path: string): string {
  return path?.replace(/\.(md|json)$/, '') ?? '';
}

function formatName(name: string): string {
  if (!name) return '';
  return name.replace(/\.(md|json)$/, '').replace(/[-_]/g, ' ')
    .split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function pluralType(type: string): string {
  return type.endsWith('s') ? type : type + 's';
}

// Type order for grouping
const TYPE_ORDER = ['skills', 'agents', 'commands', 'settings', 'hooks', 'mcps'] as const;

function groupByType(items: CollectionItem[]): { type: string; label: string; color: string; items: CollectionItem[] }[] {
  const map: Record<string, CollectionItem[]> = {};
  for (const item of items) {
    const t = pluralType(item.component_type);
    if (!map[t]) map[t] = [];
    map[t].push(item);
  }
  return TYPE_ORDER
    .filter((t) => map[t]?.length)
    .map((t) => ({
      type: t,
      label: TYPE_CONFIG[t]?.label ?? t,
      color: TYPE_CONFIG[t]?.color ?? 'var(--color-text-tertiary)',
      items: map[t],
    }));
}

// ── Project structure tree ───────────────────────────────────────────────
// Maps component types to their real installation paths
interface TreeNode {
  name: string;
  type: 'folder' | 'file';
  color?: string;
  componentType?: string;
  item?: CollectionItem;
  children?: TreeNode[];
}

function getFileName(item: CollectionItem): string {
  const t = pluralType(item.component_type);
  const name = item.component_name?.replace(/\.(md|json)$/, '') ?? '';
  if (t === 'agents') return `${name}.md`;
  if (t === 'commands') return `${name}.md`;
  if (t === 'skills') return name; // skills are folders
  if (t === 'hooks') return `${name}.json`;
  if (t === 'settings') return name; // merged into settings.json
  if (t === 'mcps') return name; // merged into .mcp.json
  return name;
}

function buildProjectTree(items: CollectionItem[]): TreeNode {
  const grouped: Record<string, CollectionItem[]> = {};
  for (const item of items) {
    const t = pluralType(item.component_type);
    if (!grouped[t]) grouped[t] = [];
    grouped[t].push(item);
  }

  const claudeChildren: TreeNode[] = [];

  // .claude/agents/
  if (grouped.agents?.length) {
    claudeChildren.push({
      name: 'agents',
      type: 'folder',
      color: TYPE_CONFIG.agents?.color,
      componentType: 'agents',
      children: grouped.agents.map((item) => ({
        name: getFileName(item),
        type: 'file' as const,
        color: TYPE_CONFIG.agents?.color,
        componentType: 'agents',
        item,
      })),
    });
  }

  // .claude/commands/
  if (grouped.commands?.length) {
    claudeChildren.push({
      name: 'commands',
      type: 'folder',
      color: TYPE_CONFIG.commands?.color,
      componentType: 'commands',
      children: grouped.commands.map((item) => ({
        name: getFileName(item),
        type: 'file' as const,
        color: TYPE_CONFIG.commands?.color,
        componentType: 'commands',
        item,
      })),
    });
  }

  // .claude/skills/
  if (grouped.skills?.length) {
    claudeChildren.push({
      name: 'skills',
      type: 'folder',
      color: TYPE_CONFIG.skills?.color,
      componentType: 'skills',
      children: grouped.skills.map((item) => ({
        name: getFileName(item),
        type: 'folder' as const,
        color: TYPE_CONFIG.skills?.color,
        componentType: 'skills',
        item,
      })),
    });
  }

  // .claude/hooks/ (script files)
  if (grouped.hooks?.length) {
    claudeChildren.push({
      name: 'hooks',
      type: 'folder',
      color: TYPE_CONFIG.hooks?.color,
      componentType: 'hooks',
      children: grouped.hooks.map((item) => ({
        name: getFileName(item),
        type: 'file' as const,
        color: TYPE_CONFIG.hooks?.color,
        componentType: 'hooks',
        item,
      })),
    });
  }

  // .claude/settings.json (settings + hooks config)
  if (grouped.settings?.length) {
    claudeChildren.push({
      name: 'settings.json',
      type: 'file',
      color: TYPE_CONFIG.settings?.color,
      componentType: 'settings',
      children: grouped.settings.map((item) => ({
        name: formatName(item.component_name),
        type: 'file' as const,
        color: TYPE_CONFIG.settings?.color,
        componentType: 'settings',
        item,
      })),
    });
  }

  const root: TreeNode = {
    name: 'project',
    type: 'folder',
    children: [
      {
        name: '.claude',
        type: 'folder',
        children: claudeChildren,
      },
    ],
  };

  // .mcp.json at project root
  if (grouped.mcps?.length) {
    root.children!.push({
      name: '.mcp.json',
      type: 'file',
      color: TYPE_CONFIG.mcps?.color,
      componentType: 'mcps',
      children: grouped.mcps.map((item) => ({
        name: formatName(item.component_name),
        type: 'file' as const,
        color: TYPE_CONFIG.mcps?.color,
        componentType: 'mcps',
        item,
      })),
    });
  }

  return root;
}

// ── Tree node component ──────────────────────────────────────────────────
function ProjectTreeNode({
  node,
  depth,
  expandedPaths,
  togglePath,
  currentPath,
  onRemoveItem,
  collectionId,
}: {
  node: TreeNode;
  depth: number;
  expandedPaths: Set<string>;
  togglePath: (path: string) => void;
  currentPath: string;
  onRemoveItem: (item: CollectionItem, collectionId: string) => void;
  collectionId: string;
}) {
  const fullPath = currentPath ? `${currentPath}/${node.name}` : node.name;
  const isExpanded = expandedPaths.has(fullPath);
  const hasChildren = node.children && node.children.length > 0;
  const isLeafFile = node.type === 'file' && node.item;
  const isContainerFile = node.type === 'file' && hasChildren && !node.item;
  const isClickable = hasChildren || isLeafFile;
  const pl = depth * 12 + 8;

  // File icon (document)
  const fileIcon = (
    <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" style={{ color: node.color ?? 'var(--color-text-tertiary)' }}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  );

  // Folder icon
  const folderIcon = (color?: string) => (
    <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" style={{ color: color ?? 'var(--color-text-tertiary)' }}>
      {isExpanded ? (
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 19a2 2 0 01-2-2V7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v1M5 19h14a2 2 0 002-2v-5a2 2 0 00-2-2H9a2 2 0 00-2 1.85L5 19z" />
      ) : (
        <path strokeLinecap="round" strokeLinejoin="round" d="M2 17V7a2 2 0 012-2h5l2 2h9a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2z" />
      )}
    </svg>
  );

  if (isLeafFile) {
    // Leaf file with link to component
    return (
      <div
        className="group/treeitem flex items-center gap-1.5 py-[4px] rounded-md text-[12px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-2)] transition-colors"
        style={{ paddingLeft: pl }}
      >
        {fileIcon}
        <a
          href={componentPath(node.item!.component_type, cleanPath(node.item!.component_path))}
          className="truncate flex-1 hover:underline"
          style={{ color: node.color }}
        >
          {node.name}
        </a>
        <button
          onClick={(e) => { e.stopPropagation(); onRemoveItem(node.item!, collectionId); }}
          className="p-0.5 rounded hover:bg-white/10 text-[var(--color-text-tertiary)] hover:text-red-400 transition-colors opacity-0 group-hover/treeitem:opacity-100 shrink-0 mr-1"
          title="Remove"
        >
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <div>
      <div
        onClick={() => { if (isClickable) togglePath(fullPath); }}
        role={isClickable ? 'button' : undefined}
        className={`flex items-center gap-1.5 py-[4px] rounded-md text-[12px] transition-colors ${
          isClickable ? 'cursor-pointer hover:bg-[var(--color-surface-2]' : ''
        } ${node.name === '.claude' ? 'text-[var(--color-text-primary)] font-medium' : 'text-[var(--color-text-secondary)]'}`}
        style={{ paddingLeft: pl }}
      >
        {/* Chevron for expandable nodes */}
        {hasChildren ? (
          <svg
            className={`w-3 h-3 shrink-0 text-[var(--color-text-tertiary)] transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        ) : (
          <span className="w-3 shrink-0" />
        )}
        {/* Icon */}
        {node.type === 'folder' ? folderIcon(node.color) : isContainerFile ? fileIcon : folderIcon(node.color)}
        {/* Name */}
        <span className="truncate" style={{ color: node.name === '.claude' || node.name === 'project' ? undefined : node.color }}>
          {node.name}{node.type === 'folder' && node.name !== 'project' ? '/' : ''}
        </span>
        {/* Count badge for type folders */}
        {node.componentType && hasChildren && (
          <span className="text-[10px] text-[var(--color-text-tertiary)] ml-auto mr-1">
            {node.children!.length}
          </span>
        )}
      </div>
      {/* Children */}
      {isExpanded && hasChildren && (
        <div>
          {node.children!.map((child, i) => (
            <ProjectTreeNode
              key={`${child.name}-${i}`}
              node={child}
              depth={depth + 1}
              expandedPaths={expandedPaths}
              togglePath={togglePath}
              currentPath={fullPath}
              onRemoveItem={onRemoveItem}
              collectionId={collectionId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function generateCommand(items: CollectionItem[]): string {
  const grouped: Record<string, string[]> = {};
  for (const item of items) {
    const t = pluralType(item.component_type);
    if (!grouped[t]) grouped[t] = [];
    grouped[t].push(cleanPath(item.component_path));
  }
  let cmd = 'npx claude-code-templates@latest';
  for (const [type, paths] of Object.entries(grouped)) {
    const flag = TYPE_FLAGS[type];
    if (flag) cmd += ` ${flag} ${paths.join(',')}`;
  }
  return cmd;
}

// ── Main content tree (ASCII-style) ──────────────────────────────────────
function MainContentTree({
  node,
  depth,
  isLast,
  prefix,
  onRemoveItem,
  collectionId,
}: {
  node: TreeNode;
  depth: number;
  isLast: boolean;
  prefix: string;
  onRemoveItem: (item: CollectionItem, collectionId: string) => void;
  collectionId: string;
}) {
  const hasChildren = node.children && node.children.length > 0;
  const connector = depth === 0 ? '' : isLast ? '\u2514\u2500\u2500 ' : '\u251C\u2500\u2500 ';
  const childPrefix = depth === 0 ? '' : prefix + (isLast ? '    ' : '\u2502   ');
  const displayName = node.type === 'folder' ? `${node.name}/` : node.name;

  return (
    <div>
      {depth > 0 && (
        <div className="group/treeline flex items-center whitespace-pre leading-6">
          <span className="text-[var(--color-text-tertiary)] select-none">{prefix}{connector}</span>
          {node.item ? (
            <a
              href={componentPath(node.item.component_type, cleanPath(node.item.component_path))}
              className="hover:underline"
              style={{ color: node.color ?? 'var(--color-text-secondary)' }}
            >
              {displayName}
            </a>
          ) : (
            <span style={{ color: node.color ?? (node.name === '.claude' ? 'var(--color-text-primary)' : 'var(--color-text-tertiary)') }} className={node.name === '.claude' ? 'font-semibold' : ''}>
              {displayName}
            </span>
          )}
          {node.item && (
            <button
              onClick={() => onRemoveItem(node.item!, collectionId)}
              className="ml-2 p-0.5 rounded hover:bg-white/10 text-[var(--color-text-tertiary)] hover:text-red-400 transition-colors opacity-0 group-hover/treeline:opacity-100 shrink-0"
              title="Remove"
            >
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      )}
      {hasChildren && node.children!.map((child, i) => (
        <MainContentTree
          key={`${child.name}-${i}`}
          node={child}
          depth={depth + 1}
          isLast={i === node.children!.length - 1}
          prefix={childPrefix}
          onRemoveItem={onRemoveItem}
          collectionId={collectionId}
        />
      ))}
    </div>
  );
}

// ── Context menu ─────────────────────────────────────────────────────────
function CollectionContextMenu({
  onRename, onDelete, onClose,
}: {
  onRename: () => void; onDelete: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [onClose]);

  return (
    <div ref={ref} className="absolute right-0 top-full mt-1 w-36 bg-[var(--color-surface-1)] border border-[var(--color-border)] rounded-lg shadow-xl z-50 py-1">
      <button onClick={onRename} className="flex items-center gap-2 w-full px-3 py-1.5 text-[12px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-white/[0.06]">
        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
        Rename
      </button>
      <button onClick={onDelete} className="flex items-center gap-2 w-full px-3 py-1.5 text-[12px] text-red-400 hover:text-red-300 hover:bg-white/[0.06] transition-colors">
        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
        Delete
      </button>
    </div>
  );
}

// ── Main component ───────────────────────────────────────────────────────
export default function MyComponentsView() {
  const { isSignedIn, isLoaded, email, getToken } = useGlobalAuth();
  const canSendToRepo = email === 'dan.avila7@gmail.com';
  const [collections, setCollections] = useState<Collection[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set(['project', 'project/.claude']));
  const [loading, setLoading] = useState(true);
  const [collectionsLoaded, setCollectionsLoaded] = useState(false);
  const [newName, setNewName] = useState('');
  const newCollectionInput = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [contextMenu, setContextMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [copied, setCopied] = useState(false);
  const [showSendToRepo, setShowSendToRepo] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareUrl, setShareUrl] = useState('');

  useEffect(() => {
    if (isSignedIn) loadCollections();
  }, [isSignedIn]);

  async function loadCollections() {
    setLoading(true);
    setCollectionsLoaded(false);
    try {
      const token = await getToken();
      if (!token) return;
      const cols = await collectionsApi.list(token);
      setCollections(cols);
      setCollectionsLoaded(true);
      if (cols.length > 0 && !selectedId) {
        // ?collection=<id> opens that one (set after the first save).
        const wanted = new URLSearchParams(window.location.search).get('collection');
        const first = cols.find((c) => c.id === wanted) ?? cols[0];
        setSelectedId(first.id);
        setExpandedIds(new Set([first.id]));
      }
    } catch (err) {
      console.error('Failed to load collections:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    if (!newName.trim()) return;
    const token = await getToken();
    if (!token) return;
    setCreating(true);
    try {
      const col = await collectionsApi.create(token, newName.trim());
      setCollections((prev) => [...prev, col]);
      setSelectedId(col.id);
      setNewName('');
    } catch (err) {
      console.error('Failed to create collection:', err);
    } finally {
      setCreating(false);
    }
  }

  async function handleRename(id: string) {
    if (!renameValue.trim()) return;
    const token = await getToken();
    if (!token) return;
    try {
      await collectionsApi.rename(token, id, renameValue.trim());
      setCollections((prev) =>
        prev.map((c) => (c.id === id ? { ...c, name: renameValue.trim() } : c))
      );
      setRenaming(null);
    } catch (err) {
      console.error('Failed to rename:', err);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this collection and all its items?')) return;
    const token = await getToken();
    if (!token) return;
    try {
      await collectionsApi.delete(token, id);
      setCollections((prev) => prev.filter((c) => c.id !== id));
      if (selectedId === id) {
        const remaining = collections.filter((c) => c.id !== id);
        setSelectedId(remaining.length > 0 ? remaining[0].id : null);
      }
    } catch (err) {
      console.error('Failed to delete:', err);
    }
    setContextMenu(null);
  }

  async function handleRemoveItem(item: CollectionItem, collectionId: string) {
    const token = await getToken();
    if (!token) return;
    try {
      await collectionsApi.removeItem(token, item.id, collectionId);
      setCollections((prev) =>
        prev.map((c) =>
          c.id === collectionId
            ? { ...c, collection_items: c.collection_items.filter((i) => i.id !== item.id) }
            : c
        )
      );
    } catch (err) {
      console.error('Failed to remove item:', err);
    }
  }

  function copyCommand(text: string) {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function openShareModal(url: string) {
    setShareUrl(url);
    setShowShareModal(true);
  }

  async function handleShare() {
    if (!selectedCollection) return;
    const isCurrentlyPublic = !!(selectedCollection as any).is_public;

    // If already shared, open modal with existing link
    if (isCurrentlyPublic && (selectedCollection as any).share_slug) {
      openShareModal(`${window.location.origin}/c/${(selectedCollection as any).share_slug}`);
      return;
    }

    setShareLoading(true);
    try {
      const token = await getToken();
      if (!token) return;
      const res = await fetch('/api/collections/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ collectionId: selectedCollection.id, enable: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setCollections(prev => prev.map(c =>
          c.id === selectedCollection.id
            ? { ...c, share_slug: data.share_slug, is_public: data.is_public } as any
            : c
        ));
        if (data.is_public && data.share_slug) {
          openShareModal(`${window.location.origin}/c/${data.share_slug}`);
        }
      }
    } catch (err) {
      console.error('Share failed:', err);
    } finally {
      setShareLoading(false);
    }
  }

  // ── Not loaded ──
  if (!isLoaded) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="w-5 h-5 border-2 border-[var(--color-text-tertiary)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // ── Not signed in ──
  if (!isSignedIn) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-6">
        <div className="w-16 h-16 rounded-2xl bg-[var(--color-surface-3)] flex items-center justify-center mb-4">
          <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
          </svg>
        </div>
        <h2 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">Save your favorite components</h2>
        <p className="text-sm text-[var(--color-text-tertiary)] mb-6 max-w-sm">
          Sign in to create collections and organize the components you use most.
        </p>
        <button
          onClick={() => openSignIn('collection')}
          className="px-5 py-2.5 bg-white text-black rounded-lg text-sm font-medium hover:bg-gray-100 transition-colors"
        >
          Sign In
        </button>
      </div>
    );
  }

  // ── Loading ──
  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-5 h-5 border-2 border-[var(--color-text-tertiary)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  function toggleTreePath(path: string) {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  const selectedCollection = collections.find((c) => c.id === selectedId);
  const selectedItems = selectedCollection?.collection_items ?? [];
  const showLibraryEmptyState = collectionsLoaded && collections.length === 0;

  return (
    <div className={showLibraryEmptyState ? "flex min-h-full flex-col sm:h-full sm:flex-row" : "flex h-full"}>
      {/* ── Sidebar ── */}
      <div className={`flex shrink-0 flex-col border-[var(--color-border)] ${showLibraryEmptyState ? 'border-b sm:w-60 sm:border-r sm:border-b-0' : 'w-60 border-r'}`}>
        <div className="px-4 py-3 border-b border-[var(--color-border)]">
          <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">My Components</h2>
        </div>

        {/* Create new — top */}
        <div className="px-2 py-2 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-1">
            <input
              ref={newCollectionInput}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
              placeholder="New collection..."
              aria-label="New collection name"
              className="min-w-0 flex-1 rounded bg-transparent border-none text-[12px] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)] px-2 py-1.5"
              maxLength={100}
            />
            <button
              onClick={handleCreate}
              disabled={!newName.trim() || creating}
              aria-label="Add collection"
              className="p-1.5 rounded hover:bg-[var(--color-surface-3)] text-[var(--color-text-tertiary)] hover:text-[var(--color-text-primary)] disabled:opacity-30 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
            </button>
          </div>
        </div>

        {/* Collections tree */}
        <div className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
          {collections.map((col) => {
            const isExpanded = expandedIds.has(col.id);
            const isSelected = selectedId === col.id;
            const items = col.collection_items ?? [];

            return (
              <div key={col.id} className="relative">
                {renaming === col.id ? (
                  <div className="px-2 py-1">
                    <input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRename(col.id);
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                      onBlur={() => handleRename(col.id)}
                      className="w-full bg-[var(--color-surface-3)] border-none rounded text-[12px] text-[var(--color-text-primary)] px-2 py-1 outline-none focus:ring-1 focus:ring-blue-500"
                      maxLength={100}
                    />
                  </div>
                ) : (
                  <div
                    onClick={() => {
                      setSelectedId(col.id);
                      setExpandedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(col.id)) next.delete(col.id);
                        else next.add(col.id);
                        return next;
                      });
                    }}
                    role="button"
                    className={`flex items-center gap-1.5 w-full px-2 py-[6px] rounded-md text-[13px] transition-colors group cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--color-surface-3] text-[var(--color-text-primary)] font-medium'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-2]'
                    }`}
                  >
                    {/* Chevron */}
                    <svg
                      className={`w-3 h-3 shrink-0 text-[var(--color-text-tertiary)] transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}`}
                      fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                    {/* Folder icon */}
                    <svg className="w-4 h-4 shrink-0 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2 17V7a2 2 0 012-2h5l2 2h9a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2z" />
                    </svg>
                    <span className="truncate flex-1 text-left">{col.name}</span>
                    <span className="text-[10px] text-[var(--color-text-tertiary)]">
                      {items.length}
                    </span>
                    <button
                      onClick={(e) => { e.stopPropagation(); setContextMenu(contextMenu === col.id ? null : col.id); }}
                      aria-label={`Options for ${col.name}`}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-0.5 rounded hover:bg-white/10 transition-all"
                    >
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v.01M12 12v.01M12 19v.01" />
                      </svg>
                    </button>
                  </div>
                )}

                {contextMenu === col.id && (
                  <CollectionContextMenu
                    onRename={() => { setRenaming(col.id); setRenameValue(col.name); setContextMenu(null); }}
                    onDelete={() => handleDelete(col.id)}
                    onClose={() => setContextMenu(null)}
                  />
                )}

                {/* Expanded tree items — project structure */}
                {isExpanded && items.length > 0 && (() => {
                  const tree = buildProjectTree(items);
                  return (
                    <div className="ml-1 mt-0.5 mb-1">
                      {tree.children!.map((child, i) => (
                        <ProjectTreeNode
                          key={`${child.name}-${i}`}
                          node={child}
                          depth={1}
                          expandedPaths={expandedPaths}
                          togglePath={toggleTreePath}
                          currentPath="project"
                          onRemoveItem={handleRemoveItem}
                          collectionId={col.id}
                        />
                      ))}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Main content ── */}
      <div className="flex-1 overflow-y-auto">
        {showLibraryEmptyState ? (
          <section className="flex min-h-full flex-col items-center justify-center px-6 py-14 text-center sm:py-16">
            <svg aria-hidden="true" viewBox="0 0 168 132" className="mb-7 h-auto w-36 sm:w-42" fill="none" strokeWidth="1.5">
              <rect x="23" y="20" width="99" height="82" rx="12" transform="rotate(-9 23 20)" fill="var(--color-surface-1)" stroke="var(--color-border-strong)" />
              <rect x="43" y="32" width="105" height="84" rx="12" fill="var(--color-surface-2)" stroke="var(--color-border-strong)" />
              <g stroke="var(--color-text-tertiary)" strokeLinecap="round" strokeLinejoin="round">
                <rect x="58" y="53" width="21" height="15" rx="4" />
                <path d="M68.5 53v-4m-4 11h.1m7.8 0h.1M88 60h42M58 81h62M58 94h44" />
              </g>
              <path d="M125 86h19a4 4 0 0 1 4 4v32l-13.5-8-13.5 8V90a4 4 0 0 1 4-4Z" fill="var(--color-accent)" />
            </svg>
            <h3 className="text-xl font-semibold tracking-tight text-[var(--color-text-primary)] sm:text-2xl">
              Start your component library
            </h3>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-[var(--color-text-secondary)]">
              Browse agents, skills, and other components. Bookmark the ones you want to use again.
            </p>
            <a href="/agents" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-accent-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-800">
              Browse agents
            </a>
            <button type="button" onClick={() => newCollectionInput.current?.focus()} className="mt-2 min-h-11 rounded-md px-3 text-sm font-medium text-[var(--color-text-secondary)] underline-offset-4 hover:underline">
              Create a collection
            </button>
          </section>
        ) : !selectedCollection ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <p className="text-sm text-[var(--color-text-tertiary)]">Select a collection</p>
          </div>
        ) : selectedItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-20 h-20 rounded-2xl bg-[var(--color-surface-2)] border border-[var(--color-border)] flex items-center justify-center mb-6">
              <svg className="w-10 h-10 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
              </svg>
            </div>
            <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)] mb-2">
              Collection is empty
            </h3>
            <p className="text-[13px] text-[var(--color-text-secondary)] max-w-md leading-relaxed mb-6">
              "{selectedCollection.name}" doesn't have any components yet. Browse the marketplace and click the bookmark icon to save components here.
            </p>
            <a
              href="/agents"
              className="px-4 py-2 bg-[var(--color-primary-500)] hover:bg-[var(--color-primary-600)] rounded-lg text-[13px] font-medium text-white transition-all"
            >
              Browse Components
            </a>
          </div>
        ) : (
          <div className="p-6">
            {/* Header + install command */}
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-semibold text-[var(--color-text-primary)]">{selectedCollection.name}</h3>
                <span className="text-[12px] text-[var(--color-text-tertiary)]">
                  {selectedItems.length} component{selectedItems.length !== 1 ? 's' : ''}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={handleShare}
                  disabled={shareLoading}
                  className={`flex items-center gap-2 px-4 py-2 border rounded-lg text-[13px] font-medium transition-colors ${
                    (selectedCollection as any)?.is_public
                      ? 'bg-blue-500/10 text-blue-400 border-blue-500/25 hover:bg-blue-500/20'
                      : 'bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-primary)] border-[var(--color-border)]'
                  }`}
                  title={(selectedCollection as any)?.is_public ? 'Click to copy link or disable sharing' : 'Share this collection publicly'}
                >
                  {shareLoading ? (
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                  ) : shareCopied ? (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" /></svg>
                  )}
                  {shareCopied ? 'Link Copied!' : (selectedCollection as any)?.is_public ? 'Shared' : 'Share'}
                </button>
                {canSendToRepo && (
                  <button
                    onClick={() => setShowSendToRepo(true)}
                    className="flex items-center gap-2 px-4 py-2 bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-primary)] border border-[var(--color-border)] rounded-lg text-[13px] font-medium transition-colors"
                    title="Create a Pull Request with these components"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
                    </svg>
                    Send to Repo
                  </button>
                )}
                <button
                  onClick={() => copyCommand(generateCommand(selectedItems))}
                  className="flex items-center gap-2 px-4 py-2 bg-white text-black rounded-lg text-[13px] font-medium hover:bg-gray-100 transition-colors"
                >
                  {copied ? (
                    <>
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                      Copied!
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" /></svg>
                      Install All
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Install command */}
            <div className="bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg p-3 mb-6">
              <code className="text-[12px] text-[var(--color-text-secondary)] font-mono break-all leading-relaxed">
                <span className="text-[var(--color-text-tertiary)] select-none">$ </span>
                {generateCommand(selectedItems)}
              </code>
            </div>

            {/* Project structure view */}
            <div className="mb-6">
              <div className="flex items-center gap-2 mb-3">
                <svg className="w-4 h-4 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2 17V7a2 2 0 012-2h5l2 2h9a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2z" />
                </svg>
                <h4 className="text-[13px] font-medium text-[var(--color-text-secondary)]">Project Structure</h4>
                <span className="text-[10px] text-[var(--color-text-tertiary)]">How components will be installed</span>
              </div>
              <div className="bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg p-4 font-mono text-[12px]">
                {(() => {
                  const tree = buildProjectTree(selectedItems);
                  return (
                    <MainContentTree
                      node={tree}
                      depth={0}
                      isLast={true}
                      prefix=""
                      onRemoveItem={handleRemoveItem}
                      collectionId={selectedCollection!.id}
                    />
                  );
                })()}
              </div>
            </div>

            {/* Component cards grouped by type */}
            <div className="space-y-6">
              {groupByType(selectedItems).map((group) => (
                <div key={group.type}>
                  {/* Section header */}
                  <div className="flex items-center gap-2 mb-3">
                    <div
                      className="w-5 h-5 rounded flex items-center justify-center"
                      style={{ backgroundColor: `${group.color}18`, color: group.color }}
                    >
                      <TypeIcon type={group.type} size={14} />
                    </div>
                    <h4 className="text-[13px] font-semibold" style={{ color: group.color }}>
                      {group.label}
                    </h4>
                    <span className="text-[11px] text-[var(--color-text-tertiary)]">
                      ({group.items.length})
                    </span>
                  </div>
                  {/* Cards grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {group.items.map((item) => {
                      const config = TYPE_CONFIG[group.type];
                      return (
                        <div
                          key={item.id}
                          className="group/card flex items-start gap-3 p-3.5 rounded-xl bg-[var(--color-card-bg)] border border-[var(--color-border)] hover:border-[var(--color-border-hover)] hover:bg-[var(--color-card-hover)] transition-all duration-200"
                        >
                          <div
                            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                            style={{ backgroundColor: config ? `${config.color}12` : 'rgba(255, 255, 255, 0.03)', color: config?.color ?? 'var(--color-text-tertiary)' }}
                          >
                            <TypeIcon type={group.type} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <a
                              href={componentPath(item.component_type, cleanPath(item.component_path))}
                              className="text-[13px] font-medium text-[var(--color-text-primary)] hover:text-white transition-colors line-clamp-1"
                            >
                              {formatName(item.component_name)}
                            </a>
                            {item.component_category && (
                              <div className="flex items-center gap-1.5 mt-1">
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.06] text-[var(--color-text-tertiary)]">
                                  {item.component_category}
                                </span>
                              </div>
                            )}
                          </div>
                          <button
                            onClick={() => handleRemoveItem(item, selectedCollection!.id)}
                            className="p-1.5 rounded hover:bg-white/10 text-[var(--color-text-tertiary)] hover:text-red-400 transition-colors opacity-0 group-hover/card:opacity-100 shrink-0"
                            title="Remove"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {showSendToRepo && selectedCollection && (
        <SendToRepoModal
          items={selectedItems}
          collectionName={selectedCollection.name}
          onClose={() => setShowSendToRepo(false)}
        />
      )}

      {/* Share Modal */}
      {showShareModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setShowShareModal(false)}
        >
          <div
            className="relative w-full max-w-md mx-4 p-6 rounded-2xl border"
            style={{ background: 'var(--color-surface-1)', borderColor: 'var(--color-border)', boxShadow: '0 25px 50px rgba(0,0,0,0.4)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close */}
            <button
              onClick={() => setShowShareModal(false)}
              className="absolute top-4 right-4 w-7 h-7 rounded-lg flex items-center justify-center transition-colors"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>

            {/* Header */}
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'rgba(59,130,246,0.12)', border: '1px solid rgba(59,130,246,0.2)' }}>
                <svg className="w-5 h-5" style={{ color: '#60a5fa' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" /></svg>
              </div>
              <div>
                <h3 className="text-[15px] font-bold" style={{ color: 'var(--color-text-primary)' }}>Share Collection</h3>
                <p className="text-[12px]" style={{ color: 'var(--color-text-tertiary)' }}>{selectedCollection?.name}</p>
              </div>
            </div>

            {/* Link */}
            <div className="mb-4">
              <label className="text-[11px] font-semibold uppercase tracking-wider mb-2 block" style={{ color: 'var(--color-text-tertiary)' }}>Public link</label>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={shareUrl}
                  className="flex-1 px-3 py-2.5 rounded-lg text-[13px] font-mono outline-none"
                  style={{ background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(shareUrl);
                    setShareCopied(true);
                    setTimeout(() => setShareCopied(false), 2000);
                  }}
                  className="px-4 py-2.5 rounded-lg text-[13px] font-semibold transition-all shrink-0"
                  style={{
                    background: shareCopied ? 'rgba(34,197,94,0.15)' : 'var(--color-surface-3)',
                    color: shareCopied ? '#22c55e' : 'var(--color-text-primary)',
                    border: `1px solid ${shareCopied ? 'rgba(34,197,94,0.3)' : 'var(--color-border)'}`,
                  }}
                >
                  {shareCopied ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            {/* Share on socials */}
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider mb-2 block" style={{ color: 'var(--color-text-tertiary)' }}>Share on</label>
              <div className="flex items-center gap-2">
                <a
                  href={`https://x.com/intent/tweet?text=${encodeURIComponent(`Check out my "${selectedCollection?.name}" Claude Code collection!`)}&url=${encodeURIComponent(shareUrl)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-[13px] font-medium transition-all hover:scale-[1.02] no-underline"
                  style={{ background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', color: 'var(--color-text-primary)' }}
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
                  Post on X
                </a>
                <a
                  href={`https://www.threads.net/intent/post?text=${encodeURIComponent(`Check out my "${selectedCollection?.name}" Claude Code collection! ${shareUrl}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-[13px] font-medium transition-all hover:scale-[1.02] no-underline"
                  style={{ background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', color: 'var(--color-text-primary)' }}
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.59 12c.025 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.96-.065-1.187.408-2.26 1.33-3.02.86-.706 2.035-1.107 3.402-1.162 1.163-.047 2.21.1 3.127.436-.055-.79-.271-1.418-.644-1.88-.478-.593-1.223-.896-2.216-.902h-.04c-.78.003-1.81.27-2.2.992l-1.76-.978C8.737 6.074 10.17 5.47 11.87 5.46h.06c1.49.009 2.686.505 3.535 1.46.745.836 1.2 1.964 1.352 3.353.58.226 1.1.507 1.553.84 1.118.82 1.927 1.907 2.372 3.166.775 2.19.592 4.9-1.346 6.797-1.83 1.793-4.093 2.588-7.218 2.612l.012.012zm-1.677-7.87c-.746.04-1.5.186-1.91.476-.38.27-.533.642-.51 1.065.04.703.57 1.39 1.88 1.39h.14c1.44-.072 2.406-1.16 2.72-3.076-.73-.263-1.535-.396-2.32-.355z"/></svg>
                  Post on Threads
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
