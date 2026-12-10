Unicode true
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
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Intervu Desk.lnk" "$INSTDIR\Intervu Desk.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "DisplayName" "Intervu Desk"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "Publisher" "Intervu contributors"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Intervu Desk.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\IntervuDesk"
  !include "${FILELIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
