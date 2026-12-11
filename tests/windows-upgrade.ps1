# Isolated installer transaction checks; no shortcuts, registry or user data.
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetTempPath()) ('desk-upgrade-'+[guid]::NewGuid().ToString('N'))
$target=Join-Path $root 'Installed'
$payload=Join-Path $root 'New'
$script=Join-Path $PSScriptRoot '../packaging/Upgrade-Desk.ps1'
$list=Join-Path $PSScriptRoot '../packaging/beta5-files.txt.gz'
function Put($base,$name,$value){
    $p=Join-Path $base $name
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($p)) | Out-Null
    [IO.File]::WriteAllText($p,$value)
}
function Check($name,$value){
    if([IO.File]::ReadAllText((Join-Path $target $name)) -cne $value){throw "Unexpected content: $name"}
}
function Upgrade { & $script -Target $target -Payload $payload -LegacyList $list }
Put $target 'resources/app/package.json' '{"name":"intervu-desk","version":"0.6.0-beta.5"}'
Put $target 'Intervu Desk.exe' 'old'
Put $target 'chrome_100_percent.pak' 'obsolete'
Put $target 'unrelated.txt' 'preserve'
Put $payload 'Intervu Desk.exe' 'new'
Put $payload 'Uninstall.exe' 'uninstall'
Put $payload 'resources/app/package.json' '{"name":"intervu-desk","version":"test"}'
Put $payload 'z-last' 'v1'
Upgrade
Check 'Intervu Desk.exe' 'new'
Check 'unrelated.txt' 'preserve'
if(Test-Path -LiteralPath (Join-Path $target 'chrome_100_percent.pak')){throw 'Obsolete component remained'}
Put $payload 'Intervu Desk.exe' 'upgrade'
$locked=[IO.File]::Open((Join-Path $target 'z-last'),'Open','Read','None')
try {
    $failed=$false
    try{Upgrade}catch{$failed=$true}
    if(!$failed){throw 'Locked upgrade should fail'}
}finally{$locked.Dispose()}
Check 'Intervu Desk.exe' 'new'
Check 'z-last' 'v1'
# State left after the installer process dies between backing up a file and
# finishing its replacement. The original is restored before the second run.
Put $target '.intervu-install/files/Intervu Desk.exe' 'new'
Put $target '.intervu-install/pending.json' '[{"name":"Intervu Desk.exe","existed":true}]'
Put $target 'Intervu Desk.exe' 'partial'
Upgrade
Check 'Intervu Desk.exe' 'upgrade'
Check 'unrelated.txt' 'preserve'
if(Test-Path -LiteralPath (Join-Path $target '.intervu-install')){throw 'Transaction still pending'}
# A real executable with the installed image name, running from this test root.
[IO.File]::Copy((Join-Path $env:SystemRoot 'System32/ping.exe'),(Join-Path $target 'Intervu Desk.exe'),$true)
$child=Start-Process -FilePath (Join-Path $target 'Intervu Desk.exe') -ArgumentList '-t','127.0.0.1' -PassThru -WindowStyle Hidden
try{
    $message=''
    try{Upgrade}catch{$message=$_.Exception.Message}
    if($message -notlike '*Close Intervu Desk*'){throw "Missing running-app message: $message"}
}finally{if(!$child.HasExited){$child.Kill()};$child.Dispose()}
Write-Output 'PASS legacy upgrade, stale component removal, unrelated data, running app, lock failure rollback, interrupted upgrade recovery'
