# Execute with Windows PowerShell 5.1 on the maintainer's machine.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$target = (Resolve-Path (Join-Path $PSScriptRoot '../sample')).Path
try {
  $sentences = @(
    @('question','en-US','How did you measure the performance of your camera pipeline?'),
    @('response','zh-TW','我使用相同的影片測試每一個階段的速度。'),
    @('followup','en-US','Why did you choose the same video for every test?')
  )
  foreach ($row in $sentences) {
    $voice = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq $row[1] } | Select-Object -First 1
    if (!$voice) { throw "Missing voice $($row[1])" }
    $synth.SelectVoice($voice.VoiceInfo.Name)
    $synth.SetOutputToWaveFile((Join-Path $target ($row[0]+'.wav')))
    $synth.Speak($row[2])
    $synth.SetOutputToNull()
  }
} finally { $synth.Dispose() }
