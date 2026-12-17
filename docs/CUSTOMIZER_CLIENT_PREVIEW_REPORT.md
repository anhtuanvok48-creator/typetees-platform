# Báo cáo: chuyển preview của Customer Customizer sang render phía trình duyệt

Ngày: 2026-12-17 · Nhánh: `feat/customizer-client-preview` (tách từ `feat/studio-mockup-engine` @ 7e478be) · Chưa merge vào `main`, chưa có PR.

Commit:

| Commit | Nội dung |
|---|---|
| `1453cae` | Hình học layer dùng chung + crop ảnh (tùy chọn, bổ sung) |
| `7b4a105` | "Mockup kit" phía server + bộ dựng ảnh trong trình duyệt, script so khớp và harness |
| `ac60282` | Storefront: preview mug vẽ trong trình duyệt, upload ảnh chạy nền, crop |
| `2681685`, `4a746e2` | Báo cáo này + test file in có crop; ghi lại deploy dev |
| `f2ffd40` | Mug thật hiện ngay từ đầu, không còn chớp bản flat (mục 10) |

Phạm vi môi trường: không đụng production (5nam01), không migration, không đổi biến môi trường. Hợp đồng metafield `$app:customizer` không đổi. Dữ liệu design chỉ thêm một trường tùy chọn (`crop` của layer ảnh), xem mục 2.

---

## 1. Nguyên nhân chậm ban đầu

Mình đọc lại mã nguồn chứ không dựa vào chẩn đoán cũ:

- **Design Preview (sản phẩm bố cục tự do)** vốn đã vẽ trong trình duyệt (SVG), không gọi server khi gõ chữ. Phần này không phải nguyên nhân.
- **Realistic Mockup Preview (mug có artwork khóa + ô cá nhân hóa)** mới là chỗ chậm. Sau mỗi lần thay đổi, chờ 650 ms (debounce) rồi gọi `GET /apps/typetees-3/mockups?...&draft=1`. Railway lúc đó phải vẽ chữ lên master in (resvg ở độ phân giải in), đọc template mockup, uốn ảnh theo thân mug ở canvas 4000×3000, nén JPEG rồi trả qua app proxy của Shopify. Mỗi chuỗi chữ mới cần render lại (cache chỉ trúng khi gõ lại đúng chuỗi cũ).
- **Upload ảnh** chặn giao diện: ảnh chỉ hiện sau khi upload lên server xong.

Số đo baseline lấy từ log thật của Railway dev (`studio.live_mockup`, 17 lần render không trúng cache): p50 2.585 ms, p90 4.704 ms, tối đa 11.847 ms. Cộng debounce 650 ms và mạng, mỗi thay đổi mất khoảng **3,2 giây** (trung vị) mới thấy ảnh mới, có lúc tới 12 giây. Trên máy Mac (harness local, không có mạng) vẫn mất 1,3–1,6 giây mỗi thay đổi.

## 2. Thay đổi kiến trúc

1. **Một mô hình layer chung** (`app/customizer/geometry.ts`): vị trí, cỡ chữ, baseline, căn lề, tâm xoay của text; khung, xoay, crop của ảnh. Cả bộ dựng SVG (preview + file in qua resvg) lẫn bộ vẽ canvas mới (`canvas-render.ts`) đều lấy số từ đây, nên preview và file in khớp tọa độ, tỉ lệ, crop, góc xoay. Font vẫn là cùng các file TTF.
2. **Crop ảnh** (`ImageLayer.crop`, tùy chọn): phân số của ảnh gốc. Design cũ không có trường này và vẫn in ra byte‑y‑hệt như trước (markup SVG giữ nguyên khi không crop). Kiểm tra DPI dùng phần ảnh sau crop. Đây là thay đổi bổ sung, tương thích ngược; metafield không đổi.
3. **"Mockup kit"** (`app/studio/mockup/kit.ts`, `kit.server.ts`): server "nướng" sẵn một lần cho mỗi mặt mug: ảnh nền đã tô màu theo variant, lớp highlight, curve màu, và một **bản đồ từng pixel** cho biết pixel đó lấy màu từ đâu trên vùng in phẳng (đã gộp sẵn phép uốn cong theo thân mug, cửa sổ, fit, mặt soi gương), độ phủ (mask) và shading. Trình duyệt chỉ cần vẽ vùng in phẳng rồi chạy phép ghép, cùng công thức với renderer phía server.
4. **Endpoint**: dùng lại route proxy sẵn có `/mockups` với `kit=1` (manifest JSON) và `part=map|hl|base|art`. Có cache dài hạn theo khóa kit. Đường render server cũ vẫn giữ làm **fallback**.
5. Tách `compositeMockup` ra khỏi `renderMockup` (kết quả không đổi) để test so sánh pixel chính xác.

