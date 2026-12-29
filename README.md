# OPTIC FIT 위젯 — 구글 로그인 없이 홈페이지에서 쓰기

| 파일 | 용도 |
|---|---|
| `index.html` | 위젯 본체 (파일 하나로 완결, Apps Script 불필요) |
| `embed-snippet.html` | 상품 상세페이지에 붙여넣을 버튼 + 팝업 코드 |
| `tryon/` | 안경 가상 착용 위젯 (`tryon.js`, 데모, 카페24 적용법은 [tryon/README.md](tryon/README.md)) |

## 1. index.html 을 인터넷에 올리기 (택1)
- **GitHub Pages (무료)**: 저장소에 `index.html` 업로드 → Settings → Pages → Branch `main` 저장 → `https://아이디.github.io/저장소명/` 주소 생성
- **Netlify Drop (무료)**: app.netlify.com/drop 에 `optic-fit` 폴더를 끌어다 놓기
- **쇼핑몰 파일 업로드/FTP** (카페24 FTP, 아임웹 파일 등): 업로드 후 나오는 주소 사용

> 반드시 **https** 주소여야 카메라 촬영·결과 복사가 정상 동작합니다.

## 2. 상세페이지에 붙이기
1. `embed-snippet.html` 에서 `https://여기에-위젯-주소를-넣으세요/` 를 1번 주소로 바꾸기
2. 상세페이지 편집기를 **HTML 모드**로 바꾸고 [방식 A] 부분을 통째로 붙여넣기
3. 저장 후 버튼이 보이지만 눌러도 반응이 없다면 → 쇼핑몰이 `<script>`를 지운 것이므로 [방식 B](새 창 링크)를 사용

## 3. 추천 모델에 상품 링크 걸기 (선택)
`index.html` 에서 `CS_PRODUCT_URLS` 를 찾아 모델별 상품 주소를 넣으면, 추천 결과의 모델명을 누를 때 해당 상품 페이지로 이동합니다.
