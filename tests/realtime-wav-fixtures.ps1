# Offline Windows SAPI voices. The manifest is generated from the synthetic
# prompts in realtime-wav-benchmark.cjs; recordings stay in its output folder.
param([Parameter(Mandatory=$true)][string]$Manifest)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$rows = Get-Content -LiteralPath $Manifest -Encoding UTF8 -Raw | ConvertFrom-Json
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    foreach ($row in $rows) {
        $voice = $speaker.GetInstalledVoices() | Where-Object {
            $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $row.lang
        } | Select-Object -First 1
        if (!$voice) { throw "Missing Windows SAPI voice for $($row.lang)" }
        $speaker.SelectVoice($voice.VoiceInfo.Name)
        $speaker.SetOutputToWaveFile($row.path)
        $speaker.Speak($row.text)
        $speaker.SetOutputToNull()
    }
} finally { $speaker.Dispose() }
