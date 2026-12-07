import { useState, useEffect } from 'react';
import type { Cart } from '../lib/types';
import { TYPE_CONFIG } from '../lib/icons';
import { track } from '../lib/analytics';
import { cartToItems, decodeStack, encodeStack, stackPath } from '../lib/stack-link';
import { saveStackAsCollection } from '../lib/save-stack';
import { collectionsApi } from '../lib/collections-api';
import { fetchComponentsByType } from '../lib/data';
import { openSignIn } from '../lib/sign-in';
import { myComponentsUrl } from '../lib/save-component';
import { showToast } from '../lib/toast';

const EMPTY_CART: Cart = {
  agents: [], commands: [], settings: [], hooks: [], mcps: [], skills: [], loops: [], mods: [], templates: [],
};

const TYPE_FLAGS: Record<string, string> = {
  agents: '--agent', commands: '--command', settings: '--setting',
  hooks: '--hook', mcps: '--mcp', skills: '--skill', loops: '--loop',
  mods: '--mod', templates: '--template',
};

function cleanPath(path: string): string {
  return path?.replace(/\.(md|json)$/, '') ?? '';
}

function formatName(name: string): string {
  if (!name) return '';
  return name.replace(/\.(md|json)$/, '').replace(/[-_]/g, ' ')
    .split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export default function CartSidebar() {
  const [open, setOpen] = useState(false);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  // Phones get "Send to your computer": npx does not run there.
  const [isPhone, setIsPhone] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 767px)');
    if (!mq) return;
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  // Load cart
  useEffect(() => {
    // "function-hooks" became "mods": a cart saved before the rename keeps its items under the new key
    function migrate(saved: Record<string, unknown>): Cart {
      const { 'function-hooks': legacy, ...rest } = saved as Record<string, unknown> & { 'function-hooks'?: unknown };
      const cart = { ...EMPTY_CART, ...rest } as Cart;
      if (Array.isArray(legacy) && legacy.length > 0) cart.mods = [...(cart.mods ?? []), ...legacy];
      return cart;
    }

    function loadCart() {
      try {
        const saved = localStorage.getItem('claudeCodeCart');
        if (saved) setCart(migrate(JSON.parse(saved)));
      } catch {}
    }

    loadCart();
    window.addEventListener('cart-updated', ((e: CustomEvent) => {
      setCart(migrate(e.detail));
    }) as EventListener);
    window.addEventListener('storage', loadCart);

    return () => window.removeEventListener('storage', loadCart);
  }, []);

  const totalItems = Object.values(cart).reduce((sum, arr) => sum + (arr?.length ?? 0), 0);

  // Generate command
  function generateCommand(): string {
    let cmd = 'npx claude-code-templates@latest';
    for (const [type, items] of Object.entries(cart)) {
      if (items?.length > 0) {
        const flag = TYPE_FLAGS[type];
        if (flag) {
          const paths = items.map((i: any) => cleanPath(i.path)).join(',');
          cmd += ` ${flag} ${paths}`;
        }
      }
    }
    return cmd;
  }

  function removeItem(path: string, type: string) {
    setCart((prev) => {
      const next = { ...prev, [type]: (prev as any)[type]?.filter((i: any) => i.path !== path) ?? [] };
      localStorage.setItem('claudeCodeCart', JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('cart-updated', { detail: next }));
      return next;
    });
  }

  function clearAll() {
    if (!confirm('Clear your entire stack?')) return;
    const empty = { ...EMPTY_CART };
    setCart(empty);
    localStorage.setItem('claudeCodeCart', JSON.stringify(empty));
    window.dispatchEvent(new CustomEvent('cart-updated', { detail: empty }));
  }

  function copyCommand() {
    navigator.clipboard.writeText(generateCommand());
    track('copy_stack_command', { item_count: totalItems, source: 'stack' });
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // /s/<code>: the link itself carries the list and today's date (lib/stack-link.ts).
  function stackUrl(): string | null {
    const code = encodeStack(cartToItems(cart as any));
    return code ? `${window.location.origin}${stackPath(code)}` : null;
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async function copyStackLink() {
    const url = stackUrl();
    if (!url) return;
    track('stack_link_create', { item_count: totalItems, source: 'stack' });
    if (await copyText(url)) {
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } else {
      window.prompt('Copy your stack link:', url);
    }
  }

  async function sendToComputer() {
    const url = stackUrl();
    if (!url) return;
    track('stack_link_create', { item_count: totalItems, source: 'stack' });
    const item_count = totalItems;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'My Claude Code stack', text: 'Install it from your computer:', url });
        track('share_component', { kind: 'stack', method: 'share', item_count, source: 'stack' });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return; // closed the share sheet
      }
    }
    track('share_component', { kind: 'stack', method: 'copy', item_count, source: 'stack' });
    if (await copyText(url)) showToast({ message: 'Link copied. Open it on your computer to install the stack.' });
    else window.prompt('Copy your stack link:', url);
  }

  async function saveAsCollection() {
    const items = cartToItems(cart as any);
    const code = encodeStack(items);
    const stack = code ? decodeStack(code) : null;
    if (!code || !stack || saving) return;
    const clerk = (window as any).Clerk;
    if (!clerk?.user) {
      openSignIn({ kind: 'save-stack', code });
      return;
    }
    setSaving(true);
    try {
      const token = await clerk.session?.getToken();
      if (!token) throw new Error('No session token');
      const { collection } = await saveStackAsCollection(collectionsApi, token, stack, fetchComponentsByType);
      window.location.assign(myComponentsUrl(collection.id));
    } catch (err) {
      console.error('Failed to save the stack as a collection:', err);
      showToast({ message: "Couldn't save your stack. Try again in a moment." });
      setSaving(false);
    }
  }

  function shareTwitter() {
    const cmd = generateCommand();
    const text = `Check out my Claude Code stack!\n\n${cmd}\n\nBuild yours at https://aitmpl.com`;
    window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`, '_blank');
  }

  return (
    <>
      {/* Floating button */}
      {totalItems > 0 && !open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-6 right-6 z-40 flex items-center gap-2.5 pl-4 pr-3 py-3 bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-accent)]/80 hover:from-[var(--color-accent)]/90 hover:to-[var(--color-accent)]/70 text-white rounded-full shadow-lg shadow-[var(--color-accent)]/30 transition-all duration-200 hover:scale-105 hover:shadow-xl hover:shadow-[var(--color-accent)]/40 active:scale-95"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
          </svg>
          <span className="text-[13px] font-semibold">Stack</span>
          <span className="min-w-5 h-5 px-1.5 rounded-full bg-white/25 backdrop-blur-sm text-white text-[11px] font-bold flex items-center justify-center border border-white/20">
            {totalItems}
          </span>
        </button>
      )}

      {/* Overlay */}
      {open && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 animate-in fade-in duration-200" 
          onClick={() => setOpen(false)} 
        />
      )}

      {/* Sidebar panel. The clipping wrapper keeps the closed (off-screen)
          panel inside the viewport box: iOS Safari counts a translated fixed
          element in the page width and zooms the whole site out to fit it. */}
      <div className="fixed inset-0 z-50 overflow-hidden pointer-events-none">
      <div
        className={`absolute top-0 right-0 h-full w-96 max-w-[90vw] bg-[var(--color-surface-0)] border-l border-[var(--color-border)] transform transition-[transform,visibility] duration-300 ease-out flex flex-col pointer-events-auto ${
          open ? 'translate-x-0 shadow-2xl' : 'translate-x-full invisible'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-[var(--color-border)] bg-gradient-to-b from-[var(--color-surface-1)] to-[var(--color-surface-0)] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-accent)]/70 flex items-center justify-center shadow-md shadow-[var(--color-accent)]/20">
              <svg className="w-4.5 h-4.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            </div>
            <div className="flex flex-col">
              <h2 className="text-[15px] font-semibold text-[var(--color-text-primary)] leading-none">Stack Builder</h2>
              <span className="text-[11px] text-[var(--color-text-tertiary)] mt-1">
                {totalItems} {totalItems === 1 ? 'component' : 'components'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {totalItems > 0 && (
              <button
                onClick={clearAll}
                className="text-xs text-[var(--color-text-tertiary)] hover:text-red-400 hover:bg-red-400/10 px-3 py-1.5 rounded-lg transition-all font-medium"
              >
                Clear All
              </button>
            )}
            <button
              onClick={() => setOpen(false)}
              className="p-2 rounded-lg hover:bg-[var(--color-surface-3)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors"
              aria-label="Close sidebar"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-[var(--color-surface-3)] scrollbar-track-transparent min-h-0">
          {totalItems === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center px-6">
              <div className="relative w-24 h-24 rounded-2xl bg-gradient-to-br from-[var(--color-surface-2)] to-[var(--color-surface-3)] border border-[var(--color-border)] flex items-center justify-center mb-5 shadow-sm">
                <svg className="w-12 h-12 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                </svg>
                <div className="absolute -top-1.5 -right-1.5 w-7 h-7 rounded-full bg-[var(--color-accent)]/10 border-2 border-[var(--color-accent)]/30 flex items-center justify-center backdrop-blur-sm">
                  <svg className="w-3.5 h-3.5 text-[var(--color-accent)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                  </svg>
                </div>
              </div>
              <p className="text-base font-semibold text-[var(--color-text-primary)] mb-2">Your stack is empty</p>
              <p className="text-[13px] text-[var(--color-text-secondary)] max-w-xs leading-relaxed">
                Browse components and click the <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-[var(--color-accent)]/10 text-[var(--color-accent)] text-[10px] font-bold mx-0.5">+</span> button to add them to your stack for easy installation.
              </p>
            </div>
          ) : (
            <div className="px-3 py-4">
              {Object.entries(cart).filter(([, items]) => items?.length > 0).map(([type, items], idx, arr) => {
                const config = TYPE_CONFIG[type];
                const isLast = idx === arr.length - 1;
                return (
                  <div key={type} className={!isLast ? 'mb-4 pb-3 border-b border-[var(--color-border)]' : 'mb-2'}>
                    {/* Folder row */}
                    <div className="flex items-center gap-2.5 py-2 px-3 rounded-lg bg-[var(--color-surface-1)] border border-[var(--color-border)] mb-2 shadow-sm">
                      <svg className="w-4 h-4 shrink-0" style={{ color: config?.color ?? 'var(--color-text-tertiary)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />
                      </svg>
                      <span className="text-[13px] font-semibold text-[var(--color-text-primary)]">
                        {config?.label ?? type}
                      </span>
                      <span className="ml-auto text-[10px] px-2 py-0.5 rounded-full bg-[var(--color-surface-3)] text-[var(--color-text-tertiary)] font-semibold tabular-nums border border-[var(--color-border)]">
                        {items.length}
                      </span>
                    </div>
                    {/* File rows with tree lines */}
                    {items.map((item: any, i: number) => {
                      const isLastItem = i === items.length - 1;
                      return (
                        <div
                          key={item.path}
                          className="flex items-center group pl-2 pr-1.5 py-0.5 hover:bg-[var(--color-surface-1)] rounded-md transition-all duration-150"
                        >
                          {/* Tree connector */}
                          <span className="text-[var(--color-border)] text-[13px] font-mono w-7 shrink-0 select-none">
                            {isLastItem ? '└─' : '├─'}
                          </span>
                          {/* File icon */}
                          <svg className="w-3.5 h-3.5 shrink-0 mr-2.5 text-[var(--color-text-tertiary)] group-hover:text-[var(--color-text-secondary)] transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                          </svg>
                          {/* Name */}
                          <span className="text-[12px] text-[var(--color-text-primary)] flex-1 truncate py-2 font-medium">
                            {formatName(item.name)}
                          </span>
                          {/* Remove */}
                          <button
                            onClick={() => removeItem(item.path, type)}
                            className="opacity-0 group-hover:opacity-100 p-1.5 rounded-md hover:bg-red-400/10 text-[var(--color-text-tertiary)] hover:text-red-400 transition-all shrink-0"
                            title="Remove from stack"
                            aria-label={`Remove ${formatName(item.name)}`}
                          >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        {totalItems > 0 && (
          <div className="border-t border-[var(--color-border)] bg-gradient-to-t from-[var(--color-surface-1)] to-[var(--color-surface-0)] p-4 space-y-3 shadow-[0_-8px_16px_rgba(0,0,0,0.08)] shrink-0">
            {/* Command preview */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <svg className="w-3.5 h-3.5 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <span className="text-[11px] text-[var(--color-text-tertiary)] font-semibold uppercase tracking-wide">Installation Command</span>
              </div>
              <div className="bg-[var(--color-surface-2)] rounded-lg p-3 text-[11px] font-mono text-[var(--color-text-secondary)] break-all max-h-20 overflow-y-auto border border-[var(--color-border)] shadow-inner hover:border-[var(--color-accent)]/30 transition-colors">
                {generateCommand()}
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-2">
              <button
                onClick={copyCommand}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-accent)]/80 hover:from-[var(--color-accent)]/90 hover:to-[var(--color-accent)]/70 text-white rounded-lg text-sm font-semibold transition-all duration-200 shadow-md shadow-[var(--color-accent)]/20 hover:shadow-lg hover:shadow-[var(--color-accent)]/30 active:scale-95"
              >
                {copied ? (
                  <>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    Copied!
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                    </svg>
                    Copy Command
                  </>
                )}
              </button>
              <button
                onClick={shareTwitter}
                className="px-3.5 py-2.5 bg-[var(--color-surface-3)] hover:bg-[var(--color-surface-4)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] rounded-lg transition-all duration-200 border border-[var(--color-border)] hover:border-[var(--color-accent)]/30 hover:shadow-sm active:scale-95"
                title="Share on Twitter"
                aria-label="Share on Twitter"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
              </button>
            </div>

            {/* Stack link (no account), "Send to your computer" on phones, and Save as collection */}
            <div className={isPhone ? 'flex flex-col gap-2' : 'flex gap-2'}>
              {isPhone ? (
                <button onClick={sendToComputer} className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-primary)] rounded-lg text-[13px] font-medium transition-colors border border-[var(--color-border)] disabled:opacity-60">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" />
                  </svg>
                  Send to your computer
                </button>
              ) : (
                <button onClick={copyStackLink} className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-primary)] rounded-lg text-[13px] font-medium transition-colors border border-[var(--color-border)] disabled:opacity-60">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 13a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1 1M14 11a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1-1" />
                  </svg>
                  {linkCopied ? 'Link copied' : 'Copy stack link'}
                </button>
              )}
              <button onClick={saveAsCollection} disabled={saving} className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-primary)] rounded-lg text-[13px] font-medium transition-colors border border-[var(--color-border)] disabled:opacity-60">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                </svg>
                {saving ? 'Saving…' : 'Save as collection'}
              </button>
            </div>
            {isPhone && (
              <button onClick={copyStackLink} className="w-full text-center text-[12px] text-[var(--color-text-tertiary)] hover:text-[var(--color-text-primary)] transition-colors">
                {linkCopied ? 'Link copied' : 'Or copy the stack link'}
              </button>
            )}
          </div>
        )}
      </div>
      </div>
    </>
  );
}
