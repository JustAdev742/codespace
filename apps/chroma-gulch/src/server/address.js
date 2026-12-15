// Who is at the other end of a request, for the limits the server keeps per address.
//
// Behind a proxy the socket's peer is the proxy. Each proxy that adds to X-Forwarded-For writes
// the address it was reached from on the right of the list, so behind n trusted proxies the
// visitor is the entry n places from the right; anything further left was sent by the visitor
// and proves nothing. An edge may instead set a header of its own that a visitor cannot forge
// through it (Cloudflare's CF-Connecting-IP): named in `header`, it wins when it is there.

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {{ hops?: number, header?: string }} [trust] how many proxies append to X-Forwarded-For,
 *   and the name of a header the edge itself sets to the visitor's address
 */
export function clientAddress(req, { hops = 0, header = '' } = {}) {
  if (header) {
    const v = String(req.headers[header.toLowerCase()] || '').split(',')[0].trim();
    if (v) return v;
  }
  if (hops > 0) {
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length) return list[Math.max(0, list.length - hops)];
  }
  return req.socket?.remoteAddress || '?';
}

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
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':')}::/64`;
}
