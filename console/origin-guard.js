// 바깥 웹페이지가 이 서버에 명령하지 못하게 막는 관문.
//
// **127.0.0.1만 듣는다고 안전한 게 아니다.** 브라우저는 어떤 사이트에 있든
// localhost로 요청을 보낼 수 있다. 응답은 못 읽어도 **실행은 이미 일어난다**.
//
// 2026-08-18에 실제로 재현했다. evil.example.com인 척 /api/run/preview를 불렀더니
// 200과 함께 이런 게 돌아왔다:
//   ["-p","attacker controlled text","--dangerously-skip-permissions","--add-dir","...\WIKI"]
// 즉 아무 사이트나 방문하면 그 페이지가 내 위키에서 클로드를 돌릴 수 있었다.
//
// 막는 방법은 **브라우저가 붙이는, 페이지가 고칠 수 없는 헤더**를 보는 것이다.
// - Sec-Fetch-Site: 요청이 어디서 왔는지 (same-origin / cross-site / none …)
// - Origin: 어느 사이트에서 보냈는지
// 둘 다 페이지 코드로 위조할 수 없다.

export function 바깥에서온요청인가(req, port) {
  const site = req.headers["sec-fetch-site"];
  // none = 주소창에 직접 치거나 즐겨찾기로 연 것. 우리 화면이 아니어도 공격은 아니다.
  if (site && site !== "same-origin" && site !== "none") return true;

  const origin = req.headers.origin;
  if (origin && origin !== `http://localhost:${port}` && origin !== `http://127.0.0.1:${port}`) return true;

  // 두 헤더가 아예 없으면 브라우저가 아니다 — 이 PC에서 도는 스크립트(curl 등)다.
  // 브라우저는 반드시 붙이므로, 없다는 건 공격 통로가 아니라는 뜻이다.
  return false;
}
