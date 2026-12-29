; Instalador usado quando o .exe é compilado fora do Windows (makensis no Linux).
; makensis -DBIN=<pasta com fulvo.exe e WebView2Loader.dll> -DOUT=<instalador.exe> fulvo.nsi
Unicode true
!include "MUI2.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Fulvo"
!define WV "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "Fulvo"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Fulvo"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "..\icons\icon.ico"
!define MUI_UNICON "..\icons\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\fulvo.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o Fulvo"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"
VIProductVersion "0.4.0.0"
VIAddVersionKey /LANG=1046 "ProductName" "Fulvo"
VIAddVersionKey /LANG=1046 "FileDescription" "Instalador do Fulvo"
VIAddVersionKey /LANG=1046 "FileVersion" "0.4.0"
VIAddVersionKey /LANG=1046 "LegalCopyright" ""

Section
  SetOutPath "$INSTDIR"
  ClearErrors
  File "${BIN}\fulvo.exe"
  File "${BIN}\WebView2Loader.dll"
  IfErrors 0 +3
    MessageBox MB_ICONSTOP "Feche o Fulvo e rode o instalador de novo." /SD IDOK
    Abort
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\Fulvo.lnk" "$INSTDIR\fulvo.exe"
  CreateShortcut "$SMPROGRAMS\Fulvo.lnk" "$INSTDIR\fulvo.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Fulvo"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "0.4.0"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\fulvo.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ; A interface usa o WebView2, que já vem no Windows 11 e na maioria dos Windows 10.
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\${WV}" "pv"
  StrCmp $0 "" 0 pronto
  ReadRegStr $0 HKCU "Software\${WV}" "pv"
  StrCmp $0 "" 0 pronto
  MessageBox MB_YESNO|MB_ICONINFORMATION "Falta o WebView2, um componente gratuito da Microsoft, para o Fulvo abrir. Quer baixar agora no site da Microsoft?" /SD IDNO IDNO pronto
  ExecShell "open" "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
  pronto:
SectionEnd

Section "Uninstall"
  ; As coleções da pessoa (pasta .fulvo) ficam onde estão.
  Delete "$INSTDIR\fulvo.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\Fulvo.lnk"
  Delete "$SMPROGRAMS\Fulvo.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
