# Work around electron-builder 26.18.0's FIND_PROCESS bug: on Windows
# PowerShell 5.1, `(Get-CimInstance ... | ? {...}).Count` is $null when a
# single process matches, so the installer sees no running instance and never
# closes the app before uninstalling the old version.
#
# This include is injected before allowOnlyOneInstallerInstance.nsh, so
# defining customCheckAppRunning disables the built-in CHECK_APP_RUNNING and
# its getProcessInfo/$pid dependency.

!include "LogicLib.nsh"

!ifndef _OMNI_CHECK_APP_RUNNING_NSH
!define _OMNI_CHECK_APP_RUNNING_NSH

Var /GLOBAL omniAppRunning
Var /GLOBAL omniExecResult
Var /GLOBAL omniStopResult
Var /GLOBAL omniWaitAttempt

# The install directory is handed to PowerShell through the environment instead
# of being interpolated into a single-quoted string. A path such as
# C:\Users\O'Brien\... would otherwise close the literal and make the check fail.
!macro _OMNI_SET_INSTALL_DIR
  System::Call 'kernel32::SetEnvironmentVariable(t "OMNI_NSIS_INSTALL_DIR", t "$INSTDIR") i'
!macroend

# Sets ${_RETURN} to 1 only when PowerShell explicitly found a process. A
# missing PowerShell, a WMI error or the timeout leaves it at 0: a guard that
# could not answer must not block the installation.
!macro _OMNI_APP_IS_RUNNING _RETURN
  ${If} $INSTDIR == ""
    # An empty path would make StartsWith('') match every process.
    StrCpy ${_RETURN} 0
  ${Else}
    nsExec::Exec /TIMEOUT=5000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference = 'Stop'; $$root = $$env:OMNI_NSIS_INSTALL_DIR; if ([string]::IsNullOrEmpty($$root)) { exit 1 }; $$root = $$root.TrimEnd('\') + '\'; try { $$procs = @(Get-CimInstance -ClassName Win32_Process | Where-Object { ${_OMNI_PROCESS_FILTER} }); if ($$procs.Count -gt 0) { exit 0 } else { exit 1 } } catch { exit 1 }"`
    Pop $omniExecResult
    StrCpy ${_RETURN} 0
    ${If} $omniExecResult == "0"
      StrCpy ${_RETURN} 1
    ${EndIf}
  ${EndIf}
!macroend

# Asks the app to close through its main window. It never terminates a process:
# with live work the app hides to the tray, and the installer must abort instead
# of destroying the transfer. The timeout only bounds a PowerShell that stops
# answering; it does not turn the graceful close into a kill. The exit code is
# kept so customCheckAppRunning can distinguish a failed request from a request
# that ran but did not close the app.
!macro _OMNI_STOP_APP
  nsExec::Exec /TIMEOUT=5000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference = 'Stop'; $$root = $$env:OMNI_NSIS_INSTALL_DIR; if ([string]::IsNullOrEmpty($$root)) { exit 1 }; $$root = $$root.TrimEnd('\') + '\'; try { Get-CimInstance -ClassName Win32_Process | Where-Object { ${_OMNI_PROCESS_FILTER} } | ForEach-Object { $$appProcess = Get-Process -Id $$_.ProcessId -ErrorAction SilentlyContinue; if ($$appProcess) { $$null = $$appProcess.CloseMainWindow() } } } catch { exit 1 }"`
  Pop $omniStopResult
!macroend

!macro customCheckAppRunning
  # One process filter for the PowerShell calls below. It is defined at
  # insertion time because APP_EXECUTABLE_FILENAME comes from common.nsh, which
  # is included after this file. The path is read from the environment at
  # runtime; the trailing backslash keeps a sibling directory such as
  # "$INSTDIR-old" out.
  !define /redef _OMNI_PROCESS_FILTER "$$_.Name -eq '${APP_EXECUTABLE_FILENAME}' -and $$_.Path -and $$_.Path.StartsWith($$root, [System.StringComparison]::CurrentCultureIgnoreCase)"

  !insertmacro _OMNI_SET_INSTALL_DIR
  !insertmacro _OMNI_APP_IS_RUNNING $omniAppRunning
  ${If} $omniAppRunning == 0
    Goto omni_check_done
  ${EndIf}

  ${If} ${isUpdated}
    # electron-updater already requested a graceful quit; give it time.
    Sleep 1000
    !insertmacro _OMNI_APP_IS_RUNNING $omniAppRunning
    ${If} $omniAppRunning == 0
      Goto omni_check_done
    ${EndIf}
  ${EndIf}

  ${If} ${Silent}
    Goto omni_stop_app
  ${EndIf}

  MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" IDOK omni_stop_app
  Quit

  omni_stop_app:
  DetailPrint "$(appClosing)"
  !insertmacro _OMNI_STOP_APP
  ${If} $omniStopResult != "0"
    # PowerShell could not ask the app to close. The guard is inconclusive:
    # do not turn its own failure into an aborted installation.
    Goto omni_check_done
  ${EndIf}
  Sleep 500

  StrCpy $omniWaitAttempt 0

  omni_wait_loop:
    IntOp $omniWaitAttempt $omniWaitAttempt + 1
    !insertmacro _OMNI_APP_IS_RUNNING $omniAppRunning
    ${If} $omniAppRunning == 0
      Goto omni_check_done
    ${EndIf}

    # Four checks; the fourth aborts. Enough for a normal close, short enough
    # that a silent install does not hang. A live transfer keeps the app alive
    # on purpose; abort and leave it working instead of forcing the process.
    ${If} $omniWaitAttempt > 3
      ${If} ${Silent}
        SetErrorLevel 2
        Quit
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" IDRETRY omni_stop_app
      Quit
    ${EndIf}

    DetailPrint `Waiting for "${PRODUCT_NAME}" to close.`
    Sleep 500
    Goto omni_wait_loop

  omni_check_done:
!macroend

!endif
