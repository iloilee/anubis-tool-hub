-- ANUBIS Quick Tool Hub (tool.anubis.id.vn) - Initial Schema & Seed

CREATE TABLE IF NOT EXISTS tools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'network',
  source_type TEXT NOT NULL CHECK (source_type IN ('github_release', 'r2', 'external')),
  github_repo TEXT,
  github_asset_pattern TEXT,
  r2_key TEXT,
  external_url TEXT,
  cached_download_url TEXT,
  release_page_url TEXT,
  version TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  file_size INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  downloads INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tools_active_sort ON tools (is_active, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_tools_slug ON tools (slug);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts (ip, attempted_at);

-- Seed: Only BatchIPServer (auto-synced from GitHub Releases)
INSERT OR IGNORE INTO tools (
  slug,
  name,
  description,
  category,
  source_type,
  github_repo,
  github_asset_pattern,
  cached_download_url,
  release_page_url,
  version,
  filename,
  file_size,
  is_active,
  sort_order,
  synced_at
) VALUES (
  'batchip',
  'BatchIPServer',
  'Tool cấu hình IP card mạng hàng loạt cho Server Phòng Net (Windows 10/11 & Windows Server, .NET 4.8). Tự động đồng bộ bản mới nhất từ GitHub Releases.',
  'network',
  'github_release',
  'iloilee/BatchIPServer_CS',
  '.exe',
  'https://github.com/iloilee/BatchIPServer_CS/releases/download/v1.1.0/BatchIPServer.exe',
  'https://github.com/iloilee/BatchIPServer_CS/releases/tag/v1.1.0',
  'v1.1.0',
  'BatchIPServer.exe',
  132096,
  1,
  10,
  NULL
);
