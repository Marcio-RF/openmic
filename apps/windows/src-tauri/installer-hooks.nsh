; What changes in the installer of Tauri, without a copy of its template.
;
; On an update, its page "Already installed" comes with "Uninstall before
; installing" selected, and that uninstaller has a box that deletes the options,
; the dictionary and the history of the user. Here "Do not uninstall" comes
; selected, and only on an update: when the same version is there, the second
; choice of the same page is "Uninstall".
;
; `$ReinstallPageCheck` is a variable of the template (`pages\reinstall.nsh`): 2
; selects the second choice. If a new version of Tauri renames it, the installer
; does not build.

; MUI calls it once, before the first page.
!define MUI_CUSTOMFUNCTION_GUIINIT KeepInstalledOnUpdate

; Tauri inserts this outside any function and after it declares its variables,
; which a function can only use from there on.
!macro NSIS_HOOK_PREFINISHPAGE
  Function KeepInstalledOnUpdate
    Push $0
    ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${If} $0 != ""
      nsis_tauri_utils::SemverCompare "${VERSION}" $0
      Pop $0
      ${If} $0 = 1
        StrCpy $ReinstallPageCheck 2
      ${EndIf}
    ${EndIf}
    Pop $0
  FunctionEnd
!macroend
