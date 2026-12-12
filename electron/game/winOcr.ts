import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OpggAugmentMeta } from '../../shared/types';

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoxProbe {
  brightness: number; // 0..255
  hash: string; // 16-char hex perceptual signature for reroll/change detection
}

export type ForegroundKind = 'game' | 'client' | 'self' | 'other';

export interface ClientWindowRect {
  visible: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Single persistent lightweight C# worker combining:
 * 1) GDI CopyFromScreen on ONLY tiny rectangles (<1ms, ZERO desktopCapturer / DXGI GPU stall!)
 * 2) In-memory Windows.Media.Ocr (zh-Hans-CN) with ZERO temp files on disk!
 */
const PS_SCREEN_OCR_WORKER = `
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime]

[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class FastGdi {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [StructLayout(LayoutKind.Sequential)]
  private struct RECT { public int Left, Top, Right, Bottom; }

  public static string GetForegroundKind(int selfPid) {
    try {
      IntPtr fg = GetForegroundWindow();
      if (fg == IntPtr.Zero) return "other";
      uint pid = 0;
      GetWindowThreadProcessId(fg, out pid);
      if (pid == 0) return "other";
      if ((int)pid == selfPid) return "self";
      string name = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
      if (name == "league of legends") return "game";
      if (name == "leagueclientux" || name == "leagueclient") return "client";
      return "other";
    } catch {
      return "other";
    }
  }

  public static string GetLeagueClientRect(int selfPid) {
    string fg = GetForegroundKind(selfPid);
    if (fg != "client" && fg != "self") return "0,0,0,0,0";
    IntPtr h = FindWindow("RCLIENT", null);
    if (h == IntPtr.Zero || !IsWindowVisible(h) || IsIconic(h)) return "0,0,0,0,0";
    RECT r;
    if (!GetWindowRect(h, out r)) return "0,0,0,0,0";
    int w = r.Right - r.Left;
    int ht = r.Bottom - r.Top;
    if (w < 400 || ht < 300) return "0,0,0,0,0";
    return "1," + r.Left + "," + r.Top + "," + w + "," + ht;
  }
  public static byte[] CapturePngBytes(int x, int y, int w, int h, bool upscale2x) {
    if (w < 2) w = 2;
    if (h < 2) h = 2;
    using (var raw = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(raw)) {
        g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
      }
      if (upscale2x && w < 300) {
        using (var up = new Bitmap(w * 2, h * 2, PixelFormat.Format24bppRgb)) {
          using (var g2 = Graphics.FromImage(up)) {
            g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
            g2.DrawImage(raw, 0, 0, w * 2, h * 2);
          }
          using (var ms = new MemoryStream()) {
            up.Save(ms, ImageFormat.Png);
            return ms.ToArray();
          }
        }
      }
      using (var ms = new MemoryStream()) {
        raw.Save(ms, ImageFormat.Png);
        return ms.ToArray();
      }
    }
  }

  public static string ProbeBox(int x, int y, int w, int h) {
    if (w < 2) w = 2;
    if (h < 2) h = 2;
    using (var raw = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(raw)) {
        g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
      }
      using (var small = new Bitmap(8, 8, PixelFormat.Format24bppRgb)) {
        using (var g2 = Graphics.FromImage(small)) {
          g2.DrawImage(raw, 0, 0, 8, 8);
        }
        int[] lum = new int[64];
        int sum = 0;
        for (int py = 0; py < 8; py++) {
          for (int px = 0; px < 8; px++) {
            var c = small.GetPixel(px, py);
            int l = (c.R * 30 + c.G * 59 + c.B * 11) / 100;
            lum[py * 8 + px] = l;
            sum += l;
          }
        }
        int avg = sum / 64;
        ulong bits = 0;
        for (int i = 0; i < 64; i++) {
          if (lum[i] >= avg) bits |= (1UL << i);
        }
        return avg.ToString() + ":" + bits.ToString("X16");
      }
    }
  }
}
"@

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
$asTaskGenericUint = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

$asTaskDecoder = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.BitmapDecoder])
$asTaskBitmap = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.SoftwareBitmap])
$asTaskOcr = $asTaskGeneric.MakeGenericMethod([Windows.Media.Ocr.OcrResult])
$asTaskStore = $asTaskGenericUint.MakeGenericMethod([UInt32])

function AwaitOp($method, $op) {
  $t = $method.Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  return $t.Result
}

$lang = [Windows.Globalization.Language]::new('zh-Hans-CN')
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if ($null -eq $engine) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if ($null -eq $engine) { exit 1 }

function OcrPngBytes([byte[]]$bytes) {
  $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
  $writer = [Windows.Storage.Streams.DataWriter]::new($stream.GetOutputStreamAt(0))
  $writer.WriteBytes($bytes)
  $null = AwaitOp $asTaskStore ($writer.StoreAsync())
  $stream.Seek(0)
  $decoder = AwaitOp $asTaskDecoder ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream))
  $bitmap = AwaitOp $asTaskBitmap ($decoder.GetSoftwareBitmapAsync())
  $res = AwaitOp $asTaskOcr ($engine.RecognizeAsync($bitmap))
  $txt = ($res.Text -replace '[\\r\\n\\s|]+', '')
  $bitmap.Dispose()
  $writer.Dispose()
  $stream.Dispose()
  return $txt
}

[Console]::WriteLine("READY")
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::ReadLine()
  if ($null -eq $line) { break }
  $parts = $line.Split('|')
  if ($parts.Length -lt 3) { continue }
  $reqId = $parts[0]
  $cmd = $parts[1]
  $spec = $parts[2]

  if ($cmd -eq "CLIENT_RECT") {
    $rStr = "0,0,0,0,0"
    try { $rStr = [FastGdi]::GetLeagueClientRect([int]$spec) } catch {}
    [Console]::WriteLine("$reqId|$rStr")
    [Console]::Out.Flush()
    continue
  }

  if ($cmd -eq "FG_KIND") {
    $fg = "other"
    try { $fg = [FastGdi]::GetForegroundKind([int]$spec) } catch {}
    [Console]::WriteLine("$reqId|$fg")
    [Console]::Out.Flush()
    continue
  }

  $boxSpecs = $spec.Split(';')
  $out = New-Object System.Collections.Generic.List[string]

  foreach ($bs in $boxSpecs) {
    if ([string]::IsNullOrWhiteSpace($bs)) { continue }
    $c = $bs.Split(',')
    if ($c.Length -lt 4) { $out.Add(""); continue }
    $x = [int]$c[0]; $y = [int]$c[1]; $w = [int]$c[2]; $h = [int]$c[3]
    try {
      if ($cmd -eq "PROBE") {
        $out.Add([FastGdi]::ProbeBox($x, $y, $w, $h))
      } else {
        $bytes = [FastGdi]::CapturePngBytes($x, $y, $w, $h, $true)
        $out.Add((OcrPngBytes $bytes))
      }
    } catch {
      $out.Add("")
    }
  }

  [Console]::WriteLine("$reqId|" + ($out -join "|"))
  [Console]::Out.Flush()
}
`;

