' PC를 켤 때(로그인할 때) 위키 관제소 서버를 창 없이 조용히 띄운다.
' 이미 떠 있으면(포트 사용 중) 새로 뜬 node가 그냥 조용히 실패하고 끝난다 — 문제 없음.

Dim fso, shell, scriptDir, root
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)   ' ...\second-brain-starter\scripts
root = fso.GetParentFolderName(scriptDir)                     ' ...\second-brain-starter

Set shell = CreateObject("WScript.Shell")
shell.Run "cmd /c chcp 65001>nul && cd /d """ & root & """ && node console\server.js >> logs\server.log 2>&1", 0, False
