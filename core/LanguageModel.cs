using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace Intervu;

public sealed class LanguageModel
{
    private static readonly HttpClient Client=new(new HttpClientHandler { AllowAutoRedirect=false }) { Timeout=TimeSpan.FromMinutes(3) };
    private readonly Uri? endpoint;
    private readonly bool codex;
    private readonly string model,key;
    public LanguageModel(string provider,string address,string model,string key)
    {
        this.model=model.Trim(); this.key="";
        codex=provider=="codex";
        if(codex)return;
        if (string.IsNullOrWhiteSpace(model)) throw new ArgumentException("請填寫模型名稱");
        if(provider=="openai")
        {
            if(string.IsNullOrWhiteSpace(key)) throw new ArgumentException("請設定此機的 API 金鑰");
            this.key=key; endpoint=new Uri("https://api.openai.com/v1/chat/completions");
        }
        else
        {
            if(provider!="local" || !Uri.TryCreate(address.TrimEnd('/')+"/",UriKind.Absolute,out var url)
                || !url.IsLoopback || url.Scheme!="http" || url.UserInfo.Length>0) throw new ArgumentException("本機服務需使用 http://localhost 或 127.0.0.1");
            endpoint=new Uri(url,"chat/completions");
        }
    }
    public async Task<string> Ask(string system,string user,int limit,CancellationToken ct,Action<string>? delta=null)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(TimeSpan.FromMinutes(3));
        var token=timeout.Token;
        if(codex){
            if(!OperatingSystem.IsWindows())throw new PlatformNotSupportedException("需要 Windows Codex CLI");
            var reply=await CodexModel.Ask(system,user,model,token);
            delta?.Invoke(reply);
            return reply;
        }
        using var request=new HttpRequestMessage(HttpMethod.Post,endpoint);
        if(key.Length>0)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",key);
        request.Content=JsonContent.Create(new {model,stream=true,max_tokens=limit,messages=new[]{new{role="system",content=system},new{role="user",content=user}}});
        using var response=await Client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token);
        if(!response.IsSuccessStatusCode)throw new InvalidOperationException($"模型回應 HTTP {(int)response.StatusCode}。請確認模型、額度與連線。");
        using var reader=new StreamReader(await response.Content.ReadAsStreamAsync(token));
        var answer=new StringBuilder();bool done=false;
        while(await reader.ReadLineAsync(token) is { } line)
        {
            if(!line.StartsWith("data:"))continue;
            string payload=line.Substring(5).Trim();
            if(payload=="[DONE]"){done=true;break;}
            using var json=JsonDocument.Parse(payload);
            if(json.RootElement.TryGetProperty("error",out _))throw new InvalidOperationException("模型串流回傳錯誤");
            var choices=json.RootElement.GetProperty("choices"); if(choices.GetArrayLength()==0)continue;
            var choice=choices[0]; if(choice.TryGetProperty("finish_reason",out var finish)&&finish.ValueKind==JsonValueKind.String)done=true;
            if(choice.GetProperty("delta").TryGetProperty("content",out var part)&&part.ValueKind==JsonValueKind.String)
            {var text=part.GetString()!;answer.Append(text); delta?.Invoke(text);}
        }
        var result=answer.ToString().Trim();
        if(!done||result.Length==0)throw new InvalidOperationException("模型回應未完成。原文已保留。");return result;
    }
}