## 3. Những gì giờ chạy trong trình duyệt

- Vẽ preview mug thực tế mỗi lần gõ, chọn mood, đổi variant: **0 request mỗi phím**, khoảng 12 ms mỗi lần vẽ.
- Đổi màu variant: chỉ tải 1 ảnh nền của variant đó (khoảng 56 KB), có cache.
- Mặt thứ hai của mug chỉ tải khi cần (lazy).
- Ảnh khách chọn: đọc kích thước và hiện ngay bằng object URL. Kéo, đổi cỡ, xoay, zoom/pan để crop đều chạy local, trong giới hạn admin (minDpi, maxLayers, maxFileMb, tối đa 12.000 px/cạnh).
- Kiểm tra trước khi upload: sai định dạng, quá nặng, không đọc được, quá nhiều pixel. Ảnh trùng (theo SHA‑256 nội dung) chỉ upload một lần.
- Code chỉ dành cho Studio (sharp, Prisma, engine mockup) không vào bundle storefront. Bundle tăng từ 45,7 KB lên 58,6 KB (gzip 16,1 → 20,7 KB).

## 4. Những gì vẫn cần Railway

Xác thực app proxy, rate limit, lưu design, nhận và chuẩn hóa ảnh (strip EXIF, kiểm định dạng), lưu file lên R2, kiểm tra lại design khi lưu (`parseDesign`), tạo file in PNG/PDF, snapshot đơn hàng, đọc lại design, tích hợp đơn hàng Shopify. Ngoài ra là dựng mockup kit (một lần cho mỗi sản phẩm/mặt, khoảng 130–250 ms, có cache) và render fallback.

## 5. Luồng upload ảnh và file in

1. Khách chọn ảnh → kiểm tra phía trình duyệt → ảnh hiện ngay (khoảng 12 ms) bằng bản local.
2. Ảnh gốc upload chạy nền lên `/uploads` (giữ nguyên endpoint và giới hạn). Khi xong, layer chuyển sang id của server.
3. Upload lỗi: báo nhẹ, thử lại khi bấm Save; nếu vẫn lỗi thì báo lỗi và không lưu design.
4. Save / Add to cart: chờ upload xong, rồi gửi design (vị trí, cỡ, xoay, crop). Server kiểm tra lại như trước.
5. Khi có đơn: worker dựng file in từ ảnh **gốc** + tham số đã lưu. Crop được áp ở bước dựng SVG/resvg, ảnh gốc không bị sửa (có test render thật qua resvg).

## 6. Số đo trước / sau

| Chỉ số | Trước | Sau |
|---|---|---|
| Request mỗi phím (mug) | 1 request mỗi lần ngừng gõ 650 ms | 0 |
| Từ lúc gõ tới khi thấy preview (mug) | p50 ≈ 3,2 s, p90 ≈ 5,4 s, tối đa ≈ 12,5 s (Railway dev); 1,3–1,6 s local | xử lý input 0,2 ms + vẽ trung vị 12,2 ms (8–24 ms, lần đầu 78 ms) + 1 khung hình |
| Thời gian render preview | 1,4–6,5 s trên Railway | khoảng 12 ms trong trình duyệt |
| Tải ban đầu thêm (mug) | 1 ảnh khoảng 100 KB mỗi lần đổi | khoảng 0,5 MB một lần (manifest 1 KB, art 26 KB, map 377 KB, highlight 32 KB, nền 56 KB); mặt thứ 2 tải khi cần |
| Request khi chỉnh ảnh (kéo/cỡ/xoay/crop) | 0 (vốn đã local) | 0 |
| Ảnh hiện trên stage sau khi chọn | phải chờ upload xong | khoảng 12 ms |
| Lưu design | khoảng 195 ms (log Railway) | không đổi; thêm thời gian chờ upload nếu ảnh chưa lên xong |

