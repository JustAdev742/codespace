// Who is at the other end of a request, for the limits the server keeps per address.
//
// Behind a proxy the socket's peer is the proxy. Each proxy that adds to X-Forwarded-For writes
// the address it was reached from on the right of the list, so behind n trusted proxies the
// visitor is the entry n places from the right; anything further left was sent by the visitor
// and proves nothing. An edge may instead set a header of its own that a visitor cannot forge
// through it (Cloudflare's CF-Connecting-IP): named in `header`, it wins when it is there.
import { isIP } from 'node:net';

/**
 * An address as a proxy may write it, made plain: without a port ("198.51.100.7:51234",
 * "[2001:db8::1]:443"), brackets or a zone. '' when what is left is not an address at all.
 */
export function plainAddress(written) {
  let a = String(written ?? '').trim();
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(a);
  if (v4) a = v4[1];
  const v6 = /^\[([^\]]+)\](?::\d+)?$/.exec(a);
  if (v6) a = v6[1];
  a = a.split('%')[0];
  return isIP(a) ? a : '';
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {{ hops?: number, header?: string }} [trust] how many proxies append to X-Forwarded-For,
 *   and the name of a header the edge itself sets to the visitor's address
 */
export function clientAddress(req, { hops = 0, header = '' } = {}) {
  if (header) {
    // sent twice, the two arrive joined by a comma: an edge that adds its own line adds it last
    const v = plainAddress(String(req.headers[header.toLowerCase()] || '').split(',').pop());
    if (v) return v;
  }
  if (hops > 0) {
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    // an entry that is not an address counts as the proxy itself: everyone behind a broken proxy
    // shares one set of limits, which is safer than letting a visitor choose theirs
    const v = list.length ? plainAddress(list[Math.max(0, list.length - hops)]) : '';
    if (v) return v;
  }
  return plainAddress(req.socket?.remoteAddress) || '?';
}

/** The eight groups of an IPv6 address, as numbers. */
function groups(s) {
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const all = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return all.slice(0, 8).map((g) => parseInt(g, 16) || 0);
}
const hex = (g) => g.map((n) => n.toString(16)).join(':');

/**
 * The key a limit is kept under. An IPv4 address is itself (also when it comes written as
 * ::ffff:a.b.c.d). An IPv6 address counts by its /64, the block one household or one machine is
 * handed, so stepping through the addresses inside it does not start a limit afresh.
 */
export function addressKey(address) {
  const s = String(address).trim().replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (v4) return v4[1];
  if (!s.includes(':')) return s;
  return `${hex(groups(s).slice(0, 4))}::/64`;
}

/**
 * Every key an address is counted under, each with how many times one address's share it may
 * hold. Somebody with IPv6 is handed a /64, but often the /56 or the /48 around it as well, each
 * of them hundreds or thousands of /64s: so the /56 and the /48 are counted too, and may hold
 * two and four times what one /64 may. Counted by the /64 alone, a limit is no limit at all to
 * whoever has a /48.
 * @returns {{ key: string, scale: number }[]}
 */
export function addressKeys(address) {
  const key = addressKey(address);
  if (!key.endsWith('::/64')) return [{ key, scale: 1 }];
  const g = groups(key.slice(0, -3));
  return [
    { key, scale: 1 },
    { key: `${hex([g[0], g[1], g[2], g[3] & 0xff00])}::/56`, scale: 2 },
    { key: `${hex(g.slice(0, 3))}::/48`, scale: 4 },
  ];
}
