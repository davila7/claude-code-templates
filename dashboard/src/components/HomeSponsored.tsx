import { useEffect, useState } from 'react';
import { fetchActiveAds, matchesAd } from '../lib/ads';
import { componentPath } from '../lib/component-url';
import { shortDescription, SINGULAR, TYPE_LABELS } from '../lib/home-shelves';

/**
 * The home's sponsored slot (CCT Ads): one labeled card above the shelves,
 * never inside them, so a paid placement cannot change an organic order.
 *
 * Inert while PUBLIC_ADS_ENABLED is off: fetchActiveAds() then returns [] and
 * makes no request, and this renders nothing. The ad comes from
 * /api/ads/active (contract in dashboard/docs/ads-contract.md); the card shows
 * only when the component is still in the public catalog, like the grid and
 * Cmd+K. Impressions and clicks are counted by lib/placement-tracking.ts when
 * the endpoint sends the ad id (contract 2).
 */

interface Card {
  id?: string;
  type: string;
  path: string;
  name: string;
  description: string;
}

interface CatalogEntry {
  name?: string;
  path?: string;
  description?: string;
}

const cleanPath = (p: string | undefined) => String(p ?? '').replace(/\.(md|json)$/, '');
const SPOT_KEY = /^[A-Za-z0-9_-]{1,64}$/;

export default function HomeSponsored() {
  const [card, setCard] = useState<Card | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ads = await fetchActiveAds();
      for (const ad of ads) {
        if (!/^[a-z]+$/.test(ad.component_type)) continue;
        try {
          const res = await fetch(`/components/${ad.component_type}.json`);
          if (!res.ok) continue;
          const list: CatalogEntry[] = await res.json();
          // component_path is the catalog path as listed (agents keep .md).
          const entry = list.find((c) => matchesAd(ad, ad.component_type, String(c.path ?? '')) || matchesAd(ad, ad.component_type, cleanPath(c.path)));
          if (!entry || cancelled) continue;
          setCard({
            id: (ad as { id?: string }).id,
            type: ad.component_type,
            path: cleanPath(entry.path),
            name: entry.name || ad.component_name,
            description: shortDescription(entry.description),
          });
          return;
        } catch {
          // Fail open: no card.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!card) return null;
  const spot = card.id && SPOT_KEY.test(card.id) ? `sponsored/${card.id}` : undefined;

  return (
    <section aria-label="Sponsored component">
      <a
        href={componentPath(card.type, card.path)}
        rel="sponsored"
        data-spot={spot}
        data-spot-surface={spot ? 'home' : undefined}
        className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-card-bg)] px-4 py-3 hover:border-[var(--color-accent)] hover:bg-[var(--color-card-hover)] transition-colors duration-150"
      >
        <span className="flex items-center gap-2 shrink-0">
          <span className="font-ui-mono text-[10.5px] uppercase tracking-[0.08em] text-[var(--color-text-tertiary)] border border-[var(--color-border)] rounded px-1.5 py-0.5">
            Sponsored
          </span>
          <span className="text-[13.5px] font-semibold text-[var(--color-text-primary)]">{card.name}</span>
          <span className="font-ui-mono text-[11.5px] text-[var(--color-text-tertiary)]">
            {SINGULAR[card.type] ?? TYPE_LABELS[card.type] ?? card.type}
          </span>
        </span>
        <span className="text-[12.5px] leading-[1.45] text-[var(--color-text-secondary)] min-w-0">{card.description}</span>
      </a>
    </section>
  );
}
