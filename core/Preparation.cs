using System.Text.Json;
using System.Text.RegularExpressions;

namespace Intervu;

internal static class Preparation
{
    internal record Card(string Question,string Quote);
    internal record Result(string Text, List<Card> Cards);
    internal static async Task<Result> Create(LanguageModel model,string resume,string job)
    {
        var passages=Regex.Split(resume,@"\r?\n|(?<=[。！？])|(?<=[.!?])\s+")
            .Select(s=>s.Trim()).Where(s=>s.Length>0).Select(s=>s[..Math.Min(s.Length,450)]).Take(30).ToArray();
        if(passages.Length==0)throw new ArgumentException("請先匯入履歷");
        var data=JsonSerializer.Serialize(new{job=job[..Math.Min(job.Length,2000)],resume=passages.Select((text,id)=>new{id,text})});
        var raw=await model.Ask("Write three short interview questions in English tailored to the job and resume. Return only a JSON array. Each object must contain question (one sentence ending with a question mark) and id (the integer ID of a relevant resume excerpt). Ask about experience without assuming facts. No answers, markdown, or commentary.",data,230,CancellationToken.None);
        var prompts=new List<(string question,int id)>();
        var start=raw.IndexOf('[');var end=raw.LastIndexOf(']');
        if(start>=0&&end>start){
            try{
                using var doc=JsonDocument.Parse(raw[start..(end+1)]);
                foreach(var item in doc.RootElement.EnumerateArray()){
                    if(item.ValueKind!=JsonValueKind.Object||!item.TryGetProperty("question",out var q)||q.ValueKind!=JsonValueKind.String
                        ||!item.TryGetProperty("id",out var id)||id.ValueKind!=JsonValueKind.Number||!id.TryGetInt32(out var i)||i<0||i>=passages.Length)continue;
                    var question=q.GetString()!.Trim();
                    if(question.Length is <8 or >240||!question.EndsWith('?')||question.Contains('\n'))continue;
                    prompts.Add((question,i));
                    if(prompts.Count==3)break;
                }
            }catch(JsonException){}
        }
        var defaults=new[]{"Which experience on your resume best prepares you for this role?","How did you approach this work and assess the result?","What would you do differently if you worked on it again?"};
        var fallback=prompts.Count<3;
        while(prompts.Count<3){var i=prompts.Count;prompts.Add((defaults[i],Math.Min(i,passages.Length-1)));}
        var intro=fallback?"含通用練習題。以履歷原句為起點，口頭補充你確實做過的細節。":"以履歷原句為起點，口頭補充你確實做過的細節。";
        var cards=prompts.Select(p=>new Card(p.question,passages[p.id])).ToList();
        return new(intro+"\n\n"+string.Join("\n\n",cards.Select((c,n)=>$"{n+1}. {c.Question}\n履歷原句　{c.Quote}")),cards);
    }
}
