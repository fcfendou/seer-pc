#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the single-file self-extracting Windows EXE for 赛洛奥号（赛尔号怀旧服）PC 单机版.

Usage (from repo root):
    python tools/build_pc_exe.py

Output:
    dist/赛洛奥号-PC单机版.exe

The stub is a small C# console launcher compiled with csc.exe. A DEFLATE zip of the
complete package (pc/) is appended after the stub with patched ZIP offsets so .NET
ZipArchive can read it from the exe itself. First run extracts to
%LOCALAPPDATA%\\SeerClassicPC\\app; profile/saves live in %LOCALAPPDATA%\\SeerClassicPC\\profile.
"""
import json
import os
import shutil
import struct
import subprocess
import sys
import time
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CSC = r"C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe"

STUB_TEMPLATE = r'''using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Text;

[assembly: AssemblyTitle(@@TITLE@@)]
[assembly: AssemblyDescription(@@DESC@@)]
[assembly: AssemblyProduct(@@TITLE@@)]
[assembly: AssemblyFileVersion("1.0.0.0")]

class Program
{
    const string BANNER = @@BANNER@@;
    const string TITLE = @@TITLE@@;
    const string BASE_NAME = @@BASENAME@@;
    const string ENV_NAME = @@ENVNAME@@;
    const string ENV_SUBDIR = @@ENVSUBDIR@@;
    const string VERSION = @@VERSION@@;
    const string EXTRACT_NOTE = @@EXTRACTNOTE@@;

    static string BaseDir()
    {
        string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        if (String.IsNullOrEmpty(local))
            local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(local, BASE_NAME);
    }

    static string QuoteArg(string s)
    {
        if (s == null || s.Length == 0) return "\"\"";
        if (s.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0) return s;
        StringBuilder sb = new StringBuilder();
        sb.Append('"');
        int bs = 0;
        foreach (char c in s)
        {
            if (c == '\\') { bs++; }
            else if (c == '"') { sb.Append('\\', bs * 2 + 1); sb.Append('"'); bs = 0; }
            else { if (bs > 0) { sb.Append('\\', bs); bs = 0; } sb.Append(c); }
        }
        if (bs > 0) sb.Append('\\', bs * 2);
        sb.Append('"');
        return sb.ToString();
    }

    static void Pause()
    {
        try { Console.WriteLine("按任意键退出..."); Console.ReadKey(true); } catch { }
    }

    static void ExtractZip(string zipPath, string destDir)
    {
        string fullDest = Path.GetFullPath(destDir);
        if (!fullDest.EndsWith(Path.DirectorySeparatorChar.ToString())) fullDest += Path.DirectorySeparatorChar;
        using (ZipArchive z = ZipFile.OpenRead(zipPath))
        {
            int total = z.Entries.Count;
            int done = 0;
            int lastPct = -1;
            foreach (ZipArchiveEntry e in z.Entries)
            {
                string rel = e.FullName.Replace('/', Path.DirectorySeparatorChar);
                if (rel.EndsWith(Path.DirectorySeparatorChar.ToString()))
                {
                    Directory.CreateDirectory(Path.Combine(destDir, rel));
                    continue;
                }
                string outPath = Path.GetFullPath(Path.Combine(destDir, rel));
                if (!outPath.StartsWith(fullDest, StringComparison.OrdinalIgnoreCase))
                    throw new Exception("压缩包路径异常: " + rel);
                string dir = Path.GetDirectoryName(outPath);
                if (!String.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                e.ExtractToFile(outPath, true);
                done++;
                if (total > 0)
                {
                    int pct = (int)(done * 100L / total);
                    if (pct >= lastPct + 5 || done == total)
                    {
                        lastPct = pct;
                        Console.Write("\r  解压进度：{0}%  ({1}/{2})   ", pct, done, total);
                    }
                }
            }
            Console.WriteLine();
        }
    }

    static void Main(string[] args)
    {
        try { Console.OutputEncoding = Encoding.UTF8; } catch { }
        try { Console.Title = TITLE; } catch { }
        Console.WriteLine(BANNER);

        string self = Assembly.GetExecutingAssembly().Location;
        string baseDir = BaseDir();
        string appDir = Path.Combine(baseDir, "app");
        string marker = Path.Combine(appDir, ".pkg-version");

        bool ready = false;
        try
        {
            ready = File.Exists(marker)
                && File.ReadAllText(marker).Trim() == VERSION
                && File.Exists(Path.Combine(appDir, @"runtime\python.exe"));
        }
        catch { ready = false; }

        if (!ready)
        {
            Console.WriteLine(EXTRACT_NOTE);
            try
            {
                if (Directory.Exists(appDir)) Directory.Delete(appDir, true);
                Directory.CreateDirectory(appDir);
                ExtractZip(self, appDir);
                File.WriteAllText(marker, VERSION, new UTF8Encoding(false));
                Console.WriteLine("游戏文件准备完成。");
            }
            catch (Exception ex)
            {
                Console.WriteLine("解压失败：" + ex.Message);
                Console.WriteLine("请检查 LocalAppData 所在磁盘空间，或先关闭正在运行的游戏后再重试。");
                Pause();
                Environment.ExitCode = 1;
                return;
            }
        }
        else
        {
            Console.WriteLine("已检测到游戏文件，正在启动...");
        }

        string python = Path.Combine(appDir, @"runtime\python.exe");
        if (!File.Exists(python))
        {
            Console.WriteLine("缺少运行文件：" + python);
            Pause();
            Environment.ExitCode = 1;
            return;
        }

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = python;
        StringBuilder ab = new StringBuilder();
        ab.Append("\"app\\play_pc.py\"");
        foreach (string a in args)
        {
            ab.Append(" ");
            ab.Append(QuoteArg(a));
        }
        psi.Arguments = ab.ToString();
        psi.WorkingDirectory = appDir;
        psi.UseShellExecute = false;
        psi.EnvironmentVariables[ENV_NAME] = Path.Combine(baseDir, ENV_SUBDIR);
        psi.EnvironmentVariables["PC_LAUNCHER_BANNER"] = "1";
        psi.EnvironmentVariables["PC_APP_VERSION"] = VERSION;

        try
        {
            Process p = Process.Start(psi);
            p.WaitForExit();
            Environment.ExitCode = p.ExitCode;
        }
        catch (Exception ex)
        {
            Console.WriteLine("启动失败：" + ex.Message);
            Pause();
            Environment.ExitCode = 1;
        }
    }
}
'''


def compile_stub(cfg: dict, out_exe: Path):
    src = STUB_TEMPLATE
    banner = cfg["banner"]
    replacements = {
        "@@TITLE@@": json.dumps(cfg["title"], ensure_ascii=False),
        "@@DESC@@": json.dumps(cfg["desc"], ensure_ascii=False),
        "@@BANNER@@": json.dumps(banner, ensure_ascii=False),
        "@@BASENAME@@": json.dumps(cfg["base_name"], ensure_ascii=False),
        "@@ENVNAME@@": json.dumps(cfg["env_name"], ensure_ascii=False),
        "@@ENVSUBDIR@@": json.dumps(cfg["env_subdir"], ensure_ascii=False),
        "@@VERSION@@": json.dumps(cfg["version"], ensure_ascii=False),
        "@@EXTRACTNOTE@@": json.dumps(cfg["extract_note"], ensure_ascii=False),
    }
    for k, v in replacements.items():
        src = src.replace(k, v)
    assert "@@" not in src, "unreplaced template token"
    cs = HERE / (cfg["key"] + "_stub.cs")
    cs.write_text(src, encoding="utf-8-sig")
    cmd = [
        CSC, "/nologo", "/target:exe", "/optimize+",
        "/out:" + str(out_exe),
        "/win32icon:" + str(cfg["ico"]),
        "/r:System.dll", "/r:System.Core.dll",
        "/r:System.IO.Compression.dll", "/r:System.IO.Compression.FileSystem.dll",
        str(cs),
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise SystemExit("csc failed for " + cfg["key"])
    print("stub", out_exe, out_exe.stat().st_size)


def build_zip(pkg_dir: Path, zip_path: Path):
    t0 = time.time()
    n = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as zf:
        for dp, dns, fns in os.walk(pkg_dir):
            dns.sort()
            fns.sort()
            for fn in fns:
                fp = Path(dp) / fn
                rel = fp.relative_to(pkg_dir).as_posix()
                zf.write(fp, rel)
                n += 1
                if n % 2000 == 0:
                    print("  zip", n, "%.1fs" % (time.time() - t0), flush=True)
    print("zip done", zip_path, "entries", n, "size", zip_path.stat().st_size, "%.1fs" % (time.time() - t0))


def patch_zip_offsets(zip_path: Path, prefix_len: int):
    """Add prefix_len to all ZIP local-header offsets and the EOCD central-dir offset,
    so the archive can be read by .NET ZipArchive when appended after an EXE stub."""
    with open(zip_path, "r+b") as f:
        f.seek(0, 2)
        size = f.tell()
        tail_len = min(size, 70000)
        f.seek(size - tail_len)
        tail = f.read(tail_len)
        eocd_rel = tail.rfind(b"PK\x05\x06")
        if eocd_rel < 0:
            raise RuntimeError("EOCD not found")
        eocd_abs = size - tail_len + eocd_rel
        entries = struct.unpack_from("<H", tail, eocd_rel + 10)[0]
        cd_size = struct.unpack_from("<I", tail, eocd_rel + 12)[0]
        cd_off = struct.unpack_from("<I", tail, eocd_rel + 16)[0]
        if entries == 0xFFFF or cd_off == 0xFFFFFFFF:
            raise RuntimeError("Zip64 not supported by this patcher")
        f.seek(cd_off)
        cd = bytearray(f.read(cd_size))
        pos = 0
        for i in range(entries):
            if cd[pos:pos + 4] != b"PK\x01\x02":
                raise RuntimeError("bad central directory signature at entry %d" % i)
            lo = struct.unpack_from("<I", cd, pos + 42)[0]
            struct.pack_into("<I", cd, pos + 42, lo + prefix_len)
            nlen, elen, clen = struct.unpack_from("<HHH", cd, pos + 28)
            pos += 46 + nlen + elen + clen
        if pos != len(cd):
            raise RuntimeError("central directory walk mismatch: %d != %d" % (pos, len(cd)))
        f.seek(cd_off)
        f.write(cd)
        f.seek(eocd_abs + 16)
        f.write(struct.pack("<I", cd_off + prefix_len))
    print("patched zip offsets (+%d) for %d entries" % (prefix_len, entries))


def build_one(cfg: dict):
    pkg = Path(cfg["pkg_dir"])
    stub = HERE / (cfg["key"] + "_stub.exe")
    compile_stub(cfg, stub)
    payload = Path(cfg["payload_zip"])
    if payload.exists():
        payload.unlink()
    print("zipping", pkg, "...", flush=True)
    build_zip(pkg, payload)
    patch_zip_offsets(payload, stub.stat().st_size)
    out = Path(cfg["out_exe"])
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".tmp")
    with open(tmp, "wb") as fo:
        with open(stub, "rb") as fi:
            shutil.copyfileobj(fi, fo, length=4 * 1024 * 1024)
        with open(payload, "rb") as fi:
            shutil.copyfileobj(fi, fo, length=4 * 1024 * 1024)
    os.replace(tmp, out)
    payload.unlink()
    print("EXE BUILT:", out, out.stat().st_size, flush=True)


def main():
    here = Path(__file__).resolve().parent
    root = here.parent
    NL = chr(10)
    banner = (NL + "=" * 60 + NL
              + " 赛洛奥号（赛尔号怀旧服）· PC 单机版" + NL
              + " 作者 QQ：1196350641" + NL
              + " 本作品游戏免费 · 禁倒卖 · 请勿付费购买" + NL
              + "=" * 60)
    cfg = {
        "key": "seer",
        "pkg_dir": str(root / "pc"),
        "out_exe": str(root / "dist" / "赛洛奥号-PC单机版.exe"),
        "payload_zip": str(here / "seer_payload.zip"),
        "ico": here / "seer.ico",
        "title": "赛洛奥号 PC单机版 - 作者QQ1196350641 - 游戏免费 禁倒卖 请勿付费购买",
        "desc": "赛洛奥号（赛尔号怀旧服）PC 单机版 · 作者QQ：1196350641 · 游戏免费 禁倒卖 请勿付费购买",
        "base_name": "SeerClassicPC",
        "env_name": "SEER_PROFILE_DIR",
        "env_subdir": "profile",
        "version": "20261227-1",
        "extract_note": "正在解压完整游戏文件（约 800MB，首次启动约 25~50 秒，请稍候）...",
        "banner": banner,
    }
    build_one(cfg)


if __name__ == "__main__":
    main()