Độ khớp với renderer server: trên template mug thật (4 góc chụp × 2 mặt), sai khác trung bình 0,8–1,1/255, p99 ≤ 9/255. So end‑to‑end trong Chromium (chữ do trình duyệt vẽ so với resvg + JPEG server) có trung bình 1,35/255, p99 17/255, khác biệt chỉ ở mép chữ.

Ghi chú: số "sau" đo trên harness local bằng Chromium (máy Mac). Chưa đo được trên Development Store vì bước deploy dev chưa được phép chạy (mục 9).

## 7. Test đã chạy và giới hạn còn lại

Đã chạy: Vitest **309 test pass** (trước đó 292; mới gồm hình học, crop, schema, canvas renderer, kit round‑trip, so khớp pixel với server, endpoint kit, upload chạy nền/thử lại/ảnh trùng/không đọc được/quá lớn, crop UI, file in có crop qua resvg), `tsc` typecheck, ESLint, production build (app + worker + storefront bundle), `prisma validate`, `ds:check`, theme check của extension (0 lỗi). Có kiểm thử thật trong Chromium qua harness: gõ từng ký tự, chọn mood, đổi màu variant, ảnh PNG trong suốt, crop/zoom/xoay/đổi cỡ, lưu.

Chưa chạy `theme:check` cho theme chính vì theme đang có thay đổi chưa commit của luồng khác.

Giới hạn:
- Kit chỉ hỗ trợ view có đúng một bề mặt in (mug hiện tại). View khác tự quay về render server.
- Trình duyệt cũ không có `DecompressionStream`/`createImageBitmap` (ví dụ Safari dưới 16.4) dùng render server như trước.
- Ghép ảnh chạy trên main thread (khoảng 12 ms, nằm trong 1 khung hình), chưa chuyển sang Worker.
- Crop là zoom vuông + kéo ngang/dọc, chưa có khung kéo tự do.
- Nhãn mới (Crop zoom…) đang dùng chữ tiếng Anh mặc định trong code. Mình không sửa file locale vì luồng khác đang có thay đổi chưa commit ở đó.
- Sửa nhỏ: CSS `.tt-actions [hidden]` để nút Preview ẩn đúng như anh đã duyệt. Trước đó nút vẫn hiện do CSS ghi đè thuộc tính `hidden`.
- Bản đồ map khoảng 377 KB/mặt, có thể nén nhỏ hơn sau.

## 8. Development Store đã sẵn sàng cho UAT chưa?

**Đã deploy xong; chỉ còn bước test bằng tay trên store.** (cập nhật 2026-12-17)

- Railway development, service `web-dev`: deployment `6108fe28` thành công (anh cho phép chạy lệnh deploy này). `/healthz` trả 200, worker chạy, không có migration.
- Dev app (client f1531c…): phát hành phiên bản **typetees-customizer-4** theo quyết định của anh trên decision card ("Phát hành dev app"). Theme app extension được deploy từ commit đã có trên nhánh. Hai file locale chưa commit của luồng khác được tách ra trước khi deploy, rồi trả lại nguyên trạng (SHA‑256 khớp với bản trước).
- Production app, production store 5nam01 và DB production không bị đụng tới.

Mình chưa tự chạy được UAT trên Development Store: storefront có mật khẩu, và mình không được tự nhập mật khẩu. Đây là những gì cần thử trên trang Daily Mood Club Mug:
1. Gõ tên từng ký tự và chọn mood: ảnh mug đổi ngay, tab Network không có request `/mockups` mỗi phím (chỉ vài request `kit=1` lúc mở trang).
2. Đổi variant Black/Navy: tay cầm và lòng mug đổi màu (1 request `part=base`).
3. Save, tải lại trang: design được khôi phục. Add to cart: line item có `_design_id`.
4. Sản phẩm bố cục tự do có bật upload (nếu có): chọn ảnh hiện ngay, zoom/kéo crop, xoay, Save.

Anh đã thử UAT trên store ngày 2026-12-17. Log Railway dev lúc đó: dựng kit lần đầu sau deploy 2,56 s (manifest), các phần art/map/hl 28–72 ms, ảnh nền theo màu 322 ms. Từ phản hồi của anh có thêm bản sửa ở mục 10 (bản dev app **typetees-customizer-5**).

## 9. Cần anh cho phép

