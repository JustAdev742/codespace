import { useCallback, useMemo, useRef, useState } from 'preact/hooks';
import type { HudApi, UiApi, UiScreenProps } from '../../core/contracts';
import { useMenuNav } from '../../ui/menus/nav';
import { uiSound } from '../../ui/sound';
import type { PaySource, PropertyOffer } from '../../../shared/services/api';
import { catalog, type PropertyKind } from '../../../shared/services/catalog';
import { propertyResaleValue } from '../../../shared/services/rules';
import { formatDollars } from '../services/common';
import type { GameServices } from '../services/tokens';
import { useAction, useChanges } from './hooks';

/**
 * Real Estate (online team): the property purchase dialog. Lists every listing with what the
 * character can do about it (owned, available, locked by level, at the per-kind limit,
 * unaffordable), shows the selected one's details, and buys or sells it through
 * PropertyService — the authoritative server online (price, level, limits and funds are
 * checked again there in one transaction; this screen only shows the server's answer), the
 * local rules engine in single-player. The HUD wallet updates from WalletToken.
 */

export interface EstateCtx {
  services: GameServices;
  ui: UiApi;
  hud: HudApi | null;
  online: boolean;
}

type Filter = 'all' | 'homes' | 'garages' | 'business';
const FILTERS: Array<{ id: Filter; label: string; kinds: PropertyKind[] | null }> = [
  { id: 'all', label: 'All', kinds: null },
  { id: 'homes', label: 'Homes', kinds: ['apartment', 'house'] },
  { id: 'garages', label: 'Garages', kinds: ['garage'] },
  { id: 'business', label: 'Business', kinds: ['nightclub', 'warehouse', 'workshop', 'office', 'facility'] },
];

const STATUS_LABEL: Record<PropertyOffer['status'], string> = {
  owned: 'Owned',
  available: 'For sale',
  locked: 'Locked',
  limit: 'Limit',
  unaffordable: 'Short',
};

