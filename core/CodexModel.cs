using System.Diagnostics;
using System.Text;
using Microsoft.Win32;
using System.Runtime.Versioning;

namespace Intervu;

[SupportedOSPlatform("windows")]
internal static class CodexModel
{
    static readonly Lazy<string> Binary=new(Executable);
    static string Executable()
    {
        var paths=(Environment.GetEnvironmentVariable("PATH")??"").Split(Path.PathSeparator);
        var candidates=paths.Where(Path.IsPathFullyQualified).Select(p=>Path.Combine(p,"codex.exe")).ToList();
        // The npm launcher wraps a native binary. Launch the binary directly without a command shell.
        var npm=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"npm","node_modules","@openai","codex");
        foreach(var root in new[]{npm,Path.Combine(npm,"node_modules","@openai","codex-win32-x64")})
            candidates.Add(Path.Combine(root,"vendor","x86_64-pc-windows-msvc","codex","codex.exe"));
        var configured=Environment.GetEnvironmentVariable("INTERVU_CODEX_EXE");
        if(!string.IsNullOrWhiteSpace(configured)&&Path.IsPathFullyQualified(configured))candidates.Insert(0,configured);
        var native=candidates.FirstOrDefault(File.Exists);
        if(native!=null)return native;
        // The Store installation may expose the CLI only inside the desktop app's own PATH.
        using var packages=Registry.CurrentUser.OpenSubKey(@"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages");
        foreach(var name in (packages?.GetSubKeyNames()??[]).Where(n=>n.StartsWith("OpenAI.Codex_",StringComparison.OrdinalIgnoreCase)&&n.EndsWith("__2p2nqsd0c76g0",StringComparison.OrdinalIgnoreCase)).OrderDescending()){
            using var package=packages!.OpenSubKey(name);
            if(package?.GetValue("PackageRootFolder") is string location&&Path.IsPathFullyQualified(location)){
                native=Path.Combine(location,"app","resources","codex.exe");
                if(File.Exists(native))return native;
            }
        }
        throw new InvalidOperationException("找不到 Codex CLI。請安裝官方 Windows CLI，執行 codex login，然後重新開啟 Desk。也可用 INTERVU_CODEX_EXE 指定 codex.exe 的完整路徑。");
    }

    internal static async Task<string> Ask(string instruction,string input,string model,string effort,CancellationToken ct)
    {
        var exe=Binary.Value;
        var scratch=Directory.CreateTempSubdirectory("intervu-text-");
        try
        {
            var utf8=new UTF8Encoding(false);
            var psi=new ProcessStartInfo(exe){
                WorkingDirectory=scratch.FullName,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardInputEncoding=utf8,StandardOutputEncoding=utf8,StandardErrorEncoding=utf8
            };
            foreach(var key in new[]{"OPENAI_API_KEY","CODEX_API_KEY","CODEX_ACCESS_TOKEN","OPENAI_BASE_URL"})psi.Environment.Remove(key);
            foreach(var arg in new[]{"-a","never","exec","--ephemeral","--ignore-user-config","--skip-git-repo-check","--sandbox","read-only",
                "-c","forced_login_method=\"chatgpt\"","-c","web_search=\"disabled\"",
                "--disable","shell_tool","--disable","apps","--disable","plugins","--disable","multi_agent","--color","never"})
                psi.ArgumentList.Add(arg);
            if(effort.Length>0){psi.ArgumentList.Add("-c");psi.ArgumentList.Add($"model_reasoning_effort=\"{effort}\"");}
            if(!string.IsNullOrWhiteSpace(model)){psi.ArgumentList.Add("--model");psi.ArgumentList.Add(model);}
            psi.ArgumentList.Add("Only process the supplied text. Do not use tools or access files. "+instruction);
            using var proc=Process.Start(psi)??throw new IOException("無法啟動 Codex CLI");
            using var cancel=ct.Register(()=>{try{if(!proc.HasExited)proc.Kill(true);}catch(InvalidOperationException){}});
            var output=proc.StandardOutput.ReadToEndAsync();
            var errors=proc.StandardError.ReadToEndAsync();
            await proc.StandardInput.WriteAsync(input.AsMemory(),ct);
            proc.StandardInput.Close();
            await proc.WaitForExitAsync(ct);
            var text=(await output).Trim();
            var diagnostic=await errors;
            if(proc.ExitCode!=0||text.Length==0)
            {
                if(diagnostic.Contains("usage limit",StringComparison.OrdinalIgnoreCase)||diagnostic.Contains("quota",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Codex 額度已用完，請檢查帳戶使用量。");
                if(diagnostic.Contains("unexpected argument",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("請更新官方 Codex CLI，此版本缺少 Desk 所需的參數。");
                throw new InvalidOperationException($"Codex 無法完成請求（{proc.ExitCode}）。請確認 codex login status 顯示 ChatGPT 登入，並確認網路、額度與模型名稱。");
            }
            return text;
        }
        finally{if(!scratch.EnumerateFileSystemInfos().Any())scratch.Delete();}
    }
}
