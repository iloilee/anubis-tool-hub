# Tool Hub (`tool.anubis.id.vn`)

Kho tải nhanh công cụ kỹ thuật, tiện ích Windows, trình duyệt và bộ cài phòng net chạy trên **Cloudflare Workers + Static Assets + Hono + D1 + R2 + React 19 + Tailwind CSS v4**.

🌐 **Trang web**: https://tool.anubis.id.vn

---

## Tính năng chính

- **Short-link tải thẳng**: `https://tool.anubis.id.vn/<slug>` (hoặc `/d/<slug>`).
- **Lệnh Terminal 1 dòng**: hỗ trợ cả `curl.exe` và PowerShell `irm "https://tool.anubis.id.vn/ps/<slug>" | iex` (tự kiểm tra SHA-256 khi có).
- **Auto-Sync đa nguồn (chu kỳ 15 phút)**:
  - **GitHub Releases**: tự đồng bộ bản mới nhất từ repo GitHub (`BatchIPServer`, `Brave`, `7-Zip`, `ShareX`, `RustDesk`, `NGC`, các script `.bat`...).
  - **Vendor Auto-Sync** (`worker/lib/vendorSync.ts` & `worker/lib/mikrotik.ts`): tự đồng bộ bản mới nhất + dung lượng/SHA-256 từ trang chủ **MikroTik WinBox (4 & 3)**, **AnyDesk**, **UltraViewer**, **Google Chrome**, **Cốc Cốc**, **WinRAR**, **Bitwarden**, **Zalo PC**.
- **R2 CDN & Multipart Upload**: upload trực tiếp file lớn (tối đa 2 GB) trong `/admin` với thanh tiến độ `%` và tự tính SHA-256 trên trình duyệt.
- **Bảo vệ Tool nội bộ bằng mã PIN 6 số tổng (`INTERNAL_PIN`)**:
  - Cờ `is_internal` quản lý trực tiếp trong `/admin`.
  - Xác thực constant-time + khóa lũy tiến theo IP/IPv6 `/64` (sai 5 lần → khóa 15p → 2h → 24h) + token tải xuống ký HMAC có hạn 120 giây.
  - Hỗ trợ stream bộ cài **RustDesk Self-Host** chính chủ tự gắn cấu hình `host + key` từ Worker Secrets và cài đặt im lặng qua PowerShell (`--silent-install`).
- **Giao diện Cobalt Ops (Sáng / Tối)**: lọc nhanh theo danh mục (`Network`, `Remote`, `Cyber Cafe`, `Hardware & Test`, `Windows`, `Browsers`, `Scripts & Dev`), tìm kiếm tức thì (`/`) và gộp thẻ chuyển tab gọn nhẹ.

---

## Cấu trúc thư mục

```text
├── migrations/          # Schema & migrations cho Cloudflare D1
├── public/              # Tài nguyên tĩnh (favicon)
├── src/
│   ├── components/      # ToolCard, AdminModal, ThemeControls
│   ├── lib/             # themes, sha256, upload (R2 multipart), toolGroups
│   └── pages/           # HomePage, AdminPage
├── tests/               # Unit tests (Vitest)
└── worker/
    ├── index.ts         # Hono API, short-link, /ps/:slug & download router
    └── lib/             # auth, github, mikrotik, vendorSync, rustdesk, validation
```

---

## Phát triển & Triển khai

### 1. Cài đặt dependencies
```bash
npm install
```

### 2. Cấu hình biến môi trường local
Tạo file `.dev.vars` từ `.dev.vars.example`:
```env
ADMIN_PASSWORD=your-admin-password
SESSION_SECRET=your-64-char-random-hex-secret
```

### 3. Chạy kiểm tra & build
```bash
npm run typecheck
npm test
npm run build
```

### 4. Cấu hình Secrets & Deploy lên Cloudflare
```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put INTERNAL_PIN
npx wrangler secret put RUSTDESK_HOST
npx wrangler secret put RUSTDESK_KEY

npx wrangler d1 migrations apply anubis-tool-hub-db --remote
npx wrangler deploy
```

---

© 2026 **tool.anubis.id.vn** - Developed by **iloilee**
