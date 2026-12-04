# PedalMap - Cycling Route Generator

![CI](https://github.com/yasu-chikaoka/PedalMap/actions/workflows/ci.yml/badge.svg)
![Security Scan](https://github.com/yasu-chikaoka/PedalMap/actions/workflows/security.yml/badge.svg)

PedalMap は、サイクリスト向けのルート自動生成 Web アプリケーションです。
出発地と目的地（または周回条件）を指定するだけで、バイク種別・坂道選好・目標距離・獲得標高に合わせて最適化された自転車ルートを瞬時に計算し、高精度な標高プロファイルとルート沿いのおすすめ立ち寄りスポットを提案します。

## 特徴

- **自転車特化ルーティング（Valhalla）**: バイク種別（ロード / クロス / グラベル / MTB）・坂道レベル（平坦 / 標準 / ヒルクライム）・周回ルートを動的コスト計算で最適化。
- **瞬時レスポンス & 段階描画**: Valhalla `/height` バッチ選別＋並列候補評価によりルートを即座に表示し、確定ルートのみ国土地理院標高・周辺スポットを非同期取得。
- **ハイブリッド高精度標高**: 探索時は Valhalla 内蔵標高（ローカル数ms）を使用し、最終確定ルートは国土地理院 DEM5A/10B（並列取得＋Redis キャッシュ＋移動平均＆ヒステリシスノイズ除去）で精密補正。
- **DDD × 疎結合アーキテクチャ**: Routing / Elevation / Spot Discovery の 3 コンテキストを純粋な Domain 層と Port/Adapter で分離。スポット検索はデフォルト **Mock モード**（無課金）で動作し、本番時は環境変数切替だけで **Google Places API (New)** に透過移行可能。

## 技術スタック

| Category | Technology |
| :--- | :--- |
| **Monorepo** | TypeScript, npm workspaces (`packages/shared`, `apps/api`, `apps/web`), Zod |
| **Frontend (`apps/web`)** | Next.js 16 (React 19), Tailwind CSS v4, Google Maps API |
| **Backend (`apps/api`)** | Node.js 20, TypeScript, Hono, DDD / Hexagonal Architecture |
| **Routing Engine** | Valhalla (`ghcr.io/gis-ops/docker-valhalla/valhalla`) + OSM + Skadi 標高 |
| **Elevation / Spots** | 国土地理院 標高タイル (DEM5A/10B), Mock Adapter / Google Places API (New) |
| **Cache / Infra** | Redis 7, Docker, Docker Compose |

## 始め方 (Getting Started)

### 前提条件

- Docker & Docker Compose
- （ローカル直接実行する場合）Node.js 20 以上

### 1. 環境変数の設定

```bash
cp .env.example .env
```

- 初期状態では `SPOT_PROVIDER_MODE=mock`（Google Places API 課金ゼロ）になっています。
- 地図描画・地名補完を有効にする場合は `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` を設定してください。
- 本番環境で実スポット検索を有効化する場合は `SPOT_PROVIDER_MODE=google` と `GOOGLE_PLACES_API_KEY`（Places API New 有効化済み）を設定してください。

### 2. 起動（Docker Compose）

```bash
docker compose up -d
```

- 初回起動時、`valhalla` コンテナがデフォルトで中部地方 OSM（`chubu-latest.osm.pbf`）と標高タイルを `valhalla-data/` へ自動ビルドします（数分〜10分程度。2 回目以降は永続化タイルから即起動）。
- 日本全国を対象にする場合は `.env` の `VALHALLA_TILE_URL` を `https://download.geofabrik.de/asia/japan-latest.osm.pbf` に変更して再ビルドしてください。

### 3. アクセス

- **Web UI**: [http://localhost:3000](http://localhost:3000)
- **API Health**: [http://localhost:8080/api/v1/health](http://localhost:8080/api/v1/health)

## ディレクトリ構成

```text
.
├── packages/
│   └── shared/                 # 共有 Zod スキーマ & API DTO 型定義
├── apps/
│   ├── api/                    # TypeScript + Hono バックエンド (DDD / Ports & Adapters)
│   │   ├── src/
│   │   │   ├── domain/         # 純粋 TypeScript (Routing / Elevation / Spot コンテキスト)
│   │   │   ├── application/    # Use Cases
│   │   │   ├── infrastructure/ # Valhalla / 国土地理院 / Mock & Google Places New / Redis
│   │   │   ├── presentation/   # Hono HTTP ルータ & DTO マッパー
│   │   │   └── composition/    # Composition Root (DI)
│   │   └── tests/              # Vitest 単体・統合テスト
│   └── web/                    # Next.js フロントエンド
│       ├── lib/api/            # API クライアント抽象 (IRouteApiClient)
│       ├── hooks/              # 段階描画 & AbortController 管理フック
│       ├── components/         # ControlPanel, ElevationChart, MapContainer 等
│       └── app/                # App Router
├── valhalla-data/              # Valhalla 地図・標高タイル (Git 除外)
└── docker-compose.yml
```

## テスト・静的解析の実行

Node.js 20 環境または Docker コンテナから実行できます。

```bash
# Node.js 20 ローカル環境
npm ci
npm run build --workspace=@pedalmap/shared
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build

# Docker 経由で一括実行する場合
docker run --rm -v "$(pwd):/workspace" -w /workspace node:20-alpine sh -c "
  npm install &&
  npm run build --workspace=@pedalmap/shared &&
  npm run typecheck &&
  npm run lint &&
  npm run format:check &&
  npm test &&
  npm run build
"
```

## ライセンス (License)

MIT License（使用 OSS / データ: OpenStreetMap ODbL、Valhalla MIT、国土地理院 標高タイル、Next.js / React / Hono / Zod MIT）
