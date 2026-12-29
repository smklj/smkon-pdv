!include "WinVer.nsh"

!macro customInit
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "O SMKON PDV (Electron 33) requer Windows 10 ou Windows 11 (64 bits) para garantir segurança TLS, impressão e suporte ao Chromium.$\r$\n$\r$\nSistemas Windows 7, 8 e 8.1 não são suportados por esta versão."
    Abort
  ${EndIf}
!macroend

!macro customInstall
  ; Garante o ícone oficial da SMKON nos atalhos mesmo sem rcedit/winCodeSign
  CreateShortCut "$DESKTOP\SMKON PDV.lnk" "$INSTDIR\SMKON PDV.exe" "" "$INSTDIR\resources\icon.ico" 0
  CreateShortCut "$SMPROGRAMS\SMKON PDV.lnk" "$INSTDIR\SMKON PDV.exe" "" "$INSTDIR\resources\icon.ico" 0
!macroend
