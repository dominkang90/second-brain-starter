# raw/ 규칙

이 폴더는 **원본 자료** 계층이다. 불변(immutable) — AI는 여기서 읽기만 하고, 절대 내용을 고치지 않는다.

## 하위 폴더
- `articles/` — 웹 아티클, 블로그 글
- `videos/` — 유튜브 등 영상 트랜스크립트 (`watch` 스킬 결과 포함)
- `books/` — 책 발췌·챕터 노트
- `podcasts/` — 팟캐스트 트랜스크립트/메모
- `research/` — 논문, 리포트, 아카이브 자료
- `journal/` — 일상 생각·감정 기록
- `meetings/` — 미팅·대화·컨설팅 세션 메모
- `assets/` — 아티클에 딸린 이미지 등 첨부파일
- `콘텐츠기획/` — Output 결과물(카드뉴스·스레드 등) 만들기 전 기획안. 무엇을 골랐는지·왜·구성안을 먼저 적고 승인받은 뒤에만 제작 단계로 넘어간다 (2026-07-28 도입). **불변 규칙의 예외 구역** — 건별 기획안(`YYYY-MM-DD_소재명.md`)은 다른 raw처럼 한 번 쓰면 안 고치지만, 워크플로우 자체를 설명하는 문서(예: `..._워크플로우.md`)와 빈 틀(`_기획안-틀.md`)은 루틴이 나아질 때마다 계속 고쳐 쓴다.

## 자료 던지는 법 (2026-07-28)

**담는 자리는 여기 하나다.** 재료(영상·PDF·글·메모)는 `raw/` 아무 데나 던져두면 된다. 하위 폴더를 고르기 귀찮으면 **루트에 그냥 던진다.**

정리(`위키 정리해줘`)할 때 AI가 하는 일:
- 루트의 미분류 파일을 알맞은 하위 폴더로 **옮기고** 파일명을 규칙에 맞춘다.
- **불변 규칙의 예외는 "자리 옮기기"뿐이다.** 파일 **내용은 절대 고치지 않는다.**
- 이미 하위 폴더에 잘 들어가 있는 파일은 건드리지 않는다.

아직 소화되지 않은 파일을 찾는 법은 `.claude/skills/ingest/SKILL.md` 1단계에 있다 (`wiki/요약/`의 `sources:` 대조).

## 파일명 규칙
`YYYY-MM-DD_제목.md` (책은 `책제목_챕터명.md`도 허용)

## raw 파일 frontmatter 스키마

웹 클리퍼로 수집한 raw 파일은 아래 필드를 기본으로 갖는다. `wiki/`에 넣기(ingest)할 때 이 필드(특히 author/published)를 요약 페이지 frontmatter로 가져다 쓴다.

공통: `title`, `type`(article/youtube/podcast/book/research), `source`(url), `author`, `published`, `captured`, `description`, `tags`
타입별 추가: youtube → `channel`(=author) · podcast → `show`, `episode` · book → `publisher`, `isbn` · research → `venue`, `doi`

## 웹 클리퍼 템플릿

볼트 루트에 타입별 Obsidian 웹 클리퍼(Web Clipper) 템플릿 5종이 있다: 아티클, 유튜브, 팟캐스트, 책, 연구자료. 각 템플릿은 `path`가 해당 raw 하위 폴더로 지정돼 있어, 클리핑하면 자동으로 맞는 폴더에 위 frontmatter 스키마로 저장된다. 브라우저 확장 설정 → Templates → Import에서 이 JSON 파일들을 불러와 쓰면 된다.

## 핵심 규칙
- **raw/는 절대 수정 금지** (불변 원본). 원본이 바뀌면 새 파일로 추가하고, `wiki/`쪽에서 모순으로 병기하거나 `status: stale` 처리.
- 질의에 답할 때 raw 원본을 직접 여는 것은 `wiki/index.md`·요약 페이지로 해결이 안 될 때만 쓰는 마지막 수단이다.
