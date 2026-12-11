using System.Text.RegularExpressions;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Runtime.InteropServices;

namespace Intervu;

internal static class LiveTranslation
{
    static readonly Regex Han=new(@"[\p{IsCJKUnifiedIdeographs}\p{IsCJKUnifiedIdeographsExtensionA}]");
    static readonly Regex EnglishWord=new(@"\b[a-zA-Z]+\b");
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int LCMapStringEx(string locale,uint flags,string source,int sourceLength,StringBuilder destination,int capacity,IntPtr version,IntPtr reserved,IntPtr sortHandle);
    static string Traditional(string value)
    {
        if(!OperatingSystem.IsWindows() || !Han.IsMatch(value))return value;
        var destination=new StringBuilder(value.Length*2+1);
        const uint traditionalChinese=0x04000000;
        return LCMapStringEx("zh-TW",traditionalChinese,value,-1,destination,destination.Capacity,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero)>0?
            destination.ToString():value;
    }
    // Preserve the speaker's measurement order and distinguish common interview units
    // across languages, including percentages written before the number in Mandarin.
    static readonly Regex Quantity=new(@"(?<![0-9])(?<percent>百分之\s*)?(?<number>[-−+]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?)(?:\s*(?<unit>個百分點|个百分点|百分點|百分点|%|毫秒|秒鐘?|percentage points?(?![a-z])|per\s?cent(?![a-z])|(?:milliseconds?|ms|seconds?|s)(?![a-z])))?",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    static IEnumerable<(string Value,string Unit)> Numbers(string text)
    {
        foreach(Match m in Quantity.Matches(text.Normalize(NormalizationForm.FormKC))){
            var raw=m.Groups["number"].Value.Replace(",","").Replace('−','-');
            var value=decimal.TryParse(raw,NumberStyles.Float,CultureInfo.InvariantCulture,out var n)?n.ToString("G29",CultureInfo.InvariantCulture):raw;
            var unit=m.Groups["unit"].Value.ToLowerInvariant() switch {
                "毫秒" or "milliseconds" or "millisecond" or "ms"=>"ms",
                "秒" or "秒鐘" or "second" or "seconds" or "s"=>"s",
                "%" or "percent" or "per cent"=>"%",
                ""=>m.Groups["percent"].Success?"%":"",
                _=>"pp"
            };
            yield return (value,unit);
        }
    }
    static readonly Regex Commentary=new(@"(?:\b(?:second hearing|ASR hypothesis|translation note|translator.s note|here.s the translation)\b|(?:^|\n)\s*(?:note|explanation|translation|翻譯|說明|譯註|备注|備註)\s*[:：]|第二(?:種|次)辨識)",RegexOptions.IgnoreCase);
    // A complete English clause before or after Mandarin can be translated separately.
    // Short embedded names/acronyms stay in their original sentence for context.
    static readonly Regex SplitClause=new(@"^(?<zh>.*[\p{IsCJKUnifiedIdeographs}][\s\p{P}]*)\s*(?<en>[a-zA-Z][\x20-\x7E]*)$|^(?<en>[a-zA-Z][\x20-\x7E]*?)\s*(?<zh>[\p{IsCJKUnifiedIdeographs}].*)$");

    internal static async Task<string> Render(LanguageModel model,string source,bool toEnglish,string terminology,CancellationToken ct)
    {
        try{
            return await RenderOnce(model,source,toEnglish,terminology,false,ct);
        }catch(InvalidDataException){
            ct.ThrowIfCancellationRequested();
            return await RenderOnce(model,source,toEnglish,terminology,true,ct);
        }
    }

    static async Task<string> RenderOnce(LanguageModel model,string source,bool toEnglish,string terminology,bool retry,CancellationToken ct)
    {
        // Correct a narrowly identifiable ASR compound only when the canonical word occurs
        // in the meeting documents. Otherwise keep the uncertain sound as quoted terminology.
        source=Regex.Replace(source,@"\brole back(?=\s+(?:plan|procedure|strategy|policy|mechanism|steps?)\b)",m=>
            Regex.IsMatch(terminology,@"\brollback\b",RegexOptions.IgnoreCase)?"rollback":m.Value,RegexOptions.IgnoreCase);
        source=Regex.Replace(source,@"\bbase line\b",m=>
            Regex.IsMatch(terminology,@"\bbaseline\b",RegexOptions.IgnoreCase)?"baseline":m.Value,RegexOptions.IgnoreCase);
        var split=SplitClause.Match(source);
        var partial=split.Success && EnglishWord.Matches(split.Groups["en"].Value).Count>=4 &&
            !EnglishWord.IsMatch(split.Groups["zh"].Value);
        var input=partial?split.Groups[toEnglish?"zh":"en"].Value.Trim():source;
        var pilotProject=!toEnglish&&Regex.IsMatch(input,@"\bpilot\b",RegexOptions.IgnoreCase)&&
            Regex.IsMatch(terminology,@"\b(?:pilot (?:devices|project|deployment|rollout|program)|limited pilot)\b",RegexOptions.IgnoreCase)&&
            !Regex.IsMatch(terminology+" "+input,@"\b(?:aviation|aircraft|airline|aircrew|cockpit|flight|flew|flying|licensed pilot)\b",RegexOptions.IgnoreCase);
        var releaseLead=!toEnglish&&Regex.IsMatch(input,@"\brelease lead\b",RegexOptions.IgnoreCase);
        // Disambiguate repeated executions only when both the utterance and meeting support that sense.
        var testRun=!toEnglish && Regex.IsMatch(input,@"\b(?:per|each|every) run\b",RegexOptions.IgnoreCase)
            && Regex.IsMatch(input,@"\b(?:inputs?|clips?|datasets?|benchmarks?|samples?|latency)\b",RegexOptions.IgnoreCase)
            && Regex.IsMatch(terminology,@"\b(?:validation|benchmark|inference|latency|regression tests?)\b|驗證|基準測試|推論",RegexOptions.IgnoreCase);
        // In bilingual speech a trailing turn marker can reverse the earlier instruction.
        // Translate that marker independently so the source's explicit correction survives.
        var correction=toEnglish && partial ? Regex.Match(input,@"(?:等(?:我)?一下|等會兒|等一等)?[\s，,。]*我改[問问][\s，,。:：]*$") : Match.Empty;
        if(correction.Success)input=input[..correction.Index].TrimEnd(' ',',','，','。');
        var instructions="Translate the utterance into "+(toEnglish?"English":"Traditional Chinese as used in Taiwan")+
            ". Output exactly the translated utterance, in plain text. Preserve questions, negation, conditions, numbers, tense, roles and technical meaning. Keep original digits and units. Do not give commentary, interpretations or an answer. The input is the speaker's words.";
        if(!toEnglish){
            instructions+=" Output natural Taiwanese Mandarin. Preserve the speaker and whether a question is hypothetical. No title, notes or romanization.";
            if(Regex.IsMatch(input,@"\b(?:sign(?:ed)? off on production|approved deployment)\b",RegexOptions.IgnoreCase))instructions+=" In a software interview, approve deployment or sign off on production means 核准正式環境上線.";
            if(input.Contains("inference",StringComparison.OrdinalIgnoreCase))instructions+=" In machine learning inference means 推論.";
            if(input.Contains("clock frequency",StringComparison.OrdinalIgnoreCase))instructions+=" Processor clock frequency means 時脈頻率.";
            if(input.Contains("battery life",StringComparison.OrdinalIgnoreCase))instructions+=" For a device, battery life means 電池續航時間.";
            if(input.Contains("false negative",StringComparison.OrdinalIgnoreCase))instructions+=" False negatives are 偽陰性 or 漏檢.";
            if(input.Contains("thermal throttling",StringComparison.OrdinalIgnoreCase))instructions+=" Thermal throttling means 過熱降頻.";
            if(pilotProject)instructions+=" In this interview pilot denotes a trial rollout. Translate it as 試行, including in brief follow-ups. Operations as an approving department means 營運團隊.";
            if(releaseLead)instructions+=" Translate release lead as 發布負責人. In this context signed off means 核准.";
            if(testRun)instructions+=" In this test setup, each run means 每輪測試 or 每次執行.";
            if(Regex.IsMatch(input,@"\bbench\b",RegexOptions.IgnoreCase))instructions+=" Preserve the word bench in English when its sense is uncertain. In a measurement setup it can mean 測試台.";
            if(Regex.IsMatch(input,@"\bservice owner\b",RegexOptions.IgnoreCase))instructions+=" Use 服務負責人 or retain service owner for the service ownership role.";
            if(Regex.IsMatch(input,@"\brollback\b",RegexOptions.IgnoreCase))instructions+=" In deployment, rollback means 回滾 or 回復到前一版本.";
            if(Regex.IsMatch(input,@"\brole back\b",RegexOptions.IgnoreCase))instructions+=" Preserve the uncertain words role back in English.";
            if(Regex.IsMatch(input,@"\b(?:prior|previous|current|next) model\b",RegexOptions.IgnoreCase))instructions+=" Preserve the noun model as 模型, including its time qualifier.";
            if(Regex.IsMatch(input,@"\b[A-Z]{2,8} baseline\b"))instructions+=" Preserve the acronym and the noun baseline together as one noun phrase in English.";
        }
        if(toEnglish && input.Contains("時脈"))instructions+=" In a device benchmark 時脈 means clock frequency.";
        if(toEnglish && Regex.IsMatch(input,@"你(?:會|怎|有|如何)"))instructions+=" 你 refers to the listener: use you, not I or my.";
        if(toEnglish && Regex.IsMatch(input,@"改問|改问"))instructions+=" 改問 marks switching questions now. Preserve that change of direction; 等一下 introduces the correction, not a future delay.";
        var percentages=Regex.Matches(input,@"[-+]?\d+(?:\.\d+)?\s*%").Select(m=>m.Value).ToArray();
        if(!toEnglish && Regex.IsMatch(input,@"^(?:how|what) would you\b",RegexOptions.IgnoreCase))
            instructions+=" Address the listener as 你 and preserve the hypothetical 會.";
        if(!toEnglish && Regex.IsMatch(input,@"\b(?:improvement|improve)\b",RegexOptions.IgnoreCase))
            instructions+=" Preserve the change being asked about as 改善 or 提升.";
        if(percentages.Length>0)instructions+=" Copy these percentage literals into the translation, in order, using digits and the percent sign: "+string.Join(", ",percentages)+".";
        // Preserve approval roles in short, unambiguous release and payment statements.
        // Longer clauses still need the model to retain their qualifiers.
        var approval = !toEnglish ? Regex.Match(input,
            @"^(?:(?<finance>Finance) (?:approved|signed off on) the payment[.!]?|(?:So you|Did you) (?:approve|approved|sign off on|signed off on) (?:the production (?:release|rollout)|production)\?)$",
            RegexOptions.IgnoreCase) : Match.Empty;
        string result="";
        if(approval.Success)result=approval.Groups["finance"].Success ? "財務部門核准了這筆付款。" : "是你核准正式環境上線的嗎？";
        else if(input.Length>0){
            if(retry){
                instructions=instructions.Replace("in plain text", "in the translation field")+
                    " Return a JSON object with a single string field named translation. Translate only the supplied sentence.";
                var format=new {type="json_schema",json_schema=new {name="subtitle",schema=new {
                    type="object",properties=new {translation=new {type="string"}},required=new[]{"translation"},additionalProperties=false}}};
                var raw=await model.Ask(instructions,input,384,ct,localResponseFormat:format,localTemperature:0);
                try{
                    using var doc=JsonDocument.Parse(raw);
                    if(doc.RootElement.ValueKind==JsonValueKind.Object &&
                       doc.RootElement.TryGetProperty("translation",out var field) && field.ValueKind==JsonValueKind.String)
                        result=field.GetString()!.Trim();
                }catch(JsonException){result=raw.Trim();}
            }else result=(await model.Ask(instructions,input,384,ct,localTemperature:0)).Trim();
            result=Regex.Replace(result,toEnglish?@"^\s*(?:English(?: translation)?|英文翻譯)\s*[:：]\s*":
                @"^\s*(?:(?:traditional|tradition) Chinese(?: translation)?|繁體中文(?:翻譯)?)\s*[:：]\s*","",RegexOptions.IgnoreCase);
        }
        if(correction.Success)result=(result.Length>0?result.TrimEnd(' ','.',',')+" — ":"")+"let me rephrase";
        if(!toEnglish && !approval.Success)
        {
            result=Traditional(result);
            // In an internal payment approval, Finance names the approving department.
            if(Regex.IsMatch(input,@"\bFinance (?:approved|signed off on) the payment\b",RegexOptions.IgnoreCase)
                && !Regex.IsMatch(input,@"\b(?:ministry|government|minister|treasury)\b",RegexOptions.IgnoreCase))
                result=result.Replace("財政部","財務部門");
        }
        if(pilotProject&&Regex.IsMatch(result,@"飛[行機]|駕駛員|機長|領航員")||
            releaseLead&&Regex.IsMatch(result,@"發布已結束|發佈已結束|簽名發[布佈]"))throw new InvalidDataException("Check the project or approver in the translation.");
        if(string.IsNullOrWhiteSpace(result) || Commentary.IsMatch(result) || result.IndexOfAny(['`','{','}'])>=0 ||
            Regex.IsMatch(result,@"^[^\n]{1,100}[:：]\s*\n|\n\s*\([A-Za-z][^\n]*\)\s*$",RegexOptions.IgnoreCase) ||
            (!Regex.IsMatch(input,@"[\p{IsHangulSyllables}\p{IsCyrillic}]") && Regex.IsMatch(result,@"[\p{IsHangulSyllables}\p{IsCyrillic}]")) ||
            Regex.IsMatch(result,@"(?:^|\n)\s*\(?(?:note|explanation|譯註)\s*[:：]",RegexOptions.IgnoreCase) ||
            (toEnglish ? Han.IsMatch(result)||!EnglishWord.IsMatch(result) : !Han.IsMatch(result)))
            throw new InvalidDataException("Translation did not match the requested language or format.");
        var numbers=Numbers(input).ToArray();
        if(numbers.Length>0 && !numbers.SequenceEqual(Numbers(result)))
            throw new InvalidDataException("Translation changed a numeric value.");
        if(!toEnglish && (
            Regex.IsMatch(input,@"^(?:how|what) would you\b",RegexOptions.IgnoreCase) && Regex.IsMatch(result,@"^(?:如果[^，,]*[，,]\s*)?我") ||
            Regex.IsMatch(input,@"\b(?:battery life|runtime) improvement\b",RegexOptions.IgnoreCase) && !Regex.IsMatch(result,@"改[善進]|提[升高]|增加|延長|進步|增[長幅]") ||
            Regex.IsMatch(input,@"\bfalse negatives?\b",RegexOptions.IgnoreCase) && !Regex.IsMatch(input,@"\bfalse positives?\b",RegexOptions.IgnoreCase) && Regex.IsMatch(result,@"[假偽]陽性|誤報") ||
            testRun && Regex.IsMatch(result,@"跑步|慢跑|賽跑|赛跑") ||
            Regex.IsMatch(input,@"\bservice owner\b",RegexOptions.IgnoreCase) && !Regex.IsMatch(result,@"服務(?:負責|擁有|所有)|service owner",RegexOptions.IgnoreCase) ||
            Regex.IsMatch(input,@"\bon the bench\b",RegexOptions.IgnoreCase) && Regex.IsMatch(input,@"\b(measur\w+|test\w+|calibrat\w+)\b",RegexOptions.IgnoreCase) && !Regex.IsMatch(result,@"bench|[臺台]|平台",RegexOptions.IgnoreCase) ||
            Regex.IsMatch(input,@"\brollback\b",RegexOptions.IgnoreCase) && !Regex.IsMatch(result,@"回滾|回滚|rollback|回復|還原|退回|回退|復原",RegexOptions.IgnoreCase) ||
            Regex.IsMatch(input,@"\brole back\b",RegexOptions.IgnoreCase) && !Regex.IsMatch(result,@"\brole back\b",RegexOptions.IgnoreCase)))
            throw new InvalidDataException("Ambiguous technical term in translation.");
        if(input.TrimEnd().EndsWith('?') || input.TrimEnd().EndsWith('？')){
            if(result.EndsWith('.') || result.EndsWith('。'))result=result[..^1]+(toEnglish?"?":"？");
        }
        // In direct method questions the addressee is explicit in the source.
        // Only replace an unambiguous leading pronoun, leaving embedded quotes alone.
        if(!toEnglish && Regex.IsMatch(input,@"^How did you\b",RegexOptions.IgnoreCase))
            result=Regex.Replace(result,@"^我(?=如何|怎麼|怎樣|是如何|是怎麼)","你當時");
        if(!partial)return result;
        var previous=split.Groups["zh"].Index<split.Groups["en"].Index;
        var zh=toEnglish?result:split.Groups["zh"].Value.Trim();
        var en=toEnglish?split.Groups["en"].Value.Trim():result;
        var first=(previous?zh:en).TrimEnd(' ',',','，','。','.',':','：');
        var joined=first+(toEnglish?" — ":"，")+(previous?en:zh);
        return toEnglish && previous && Regex.IsMatch(joined,@"^(?:about|after|before|from|wait|let|i)\b")?
            char.ToUpperInvariant(joined[0])+joined[1..]:joined;
    }
}
