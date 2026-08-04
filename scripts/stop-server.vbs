' 바탕화면 "위키 관제소 끄기" 아이콘이 실행하는 스크립트.
' 4173 포트를 쓰고 있는 프로세스를 찾아 끈다. 창을 안 띄우고 조용히 처리한다.

Dim shell
Set shell = CreateObject("WScript.Shell")
shell.Run "cmd /c for /f ""tokens=5"" %p in ('netstat -ano ^| findstr "":4173"" ^| findstr LISTENING') do taskkill /PID %p /F", 0, True
