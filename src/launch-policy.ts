// Which launch_app requests may run without asking. Everything that opens an ordinary app, a web page or a Settings
// page does; anything that can execute commands (shells, interpreters, script hosts, "living off the land" binaries)
// or that we can't recognize goes to a human. Allow-list by shape, so an unknown form asks instead of slipping by.

const SHELLS = new Set([
  "cmd", "command", "powershell", "powershell_ise", "pwsh", "wt", "windowsterminal", "conhost", "openconsole", "bash", "sh", "zsh",
  "wsl", "wslg", "wslhost", "ubuntu", "debian", "kali", "mintty", "git-bash", "git-cmd", "alacritty", "wezterm", "wezterm-gui", "conemu", "conemu64",
  "wscript", "cscript", "mshta", "hh", "rundll32", "regsvr32", "msbuild", "installutil", "regasm", "regsvcs", "cmstp", "odbcconf",
  "forfiles", "pcalua", "msiexec", "wmic", "reg", "regedit", "regedt32", "regini", "schtasks", "at", "sc", "net", "net1", "netsh", "bcdedit", "vssadmin",
  "wbadmin", "diskpart", "format", "certutil", "bitsadmin", "curl", "ftp", "ssh", "scp", "sftp", "telnet", "runas", "psexec", "taskkill",
  "shutdown", "takeown", "icacls", "cipher", "mmc", "gpedit", "python", "pythonw", "py", "pyw", "idle", "node", "nodejs", "npm", "npx",
  "deno", "bun", "ruby", "irb", "perl", "php", "java", "javaw", "jshell", "lua", "rscript", "r", "julia", "go", "cargo", "dotnet", "csi", "fsi", "tclsh",
  "autohotkey", "autoit3", "docker", "kubectl", "iex", "start", "claude",
]);

// Words that mark a shell or interpreter in a shortcut or AUMID ("Windows PowerShell.lnk", "Node.js command prompt.lnk").
const SHELL_WORDS = /power\s*shell|command prompt|komut istemi|terminal|\bcmd\b|\bbash\b|\bwsl\b|ubuntu|debian|python|\bidle\b|node\.?js|registry editor|autohotkey/i;

const URL_OK = /^(https?:\/\/|ms-settings:|mailto:)/i;
const DOCUMENT = /\.(txt|md|csv|log|pdf|docx?|xlsx?|pptx?|rtf|odt|ods|odp|png|jpe?g|gif|bmp|webp|svg|tiff?|heic|mp3|wav|flac|m4a|mp4|mkv|mov|avi|webm|html?|json|xml)$/i;
// Browser switches with no way to run a program or weaken the browser. (--gpu-launcher and friends do.)
const FLAG_OK = /^(--(new-window|new-tab|incognito|inprivate|start-maximized|profile-directory=[\w .-]+)|-(new-window|new-tab|private-window|inprivate))$/i;

const clean = (s: string) => s.trim().replace(/^"(.*)"$/, "$1").replace(/\//g, "\\").replace(/[. ]+$/, "");
const base = (p: string) => p.slice(p.lastIndexOf("\\") + 1).toLowerCase();

// "python3.12", "PowerShell.EXE" and "cmd" all name a shell.
export function isShell(name: string): boolean {
  const stem = base(clean(name)).replace(/\.(exe|com|cmd|bat)$/, "");
  return SHELLS.has(stem) || SHELLS.has(stem.replace(/[-_]?\d[\d.]*w?$/, ""));
}

const isLocalDrivePath = (p: string) => /^[a-z]:\\/i.test(p) && !p.slice(2).includes(":") && !/(^|\\)\.\.?(\\|$)/.test(p);

const INSTALL_DIRS = [/^[a-z]:\\program files( \(x86\))?\\/i, /^[a-z]:\\windows\\/i, /^[a-z]:\\users\\[^\\]+\\appdata\\local\\(programs|microsoft\\windowsapps)\\/i];
const START_MENU = /\\microsoft\\windows\\start menu\\.*\.lnk$/i;

function splitArgs(s: string): string[] {
  return (s.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []).map((a) => a.replace(/"/g, ""));
}

function argsProblem(args: string): string | null {
  for (const a of splitArgs(args)) {
    if (/^https?:\/\//i.test(a) || FLAG_OK.test(a)) continue;
    const p = clean(a);
    if (isLocalDrivePath(p) && (DOCUMENT.test(p) || a.endsWith("\\"))) continue;
    return `argument "${a.slice(0, 80)}"`;
  }
  return null;
}

export interface Link { target: string; args: string }

// null = open it; otherwise why a human has to agree. `link` is where a .lnk really points (resolved by the helper).
export function launchProblem(app: string, args = "", link?: Link | null): string | null {
  const raw = app.trim();
  if (/[%\0\r\n]/.test(raw)) return "the target contains characters that can hide what it runs";
  if (URL_OK.test(raw)) return args.trim() ? argsProblem(args) : null;

  const aumid = /^shell:appsfolder\\(.+)$/i.exec(clean(raw));
  if (aumid) {
    if (SHELL_WORDS.test(aumid[1]) || isShell(aumid[1])) return "it opens a shell or interpreter";
    return args.trim() ? argsProblem(args) : null;
  }

  const p = clean(raw);
  if (isShell(p) || isShell(p.split(/\s/)[0])) return "it opens a shell or interpreter, which can run any command";

  if (/\.lnk$/i.test(p)) {
    if (!isLocalDrivePath(p) || !START_MENU.test(p)) return "it is a shortcut from outside the Start menu";
    if (SHELL_WORDS.test(base(p))) return "the shortcut opens a shell or interpreter";
    if (link?.target && (isShell(link.target) || /\.(bat|cmd|ps1|vbs|js|hta|py)$/i.test(link.target))) return "the shortcut opens a shell, interpreter or script";
    return args.trim() ? argsProblem(args) : null; // the shortcut's own arguments were set by its installer
  }

  if (p.includes("\\")) {
    if (!isLocalDrivePath(p)) return "it is not a plain local path";
    if (!DOCUMENT.test(p) && !raw.endsWith("\\")) {
      if (!/\.exe$/i.test(p)) return "it is not an app or a known document type";
      if (!INSTALL_DIRS.some((d) => d.test(p))) return "the program is outside the usual install folders";
    }
  } else if (!/^[\w .+()-]+$/u.test(p) || (/\.[a-z]\w{0,4}$/i.test(p) && !/\.exe$/i.test(p))) {
    return "it is not a plain app name"; // other URI schemes, scripts on PATH, alternate streams
  }
  return args.trim() ? argsProblem(args) : null;
}
