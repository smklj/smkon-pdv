!include "WinVer.nsh"

!macro customInit
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONINFORMATION "SMKON PDV (Versão Legada - Electron 22):$\r$\nEsta edição é destinada a Windows 7, 8 e 8.1.$\r$\n$\r$\nA operação local (vendas, estoque, etiquetas e impressão) funciona normalmente. Integrações online (SEFAZ/Nuvem) exigem TLS 1.2 e certificados raiz atualizados no Windows."
  ${EndIf}
!macroend
