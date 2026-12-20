import { execFile } from 'node:child_process';
import type { SessionRegistry } from './sessions.js';

/**
 * Claude Desktop has no lifecycle hooks, so we detect it by polling the
 * process list and drive a synthetic session in the registry.
 */

export const DESKTOP_SESSION_ID = 'claude-desktop';
export const DESKTOP_PROJECT_PATH = 'Claude Desktop';
export const DESKTOP_POLL_INTERVAL = 15_000;

export interface ProcessInfo {
  pid: number;
  parentPid?: number;
  commandLine?: string | null;
}

/** Returns the PID of the running Claude Desktop main process, or null. */
export type DesktopDetector = () => Promise<number | null>;

/**
 * Windows: Claude Desktop and the native Claude Code CLI are both `claude.exe`.
 * Desktop is an Electron app, so it always spawns renderer helpers
 * (`--type=renderer`); the CLI never does. We use that to tell them apart and
 * return the renderer's parent, i.e. the Desktop main process.
 */
export function pickWindowsDesktopPid(procs: ProcessInfo[]): number | null {
  const renderer = procs.find((p) => p.commandLine?.includes('--type=renderer'));
  if (!renderer) return null;
  const parent = procs.find((p) => p.pid === renderer.parentPid);
  return parent?.pid ?? renderer.parentPid ?? renderer.pid;
}

export function parseWindowsProcessJson(stdout: string): ProcessInfo[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const raw = JSON.parse(trimmed) as unknown;
    const list = Array.isArray(raw) ? raw : [raw];
    return list
      .map((item) => {
        const r = item as { ProcessId?: number; ParentProcessId?: number; CommandLine?: string };
        return {
          pid: Number(r.ProcessId),
          parentPid: r.ParentProcessId,
          commandLine: r.CommandLine,
        };
      })
      .filter((p) => Number.isInteger(p.pid) && p.pid > 0);
  } catch {
    return [];
  }
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 10_000 }, (err, stdout) => {
      // pgrep exits 1 when nothing matches — treat any error as "no output"
      resolve(err ? '' : String(stdout));
    });
  });
}

export function createDefaultDetector(
  platform: NodeJS.Platform = process.platform,
): DesktopDetector {
  if (platform === 'win32') {
    const script =
      'Get-CimInstance Win32_Process -Filter "Name=\'claude.exe\'" | ' +
      'Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';
    return async () => {
      const out = await run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        script,
      ]);
      return pickWindowsDesktopPid(parseWindowsProcessJson(out));
    };
  }
  if (platform === 'darwin') {
    // The app binary is "Claude" (capital C); the CLI is "claude". -x is case-sensitive.
    return async () => {
      const out = await run('pgrep', ['-x', 'Claude']);
      const pids = out
        .split(/\s+/)
        .map((s) => parseInt(s, 10))
        .filter((n) => n > 0);
      return pids.length > 0 ? Math.min(...pids) : null;
    };
  }
  // No official Claude Desktop build on Linux
  return async () => null;
}

export class DesktopWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;

  constructor(
    private readonly registry: SessionRegistry,
    private readonly detect: DesktopDetector = createDefaultDetector(),
    private readonly interval: number = DESKTOP_POLL_INTERVAL,
  ) {}

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const pid = await this.detect();
      const existing = this.registry.getSession(DESKTOP_SESSION_ID);

      if (pid !== null && !existing) {
        this.registry.startSession(DESKTOP_SESSION_ID, {
          pid,
          projectPath: DESKTOP_PROJECT_PATH,
        });
        this.registry.updateActivity(DESKTOP_SESSION_ID, {
          details: 'Chatting on Claude Desktop',
          smallImageKey: 'thinking',
          smallImageText: 'Chatting on Claude Desktop',
        });
      } else if (pid !== null && existing) {
        this.registry.touchSession(DESKTOP_SESSION_ID, pid);
      } else if (pid === null && existing) {
        this.registry.endSession(DESKTOP_SESSION_ID);
      }
    } catch {
      // Detection must never crash the daemon
    } finally {
      this.ticking = false;
    }
  }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.interval);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