export function RealEstate({ back, e }: UiScreenProps & { e: EstateCtx }) {
  const root = useRef<HTMLDivElement>(null);
  const { economy, property } = e.services;
  const subEconomy = useCallback((fn: () => void) => economy.subscribe(fn), [economy]);
  const subProperty = useCallback((fn: () => void) => property.subscribe(fn), [property]);
  const v = useChanges(subEconomy) + useChanges(subProperty);
  const [filter, setFilter] = useState<Filter>('all');
  const offers = useMemo(() => property.offers(), [v]);
  const shown = useMemo(() => {
    const kinds = FILTERS.find((f) => f.id === filter)!.kinds;
    const list = kinds ? offers.filter((o) => kinds.includes(o.listing.kind)) : offers.slice();
    // what you can act on first, then by price
    const rank = { owned: 0, available: 1, unaffordable: 2, limit: 3, locked: 4 } as const;
    return list.sort((a, b) => rank[a.status] - rank[b.status] || a.listing.price - b.listing.price);
  }, [offers, filter]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = shown.find((o) => o.listing.id === selectedId) ?? offers.find((o) => o.listing.id === selectedId) ?? shown[0] ?? null;
  useMenuNav(root, [filter]);
  const b = economy.balances();

  return (
    <div class="screen screen-dim" data-screen="properties" ref={root}>
      <div class="screen-header">
        <div class="brand">
          ISLA <span>SANTOS</span>
        </div>
        <div class="pause-meta">
          <b>Real Estate</b>
          <span>{e.online ? 'Server-verified purchases' : 'Single-player save'}</span>
        </div>
      </div>
      <div class="ol-body ol-estate">
        <section class="panel ol-panel">
          <div class="seg ol-filter" role="group" aria-label="Filter">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          <div class="ol-list" data-list="properties">
            {shown.map((o, i) => (
              <button
                key={o.listing.id}
                class="ol-offer"
                data-property={o.listing.id}
                data-status={o.status}
                data-autofocus={i === 0 ? '' : undefined}
                aria-current={selected?.listing.id === o.listing.id}
                onFocus={() => setSelectedId(o.listing.id)}
                onClick={() => setSelectedId(o.listing.id)}
              >
                <div>
                  <div class="title">{o.listing.name}</div>
                  <div class="sub">
                    {prettify(o.listing.districtId)} · {kindLabel(o.listing.kind)}
                    {o.listing.garageSlots > 0 ? ` · ${o.listing.garageSlots}-car garage` : ''}
                  </div>
                </div>
                <div class="price">
                  {formatDollars(o.listing.price)}
                  <small>
                    <span class={`ol-chip ${o.status}`}>{o.status === 'locked' ? `Level ${o.listing.minLevel}` : STATUS_LABEL[o.status]}</span>
                  </small>
                </div>
              </button>
            ))}
          </div>
        </section>
        <section class="panel ol-panel ol-detail" key={selected?.listing.id ?? 'none'}>
          {selected ? <Detail o={selected} e={e} /> : <div class="ol-empty">Nothing listed.</div>}
          <div class="ol-funds">
            <span>
              Cash <b data-funds="cash">{formatDollars(b.cash)}</b>
            </span>
            <span>
              Bank <b data-funds="bank">{formatDollars(b.bank)}</b>
            </span>
          </div>
        </section>
      </div>
      <div class="footer-hints">
        <span>
          <span class="key">↑</span>
          <span class="key">↓</span>Browse
        </span>
        <span>
          <span class="key">Enter</span>Select
        </span>
        <span>
          <span class="key">Esc</span>Back
        </span>
        <button class="btn" onClick={back}>
          Close
        </button>
      </div>
    </div>
  );
}

function Detail({ o, e }: { o: PropertyOffer; e: EstateCtx }) {
  const l = o.listing;
  const [pay, setPay] = useState<PaySource>('auto');
  const [confirming, setConfirming] = useState<'buy' | 'sell' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const buy = useAction(async () => {
    const r = await e.services.property.buy(l.id, pay);
    setConfirming(null);
    setDone(`${l.name} is yours. Paid ${formatDollars(r.price)}${r.replayed ? ' (confirmed after a reconnect, charged once)' : ''}.`);
    uiSound('money');
    e.hud?.notify(`Purchased *${l.name}* for ${formatDollars(r.price)}`, { kind: 'money' });
  });
  const sell = useAction(async () => {
    const r = await e.services.property.sell(o.owned!.id);
    setConfirming(null);
    setDone(`Sold for ${formatDollars(r.refund)}, paid in cash.`);
    uiSound('money');
    e.hud?.notify(`Sold *${l.name}* for ${formatDollars(r.refund)}`, { kind: 'money' });
  });
  const business = l.business ? catalog.business(l.business) : null;
  const error = buy.error ?? sell.error;
  const pending = buy.pending || sell.pending;
  return (
    <>
      <div class="kind">{kindLabel(l.kind)}</div>
      <h2>{l.name}</h2>
      <div class="ol-facts">
        <div>
          <span>District</span>
          <b>{prettify(l.districtId)}</b>
        </div>
        <div>
          <span>Garage</span>
          <b>{l.garageSlots > 0 ? `${l.garageSlots} cars` : 'None'}</b>
        </div>
        <div>
          <span>Business</span>
          <b>{business ? business.name : 'None'}</b>
        </div>
        <div>
          <span>Reputation</span>
          <b>Level {l.minLevel}+</b>
        </div>
      </div>
      <div class="ol-price-big" data-price={l.price}>
        {formatDollars(l.price)}
      </div>
      {o.status === 'owned' ? (
        <>
          <p class="ol-note">You own this property. Selling it back pays {formatDollars(propertyResaleValue(o.owned!.purchasePrice))} in cash; vehicles must be moved out of its garage first.</p>
          {confirming === 'sell' ? (
            <div class="ol-confirm">
              <p>
                Sell <b>{l.name}</b> for {formatDollars(propertyResaleValue(o.owned!.purchasePrice))}?
              </p>
              <div class="ol-actions">
                <button class="btn danger" data-autofocus disabled={pending} data-action="confirm-sell" onClick={() => void sell.run()}>
                  {sell.pending ? 'Selling…' : 'Confirm Sale'}
                </button>
                <button class="btn ghost" disabled={pending} onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div class="ol-actions">
              <button class="btn" data-action="sell" onClick={() => (setDone(null), setConfirming('sell'))}>
                Sell Property
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {o.reason && <p class="ol-note">{o.reason}.</p>}
          <div class="ol-field" style={{ marginTop: '12px' }}>
            <span>Pay from</span>
            <div class="seg ol-seg">
              {(['auto', 'cash', 'bank'] as const).map((p) => (
                <button key={p} type="button" aria-pressed={pay === p} onClick={() => setPay(p)}>
                  {p === 'auto' ? 'Cash, then bank' : p}
                </button>
              ))}
            </div>
          </div>
          {confirming === 'buy' ? (
            <div class="ol-confirm">
              <p>
                Buy <b>{l.name}</b> for <b>{formatDollars(l.price)}</b>
                {pay === 'auto' ? ', cash first and the rest from the bank' : ` from your ${pay}`}?
                {e.online ? ' The server checks the price and your funds again before anything is charged.' : ''}
              </p>
              <div class="ol-actions">
                <button class="btn primary" data-autofocus disabled={pending} data-action="confirm-buy" onClick={() => void buy.run()}>
                  {buy.pending ? 'Contacting the server…' : 'Confirm Purchase'}
                </button>
                <button class="btn ghost" disabled={pending} onClick={() => setConfirming(null)}>
                  Cancel
                </button>
                {buy.pending && <span class="ol-spinner" aria-hidden="true" />}
              </div>
            </div>
          ) : (
            <div class="ol-actions">
              <button class="btn primary" data-action="buy" disabled={o.status !== 'available'} onClick={() => (setDone(null), setConfirming('buy'))}>
                Buy Property
              </button>
            </div>
          )}
        </>
      )}
      {done && (
        <p class="ol-ok" role="status" data-result="ok">
          {done}
        </p>
      )}
      {error && (
        <p class="ol-error" role="alert" data-result="error">
          {error}
        </p>
      )}
    </>
  );
}

function kindLabel(k: PropertyKind): string {
  return { apartment: 'Apartment', house: 'House', garage: 'Garage', nightclub: 'Nightclub', warehouse: 'Warehouse', workshop: 'Workshop', office: 'Office', facility: 'Facility' }[k];
}

function prettify(id: string): string {
  return id
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
