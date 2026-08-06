' 바탕화면 "위키 관제소" 아이콘이 실행하는 스크립트.
' 서버가 안 떠 있으면 띄우고(이미 떠 있으면 이 시도는 조용히 실패한다 — 문제 없음), 브라우저를 연다.

Dim fso, shell, scriptDir, root
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(scriptDir)

Set shell = CreateObject("WScript.Shell")
shell.Run "cmd /c chcp 65001>nul && cd /d """ & root & """ && node console\server.js >> logs\server.log 2>&1", 0, False

' 서버가 실제로 응답할 때까지 기다린다.
' 예전에는 0.7초만 기다리고 브라우저를 열었는데, 서버가 뜨는 데 0.63~0.69초가 걸려서
' 조금만 느린 PC면 "연결할 수 없음"이 먼저 떴다 (2026-08-05 실측).
Dim http, i, ok
ok = False
For i = 1 To 40                     ' 0.5초 x 40 = 최대 20초
  WScript.Sleep 500
  On Error Resume Next
  Set http = CreateObject("MSXML2.XMLHTTP")
  http.Open "GET", "http://localhost:4173/api/setup/state", False
  http.Send
  If Err.Number = 0 Then
    If http.Status = 200 Then ok = True
  End If
  Err.Clear
  On Error GoTo 0
  If ok Then Exit For
Next

If ok Then
  shell.Run "http://localhost:4173"
Else
  MsgBox "관제소를 켜지 못했습니다." & vbCrLf & vbCrLf & _
         "logs\server.log 파일을 열어 무슨 일이 있었는지 확인해 주세요." & vbCrLf & _
         "4173 번호를 다른 프로그램이 쓰고 있을 수도 있습니다.", 48, "위키 관제소"
End If
