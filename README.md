# Live Interpreter (Phiên dịch)

Bấm 1 nút → app ghi âm từng đoạn ngắn (6/10/15 giây), tự nhận ra ngôn ngữ (Bangla, Spanish, Russian, French…), tách từng người nói rồi dịch sang ngôn ngữ bạn chọn (1–5 ngôn ngữ). Có thể cài lên màn hình iPhone/iPad như một app.

- Dùng **Gemini API bản miễn phí** (Google AI Studio). Key nằm trên server (Netlify Function), trình duyệt không bao giờ thấy key.
- Đoạn im lặng sẽ bị bỏ qua để tiết kiệm lượt miễn phí.
- Có nút **File** để dịch một file ghi âm có sẵn (tối đa khoảng 4 MB).
- Chạm vào "Người 1", "Người 2" để đổi tên người nói.

## Giới hạn cần biết

- Trễ khoảng vài giây mỗi đoạn, không phải từng chữ một.
- Web app trên iPhone **không thu được âm thanh bên trong cuộc gọi**. Muốn dịch cuộc gọi thì bật loa ngoài và để app nghe qua micro.
- Mỗi đoạn được Gemini nghe riêng, nên thỉnh thoảng nhãn "Người 1/Người 2" có thể bị đổi giữa các đoạn. Đoạn 10–15 giây sẽ ổn định hơn.
- Gói miễn phí của Gemini giới hạn số lượt mỗi phút và mỗi ngày (xem ở aistudio.google.com/rate-limit). Hết lượt thì app báo và tự thử model khác.

## Environment variables (đặt trong Netlify, không bao giờ để trong code)

| Biến | Bắt buộc | Ý nghĩa |
|---|---|---|
| `GEMINI_API_KEY` | Có | Key từ aistudio.google.com/apikey (bấm "Contains secret values") |
| `APP_PASSCODE` | Nên có | Mật mã để người lạ biết link cũng không dùng hết lượt của bạn. Nhập lại trong Cài đặt của app |
| `GEMINI_MODEL` | Không | Đổi model nếu muốn. Mặc định thử lần lượt `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-2.5-flash` |

## Deploy lên Netlify (bạn tự làm, khoảng 5 phút)

1. Netlify → **Add new project → Import from Git → GitHub** → chọn repo này. `netlify.toml` đã điền sẵn cài đặt build.
2. **Project configuration → Environment variables**: thêm `GEMINI_API_KEY` (tick "Contains secret values") và `APP_PASSCODE`.
3. Tắt **Deploy Previews** để khỏi tốn credit. Có thể tắt luôn auto-deploy khi push.
4. **Deploys → Trigger deploy** để function nhận key.

## Cài lên điện thoại

- iPhone/iPad: mở link bằng Safari → nút Chia sẻ → **Thêm vào Màn hình chính**.
- Android: Chrome → **Cài đặt ứng dụng**.
- Lần đầu bấm ghi âm, cho phép dùng micro.

## Chạy thử trên máy

```bash
npm test                                   # unit tests (fake Gemini)
npm run dev:mock                           # UI with fake translations, no key needed
GEMINI_API_KEY=your_key npm run dev        # real Gemini, open http://localhost:8888
```

## Files

- `public/` – the app (index.html, app.js, styles.css, service worker, icons)
- `netlify/functions/translate.mjs` – `POST /api/translate`, checks passcode, calls Gemini
- `netlify/lib/gemini.mjs` – prompt, JSON schema, model fallback, result cleanup
- `scripts/dev-server.mjs` – local server; `scripts/make-icons.py` – draws the icons
- `tests/` – Node tests with a fake Gemini
