; Reemplaza el chequeo de electron-builder, que cierra Salas a la fuerza y salta su cierre ordenado:
; así quedarían vivos los agentes y los comandos que lanzó.
; Va en UTF-8 con BOM: sin BOM, NSIS lee los acentos como ANSI.
!macro customCheckAppRunning
  Push $0
  Push $1
  ${Do}
    nsExec::ExecToStack `"$SYSDIR\cmd.exe" /c ""$SYSDIR\tasklist.exe" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%" /NH | "$SYSDIR\find.exe" /I "${APP_EXECUTABLE_FILENAME}""`
    Pop $0
    Pop $1
    ${If} $0 != 0
      ${Break}
    ${EndIf}
    ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Salas está abierta. Cerrala desde su ventana, así termina bien lo que esté haciendo, y tocá Reintentar." /SD IDCANCEL IDCANCEL`
      Quit
    ${EndIf}
  ${Loop}
  Pop $1
  Pop $0
!macroend
