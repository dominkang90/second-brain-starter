# 바탕화면 아이콘(열기/끄기)과 로그인 시 자동시작을 만든다.
# 새 PC로 옮겼거나 아이콘을 실수로 지웠을 때 이 스크립트만 다시 실행하면 된다.
# 바탕화면·시작프로그램은 PC마다 다른 사용자 폴더라 저장소에 직접 넣지 않고, 이 스크립트로 그때그때 만든다.

$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$startup = [Environment]::GetFolderPath('Startup')
$wsh = New-Object -ComObject WScript.Shell

function New-VbsShortcut($path, $vbsFile, $desc, $iconIndex) {
  $s = $wsh.CreateShortcut($path)
  $s.TargetPath = "wscript.exe"
  $s.Arguments = "`"$root\scripts\$vbsFile`""
  $s.WorkingDirectory = $root
  $s.IconLocation = "%SystemRoot%\System32\shell32.dll,$iconIndex"
  $s.Description = $desc
  $s.Save()
  "만듦: $path"
}

New-VbsShortcut "$desktop\위키 관제소.lnk" "open-console.vbs" "위키 관제소 열기 (서버가 꺼져 있으면 켜고 브라우저를 연다)" 13
New-VbsShortcut "$desktop\위키 관제소 끄기.lnk" "stop-server.vbs" "위키 관제소 서버 끄기" 131
New-VbsShortcut "$startup\위키 관제소 자동시작.lnk" "start-server-hidden.vbs" "로그인 시 위키 관제소 서버를 자동으로 켠다" 13
