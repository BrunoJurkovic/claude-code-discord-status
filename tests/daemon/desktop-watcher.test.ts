import { describe, it, expect } from 'vitest';
import { SessionRegistry } from '../../src/daemon/sessions.js';
import {
  DesktopWatcher,
  DESKTOP_SESSION_ID,
  parseWindowsProcessJson,
  pickWindowsDesktopPid,
} from '../../src/daemon/desktop-watcher.js';

describe('pickWindowsDesktopPid', () => {
  it('returns the Electron main process (parent of a renderer)', () => {
    const procs = [
      { pid: 100, parentPid: 1, commandLine: '"C:\\...\\AnthropicClaude\\claude.exe"' },
      { pid: 101, parentPid: 100, commandLine: 'claude.exe --type=gpu-process' },
      { pid: 102, parentPid: 100, commandLine: 'claude.exe --type=renderer --lang=fr' },
    ];
    expect(pickWindowsDesktopPid(procs)).toBe(100);
  });

  it('ignores the Claude Code CLI, which is also claude.exe', () => {
    const procs = [
      { pid: 200, parentPid: 50, commandLine: 'C:\\Users\\x\\.local\\bin\\claude.exe' },
    ];
    expect(pickWindowsDesktopPid(procs)).toBeNull();
  });

  it('returns null when nothing runs', () => {
    expect(pickWindowsDesktopPid([])).toBeNull();
  });
});

describe('parseWindowsProcessJson', () => {
  it('handles a single object (PowerShell does not wrap one result in an array)', () => {
    const out = '{"ProcessId":10,"ParentProcessId":1,"CommandLine":"claude.exe"}';
    expect(parseWindowsProcessJson(out)).toEqual([
      { pid: 10, parentPid: 1, commandLine: 'claude.exe' },
    ]);
  });

  it('handles arrays, empty output and garbage', () => {
    expect(parseWindowsProcessJson('[{"ProcessId":1},{"ProcessId":2}]')).toHaveLength(2);
    expect(parseWindowsProcessJson('')).toEqual([]);
    expect(parseWindowsProcessJson('not json')).toEqual([]);
  });
});

describe('DesktopWatcher', () => {
  function setup() {
    let current: number | null = null;
    const registry = new SessionRegistry('win32');
    let changes = 0;
    registry.onChange(() => changes++);
    const watcher = new DesktopWatcher(registry, async () => current);
    return {
      registry,
      watcher,
      set: (pid: number | null) => (current = pid),
      changes: () => changes,
    };
  }

  it('starts a session when Claude Desktop appears', async () => {
    const t = setup();
    t.set(4242);
    await t.watcher.tick();
    const s = t.registry.getSession(DESKTOP_SESSION_ID);
    expect(s?.pid).toBe(4242);
    expect(s?.projectName).toBe('Claude Desktop');
    expect(s?.smallImageKey).toBe('thinking');
  });

  it('keeps the session alive without spamming Discord updates', async () => {
    const t = setup();
    t.set(4242);
    await t.watcher.tick();
    const before = t.changes();
    const s = t.registry.getSession(DESKTOP_SESSION_ID)!;
    s.lastActivityAt = 0;
    await t.watcher.tick();
    expect(t.changes()).toBe(before);
    expect(s.lastActivityAt).toBeGreaterThan(0);
  });

  it('ends the session when Claude Desktop closes', async () => {
    const t = setup();
    t.set(4242);
    await t.watcher.tick();
    t.set(null);
    await t.watcher.tick();
    expect(t.registry.getSession(DESKTOP_SESSION_ID)).toBeUndefined();
  });

  it('never throws if detection fails', async () => {
    const registry = new SessionRegistry();
    const watcher = new DesktopWatcher(registry, async () => {
      throw new Error('boom');
    });
    await expect(watcher.tick()).resolves.toBeUndefined();
  });
});
