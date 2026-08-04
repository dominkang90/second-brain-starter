' 바탕화면 "위키 관제소" 아이콘이 실행하는 스크립트.
' 서버가 안 떠 있으면 띄우고(이미 떠 있으면 이 시도는 조용히 실패한다 — 문제 없음), 브라우저를 연다.

Dim fso, shell, scriptDir, root
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(scriptDir)

Set shell = CreateObject("WScript.Shell")
shell.Run "cmd /c chcp 65001>nul && cd /d """ & root & """ && node console\server.js >> logs\server.log 2>&1", 0, False

WScript.Sleep 700
shell.Run "http://localhost:4173"
