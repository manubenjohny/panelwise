import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { SigCurveWsSyncClient, isOwnSyncMessage, workspaceSyncMessage } from '../src/store/wsSync';

/** A stand-in for the browser's WebSocket: the test plays the other end. */
class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
  }
}

const project = (name: string): SigCurveWorkspace => ({ ...createEmptyWorkspace(), name });

function connected() {
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { clearTimeout, setTimeout });
  const received: { name: string; source: string }[] = [];
  const client = new SigCurveWsSyncClient(
    'ws://127.0.0.1:1',
    { onStatusChange: () => {}, onWorkspaceReceived: (ws, source) => received.push({ name: ws.name, source }) },
    { autoReconnect: false },
  );
  client.connect();
  const socket = FakeSocket.last!;
  socket.onopen?.();
  return { client, socket, received };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeSocket.last = null;
});

describe('projects on the local connection', () => {
  it('marks the project it sends as its own, and takes no project back from itself', () => {
    const { client, socket, received } = connected();
    const mine = workspaceSyncMessage(project('Sent from here'));
    expect(isOwnSyncMessage(mine)).toBe(true);
    expect(mine).toMatchObject({ type: 'workspace_sync', source: 'sigcurve-web-studio' });

    // The desktop app hands a broadcast to every connected program, the sender included.
    socket.onmessage?.({ data: JSON.stringify(mine) });
    expect(received).toEqual([]);

    // The same message from another window (another mark) is taken.
    socket.onmessage?.({ data: JSON.stringify({ ...mine, instance: 'w-another-window' }) });
    // So is one from a program that sets no mark at all.
    socket.onmessage?.({ data: JSON.stringify({ type: 'workspace:update', source: 'made-up-tool', payload: { workspace: project('From a tool') } }) });
    expect(received).toEqual([
      { name: 'Sent from here', source: 'sigcurve-web-studio' },
      { name: 'From a tool', source: 'made-up-tool' },
    ]);
    client.dispose();
  });

  it('sends its project with its mark and without any token', () => {
    const { client, socket } = connected();
    expect(client.broadcastWorkspace(project('Going out'))).toBe(true);
    const sent = JSON.parse(socket.sent[socket.sent.length - 1]) as Record<string, unknown>;
    expect(isOwnSyncMessage(sent)).toBe(true);
    expect(sent.token).toBeUndefined();
    expect((sent.workspace as { name: string }).name).toBe('Going out');
    client.dispose();
  });
});
