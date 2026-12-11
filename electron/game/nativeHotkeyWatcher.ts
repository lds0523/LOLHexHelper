import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HotkeyConfig } from '../../shared/types';

export type HotkeyAction = keyof HotkeyConfig;

interface ParsedHotkey {
  action: HotkeyAction;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  vk: number;
}

const KEY_TO_VK: Record<string, number> = {
  BACKSPACE: 0x08,
  TAB: 0x09,
  SPACE: 0x20,
  PAGEUP: 0x21,
  PAGEDOWN: 0x22,
  END: 0x23,
  HOME: 0x24,
  LEFT: 0x25,
  UP: 0x26,
  RIGHT: 0x27,
  DOWN: 0x28,
  INSERT: 0x2d,
  DELETE: 0x2e,
  '`': 0xc0,
  F1: 0x70,
  F2: 0x71,
  F3: 0x72,
  F4: 0x73,
  F5: 0x74,
  F6: 0x75,
  F7: 0x76,
  F8: 0x77,
  F9: 0x78,
  F10: 0x79,
  F11: 0x7a,
  F12: 0x7b,
};

function parseAccelerator(action: HotkeyAction, acc: string): ParsedHotkey | null {
  if (!acc || !acc.trim()) return null;
  const parts = acc
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  let ctrl = false;
  let alt = false;
  let shift = false;
  let vk = 0;

  for (const part of parts) {
    const up = part.toUpperCase();
    if (up === 'CTRL' || up === 'CONTROL' || up === 'COMMANDORCONTROL') {
      ctrl = true;
    } else if (up === 'ALT') {
      alt = true;
    } else if (up === 'SHIFT') {
      shift = true;
    } else if (KEY_TO_VK[up]) {
      vk = KEY_TO_VK[up];
    } else if (up.length === 1 && /[A-Z0-9]/.test(up)) {
      vk = up.charCodeAt(0);
    }
  }

  if (!vk) return null;
  return { action, ctrl, alt, shift, vk };
}

const PS_WATCHER_SCRIPT = `
param([string]$Spec)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class KeyWatcher {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  static bool IsDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
  public static void Run(string spec) {
    var items = spec.Split(';');
    int n = items.Length;
    string[] names = new string[n];
    bool[] reqCtrl = new bool[n];
    bool[] reqAlt = new bool[n];
    bool[] reqShift = new bool[n];
    int[] vks = new int[n];
    bool[] prev = new bool[n];
    int count = 0;
    foreach (var raw in items) {
      if (string.IsNullOrWhiteSpace(raw)) continue;
      var p = raw.Split(',');
      if (p.Length < 5) continue;
      names[count] = p[0];
      reqCtrl[count] = p[1] == "1";
      reqAlt[count] = p[2] == "1";
      reqShift[count] = p[3] == "1";
      vks[count] = int.Parse(p[4]);
      count++;
    }
    while (true) {
      bool ctrlDown = IsDown(0x11);
      bool altDown = IsDown(0x12);
      bool shiftDown = IsDown(0x10);
      for (int i = 0; i < count; i++) {
        bool match = IsDown(vks[i])
          && (reqCtrl[i] == ctrlDown)
          && (reqAlt[i] == altDown)
          && (reqShift[i] == shiftDown);
        if (match && !prev[i]) {
          Console.WriteLine(names[i]);
          Console.Out.Flush();
        }
        prev[i] = match;
      }
      Thread.Sleep(55);
    }
  }
}
"@
[KeyWatcher]::Run($Spec)
`;

let cachedWatcherScript: string | null = null;
function ensureWatcherScript(): string {
  if (cachedWatcherScript && fs.existsSync(cachedWatcherScript)) return cachedWatcherScript;
  const p = path.join(os.tmpdir(), 'lol_helper_key_watcher.ps1');
  fs.writeFileSync(p, PS_WATCHER_SCRIPT, 'utf-8');
  cachedWatcherScript = p;
  return p;
}

/**
 * Uses read-only Win32 GetAsyncKeyState polling in a single lightweight persistent child process.
 * Works 100% inside League of Legends even when DirectInput / ACE swallows RegisterHotKey (WM_HOTKEY).
 */
export class NativeHotkeyWatcher {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private onTrigger: (action: HotkeyAction) => void;
  private onLog?: (msg: string) => void;

  constructor(onTrigger: (action: HotkeyAction) => void, onLog?: (msg: string) => void) {
    this.onTrigger = onTrigger;
    this.onLog = onLog;
  }

  start(hotkeys: HotkeyConfig): void {
    this.stop();
    const parsed = (
      [
        parseAccelerator('scanNow', hotkeys.scanNow),
        parseAccelerator('toggleGuide', hotkeys.toggleGuide),
      ] as Array<ParsedHotkey | null>
    ).filter((x): x is ParsedHotkey => x !== null);

    if (parsed.length === 0) return;

    const spec = parsed
      .map((p) => `${p.action},${p.ctrl ? 1 : 0},${p.alt ? 1 : 0},${p.shift ? 1 : 0},${p.vk}`)
      .join(';');

    const scriptPath = ensureWatcherScript();
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, spec],
      { windowsHide: true },
    );

    let buf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const action = line.trim() as HotkeyAction;
        if (action === 'scanNow' || action === 'toggleGuide') {
          this.onTrigger(action);
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) this.onLog?.(`[NativeHotkeyWatcher stderr] ${text}`);
    });

    child.on('exit', (code) => {
      if (this.proc === child) {
        this.proc = null;
        this.onLog?.(`[NativeHotkeyWatcher] exited with code ${code}`);
      }
    });

    this.proc = child;
    this.onLog?.(`[NativeHotkeyWatcher] started (${spec})`);
  }

  stop(): void {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }
}
