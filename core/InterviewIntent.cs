using System.Text.RegularExpressions;

namespace Intervu;

internal static class InterviewIntent
{
    public static bool ChineseQuestion(string text)
    {
        var phrase=text.Trim().TrimEnd('。','！','!','，',',','.');
        if(Regex.IsMatch(phrase,@"[嗎吗呢]$"))return true;
        foreach(var clause in Regex.Split(phrase,@"[。！？!?，,；;]")){
            if(Regex.IsMatch(clause,@"(?:我(?:們|们)?(?:知道|了解|確認|确认|研究|討論|讨论|學會|学会)|(?:說明|说明)了|取決於|取决于|不論|不论|無論|无论)"))continue;
            if(Regex.IsMatch(clause,@"(?:時|时|當時|当时|過程中|过程中)(?:是)?(?:怎麼|怎么|如何)|(?:你|您|貴團隊|贵团队|團隊|团队).{0,18}(?:如何|怎[麼么样樣]|為什麼|为什么|什[麼么]|哪[個个些種种裡里]|是否|有沒有|有没有|能否|多少|幾[個个次筆笔])|(?:有|是|差|花|需|等|用|了|各|為|为|快|慢|少|多)(?:多少|幾[個个筆笔秒分次]|几[个笔秒分次])|(?:是否|能否|可否|有沒有|有没有).{1,30}$"))return true;
        }
        return false;
    }
}
