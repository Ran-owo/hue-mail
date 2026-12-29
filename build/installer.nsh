; Register a per-user mail handler, never replace the user's MAILTO choice.
!define HUE_CLIENT "Software\Clients\Mail\Hue Mail"
!define HUE_PROGID "HueMail.Url.mailto"
!define HUE_CLASS "Software\Classes\${HUE_PROGID}"

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customPageAfterChangeDir
  ; Show the final directory before installation. Keep the original hue-mail path on upgrade.
  !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  Var hueShortcut
  Var hueCheck
  Page custom hueOptions hueConfirmFolder

  Function hueOptions
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    ${If} $INSTDIR != $perUserInstallationFolder
    ${AndIf} ${FileExists} "$INSTDIR\*.*"
      Call instFilesPre
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "安装选项" "确认安装位置，选择是否在桌面创建快捷方式。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 4u 100% 12u "安装位置"
    Pop $0
    ${NSD_CreateLabel} 0 20u 100% 32u "$INSTDIR"
    Pop $0
    ${NSD_CreateCheckbox} 0 60u 100% 16u "在桌面创建快捷方式(&D)"
    Pop $hueCheck
    ${NSD_SetState} $hueCheck $hueShortcut
    ${NSD_OnClick} $hueCheck hueShortcutChanged
    ${NSD_CreateLabel} 0 84u 100% 32u "安装后也可以从开始菜单打开 Hue Mail。"
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function hueConfirmFolder
    ${If} $INSTDIR != $perUserInstallationFolder
    ${AndIf} ${FileExists} "$INSTDIR\*.*"
      FindFirst $0 $1 "$INSTDIR\*.*"
      hueCheckNext:
        StrCmp $1 "" hueFolderEmpty
        StrCmp $1 "." hueSkip
        StrCmp $1 ".." hueSkip
        FindClose $0
        MessageBox MB_ICONEXCLAMATION|MB_OK "此目录中已有其他文件。请返回上一步，选择一个空文件夹。"
        Abort
      hueSkip:
        FindNext $0 $1
        Goto hueCheckNext
      hueFolderEmpty:
      FindClose $0
    ${EndIf}
  FunctionEnd

  Function hueShortcutChanged
    Pop $0
    ${NSD_GetState} $hueCheck $hueShortcut
  FunctionEnd
!macroend

!macro customInit
  StrCpy $hueShortcut 1
  ${If} ${isNoDesktopShortcut}
    StrCpy $hueShortcut 0
  ${EndIf}
  ; Reuse electron-builder's shortcut, AppUserModelID and uninstall handling.
  !define /redef isNoDesktopShortcut '$hueShortcut == 0'
!macroend

!macro customInstall
  WriteRegStr HKCU "${HUE_CLIENT}" "" "Hue Mail"
  WriteRegStr HKCU "${HUE_CLIENT}\DefaultIcon" "" '"$appExe",0'
  WriteRegStr HKCU "${HUE_CLIENT}\shell\open\command" "" '"$appExe"'
  WriteRegStr HKCU "${HUE_CLIENT}\Capabilities" "ApplicationName" "Hue Mail"
  WriteRegStr HKCU "${HUE_CLIENT}\Capabilities" "ApplicationDescription" "Hue Mail 学校邮箱客户端"
  WriteRegStr HKCU "${HUE_CLIENT}\Capabilities" "ApplicationIcon" '"$appExe",0'
  WriteRegStr HKCU "${HUE_CLIENT}\Capabilities\URLAssociations" "mailto" "${HUE_PROGID}"
  WriteRegStr HKCU "${HUE_CLASS}" "" "URL:Hue Mail"
  WriteRegStr HKCU "${HUE_CLASS}" "URL Protocol" ""
  WriteRegStr HKCU "${HUE_CLASS}\DefaultIcon" "" '"$appExe",0'
  WriteRegStr HKCU "${HUE_CLASS}\shell\open\command" "" '"$appExe" -- "%1"'
  WriteRegStr HKCU "Software\RegisteredApplications" "Hue Mail" "${HUE_CLIENT}\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\RegisteredApplications" "Hue Mail"
    DeleteRegKey HKCU "${HUE_CLIENT}"
    DeleteRegKey HKCU "${HUE_CLASS}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "cn.edu.hue.mail"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "cn.edu.hue.mail"
  ${endIf}
!macroend
