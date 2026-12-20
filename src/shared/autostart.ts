import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, posix, win32 } from 'node:path';

/**
 * Start the daemon at login. Needed for Claude Desktop, which has no hooks
 * to bring the daemon back after a reboot (Claude Code hooks already do).
 *
 * - Windows: a hidden VBScript in the user's Startup folder
 * - macOS: a LaunchAgent with RunAtLoad
 * - Linux: not supported (no Claude Desktop build)
 */

export const AUTOSTART_LABEL = 'com.claude-presence.daemon';

export interface AutostartPaths {
  nodePath: string;
  daemonPath: string;
  logPath: string;
}

export function getAutostartFile(
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  appData: string | undefined = process.env.APPDATA,
): string | null {
  if (platform === 'win32') {
    const base = appData ?? win32.join(home, 'AppData', 'Roaming');
    return win32.join(
      base,
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Startup',
      'claude-presence.vbs',
    );
  }
  if (platform === 'darwin') {
    return posix.join(home, 'Library', 'LaunchAgents', `${AUTOSTART_LABEL}.plist`);
  }
  return null;
}

/**
 * Command line run at login. The whole command is wrapped in one extra pair
 * of quotes because `cmd /c` strips the first and last quote when the line
 * holds more than two (paths with spaces, like C:\Program Files, would break).
 */
export function buildWindowsCommand({ nodePath, daemonPath, logPath }: AutostartPaths): string {
  return `cmd /c ""${nodePath}" "${daemonPath}" >> "${logPath}" 2>&1"`;
}

export function buildWindowsScript(paths: AutostartPaths): string {
  // Inside a VBScript string literal, a double quote is written as ""
  const literal = buildWindowsCommand(paths).replace(/"/g, '""');
  return [
    "' claude-presence: start the Discord presence daemon at login (hidden window)",
    'Set shell = CreateObject("WScript.Shell")',
    `shell.Run "${literal}", 0, False`,
    '',
  ].join('\r\n');
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildMacPlist({ nodePath, daemonPath, logPath }: AutostartPaths): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${AUTOSTART_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(nodePath)}</string>
    <string>${xmlEscape(daemonPath)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(logPath)}</string>
</dict>
</plist>
`;
}

/** Returns the file written, or null when the platform is unsupported. */
export function enableAutostart(
  paths: AutostartPaths,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const file = getAutostartFile(platform);
  if (!file) return null;
  const content = platform === 'win32' ? buildWindowsScript(paths) : buildMacPlist(paths);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf-8');
  return file;
}

/** Returns true if an autostart entry was removed. */
export function disableAutostart(platform: NodeJS.Platform = process.platform): boolean {
  const file = getAutostartFile(platform);
  if (!file || !existsSync(file)) return false;
  unlinkSync(file);
  return true;
}
