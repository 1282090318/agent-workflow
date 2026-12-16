import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { spawn } from 'node:child_process';
export const windows = process.platform === 'win32';
export function interpreter(explicit?: string) {
  const names = explicit
    ? [explicit]
    : windows
      ? ['pwsh', 'powershell.exe']
      : process.platform === 'darwin'
        ? ['zsh', 'bash', 'sh']
        : ['bash', 'sh'];
  for (const name of names)
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      if (!dir) continue;
      const exe = windows && !name.toLowerCase().endsWith('.exe') ? name + '.exe' : name;
      const path = isAbsolute(exe) ? exe : join(dir, exe);
      try {
        accessSync(path, constants.X_OK);
        if (statSync(path).isFile()) return path;
      } catch {}
    }
  throw Error('INTERPRETER_UNAVAILABLE');
}
export function environment(extra?: Record<string, string>) {
  const env: Record<string, string> = {};
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'TMP',
    'TEMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'SystemRoot',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'COMSPEC',
    'PATHEXT',
  ])
    if (process.env[key]) env[key] = process.env[key]!;
  return { ...env, ...extra };
}
// Assign the wrapper before evaluating any command. Closing its last job handle also ends descendants.
const setup = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition @'",
  'using System; using System.Runtime.InteropServices;',
  'public class WeaveJob {',
  '[DllImport("kernel32.dll")] static extern IntPtr CreateJobObjectW(IntPtr a, IntPtr n);',
  '[DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr j,int c,IntPtr p,uint s);',
  '[DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);',
  'public static void Join(){',
  'IntPtr job=CreateJobObjectW(IntPtr.Zero,IntPtr.Zero);',
  'byte[] data=new byte[IntPtr.Size==8?144:112];',
  'IntPtr mem=Marshal.AllocHGlobal(data.Length);',
  'Marshal.Copy(data,0,mem,data.Length); Marshal.WriteInt32(mem,16,0x2000);',
  'if(!SetInformationJobObject(job,9,mem,(uint)data.Length) || !AssignProcessToJobObject(job,System.Diagnostics.Process.GetCurrentProcess().Handle)) throw new Exception("JOB_BIND_FAILED");',
  'Marshal.FreeHGlobal(mem); }}',
  "'@",
  '[WeaveJob]::Join()',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
].join('\n');
export function args(command: string) {
  if (!windows) return ['-c', command];
  return [
    '-NoLogo',
    '-NonInteractive',
    '-NoProfile',
    '-EncodedCommand',
    Buffer.from(
      setup + '\n' + command + '\nif ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }',
      'utf16le',
    ).toString('base64'),
  ];
}
export function terminate(pid: number, force: boolean) {
  try {
    if (windows) {
      if (force) process.kill(pid, 'SIGKILL');
      else
        spawn('taskkill.exe', ['/PID', String(pid), '/T'], {
          windowsHide: true,
          stdio: 'ignore',
          env: environment(),
        }).on('error', () => {});
    } else process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch {}
}
export function alive(pid: number) {
  try {
    process.kill(windows ? pid : -pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
