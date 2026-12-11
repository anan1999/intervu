# Exercise the native NSIS -> PowerShell -> application-directory chain without
# registering a fake product or replacing the user's Start menu shortcut.
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dir=Join-Path ([IO.Path]::GetTempPath()) ('desk-nsis-'+[Guid]::NewGuid().ToString('N'))
$source=Join-Path $dir 'source'
$installed=Join-Path $dir 'Installed Desk'
[IO.Directory]::CreateDirectory($source) | Out-Null
[IO.File]::WriteAllText((Join-Path $source 'Intervu Desk.exe'),'NSIS smoke payload')
$template=[IO.File]::ReadAllText((Join-Path $repo 'packaging/desk.nsi'))
$lines=@($template -split '\r?\n' | Where-Object {$_ -notmatch '^\s*(WriteRegStr|DeleteRegKey|CreateShortcut)\s|^\s*Delete "\$SMPROGRAMS'})
$nsi=Join-Path $dir 'smoke.nsi'
[IO.File]::WriteAllLines($nsi,$lines,[Text.UTF8Encoding]::new($true))
$list=Join-Path $dir 'remove.nsh'
[IO.File]::WriteAllText($list,'Delete "$INSTDIR\Intervu Desk.exe"')
$setup=Join-Path $dir 'Setup.exe'
Push-Location $repo
try{
    & .build/nsis/makensis.exe /NOCD /V2 /DAPP_VERSION=test "/DPAYLOAD=$source" "/DOUTFILE=$setup" "/DFILELIST=$list" $nsi
    if($LASTEXITCODE){throw 'NSIS smoke compilation failed'}
    $proc=Start-Process -FilePath $setup -ArgumentList "/S /D=$installed" -WindowStyle Hidden -PassThru -Wait
    if($proc.ExitCode -ne 0){throw "Silent native installation failed ($($proc.ExitCode))"}
    $exe=Join-Path $installed 'Intervu Desk.exe'
    if([IO.File]::ReadAllText($exe) -ne 'NSIS smoke payload'){throw 'Incomplete native installation'}
    foreach($name in @('.intervu-files.txt','Uninstall.exe')){
        if(!(Test-Path -LiteralPath (Join-Path $installed $name))){throw "Missing installer output: $name"}
    }
    Write-Output 'PASS native silent NSIS installation in a separate folder; desktop registration omitted in test build'
}finally{Pop-Location}
