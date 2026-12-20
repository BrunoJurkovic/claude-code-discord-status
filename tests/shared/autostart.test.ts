import { describe, it, expect } from 'vitest';
import {
  AUTOSTART_LABEL,
  buildMacPlist,
  buildWindowsCommand,
  buildWindowsScript,
  getAutostartFile,
} from '../../src/shared/autostart.js';

const paths = {
  nodePath: 'C:\\Program Files\\nodejs\\node.exe',
  daemonPath: 'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\x\\dist\\daemon\\index.js',
  logPath: 'C:\\Users\\me\\.claude-presence\\daemon.log',
};

describe('getAutostartFile', () => {
  it('uses the Startup folder on Windows', () => {
    const file = getAutostartFile('win32', 'C:\\Users\\me', 'C:\\Users\\me\\AppData\\Roaming');
    expect(file).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\claude-presence.vbs',
    );
  });

  it('uses a LaunchAgent on macOS', () => {
    expect(getAutostartFile('darwin', '/Users/me')).toBe(
      `/Users/me/Library/LaunchAgents/${AUTOSTART_LABEL}.plist`,
    );
  });

  it('is unsupported on Linux', () => {
    expect(getAutostartFile('linux', '/home/me')).toBeNull();
  });
});

describe('buildWindowsCommand', () => {
  it('wraps the whole command in outer quotes for cmd /c', () => {
    expect(buildWindowsCommand(paths)).toBe(
      `cmd /c ""${paths.nodePath}" "${paths.daemonPath}" >> "${paths.logPath}" 2>&1"`,
    );
  });
});

describe('buildWindowsScript', () => {
  it('runs the command hidden, with quotes doubled for VBScript', () => {
    const vbs = buildWindowsScript(paths);
    expect(vbs).toContain('CreateObject("WScript.Shell")');
    expect(vbs).toContain('shell.Run "cmd /c """"C:\\Program Files\\nodejs\\node.exe""');
    // window style 0 = hidden, False = don't wait
    expect(vbs).toMatch(/ 2>&1""", 0, False\r\n/);
  });
});

describe('buildMacPlist', () => {
  it('runs at load and escapes XML', () => {
    const plist = buildMacPlist({
      nodePath: '/usr/local/bin/node',
      daemonPath: '/opt/a&b/daemon/index.js',
      logPath: '/Users/me/.claude-presence/daemon.log',
    });
    expect(plist).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(plist).toContain('/opt/a&amp;b/daemon/index.js');
    expect(plist).toContain(AUTOSTART_LABEL);
  });
});