- ~~Deploy Railway development và phát hành dev app~~: đã xong ngày 2026-12-17 (mục 8).
- Sau UAT: có merge nhánh này vào `main` và đưa lên production hay không. Việc đó cần phê duyệt riêng (deploy prod, release app prod).

Cách chạy lại các phép đo:
```
npm --prefix apps/typetees-customizer run studio:kit-parity -- --templates <template-package> --out <thư mục>
npm --prefix apps/typetees-customizer run studio:preview-harness -- --templates <template-package>
```

## 10. Bản sửa: chớp bản thiết kế flat trước khi hiện mug thật (2026-12-17)

**Anh thấy gì:** mở trang thì vài giây đầu hiện bản thiết kế phẳng (flat wrap), sau đó mới đổi sang mug thật.

**Nguyên nhân (đã kiểm tra trong code và log dev):**
1. Khung preview luôn dựng bản flat ngay khi script chạy. Mug thật chỉ thay vào sau khi tải xong "mockup kit".
2. Kit tải qua 4 lượt request nối đuôi nhau qua app proxy của Shopify: kiểm tra `info=1` → manifest → artwork → map/highlight/ảnh nền. Mỗi lượt đi Shopify → Railway rồi quay lại.
3. Lần đầu có người mở trang sau mỗi lần deploy hoặc restart, server phải dựng kit từ đầu: log ghi 2.562 ms cho riêng manifest. Lần anh thử là lần đầu sau deploy, nên bản flat hiện lâu nhất.

**Đã sửa (commit `f2ffd40`):**
- Trong lúc chờ, khung preview hiện **ảnh sản phẩm của variant** (chính ảnh mockup Studio mà Shopify đang phục vụ), kèm dòng nhỏ "Loading your preview…". Bản flat không còn hiện với sản phẩm mug. Nó chỉ hiện khi sản phẩm không có preview thật, hoặc sau 12 giây vẫn không tải được, để khách luôn có preview.
- Block Liquid preload manifest kit và ảnh sản phẩm ngay khi trang đang tải, trước khi `customizer.js` chạy. Kit và `info=1` chạy song song; artwork tải song song với map/highlight/ảnh nền. Từ 4 lượt nối đuôi còn 2.
- Server dựng sẵn kit (và ảnh nền theo từng màu) ngay khi khởi động, nên khách đầu tiên sau deploy không phải chờ 2,5 s. Có thể tắt bằng `LIVE_KIT_PREWARM=false`.
- Khi ảnh poster và canvas cùng tỉ lệ 1:1, lúc đổi sang mug thật không bị nhảy bố cục.

**Đo trên harness Chromium local (mỗi request proxy cộng 250 ms để giả lập Shopify → Railway, không cache):**

| | Bản v4 (trước sửa) | Bản mới |
|---|---|---|
| Khung preview hiện gì đầu tiên | bản flat | ảnh mug thật của variant |
| Bản flat hiện trong bao lâu | 0,55–1,2 s | không hiện |
| Mug thật (vẽ bởi trình duyệt) xuất hiện | 1,24–1,53 s | 0,66–0,95 s |

Trên store thật, bản cũ còn cộng thêm 2,5 s dựng kit nếu là lần mở đầu sau deploy. Bản mới không còn khoản này vì kit được dựng sẵn.

**Vì sao vẫn cần Studio:** mug thật được dựng từ template mockup (ảnh, bề mặt cong, màu) và artwork mà Studio quản lý, nên Studio vẫn là nguồn dữ liệu. Nhưng storefront không còn nhờ Studio/Railway render ảnh mỗi lần khách gõ: trình duyệt tự vẽ từ kit, Railway chỉ giao kit một lần cho mỗi sản phẩm. Ảnh poster lúc đầu cũng là ảnh sản phẩm có sẵn trên Shopify CDN.

**Kiểm tra:** 312 test pass (thêm test poster/fallback và prewarm), typecheck, lint, build, extension theme check (0 lỗi), ds:check. Đã deploy Railway dev (deployment `b2f65d21`: healthz 200, không migration, log `studio.live_kit_prewarm ready=1 ms=9072`, tức kit mug đã dựng sẵn 11 s sau khi server khởi động) và phát hành dev app **typetees-customizer-5** (chỉ Development Store). Hai file locale của luồng khác được tách ra rồi trả lại nguyên trạng (SHA‑256 khớp).

