!include "WinVer.nsh"

!macro customInit
  ${IfNot} ${AtLeastWin7}
    MessageBox MB_OK|MB_ICONSTOP "O SMKON PDV Legacy requer Windows 7 SP1, Windows 8 ou Windows 8.1 de 64 bits."
    Abort
  ${EndIf}
  ${If} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Este instalador e exclusivo para Windows 7, 8 e 8.1. Para Windows 10 ou 11, baixe o instalador Moderno."
    Abort
  ${EndIf}
!macroend