let cachedScriptPath: string | null = null;
function ensureScriptFile(): string {
  if (cachedScriptPath && fs.existsSync(cachedScriptPath)) return cachedScriptPath;
  const p = path.join(os.tmpdir(), 'lol_helper_screen_ocr_worker.ps1');
  fs.writeFileSync(p, PS_SCREEN_OCR_WORKER, 'utf-8');
  cachedScriptPath = p;
  return p;
}

class PersistentScreenOcrWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private pending = new Map<string, (parts: string[]) => void>();
  private reqCounter = 0;

  warmup(): void {
    void this.ensureStarted();
  }

  private ensureStarted(): Promise<void> {
    if (this.proc && this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve) => {
      const scriptPath = ensureScriptFile();
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true },
      );

      let buf = '';
      let resolved = false;
      const doneReady = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };

      const readyTimer = setTimeout(doneReady, 5000);

      child.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === 'READY') {
            clearTimeout(readyTimer);
            doneReady();
            continue;
          }
          const sep = line.indexOf('|');
          if (sep > 0) {
            const id = line.slice(0, sep);
            const payload = line.slice(sep + 1).split('|');
            const cb = this.pending.get(id);
            if (cb) {
              this.pending.delete(id);
              cb(payload);
            }
          }
        }
      });

      child.on('exit', () => {
        clearTimeout(readyTimer);
        doneReady();
        if (this.proc === child) {
          this.proc = null;
          this.readyPromise = null;
        }
        for (const [, cb] of this.pending) cb([]);
        this.pending.clear();
      });

      this.proc = child;
    });

    return this.readyPromise;
  }

  private async sendCommand(
    cmd: 'PROBE' | 'SCAN' | 'CLIENT_RECT' | 'FG_KIND',
    rects: PixelRect[],
    rawSpec?: string,
  ): Promise<string[]> {
    if (cmd !== 'CLIENT_RECT' && cmd !== 'FG_KIND' && rects.length === 0) return [];
    await this.ensureStarted();
    if (!this.proc || this.proc.killed) return [];

    const id = String(++this.reqCounter);
    const spec =
      cmd === 'CLIENT_RECT' || cmd === 'FG_KIND'
        ? (rawSpec ?? '0')
        : rects
            .map((r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`)
            .join(';');

    return new Promise<string[]>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve([]);
      }, 3000);

      this.pending.set(id, (parts) => {
        clearTimeout(timer);
        resolve(parts);
      });

      try {
        this.proc?.stdin.write(`${id}|${cmd}|${spec}\n`, 'utf8');
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve([]);
      }
    });
  }

  async probeBoxes(rects: PixelRect[]): Promise<BoxProbe[]> {
    const parts = await this.sendCommand('PROBE', rects);
    return rects.map((_, i) => {
      const raw = parts[i] ?? '';
      const [bStr, hash] = raw.split(':');
      return {
        brightness: Number(bStr) || 0,
        hash: hash || '0000000000000000',
      };
    });
  }

  async scanTextBoxes(rects: PixelRect[]): Promise<string[]> {
    const parts = await this.sendCommand('SCAN', rects);
    return rects.map((_, i) => parts[i] ?? '');
  }

  async getLeagueClientRect(): Promise<ClientWindowRect | null> {
    const parts = await this.sendCommand('CLIENT_RECT', [], String(process.pid));
    const raw = parts[0] ?? '';
    const nums = raw.split(',').map(Number);
    if (nums.length < 5 || nums[0] !== 1) return null;
    return {
      visible: true,
      x: nums[1],
      y: nums[2],
      w: nums[3],
      h: nums[4],
    };
  }

  async getForegroundKind(): Promise<ForegroundKind> {
    const parts = await this.sendCommand('FG_KIND', [], String(process.pid));
    const raw = (parts[0] ?? '').trim();
    if (raw === 'game' || raw === 'client' || raw === 'self') return raw;
    return 'other';
  }

  stop(): void {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
      this.readyPromise = null;
    }
    for (const [, cb] of this.pending) cb([]);
    this.pending.clear();
  }
}

const worker = new PersistentScreenOcrWorker();

export function warmupWinOcr(): void {
  worker.warmup();
}

export function stopWinOcr(): void {
  worker.stop();
}

export function probeScreenBoxes(rects: PixelRect[]): Promise<BoxProbe[]> {
  return worker.probeBoxes(rects);
}

export function scanScreenTitleBoxes(rects: PixelRect[]): Promise<string[]> {
  return worker.scanTextBoxes(rects);
}

export function getLeagueClientRect(): Promise<ClientWindowRect | null> {
  return worker.getLeagueClientRect();
}

export function getForegroundKind(): Promise<ForegroundKind> {
  return worker.getForegroundKind();
}

export function hammingDistanceHex(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  const va = BigInt(`0x${a}`);
  const vb = BigInt(`0x${b}`);
  let x = va ^ vb;
  let dist = 0;
  while (x > 0n) {
    dist += Number(x & 1n);
    x >>= 1n;
  }
  return dist;
}

function normalizeCn(s: string): string {
  return s.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '').toLowerCase();
}

function charDice(a: string, b: string): number {
  const counts = new Map<string, number>();
  for (const ch of b) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let hits = 0;
  for (const ch of a) {
    const c = counts.get(ch) ?? 0;
    if (c > 0) {
      hits++;
      counts.set(ch, c - 1);
    }
  }
  return (2 * hits) / (a.length + b.length);
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) {
    return Math.min(a.length, b.length) / Math.max(a.length, b.length) + 0.15;
  }
  const cScore = charDice(a, b);
  const bigrams = (str: string) => {
    const out: string[] = [];
    for (let i = 0; i < str.length - 1; i++) out.push(str.slice(i, i + 2));
    return out;
  };
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (ba.length === 0 || bb.length === 0) return cScore;
  const setB = new Map<string, number>();
  for (const g of bb) setB.set(g, (setB.get(g) ?? 0) + 1);
  let hits = 0;
  for (const g of ba) {
    const count = setB.get(g) ?? 0;
    if (count > 0) {
      hits++;
      setB.set(g, count - 1);
    }
  }
  const bScore = (2 * hits) / (ba.length + bb.length);
  return bScore * 0.6 + cScore * 0.4;
}

export function isStatAnvilText(ocrText: string): boolean {
  const norm = normalizeCn(ocrText);
  return norm.includes('碎片') || norm.includes('锻造器');
}

export function matchAugmentByText(
  ocrText: string,
  augments: OpggAugmentMeta[],
): { augmentId: number; name: string; confidence: number } | null {
  const norm = normalizeCn(ocrText);
  if (norm.length < 2) return null;
  // Ignore Stat Anvil shards (属性锻造器：力量碎片、坚不可摧碎片、魔法抗性碎片等)
  if (isStatAnvilText(norm)) return null;

  let best: { augmentId: number; name: string; confidence: number } | null = null;
  for (const aug of augments) {
    const score = diceSimilarity(norm, normalizeCn(aug.name));
    if (!best || score > best.confidence) {
      best = { augmentId: aug.id, name: aug.name, confidence: Math.min(score, 1) };
    }
  }
  return best && best.confidence >= 0.58 ? best : null;
}
