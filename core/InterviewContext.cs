using System.Text.RegularExpressions;

namespace Intervu;

internal static class InterviewContext
{
    internal const string Directions = "Use the named project before the most recent one. Treat candidate statements as dialogue, not résumé evidence. Reference playback is quoted material: use it as background only when the interviewer asks about it. Distinguish the candidate's work from team results, release approval from validation, pilot results from fleet results, and direct feedback from personal reflection. For action plus validation, answer both in order and identify any missing evidence. Do not infer whether the candidate managed people from an omission.";
    static bool Has(string text,string pattern)=>Regex.IsMatch(text,pattern,RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    static readonly Regex Repair=new(@"(?:^|[—–,，;；.!?。！？-]\s*)(?:sorry[,， ]+|i mean[,， ]+|更正[，,：: ]*|我是說[，,：: ]*)(?=(?:i |we |my |the |finance |我|是))",RegexOptions.IgnoreCase);
    static string BeforeLastClaim(string text){
        var previous=Regex.Match(text.TrimEnd(' ','.','?','!','。','！','？'),@"^.*(?:\.(?=\s+\S)|[!?。！？](?=\s*\S))",RegexOptions.Singleline);
        return previous.Success?previous.Value+" ":"";
    }

    // Keep raw turns in SQLite. Only the copy used for inference is repaired.
    internal static List<Turn> ForModel(IEnumerable<Turn> turns){
        var result=new List<Turn>();
        foreach(var row in turns){
            if(row.Role is not ("candidate" or "interviewer" or "reference"))continue;
            var text=row.Text;
            if(row.Role=="candidate" && Repair.Matches(text) is {Count:>0} repairs){
                var marker=repairs[^1];
                string keep=BeforeLastClaim(text[..marker.Index]);
                if(marker.Index==0 && result.LastOrDefault() is {Role:"candidate"} prev && row.Ms-prev.EndMs is >=0 and <4000){
                    var earlier=BeforeLastClaim(prev.Text).TrimEnd();
                    if(earlier.Length==0)result.RemoveAt(result.Count-1);
                    else result[^1]=prev with{Text=earlier};
                }
                text=keep+text[(marker.Index+marker.Length)..].Trim();
            }
            result.Add(row with{Text=text});
        }
        return result;
    }
    internal static VerifiedReply? Answer(string resume,string question,string candidate=""){
        var q=question.Trim();
        var reason=Has(q,@"\bwhy did you (?:take that (?:position|view)|object|disagree)[?.!]*$");
        var reflectionAsk=Has(q,@"\bwhat would you do differently (?:next time|in hindsight)[?.!]*$");
        // Forward qualifications and hypothetical/causal asks to the grounded model.
        if(!reason&&!reflectionAsk&&Has(q,@"\b(?:if|unless|even though|despite|because|why|would you have|would you do|how would you)\b|假設|如果|為什麼|即使"))return null;
        var approval=Has(q,@"\b(?:approved?|signed? off|sign off)\b|誰核准|誰批准|誰簽核");
        var personal=Has(q,@"\byou (?:personally|yourself)\b|你(?:個人|自己|親自)");
        var management=Has(q,@"\bdirect reports?\b|\bmanag(?:ed|ing) people\b|直屬部屬|帶人經驗");
        var perspective=Has(q,@"(?:other person|colleague|teammate).{0,50}(?:say|think).{0,40}(?:wrong|missed|mistake)|對方.{0,20}(?:做錯|疏忽)");
        var fleet=Has(q,@"(?:all (?:customer )?devices|whole fleet|fleet.wide|整個機群|所有裝置)")&&Has(q,@"pass|rate|%|通過");
        var action=Has(q,@"what did you change|你改了什麼");
        var mistake=Has(q,@"\b(?:tell me about|describe|give .+ example of) (?:a |your )?(?:mistake|oversight|error)\b");
        var dispute=Has(q,@"\b(?:describe|tell me about) (?:a |your )?disagreement\b");
        var money=Has(q,@"\bhow much (?:money|revenue|cost).{0,60}\b(?:save|generate|avoid|prevent)\b");
        if(!(approval||personal||management||perspective||fleet||action||mistake||dispute||money||reason||reflectionAsk))return null;
        if(Has(resume,@"[\p{IsCJKUnifiedIdeographs}]"))return null;
        // Entire independent sentences only. Decimal points stay inside observations.
        var sentences=GroundedReply.SpokenEvidence(resume)
            .Where(c=>!Has(c.Spoken,@"\b(?:if|hypothetically|would|could|might|plans? to|planned to|suppose)\b")).ToList();
        Citation? One(string pattern,string? topic=null){
            var hits=sentences.Where(c=>Has(c.Spoken,pattern)&&(topic==null||Has(c.Spoken,topic))).Take(2).ToList();
            return hits.Count==1?hits[0]:null;
        }
        VerifiedReply Say(string tail,params Citation?[] refs){
            var used=refs.OfType<Citation>().Distinct().ToList();
            return new(string.Join(" ",used.Select(c=>c.Spoken).Append(tail).Where(s=>s.Length>0)),used,"none");
        }
        if(money&&!Has(resume,@"\p{Sc}|\b(?:USD|EUR|TWD|dollars?|revenue|savings|saved|financial|costs?)\b"))
            return Say("I don't have a documented financial amount to attribute to that work.");
        if(reason){
            var recorded=One(@"^I .+?\b(?:after|when) .{3,80}(?:failed|broke|expired|stopped)\b");
            var condition=recorded==null?Match.Empty:Regex.Match(recorded.Spoken,@"\b(?:after|when) (.{3,80})[.]$",RegexOptions.IgnoreCase);
            if(condition.Success&&candidate.Contains(condition.Groups[1].Value,StringComparison.OrdinalIgnoreCase))return Say("",recorded);
        }
        if(reflectionAsk){
            var miss=One(@"^I (?:missed|overlooked|omitted)\b");
            var detail=miss==null?Match.Empty:Regex.Match(miss.Spoken,@"^I (?:missed|overlooked|omitted) (?:a |an |the )?(?<detail>[a-z][a-z -]{2,50}?) (?:in|during) (?:my|our|the) [a-z -]+\.$",RegexOptions.IgnoreCase);
            if(detail.Success && !Has(detail.Groups["detail"].Value,@"\b(?:in|after|with|not|and|or|from)\b"))
                return new("Next time, I would check the "+detail.Groups["detail"].Value+" earlier. "+miss!.Spoken,[miss],"none");
        }
        if(mistake||dispute){
            var fact=One(mistake?@"^I (?:missed|overlooked|forgot|omitted|failed to)\b":@"^I (?:disagreed|objected|challenged|opposed|asked .+? to (?:delay|postpone|reconsider))\b");
            if(fact!=null){
                var topic=Regex.Matches(q,@"\b(?:about|in|on) (?:your |a |the )?(?<topic>[\w-]+(?: [\w-]+){0,3})[.?!]?\s*$",RegexOptions.IgnoreCase).LastOrDefault();
                if(topic==null||Has(fact.Spoken,@"\b"+Regex.Escape(topic.Groups["topic"].Value.Trim())+@"\b"))return Say("",fact);
            }
        }
        if(fleet){
            if(Has(q,@"\b(?:in|outside|except|excluding|since|before|after|during|under|running)\b|除了|期間"))return null;
            var full=One(@"^(?:(?:The |Our )?(?:fleet-wide|whole fleet) pass rate (?:was|is) \d+(?:\.\d+)?%|\d+(?:\.\d+)?% of all (?:customer )?devices passed)[.]?$");
            if(full!=null)return Say("",full);
            var pilot=One(@"\bpilot\b.*\bpass|\bpass.{0,40}\bpilot\b");
            if(pilot!=null)return Say("I don't have a fleet-wide pass rate in this record.",pilot);
        }
        if(management){
            var reports=One(@"^I (?:managed|supervised|had|have|led)\b.*\b(?:direct reports?|reporting to me)\b");
            if(reports!=null)return Say("",reports);
            if(Has(candidate,@"\b(?:never had|have no|had no) (?:any )?direct reports\b|沒有(?:過)?直屬部屬")){
                var peer=One(@"^I .{0,80}\b(?:peer feedback|feedback to (?:a |my )?(?:peer|colleague|teammate))\b");
                return new("I haven't had direct reports."+(peer==null?"":" "+peer.Spoken),peer==null?[]:[peer],"none");
            }
            return Say("I'd need to clarify my management experience before giving a direct-report example.");
        }
        if(perspective){
            var feedback=One(@"^My (?:colleague|teammate|peer|manager) (?:told me|said|wrote)\b");
            if(feedback!=null)return Say("",feedback);
            var reflection=One(@"^(?:Looking back,? I|In hindsight,? I|I realized)\b");
            return new("I can't speak for them."+(reflection==null?" I'd ask what I missed.":" "+reflection.Spoken),reflection==null?[]:[reflection],"none");
        }
        if(approval && Has(q,@"\b(?:who|so you|did you|was it you)\b|誰")){
            var relation=@"^(?!.*\b(?:not|never|denied|only if|according to|said|told|thought|believed|until|neither)\b)(?:I|(?:The |Our )?[A-Za-z][A-Za-z -]{0,45}) (?:approved|signed off on)\b";
            var request=Regex.Match(q,@"\b(?:who (?:approved|signed off on)|so you (?:approved|signed off on)|did you (?:approve|sign off on)) (?:the |a |our )?(?<object>[a-z][a-z -]{0,55}?)[?.!？。]*$",RegexOptions.IgnoreCase);
            if(!request.Success)return null;
            var word=request.Groups["object"].Value.Trim().ToLowerInvariant();
            // A sign-off for a budget or test plan is not sign-off for production.
            if(word is "it" or "that" or "this"){
                var topic=Regex.Match(q,@"\b(?:going back to|back to|regarding) (?:the )?(?<topic>[a-z][a-z -]{0,40})[,，]",RegexOptions.IgnoreCase);
                var anchors=Regex.Matches(candidate,@"\b(?:production|pilot|payments?|budget|release)\b",RegexOptions.IgnoreCase)
                    .Select(m=>m.Value.ToLowerInvariant()).Distinct().ToArray();
                if(topic.Success)word=topic.Groups["topic"].Value.Trim();
                else if(anchors.Length==1)word=anchors[0];
                else return Say("Which project or decision do you mean?");
            }
            var scoped=@"\b(?:approved|signed off on) (?:a |the |our )?(?:limited |initial )?"+Regex.Escape(word)+@"[.!?]?$";
            var approver=One(relation,scoped);
            if(approver!=null){
                var responsibility=!Has(approver.Quote,@"^I ")&&Has(q,@"\byou\b")?
                    One(@"^I (?:ran|performed|conducted) .{0,40}validation\b",@"\b"+Regex.Escape(word)+@"\b"):null;
                if(responsibility==null && Has(q,@"\byou\b")&&!Has(approver.Quote,@"^I ")){
                    var previous=sentences.TakeWhile(c=>c!=approver).LastOrDefault();
                    if(previous!=null&&Has(previous.Quote,@"^I (?:ran|performed|conducted) (?:the )?validation\.$")&&
                       string.IsNullOrWhiteSpace(resume[(previous.Start+previous.Length)..approver.Start]))responsibility=previous;
                }
                return Say("",approver,responsibility);
            }
            if(Has(q,@"\byou\b") && sentences.Any(c=>Has(c.Quote,relation)))return Say("I'd need to confirm who signed off on that specific decision.");
        }
        if(personal||action){
            if(Has(q,@"\b(?:on|in|for|during|apart from|instead of|besides|other than|except)\b|針對|除了"))return null;
            var own=One(personal?@"^I (?:changed|implemented|wrote|ran|designed|built|reviewed|tested)\b":@"^I (?:changed|replaced|modified|updated|added|removed)\b");
            if(own!=null){
                if(action&&Has(q,@"\b(?:know|verify|validate|worked|measure)\b|驗證|有效")){
                    var check=One(@"^I (?:verified|validated|tested|checked|compared)\b");
                    // Link distinct sentences only when they name the same object.
                    var anchors=Regex.Matches(own.Quote.ToLowerInvariant(),@"[a-z]{4,}").Select(m=>m.Value)
                        .Except("changed replaced modified updated with that this from into using then after before".Split(' '));
                    if(check!=null&&anchors.Any(w=>Has(check.Quote,@"\b"+w+@"\b")))return Say("",own,check);
                    return Say("I'd need to confirm how that change was verified.",own);
                }
                return Say("",own);
            }
            if(personal&&sentences.Any(c=>Has(c.Quote,@"^(?:We |The team |Our team )")))return Say("I'd need to pin down my individual contribution before taking credit for the team's work.");
        }
        return null;
    }
}
