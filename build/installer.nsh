; Uninstalling (not updating) also removes "Start with Windows".
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.glasskeys.app"
  ${endIf}
!macroend
