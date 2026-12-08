; 卸载时询问是否保留数据目录（%APPDATA%\AeroAI）
; 不依赖 deleteAppDataOnUninstall，由这里的自定义脚本决定
!macro customUnInstall
  ${IfNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION "是否保留聊天记录和设置？$\r$\n$\r$\n是：保留数据，方便以后重装继续使用。$\r$\n否：连同数据一起删除。" IDYES aeroKeepUserData
    RMDir /r "$APPDATA\AeroAI"
    aeroKeepUserData:
  ${EndIf}
!macroend