# Run at the repo root in 64-bit PowerShell. Requires Python 3.11 x64, .NET 10 SDK, 7-Zip.
[CmdletBinding()]
param([string]$Dotnet = 'dotnet', [string]$Python = 'python', [string]$SevenZip = "$env:ProgramFiles\7-Zip\7z.exe",
      [string]$OutputDirectory = 'dist')
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $root
$build=Join-Path $root '.build'
$cache=Join-Path $build 'cache'
$buildId=[guid]::NewGuid().ToString("N")
$stage=Join-Path $build "release-stage-$buildId"
$payload=Join-Path $build "installer-payload-$buildId"
$assets=Join-Path $payload 'resources'
$dist=[IO.Path]::GetFullPath((Join-Path $root $OutputDirectory))
New-Item -ItemType Directory -Force $cache,$stage,$dist | Out-Null
function Fetch([string]$url,[string]$file,[string]$sha) {
  # Only copy a cached development model when its exact release digest matches.
  if($file.StartsWith($stage+[IO.Path]::DirectorySeparatorChar) -or $file.StartsWith("$stage/")){
    $cached=Join-Path "$build/stage" $file.Substring($stage.Length+1)
    if((Test-Path -LiteralPath $cached) -and (Get-FileHash -LiteralPath $cached).Hash -eq $sha){
      Copy-Item -LiteralPath $cached -Destination $file
      return
    }
  }
  if (!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file).Hash -ne $sha) {
    & curl.exe -fsSL --retry 2 -o "$file.part" $url
    if($LASTEXITCODE -or (Get-FileHash -LiteralPath "$file.part").Hash -ne $sha){throw "Download integrity failed for $file"}
    Move-Item -Force -LiteralPath "$file.part" -Destination $file
  }
}
function SyncDir([string]$from,[string]$to) {
  # robocopy handles non-ASCII paths and copies directory contents without nesting.
  & robocopy $from $to /E /XD __pycache__ /XF *.pyc *.pdb /NFL /NDL /NJH /NJS /NP | Out-Null
  if($LASTEXITCODE -ge 8){throw "Copy failed: $from"}
}
Fetch 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip' "$cache/python.zip" '009D6BF7E3B2DDCA3D784FA09F90FE54336D5B60F0E0F305C37F400BF83CFD3B'
Fetch 'https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-win32-x64.zip' "$cache/electron.zip" '911CF1D9F6F0AF55971F53A3E316B5C22706EABA6C54095F976446932C3CFD82'
Fetch 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z' "$cache/nsis.7z" '9877DF902530F96357D13A7A31AE2B9DF67F48B11FFC9A1700A7C961574EC5FA'
if(!(Test-Path "$stage/python/python.exe")){Expand-Archive -Force "$cache/python.zip" "$stage/python"}
Expand-Archive -LiteralPath "$cache/electron.zip" -DestinationPath $payload
if(!(Test-Path "$build/nsis/makensis.exe")){
  & $SevenZip x -y "$cache/nsis.7z" "-o$build/nsis" | Out-Null
  if($LASTEXITCODE){throw 'NSIS extraction failed'}
}
$pySite="$stage/python/Lib/site-packages"
$lockHash=(Get-FileHash audio/requirements-lock.txt).Hash
if(!(Test-Path "$stage/python-deps.hash") -or (Get-Content "$stage/python-deps.hash" -Raw).Trim() -ne $lockHash){
  & $Python -c "import sys,struct; assert sys.version_info[:2]==(3,11) and struct.calcsize('P')==8"
  if($LASTEXITCODE){throw 'Build requires Python 3.11 x64'}
  & $Python -m pip install --disable-pip-version-check --upgrade --only-binary=:all: --no-compile --target $pySite -r audio/requirements-lock.txt
  if($LASTEXITCODE){throw 'Python dependency installation failed'}
  Set-Content "$stage/python-deps.hash" -Value $lockHash -Encoding ascii
}
if(!(Select-String -Path "$stage/python/python311._pth" -SimpleMatch 'Lib/site-packages' -Quiet)){
  Add-Content -Encoding ascii "$stage/python/python311._pth" 'Lib/site-packages'
}
$model=New-Item -Force -ItemType Directory "$stage/models/whisper-base"
$hashes=@{
  'config.json'='56A6D8110D311F19C8F0471E562832C7527F146B567275BFCA59FCF7C184DA9A'
  'model.bin'='D01C3014881C9C6F3133C182F3D2887EB6CA1C789A7538C5C007196857A0A6A9'
  'tokenizer.json'='FB7B63191E9BB045082C79FD742A3106A12C99513AB30DF4A0D47FA6CB6FD0AB'
  'vocabulary.txt'='34CE3FE1C5041027B3F8D42912270993F986DBC4BB34CF27F951E34A1E453913'
}
foreach($n in $hashes.Keys){Fetch "https://huggingface.co/Systran/faster-whisper-base/resolve/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66/$n" "$model/$n" $hashes[$n]}
$speaker=New-Item -ItemType Directory -Force "$stage/models/speaker"
Fetch 'https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34/resolve/ff1ac5b/voxceleb_resnet34.onnx' "$speaker/resnet34.onnx" '9FEA6516D7AD6BF0A76C7689F5A49B65D330FAD6DDE96C91BB4435FFBFE056A1'
$streamName='sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16'
$streamDir=New-Item -Force -ItemType Directory "$stage/models/stream-zh-en"
$streamHashes=@{
  'decoder-epoch-99-avg-1.onnx'='89BE509A83175261695BDEF5FD1C7B9AB1129A663D1284E7BA9F8507B21E0906'
  'encoder-epoch-99-avg-1.int8.onnx'='DB6F51551762E40E549166FE041EA3E45464370B595E9AD23F06478EC3794FBB'
  'joiner-epoch-99-avg-1.int8.onnx'='BDDA356D6F9B8C2D7CEE9EE0E26075FA537490F7FD06520BE408D287073667B9'
  'tokens.txt'='A8E0E4EC53810E433789B54A5C0134A7EAA2FFCA595A6334D54C00DA858841D3'
}
$missing=@($streamHashes.Keys | Where-Object {!(Test-Path "$streamDir/$_") -or (Get-FileHash "$streamDir/$_").Hash -ne $streamHashes[$_]})
if($missing.Count){
  Fetch "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$streamName.tar.bz2" "$cache/stream-small.tar.bz2" '2B7C63322B32E5E0F2526043A1103366119CA58DD615CD7105A37C01DB9553D7'
  & tar -xf "$cache/stream-small.tar.bz2" -C $streamDir.FullName --strip-components 1 @($missing | ForEach-Object {"$streamName/$_"})
  if($LASTEXITCODE){throw 'Streaming model extraction failed'}
  foreach($n in $missing){if((Get-FileHash "$streamDir/$n").Hash -ne $streamHashes[$n]){throw "Streaming model checksum failed for $n"}}
}
if(!(Test-Path "$stage/stream-engine/sherpa_onnx-1.12.40.dist-info/METADATA") -or !(Test-Path "$stage/stream-engine/sherpa_onnx_core-1.12.40.dist-info/METADATA")){
  & $Python -m pip install --disable-pip-version-check --only-binary=:all: --upgrade --no-compile --target "$stage/stream-engine" sherpa-onnx==1.12.40 sherpa-onnx-core==1.12.40
  if($LASTEXITCODE){throw 'Streaming engine installation failed'}
}
& $Dotnet publish core/Intervu.csproj -c Release -r win-x64 --self-contained true -o "$stage/core"
if($LASTEXITCODE){throw 'Core publish failed'}
New-Item -Force -ItemType Directory $payload,$assets | Out-Null
Move-Item -LiteralPath "$payload/electron.exe" -Destination "$payload/Intervu Desk.exe"
New-Item -ItemType Directory -Force "$assets/app","$assets/sample","$assets/licenses" | Out-Null
foreach($file in @('package.json','main.cjs','preload.cjs','rehearsal.cjs','replay-export.cjs','self-practice.cjs','question-consistency.cjs','practice-review.cjs','interviewer-voice.cjs','url-import.cjs','behavioral-questions.js','practice-ui.js','offline-practice.js','offline-session.cjs','i18n.js','live-cues.js','realtime.cjs','realtime-guard.cjs','interview-questions.cjs','question-session.cjs','provider-policy.cjs','realtime-audit.cjs','renderer.js','desk.css','index.html')){
  Copy-Item -LiteralPath "$root/desktop/$file" -Destination "$assets/app"
}
foreach($d in @('core','python','models','stream-engine')){SyncDir "$stage/$d" "$assets/$d"}
$practiceFiles=foreach($track in @('edge','embedded','data','product')){
  foreach($round in 1..8){foreach($speaker in @('q','a')){'offline-{0}-{1:D2}-{2}.wav' -f $track,$round,$speaker}}
}
foreach($file in (@('profile.json','turns.json','question.wav','response.wav','followup.wav','practice-topics.json')+$practiceFiles)){
  Copy-Item -LiteralPath "$root/sample/$file" -Destination "$assets/sample"
}
foreach($file in @('InterviewCopilot-MIT.txt','jt-live-whisper-Apache-2.0.txt','Whisper-Base-Model.md','Whisper-MIT.txt')){
  Copy-Item -LiteralPath "$root/licenses/$file" -Destination "$assets/licenses"
}
New-Item -Type Directory -Force "$assets/audio","$assets/design-demos/business" | Out-Null
Copy-Item -LiteralPath audio/worker.py,audio/streaming.py,audio/web_document.py,audio/speaker_roles.py -Destination "$assets/audio"
Copy-Item -LiteralPath LICENSE,THIRD-PARTY.md -Destination "$assets/licenses"
Copy-Item -LiteralPath design-demos/type.css -Destination "$assets/design-demos"
foreach($file in @('studio.css','studio.js','desk.html')){Copy-Item -LiteralPath "design-demos/business/$file" -Destination "$assets/design-demos/business"}
$files=@(Get-ChildItem -LiteralPath $payload -Recurse -File)
$unexpected=@($files | Where-Object {
  $_.Name -match '^(\.env($|\.)|provider\.json$|desk\.sqlite|replay\.json$|draft\.json$)' -or
    $_.Extension -in @('.pdf','.docx','.webm','.sqlite3','.sqlite','.db') -or
    ($_.Extension -eq '.wav' -and $_.DirectoryName -ne (Join-Path $assets 'sample'))
})
if($unexpected.Count){throw "Release payload contains unexpected personal-data file types. Review the staging directory."}
$files | ForEach-Object {$_.FullName.Substring($payload.Length+1)} | Sort-Object | Set-Content -Encoding UTF8 "$dist/payload-files.txt"
$list="$build/uninstall-$buildId.nsh"
$entries=@(Get-ChildItem -LiteralPath $payload -Recurse -File | ForEach-Object {'Delete "$INSTDIR\'+$_.FullName.Substring($payload.Length+1)+'"'})
$entries+=@(Get-ChildItem -LiteralPath $payload -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {'RMDir "$INSTDIR\'+$_.FullName.Substring($payload.Length+1)+'"'})
[IO.File]::WriteAllLines($list,[string[]]$entries,[Text.UTF8Encoding]::new($true))
$version=(Get-Content -Raw desktop/package.json | ConvertFrom-Json).version
$out="$dist/Intervu-Desk-$version-win-x64-Setup.exe"
& "$build/nsis/makensis.exe" /NOCD /V2 "/DAPP_VERSION=$version" ("/DPAYLOAD=.build\"+[IO.Path]::GetFileName($payload)) "/DOUTFILE=.build\Intervu-$buildId.exe" "/DFILELIST=.build\uninstall-$buildId.nsh" 'packaging\desk.nsi'
if($LASTEXITCODE){throw 'NSIS build failed'}
Move-Item -Force -LiteralPath "$build/Intervu-$buildId.exe" -Destination $out
(Get-FileHash -LiteralPath $out).Hash.ToLower()+'  '+[IO.Path]::GetFileName($out) | Set-Content -Encoding ascii "$dist/SHA256SUMS.txt"
# Keep the documented development entry point and offline test runners usable
# after a clean checkout. This mirror is never an input to release file copying.
foreach($d in @('core','python','models','stream-engine')){
  SyncDir "$stage/$d" "$build/stage/$d"
}
if(!(Test-Path "$build/electron/electron.exe")){
  Expand-Archive -LiteralPath "$cache/electron.zip" -DestinationPath "$build/electron"
}
Write-Output $out
