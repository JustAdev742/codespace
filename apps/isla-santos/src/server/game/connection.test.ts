import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ServerMetrics } from '../metrics';
import { ClientConnection, MAX_BUFFERED_BYTES } from './connection';

/**
 * ClientConnection send path against a stand-in socket: a peer that stops reading is cut
 * once the send buffer passes MAX_BUFFERED_BYTES instead of growing the server's memory
 * (review R1-07).
 */

function fakeSocket(buffered: number) {
  const sent: Uint8Array[] = [];
  let terminated = 0;
  const ws = {
    readyState: WebSocket.OPEN,
    bufferedAmount: buffered,
    send: (b: Uint8Array) => void sent.push(b),
    terminate: () => void terminated++,
    close: () => undefined,
  };
  return { ws, sent, terminated: () => terminated };
}

describe('ClientConnection send buffer', () => {
  it('sends while the peer keeps up', () => {
    const f = fakeSocket(64 * 1024);
    const metrics = new ServerMetrics(30);
    const c = new ClientConnection(f.ws as unknown as WebSocket, '127.0.0.1', metrics, 0);
    c.sendBytes(new Uint8Array([1, 2, 3]));
    expect(f.sent).toHaveLength(1);
    expect(f.terminated()).toBe(0);
    expect(metrics.bytesOut.total).toBe(3);
  });

  it('cuts a peer whose send buffer passed the cap instead of queueing more', () => {
    const f = fakeSocket(MAX_BUFFERED_BYTES + 1);
    const metrics = new ServerMetrics(30);
    const c = new ClientConnection(f.ws as unknown as WebSocket, '127.0.0.1', metrics, 0);
    c.sendBytes(new Uint8Array([1, 2, 3]));
    expect(f.sent).toHaveLength(0);
    expect(f.terminated()).toBe(1);
    expect(metrics.slowConsumersCut).toBe(1);
    expect(metrics.snapshot().slowConsumersCut).toBe(1);
  });
});
