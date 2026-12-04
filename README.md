# Live Interpreter (Phiên dịch)

Bấm 1 nút → app ghi âm từng đoạn ngắn (6/10/15 giây), tự nhận ra ngôn ngữ (Bangla, Spanish, Russian, French…), tách từng người nói rồi dịch sang ngôn ngữ bạn chọn (1–5 ngôn ngữ). Có thể cài lên màn hình iPhone/iPad như một app.

- Dùng **Gemini API bản miễn phí** (Google AI Studio). Bạn dán key vào **Cài đặt** trong app; key chỉ lưu trên điện thoại/máy của bạn và gửi thẳng tới Google, không nằm trong code hay trên GitHub.
- Đoạn im lặng sẽ bị bỏ qua để tiết kiệm lượt miễn phí.
- Có nút **File** để dịch một file ghi âm có sẵn (tối đa khoảng 4 MB).
- Chạm vào "Người 1", "Người 2" để đổi tên người nói.

## Giới hạn cần biết

- Trễ khoảng vài giây mỗi đoạn, không phải từng chữ một.
- Web app trên iPhone **không thu được âm thanh bên trong cuộc gọi**. Muốn dịch cuộc gọi thì bật loa ngoài và để app nghe qua micro.
- Mỗi đoạn được Gemini nghe riêng, nên thỉnh thoảng nhãn "Người 1/Người 2" có thể bị đổi giữa các đoạn. Đoạn 10–15 giây sẽ ổn định hơn.
- Gói miễn phí của Gemini giới hạn số lượt mỗi phút và mỗi ngày (xem ở aistudio.google.com/rate-limit). Hết lượt thì app báo và tự thử model khác.

## Hosting: GitHub Pages (miễn phí, không cần Netlify)

File `.github/workflows/pages.yml` tự chạy test rồi đăng thư mục `public/` lên GitHub Pages mỗi khi push lên `main`.

1. GitHub Pages miễn phí chỉ dùng được với repo **public** (hoặc tài khoản GitHub Pro). Repo không chứa key nào nên để public vẫn an toàn.
2. Repo → **Settings → Pages → Source: GitHub Actions**.
3. Tab **Actions** → "Deploy to GitHub Pages" → **Run workflow** (hoặc push một commit).
4. Link app: `https://huynhbathang40-creator.github.io/live-interpreter/`

## Cài lên điện thoại

- iPhone/iPad: mở link bằng Safari → nút Chia sẻ → **Thêm vào Màn hình chính**.
- Mở app → bánh răng **Cài đặt** → dán Gemini API key (lấy ở aistudio.google.com/apikey) → chọn ngôn ngữ.
- Lần đầu bấm ghi âm, cho phép dùng micro.

## Tùy chọn: bản có server (Netlify)

Vẫn giữ `netlify/functions/translate.mjs` nếu sau này muốn giấu key trên server: đặt `GEMINI_API_KEY` (và `APP_PASSCODE`) trong Netlify, để trống ô key trong app.

## Chạy thử trên máy

```bash
npm test                                   # unit tests (fake Gemini)
npm run dev:mock                           # UI with fake translations, no key needed
GEMINI_API_KEY=your_key npm run dev        # real Gemini, open http://localhost:8888
```

## Files

- `public/` – the app (index.html, app.js, styles.css, service worker, icons)
- `public/lib/gemini.mjs` – prompt, JSON schema, model fallback, result cleanup (used by the browser and the optional server)
- `netlify/functions/translate.mjs` – optional server version of the same call
- `.github/workflows/pages.yml` – tests, then publishes `public/` to GitHub Pages
- `scripts/dev-server.mjs` – local server; `scripts/make-icons.py` – draws the icons
- `tests/` – Node tests with a fake Gemini
