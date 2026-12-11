Unicode true
!include "FileFunc.nsh"
RequestExecutionLevel user
Name "Intervu Desk"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Intervu Desk"
ShowInstDetails show
ShowUninstDetails show
SetCompressor /FINAL zlib
Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section
  SetShellVarContext current
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\desk"
  File /r "${PAYLOAD}\*"
  WriteUninstaller "$PLUGINSDIR\desk\Uninstall.exe"
  SetOutPath "$PLUGINSDIR"
  File "packaging\Upgrade-Desk.ps1"
  File "packaging\beta5-files.txt.gz"
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\Upgrade-Desk.ps1" -Target "$INSTDIR" -Payload "$PLUGINSDIR\desk" -LegacyList "$PLUGINSDIR\beta5-files.txt.gz"'
  Pop $0
  Pop $1
  StrCmp $0 0 ready
  DetailPrint "$1"
  MessageBox MB_ICONSTOP|MB_OK "Intervu Desk setup could not finish.$\r$\n$1" /SD IDOK
  SetErrorLevel 1
  Abort
  ready:
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NOREGISTER" $1
  IfErrors register done
  register:
  CreateShortcut "$SMPROGRAMS\Intervu Desk.lnk" "$INSTDIR\Intervu Desk.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "DisplayName" "Intervu Desk"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "Publisher" "Intervu contributors"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  done:
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "UninstallString"
  StrCmp $0 '"$INSTDIR\Uninstall.exe"' 0 files
  Delete "$SMPROGRAMS\Intervu Desk.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk"
  files:
  !include "${FILELIST}"
  Delete "$INSTDIR\.intervu-files.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
