import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientAddress, addressKey, addressKeys, plainAddress } from '../../src/server/address.js';

const req = (headers = {}, peer = '10.0.0.9') => ({ headers, socket: { remoteAddress: peer } });

test('trusting no proxy, the address is the socket\'s, whatever the headers claim', () => {
  assert.equal(clientAddress(req({ 'x-forwarded-for': '1.2.3.4' })), '10.0.0.9');
  assert.equal(clientAddress(req({ 'x-forwarded-for': '1.2.3.4', 'cf-connecting-ip': '5.6.7.8' }), { hops: 0 }), '10.0.0.9');
  assert.equal(clientAddress({ headers: {}, socket: {} }), '?');
});

test('behind n proxies the visitor is n entries from the right, and whatever the visitor wrote further left counts for nothing', () => {
  // the visitor sent "6.6.6.6"; the edge added the address it was reached from; the next proxy added the edge's
  const h = { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 172.16.0.1' };
  assert.equal(clientAddress(req(h), { hops: 1 }), '172.16.0.1');
  assert.equal(clientAddress(req(h), { hops: 2 }), '203.0.113.7');
  // fewer entries than proxies: the furthest one there is, as Express's `trust proxy` has it
  assert.equal(clientAddress(req({ 'x-forwarded-for': '203.0.113.7' }), { hops: 2 }), '203.0.113.7');
  assert.equal(clientAddress(req({}), { hops: 1 }), '10.0.0.9', 'no header: the socket');
  assert.equal(clientAddress(req({ 'x-forwarded-for': ' 203.0.113.7 ,, ' }), { hops: 1 }), '203.0.113.7', 'blanks are not entries');
});

test('a header the edge sets itself wins when it is there, and only then', () => {
  const trust = { hops: 1, header: 'CF-Connecting-IP' };
  assert.equal(clientAddress(req({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '6.6.6.6, 172.16.0.1' }), trust), '203.0.113.7');
  assert.equal(clientAddress(req({ 'x-forwarded-for': '6.6.6.6, 172.16.0.1' }), trust), '172.16.0.1');
  assert.equal(clientAddress(req({ 'cf-connecting-ip': '  ' }), trust), '10.0.0.9');
});

test('an address is counted by the place it belongs to: an IPv4 address alone, an IPv6 one by its /64', () => {
  assert.equal(addressKey('203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('::ffff:203.0.113.7'), '203.0.113.7', 'IPv4 written as IPv6 is the same address');
  assert.equal(addressKey('::FFFF:203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(addressKey('2001:db8:1:2:ffff::1'), '2001:db8:1:2::/64', 'every address in a /64 is one key');
  assert.equal(addressKey('2001:0DB8:0001:0002::9'), '2001:db8:1:2::/64', 'however it is written');
  assert.equal(addressKey('2001:db8:1:3::9'), '2001:db8:1:3::/64', 'and the next /64 is somebody else');
  assert.equal(addressKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(addressKey('::1'), '0:0:0:0::/64');
  assert.equal(addressKey('[2001:db8:1:2::1]'), '2001:db8:1:2::/64');
  assert.equal(addressKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(addressKey('?'), '?');
});

test('an address written with a port, in brackets or with a zone is the address; what is not an address is nobody', () => {
  assert.equal(plainAddress('198.51.100.7:51234'), '198.51.100.7');
  assert.equal(plainAddress('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(plainAddress('[2001:db8::1]'), '2001:db8::1');
  assert.equal(plainAddress('fe80::1%eth0'), 'fe80::1');
  assert.equal(plainAddress(' 2001:db8::1 '), '2001:db8::1');
  for (const junk of ['', 'unknown', '999.1.1.1', '1.2.3', 'example.com', '2001:db8::1::2', null, undefined]) assert.equal(plainAddress(junk), '', String(junk));
  // a proxy that writes ports (Azure does): two lines from one address are one address
  assert.equal(clientAddress(req({ 'x-forwarded-for': '198.51.100.7:51234' }), { hops: 1 }), '198.51.100.7');
  assert.equal(clientAddress(req({ 'x-forwarded-for': '198.51.100.7:51235' }), { hops: 1 }), '198.51.100.7');
  // an entry that is not an address counts as the proxy, not as whatever it says
  assert.equal(clientAddress(req({ 'x-forwarded-for': 'unknown' }), { hops: 1 }), '10.0.0.9');
  assert.equal(clientAddress(req({}, '::ffff:10.0.0.9')), '::ffff:10.0.0.9');
});

test('an edge header sent twice arrives as one line, and the edge\'s own value is the last of it', () => {
  const trust = { hops: 1, header: 'cf-connecting-ip' };
  assert.equal(clientAddress(req({ 'cf-connecting-ip': '6.6.6.6, 203.0.113.7' }), trust), '203.0.113.7');
  assert.equal(clientAddress(req({ 'cf-connecting-ip': 'garbage', 'x-forwarded-for': '172.16.0.1' }), trust), '172.16.0.1', 'not an address: as if it were not there');
});

test('IPv6 is counted by its /64, and by the /56 and /48 around it too, which may hold two and four times as much', () => {
  assert.deepEqual(addressKeys('203.0.113.7'), [{ key: '203.0.113.7', scale: 1 }]);
  assert.deepEqual(addressKeys('::ffff:203.0.113.7'), [{ key: '203.0.113.7', scale: 1 }]);
  assert.deepEqual(addressKeys('2001:db8:77:1a5::9'), [
    { key: '2001:db8:77:1a5::/64', scale: 1 },
    { key: '2001:db8:77:100::/56', scale: 2 },
    { key: '2001:db8:77::/48', scale: 4 },
  ]);
  const a = addressKeys('2001:db8:77:1::1'), b = addressKeys('2001:db8:77:ff:ffff::1'), c = addressKeys('2001:db8:77:100::1');
  assert.notEqual(a[0].key, b[0].key, 'two /64s');
  assert.equal(a[1].key, b[1].key, 'in one /56');
  assert.notEqual(a[1].key, c[1].key, 'and the next /56');
  assert.equal(a[2].key, c[2].key, 'all in one /48');
  assert.deepEqual(addressKeys('?'), [{ key: '?', scale: 1 }]);
});
