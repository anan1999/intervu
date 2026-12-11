# Regenerate the fictional practice dialogue with installed Windows SAPI voices.
[CmdletBinding()]
param(
    [ValidateSet('edge','embedded','data','product')][string]$TopicName,
    [ValidateRange(0,8)][int]$RoundNumber=0,
    [ValidateSet('q','a')][string]$TrackName
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$sample=(Resolve-Path (Join-Path $PSScriptRoot '../sample')).Path
$topics=Get-Content (Join-Path $sample 'practice-topics.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$synth=New-Object System.Speech.Synthesis.SpeechSynthesizer
$format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)

# SAPI writes raw PCM to memory. Keep 45 ms before and 100 ms after speech
# so quiet consonants survive, while playback has no long silent lead-in.
if (-not ('PracticePcm' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
public static class PracticePcm {
    public static void Write(string path, byte[] pcm) {
        int n=pcm.Length/2, first=0, last=n-1, peak=0;
        for(int i=0;i<n;i++) peak=Math.Max(peak,Math.Abs((int)BitConverter.ToInt16(pcm,2*i)));
        if(peak<1200) throw new InvalidDataException("Silent or unusually quiet synthesis: "+path);
        int threshold=Math.Max(32,peak/180);
        while(first<n && Math.Abs((int)BitConverter.ToInt16(pcm,first*2))<threshold) first++;
        while(last>first && Math.Abs((int)BitConverter.ToInt16(pcm,last*2))<threshold) last--;
        first=Math.Max(0,first-720); last=Math.Min(n-1,last+1600);
        int bytes=2*(last-first+1);
        if(bytes<16000) throw new InvalidDataException("Synthesized clip is too short: "+path);
        using(var output=new BinaryWriter(File.Create(path))) {
            output.Write(Encoding.ASCII.GetBytes("RIFF"));output.Write(36+bytes);
            output.Write(Encoding.ASCII.GetBytes("WAVEfmt "));output.Write(16);
            output.Write((short)1);output.Write((short)1);output.Write(16000);
            output.Write(32000);output.Write((short)2);output.Write((short)16);
            output.Write(Encoding.ASCII.GetBytes("data"));output.Write(bytes);
            output.Write(pcm,first*2,bytes);
        }
    }
}
'@
}

try {
    $voices=@($synth.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo })
    $en=@($voices | Where-Object { $_.Culture.Name -like 'en-*' })
    $zh=@($voices | Where-Object { $_.Culture.Name -eq 'zh-TW' })
    if (!$en.Count -or !$zh.Count) { throw 'Install an English and a Traditional Chinese (Taiwan) Windows speech voice.' }
    $synth.Volume=100
    foreach($topic in $topics.PSObject.Properties){
        if($TopicName -and $TopicName -ne $topic.Name){continue}
        if($topic.Value.rounds.Count -ne 8){ throw "Expected eight rounds for $($topic.Name)." }
        $index=0
        foreach($round in $topic.Value.rounds){
            $index++
            if($RoundNumber -and $index -ne $RoundNumber){continue}
            foreach($track in @('q','a')){
                if($TrackName -and $track -ne $TrackName){continue}
                $isQuestion=$track -eq 'q'
                $voice=if($isQuestion -and $round.qLang -eq 'zh'){$zh[0]}elseif($isQuestion -and $en.Count -gt 1){$en[1]}else{$en[0]}
                $synth.SelectVoice($voice.Name)
                # Many Windows installations have just one English desktop voice.
                # A slower interviewer and a brighter answer distinguish those tracks.
                $synth.Rate=if($isQuestion){-1}else{0}
                $pitch=if($isQuestion){'-9%'}else{'+5%'}
                $spoken=[Security.SecurityElement]::Escape($round.$track)
                $xml="<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='$($voice.Culture.Name)'><prosody pitch='$pitch'>$spoken</prosody></speak>"
                $stream=New-Object IO.MemoryStream
                try{
                    $synth.SetOutputToAudioStream($stream,$format)
                    $synth.SpeakSsml($xml)
                    $synth.SetOutputToNull()
                    $file=Join-Path $sample ('offline-{0}-{1:00}-{2}.wav' -f $topic.Name,$index,$track)
                    [PracticePcm]::Write($file,$stream.ToArray())
                } finally { $stream.Dispose() }
            }
        }
        Write-Output ("Finished {0}" -f $topic.Name)
    }
} finally { $synth.Dispose() }
