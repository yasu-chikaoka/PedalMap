# PedalMap - Cycling Route Generator

![CI](https://github.com/yasu-chikaoka/PedalMap/actions/workflows/ci.yml/badge.svg)
![Security Scan](https://github.com/yasu-chikaoka/PedalMap/actions/workflows/security.yml/badge.svg)

PedalMap は、サイクリスト向けのルート自動生成 Web アプリケーションです。
出発地と目的地（または周回条件）を指定するだけで、バイク種別・道路優先・自転車快適道率・坂道レベル・希望距離・安全性を加味した最適な自転車ルートを瞬時に生成し、国土地理院 5m DEM による高精度な標高プロファイルとルート沿いのおすすめ立ち寄りスポットを提案します。

## 主な特徴

- **サイクルロード優先 & 自転車快適道率の調整**:
  - デフォルトで専用サイクリングロード・自転車レーン・静穏道路を優先（`サイクルロード優先` / `バランス` / `最短・車道優先` の切替に対応）。
  - **希望 自転車快適道率スライダー（0〜100%）** により、快適道重視〜快走ルートまで段階的に調整可能。生成結果には **道路内訳（専用道・レーン / 静穏道 / 幹線道 / 階段警告）** を表示。
- **安全性ドメインポリシー（裏設定で常時最適化）**:
  - 高速度・多車線の自動車道、トンネル、見通しの悪い路地・ブラインドカーブ、階段（担ぎ区間）を `RouteSafetyPolicy` が自動評価し、より安全な迂回候補を優先選出。
- **バイク種別 & 坂道レベル（総獲得標高の排他統合）**:
  - **バイク種別**: ロードバイク / クロス・シティ / グラベル / MTB（未舗装許容度・巡航速度を動的反映）。
  - **坂道レベル**: `平坦重視` / `標準` / `ヒルクライム` / `数値指定（総獲得標高 m）` の 4 モード。360° 全 12 方位の放射探索により、近隣の丘陵・山岳方面へ自動誘導。
- **瞬時レスポンス & ハイブリッド高精度標高**:
  - ルート探索・即時描画は **Valhalla 内蔵標高** で数百ミリ秒以内に完了し、確定ルートのみ **国土地理院 DEM5A/10B**（並列タイル取得＋Redis キャッシュ＋移動平均＆ヒステリシスノイズ除去）で標高プロファイルを精密更新。
- **おすすめ立ち寄りスポット提案（Mock / Google Places API New 切替）**:
  - 逸脱距離・評価・口コミ数・区間分散バランスで休憩スポットを選定し、ワンクリックで経由地追加・自動再検索に対応。
  - デフォルトは **Mock モード（`SPOT_PROVIDER_MODE=mock`・課金ゼロ）** で動作し、本番時は環境変数切替だけで **Google Places API (New)** のルート沿い検索（`searchAlongRouteParameters`）へ透過移行可能。
- **DDD × 疎結合アーキテクチャ**:
  - Routing / Elevation / Spot Discovery の 3 コンテキストを外部依存ゼロの純粋 Domain 層と Port/Adapter で分離し、テスト容易性と拡張性を担保。

## 技術スタック

| Category | Technology |
| :--- | :--- |
| **Monorepo** | TypeScript, npm workspaces (`packages/shared`, `apps/api`, `apps/web`), Zod |
| **Frontend (`apps/web`)** | Next.js 16 (React 19), Tailwind CSS v4, `@vis.gl/react-google-maps` |
| **Backend (`apps/api`)** | Node.js 20, TypeScript, Hono, DDD / Ports & Adapters |
| **Routing Engine** | Valhalla (`ghcr.io/gis-ops/docker-valhalla/valhalla`) + OSM + Skadi 標高 |
| **Elevation / Spots** | 国土地理院 標高タイル (DEM5A/10B), Mock Adapter / Google Places API (New) |
| **Cache / Infra** | Redis 7, Docker, Docker Compose |
| **Testing / CI** | Vitest, Jest, Testing Library, GitHub Actions (CI / CodeQL / Trivy) |

## アーキテクチャ概要

```mermaid
flowchart LR
    User[ユーザー] --> Web[apps/web\nNext.js / TypeScript]

    Web -->|1. POST /api/v1/routes 即時描画| API[apps/api\nHono / DDD]
    Web -->|2. POST /api/v1/elevation/profile 非同期精密化| API
    Web -->|3. POST /api/v1/spots/along-route 非同期取得| API

    API -->|自転車探索 + /height + /trace_attributes| Valhalla[Valhalla Container]
    API -->|確定ルート標高タイル並列取得| GSI[国土地理院 DEM5A/10B]
    API -->|開発時 Mock / 本番 Places New| Spots[Spot Provider Port]
    API -->|標高タイル & スポットキャッシュ| Redis[(Redis 7)]
```

## API エンドポイント

| Method & Path | 役割 |
| :--- | :--- |
| `POST /api/v1/routes` | 自転車最適化ルート＋概算標高プロファイル＋道路内訳・安全性スコア (`safety_score`)＋代替ルートを即時返却 |
| `POST /api/v1/elevation/profile` | 確定ポリラインに対し国土地理院 DEM5A/10B（バイナリ圧縮 Redis キャッシュ `v3`＋Singleflight＋線形補間＋ノイズ除去）で精密標高プロファイルを返却 |
| `POST /api/v1/spots/along-route` | ルート沿いのおすすめ立ち寄りスポットを線分投影・スコアリング・区間分散して返却（失敗時は `502`） |
| `GET /api/v1/health` | Valhalla・Redis・現在の Spot Provider モードのヘルスチェック（正常 `200` / Valhalla 不通時は `503 degraded`） |

> **リクエスト制限 & トレーシング**: 全 `/api/*` エンドポイントはボディ上限 1 MB（超過時 `413 PAYLOAD_TOO_LARGE`）、ポリライン上限 400,000 文字を適用し、レスポンスへ `X-Request-Id` ヘッダを付与します。

## 始め方 (Getting Started)

### 前提条件

- Docker & Docker Compose
- （ローカル直接実行する場合）Node.js 20 以上

### 1. 環境変数の設定

```bash
cp .env.example .env
```

主な環境変数：

| 変数名 | デフォルト値 | 説明 |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | *(空)* | Google Maps JavaScript API キー（設定すると地図・地名補完が有効化） |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8080` | フロントエンドから参照する API ベース URL |
| `SPOT_PROVIDER_MODE` | `mock` | `mock`（開発用・課金ゼロ）または `google`（本番用 Places API New） |
| `GOOGLE_PLACES_API_KEY` | *(空)* | `SPOT_PROVIDER_MODE=google` 時に使用する Places API (New) キー |
| `VALHALLA_TILE_URL` | 中部地方 OSM PBF | 対象地図 PBF の URL（全国にする場合は `japan-latest.osm.pbf` へ変更） |
| `REDIS_URL` | `redis://redis:6379` | キャッシュ用 Redis 接続 URL（未設定時はインメモリへフォールバック） |

### 2. 起動（Docker Compose）

```bash
docker compose up -d
```

- 初回起動時、`valhalla` コンテナが中部地方 OSM（`chubu-latest.osm.pbf`）と標高タイルを `valhalla-data/` へ自動ビルドします（初回のみ十数分程度。ビルド済みタイルは永続化されるため 2 回目以降は数秒で起動します）。
- 停止する場合：`docker compose down`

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
│       ├── components/         # ControlPanel, ElevationChart, MapContainer, RouteStats 等
│       └── app/                # App Router
├── plans/                      # 設計書・計画ドキュメント
├── valhalla-data/              # Valhalla 地図・標高タイル (Git 除外)
└── docker-compose.yml
```

## テスト・静的解析・CI

### ローカルでの一括検証

```bash
# Node.js 20 ローカル環境
npm ci
npm run build --workspace=@pedalmap/shared
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build

# Docker (node:20-alpine) 経由で実行する場合
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$(pwd):/workspace" -w /workspace node:20-alpine sh -c "
  npm install &&
  npm run build --workspace=@pedalmap/shared &&
  npm run format:check &&
  npm run typecheck &&
  npm run lint &&
  npm test &&
  npm run build
"
```

### GitHub Actions

- **CI (`.github/workflows/ci.yml`)**: Prettier / TypeScript 型チェック / ESLint / Vitest & Jest（Redis サービス付き）/ 全ワークスペースビルドを自動実行。
- **Security (`.github/workflows/security.yml`)**: CodeQL（TypeScript）および Trivy（ファイルシステム & API/Web コンテナイメージ）の脆弱性スキャンを実行。

## ライセンス (License)

### 本アプリケーション
MIT License

### 使用している主な OSS・外部データ
- **OpenStreetMap Data**: © OpenStreetMap contributors (ODbL License)
- **Valhalla**: MIT License
- **国土地理院 標高タイル**: 国土地理院の利用規約に従って使用
- **Next.js / React / Hono / Zod / ioredis / Lucide React**: MIT / ISC License
- **Google Maps Platform**: Google Maps Platform 利用規約に従って使用
