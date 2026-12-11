# Copies only installer-owned files. The journal and backups are on the target
# volume so a terminated installer can roll back before its next attempt.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Target,[Parameter(Mandatory)][string]$Payload,
      [Parameter(Mandatory)][string]$LegacyList)
$ErrorActionPreference='Stop'
$targetRoot=[IO.Path]::GetFullPath($Target).TrimEnd('\')
$source=[IO.Path]::GetFullPath($Payload)
if($targetRoot.Length -le 3){throw 'Choose a dedicated application folder.'}
$catalog='.intervu-files.txt'
$tx=Join-Path $targetRoot '.intervu-install'
$journal=Join-Path $tx 'pending.json'
$done=Join-Path $tx 'committed'
function SafePath([string]$base,[string]$rel) {
    if([string]::IsNullOrWhiteSpace($rel) -or $rel -match '(^[\\/]|[:*?"<>|]|(^|[\\/])\.{1,2}([\\/]|$)|(^|[\\/])\.intervu-install([\\/]|$))'){throw "Invalid installer entry: $rel"}
    $full=[IO.Path]::GetFullPath((Join-Path $base $rel))
    if(!$full.StartsWith($base.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Entry exceeds installation folder'}
    return $full
}
$checkedDirectories=@{}
function IsCloudPlaceholder([string]$file) {
    if(!('DeskInstallTags' -as [type])){
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class DeskInstallTags {
    [StructLayout(LayoutKind.Sequential)]
    private struct TagInfo { public uint Attributes; public uint Tag; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr sec, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool GetFileInformationByHandleEx(SafeFileHandle handle, int info, out TagInfo data, uint size);
    public static bool IsCloud(string name) {
        using(var h=CreateFile(name,0,7,IntPtr.Zero,3,0x02200000,IntPtr.Zero)){
            TagInfo value;
            return !h.IsInvalid && GetFileInformationByHandleEx(h,9,out value,8)
                && (value.Tag & 0xffff0fffu)==0x9000001au;
        }
    }
}
'@
    }
    return [DeskInstallTags]::IsCloud($file)
}
function CheckPath([string]$file) {
    if($checkedDirectories.ContainsKey($file)){return}
    $parent=[IO.Path]::GetDirectoryName($file)
    if($parent){CheckPath $parent}
    if(([IO.Directory]::Exists($file) -or [IO.File]::Exists($file)) -and ([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint) -and !(IsCloudPlaceholder $file)){throw "Linked path in installation: $file"}
    if([IO.Directory]::Exists($file)){$checkedDirectories[$file]=$true}
}
function Restore($entries) {
    foreach($row in $entries){
        $file=SafePath $targetRoot $row.name
        $backup=SafePath $tx ('files\'+$row.name)
        CheckPath $file
        CheckPath $backup
        if([IO.File]::Exists($backup)){
            if([IO.File]::Exists($file)){[IO.File]::Delete($file)}
            [IO.File]::Move($backup,$file)
        }elseif(!$row.existed -and [IO.File]::Exists($file)){[IO.File]::Delete($file)}
    }
}
function CleanJournal($entries) {
    foreach($row in $entries){
        $backup=SafePath $tx ('files\'+$row.name)
        CheckPath $backup
        if([IO.File]::Exists($backup)){[IO.File]::Delete($backup)}
        $dir=[IO.Path]::GetDirectoryName($backup)
        while($dir.StartsWith($tx+'\',[StringComparison]::OrdinalIgnoreCase) -and [IO.Directory]::Exists($dir) -and ![IO.Directory]::GetFileSystemEntries($dir).Length){
            [IO.Directory]::Delete($dir);$dir=[IO.Path]::GetDirectoryName($dir)
        }
    }
    # Remove the journal before removing the commit marker, so interrupted cleanup
    # cannot be mistaken for an uncommitted transaction on the next install.
    if([IO.File]::Exists($journal)){[IO.File]::Delete($journal)}
    if([IO.File]::Exists($done)){[IO.File]::Delete($done)}
    if([IO.Directory]::Exists($tx) -and ![IO.Directory]::GetFileSystemEntries($tx).Length){[IO.Directory]::Delete($tx)}
}
$lock=New-Object Threading.Mutex($false,'Local\IntervuDeskInstall')
$owned=$false
try{
    try{$owned=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owned=$true}
    if(!$owned){throw 'Another Desk installer is running.'}
    CheckPath $targetRoot
    $exe=Join-Path $targetRoot 'Intervu Desk.exe'
    foreach($p in [Diagnostics.Process]::GetProcessesByName('Intervu Desk')){
        if($p.MainModule.FileName -ieq $exe){throw 'Close Intervu Desk before upgrading.'}
    }
    CheckPath $tx
    CheckPath $journal
    CheckPath $done
    if([IO.File]::Exists($journal)){
        $prior=Get-Content -LiteralPath $journal -Raw -Encoding UTF8 | ConvertFrom-Json
        if(![IO.File]::Exists($done)){Restore $prior}
        CleanJournal $prior
    }
    if([IO.Directory]::Exists($tx)){
        # Only an interrupted journal preparation/cleanup can remain here.
        foreach($name in @('plan.tmp','committed')){ $file=Join-Path $tx $name; CheckPath $file; if([IO.File]::Exists($file)){[IO.File]::Delete($file)} }
        [IO.Directory]::Delete($tx)
    }
    $old=@()
    $oldCatalog=Join-Path $targetRoot $catalog
    CheckPath $oldCatalog
    if([IO.File]::Exists($oldCatalog)){$old=[IO.File]::ReadAllLines($oldCatalog)}
    elseif([IO.File]::Exists($exe)){
        $meta=Join-Path $targetRoot 'resources\app\package.json'
        CheckPath $meta
        $pkg=Get-Content -LiteralPath $meta -Raw -Encoding UTF8 | ConvertFrom-Json
        if($pkg.name -ne 'intervu-desk'){throw 'This folder contains a different application.'}
        $stream=[IO.File]::OpenRead($LegacyList)
        try{$gz=New-Object IO.Compression.GZipStream($stream,[IO.Compression.CompressionMode]::Decompress)
            $reader=New-Object IO.StreamReader($gz);try{$old=$reader.ReadToEnd().Trim().Split([char]10)}finally{$reader.Dispose()}}finally{$stream.Dispose()}
    }
    $new=@([IO.Directory]::EnumerateFiles($source,'*',[IO.SearchOption]::AllDirectories) | ForEach-Object {$_.Substring($source.Length+1)})
    if('Intervu Desk.exe' -notin $new -or 'Uninstall.exe' -notin $new){throw 'Installer payload incomplete'}
    $old=@($old | ForEach-Object {$_.Trim().Replace('/','\')})
    $ownedPaths=@{};foreach($name in $old){$ownedPaths[$name]=$true}
    if($old.Count){$ownedPaths['Uninstall.exe']=$true;$ownedPaths[$catalog]=$true}
    $newPaths=@{};foreach($name in $new){$newPaths[$name]=$true}
    $entries=@(foreach($name in (@($old+$new+@($catalog)) | Sort-Object -Unique)){
        $file=SafePath $targetRoot $name;CheckPath $file
        $existed=[IO.File]::Exists($file)
        if($existed -and !$ownedPaths.ContainsKey($name)){throw "Choose another folder to protect an existing file: $name"}
        [pscustomobject]@{name=$name;existed=$existed}
    })
    [IO.Directory]::CreateDirectory($tx) | Out-Null
    $tmp=Join-Path $tx 'plan.tmp'
    [IO.File]::WriteAllText($tmp,(ConvertTo-Json -InputObject $entries -Compress),[Text.UTF8Encoding]::new($false))
    [IO.File]::Move($tmp,$journal)
    try{
        foreach($row in $entries){
            $file=SafePath $targetRoot $row.name
            if($row.existed){
                $backup=SafePath $tx ('files\'+$row.name)
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup)) | Out-Null
                [IO.File]::Move($file,$backup)
            }
            if($row.name -eq $catalog){[IO.File]::WriteAllLines($file,[string[]]$new)}
            elseif($newPaths.ContainsKey($row.name)){
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file)) | Out-Null
                [IO.File]::Copy((SafePath $source $row.name),$file)
            }
        }
        [IO.File]::WriteAllText($done,'ok')
    }catch{Restore $entries;CleanJournal $entries;throw}
    CleanJournal $entries
}finally{if($owned){$lock.ReleaseMutex()};$lock.Dispose()}
