# PedalMap フルリプレイス設計書（TypeScript モノレポ × Valhalla × 国土地理院ハイブリッド）

- **作成日**: 2026-12-04
- **最終更新**: 2027-01-01（DDD 4層構成・安全性スコア・バイナリ標高キャッシュ v3・503/413 契約を反映）
- **対象**: PedalMap バックエンド全面刷新・ルーティング基盤刷新・フロントエンド連携強化
- **目的**: コンセプトである **「出発地と目的地を指定するだけで、自転車に最適化されたルートを瞬時に計算し、周辺のおすすめスポットと共に提案」** を実用レベルで実現しつつ、処理効率・開発速度・拡張性を抜本的に向上させる。

---

## 1. 背景と現行アーキテクチャの課題

現行構成（C++20 / Drogon / `libosrm` 組み込み / Next.js）の検証結果から、コンセプト実現を阻害している根本課題は以下の 4 点に集約される。

| 領域 | 現行の課題 | リプレイスでの解決策 |
| :--- | :--- | :--- |
| **ルーティング品質** | OSRM (CH) は事前計算型のため、リクエストごとの坂道選好・バイク種別（Road / Gravel 等）の動的最適化ができない。外から数十点の経由地を撒く力技探索に依存している。 | **Valhalla** へ移行。`bicycle_type`・`use_hills`・`use_roads`・`avoid_bad_surfaces` による動的自転車最適化をネイティブ利用。 |
| **計算速度（瞬時性）** | 候補評価（最大数十パターン）・国土地理院タイル取得・Google Places 5地点検索がすべて直列かつイベントループ上で同期ブロック待ちしている。 | Valhalla `/height` バッチ事前選別 + `Promise.all` 並列探索 + **API 責務分離**（ルート即時返却 → 標高精密化・スポット非同期取得）。 |
| **標高精度と負荷** | 候補全ルートに国土地理院 API を叩くため遅く、生データ差分のノイズ（橋・崖沿い）で獲得標高が過大評価されやすい。キャッシュ層（約800行）も過度に複雑化。 | **ハイブリッド方式**：探索は Valhalla 内蔵標高（数ms）で完結させ、最終確定 1 ルートのみ国土地理院 DEM5A/10B で並列取得＋平滑化/ヒステリシス補正。 |
| **スポット提案の質** | 旧 Places API の非推奨パイプ区切り検索を最大 5 回直列呼び出し。評価・逸脱距離・距離間隔の考慮やキャッシュがなく課金も膨らみやすい。 | **Google Places API (New)** の `searchAlongRouteParameters` で 1 リクエスト化＋サイクリスト向けスコアリング＋Redis キャッシュ。 |
| **開発速度・保守性** | OSRM/Drogon のソースビルド・ネイティブ依存・SegFault 修正に時間が奪われ、CI（CodeQL 含む）も極めて重い。 | **TypeScript モノレポ（Hono + Next.js）** へ統一し、型・Zod スキーマを共有。C++ 依存を撤廃して CI を数十秒規模へ短縮。 |

---

## 2. 新システムアーキテクチャ

### 2.1 システム構成図

```mermaid
flowchart TB
    User[ユーザー / ブラウザ] --> Web[apps/web\nNext.js 16 + React 19 + Tailwind]

    subgraph "Application Layer (TypeScript Monorepo)"
        Web -->|1. POST /api/v1/routes 即時描画| API[apps/api\nTypeScript + Hono + Node.js 20]
        Web -->|2. POST /api/v1/elevation/profile 非同期精密化| API
        Web -->|3. POST /api/v1/spots/along-route 非同期取得| API
        Shared[packages/shared\nZod Schemas / Types / Geo Utils] -.-> Web
        Shared -.-> API
    end

    subgraph "Infrastructure & External Services"
        API -->|自転車ルート探索 /height /route 並列| Valhalla[Valhalla Container\nOSM + Skadi 標高タイル内蔵]
        API -->|確定ルートの精密標高タイル並列取得| GSI[国土地理院 標高タイル API\nDEM5A / DEM10B]
        API -->|ルート沿い検索 1リクエスト| Places[Google Places API New\nplaces:searchText]
        API -->|ルート/標高タイル/スポットキャッシュ| Redis[(Redis 7)]
    end
```

### 2.2 技術スタック選定

| レイヤー | 技術 | 選定理由 |
| :--- | :--- | :--- |
| **モノレポ管理** | **npm workspaces**（または pnpm） | Node.js 標準環境で導入コスト最小、Docker ビルドもシンプル |
| **共有パッケージ** | **TypeScript + Zod** (`packages/shared`) | Frontend/Backend 間の API 型定義・バリデーション・ポリライン処理を単一ソース化 |
| **API サーバー** | **Hono** (`@hono/node-server`) | 軽量・高速・標準 Web API 準拠・Zod バリデータ連携・Vitest で高速テスト可能 |
| **フロントエンド** | **Next.js 16 / React 19 / Tailwind CSS v4** | 現行実装資産をそのまま継承・改善 |
| **ルーティング基盤** | **Valhalla** (`ghcr.io/gis-ops/docker-valhalla/valhalla`) | 自転車動的コスト計算＋標高内蔵＋代替ルート＋`/height` バッチ API |
| **キャッシュ** | **Redis 7** (`ioredis`) | 標高タイル・スポット検索・ルート結果のシンプルかつ高速なキャッシュ |
| **テスト** | **Vitest**（API / shared）+ **Jest / Testing Library**（Web、将来 Vitest 統一可） | モック・非同期テスト・カバレッジ計測が高速 |
| **Lint / Format** | **ESLint + Prettier + TypeScript `tsc --noEmit`** | モノレポ全体で単一ツールチェーンに統一 |

### 2.3 ディレクトリ構成

```text
PedalMap/
├── package.json                 # Workspaces ルート定義・横断スクリプト
├── tsconfig.base.json           # 共通 TypeScript 設定
├── docker-compose.yml           # web / api / valhalla / redis
├── packages/
│   └── shared/                  # 共有型・スキーマ・幾何/標高ユーティリティ
│       ├── src/
│       │   ├── schemas/         # route.ts, elevation.ts, spot.ts (Zod)
│       │   ├── geo/             # polyline.ts (precision 5/6変換), distance.ts, elevation.ts
│       │   └── index.ts
│       └── tests/
├── apps/
│   ├── api/                     # 新バックエンド (Hono)
│   │   ├── Dockerfile
│   │   ├── src/
│   │   │   ├── index.ts         # エントリポイント
│   │   │   ├── app.ts           # Hono アプリ構築（DI 対応）
│   │   │   ├── config/          # 環境変数バリデーション (Zod)
│   │   │   ├── routes/          # routes.ts, elevation.ts, spots.ts, health.ts
│   │   │   ├── services/
│   │   │   │   ├── routing/     # ValhallaClient, RouteOptimizer, ProbeGenerator
│   │   │   │   ├── elevation/   # ElevationProvider, ValhallaElevation, GsiElevation, Smoother
│   │   │   │   └── spots/       # PlacesClient, SpotScorer, SpotService
│   │   │   └── cache/           # CacheRepository (Redis + Memory fallback)
│   │   └── tests/
│   └── web/                     # 現行 frontend/ を移行・改善
│       ├── Dockerfile
│       └── ...
├── valhalla-data/               # OSM PBF + Valhalla タイル + 標高タイル（Git 除外）
├── plans/
│   └── replacement_design.md    # 本設計書
└── .github/workflows/           # ci.yml, security.yml（TypeScript 専用へ刷新）
```

---

## 3. コア機能の詳細設計

### 3.1 ルーティングエンジン（Valhalla）

#### コンテナ運用とデータ構築
- イメージ: `ghcr.io/gis-ops/docker-valhalla/valhalla:latest`
- 初期対象エリア: 現行同様に日本・中部地方（`chubu-latest.osm.pbf`）から開始し、環境変数差し替えで日本全国（`japan-latest.osm.pbf`）へ拡張可能。
- 標高データ組み込み: コンテナ設定 `build_elevation: "True"` により Skadi 標高タイルを自動取得・グラフエッジへ勾配情報を焼き込む。

#### 自転車コストパラメータのマッピング
Valhalla の `costing: "bicycle"` に対し、ユーザー入力を以下のように変換する。

| ユーザー条件 | Valhalla パラメータ (`costing_options.bicycle`) |
| :--- | :--- |
| バイク種別: ロード | `bicycle_type: "Road"`, `avoid_bad_surfaces: 0.85`, `cycling_speed: 25` |
| バイク種別: クロス / シティ | `bicycle_type: "Hybrid"`, `avoid_bad_surfaces: 0.6`, `cycling_speed: 20` |
| バイク種別: グラベル | `bicycle_type: "Cross"`, `avoid_bad_surfaces: 0.2`, `cycling_speed: 22` |
| バイク種別: MTB | `bicycle_type: "Mountain"`, `avoid_bad_surfaces: 0.0`, `cycling_speed: 18` |
| 坂道選好: 平坦重視 | `use_hills: 0.05` |
| 坂道選好: 標準 | `use_hills: 0.35` |
| 坂道選好: ヒルクライム歓迎 | `use_hills: 1.0` |
| 車道/サイクリングロード優先度 | `use_roads: 0.3`（交通量の少ない道・自転車道を優先、設定で調整可） |

> **重要注意点（Polyline 精度の統一）**
> Valhalla の標準レスポンスは **`polyline6`（精度 1e6）**、Google Maps / Google Places API (New) は **`polyline5`（精度 1e5）** を使用する。
> `packages/shared/src/geo/polyline.ts` に明確な `decodePolyline6` / `encodePolyline5` を実装し、**外部 API レスポンスは一貫して `polyline5` に統一**することで、フロントエンドおよび Places API 連携時の座標ズレを構造的に防ぐ。

---

### 3.2 高速ルート最適化アルゴリズム（Elevation-Guided Parallel MCSS）

Valhalla の `use_hills: 1.0` は「坂道ペナルティを無くす」パラメータであり、「積極的に山へ迂回する」ものではない。目標距離・目標獲得標高を満たすため、**2 段階の高速並列探索**を採用する。

#### 処理フロー（目標合計処理時間: **150〜400ms**）

1. **Step 1: ベースライン計算（~30ms）**
   - `start → (固定経由地) → end` を Valhalla `/route`（`alternates: 2` 指定）で実行し、最大 3 本の基準ルートと概算標高（`/height` 併用）を取得。
   - **ショートサーキット判定**: 距離指定なし、またはベースラインが目標距離（±10%）かつ目標獲得標高（±15% または ±50m）を満たす場合は**即返却**。
2. **Step 2: 標高ガイド付き候補点プレスクリーニング（~10ms）**
   - 目標距離と現在距離の差分から、幾何学的オフセット半径を算出（周回ルート `start ≈ end` の場合は多角形/ループ候補、片道の場合は中点〜1/3・2/3 地点の放射状候補を 16〜24 点生成）。
   - 全 16〜24 点の座標を **Valhalla `/height` へ 1 回のバッチリクエスト**で問い合わせ、各地点の標高を一括取得。
   - 目標獲得標高がベースラインより高い場合は**標高が高い方向の点**、低い場合は**平坦方向の点**を優先し、上位 **4〜6 パターン**のみに絞り込む（水域・標高欠損点は除外）。
3. **Step 3: 並列ルート評価 & 最適解選択（~100〜250ms）**
   - 絞り込んだ 4〜6 パターンに対し、Valhalla `/route`（および必要に応じて `/height`）を **`Promise.allSettled` で完全並列実行**（個別タイムアウト制御あり）。
   - コスト関数で最適ルートを選出：
     $$\text{Cost} = W_d \cdot \frac{|D_{\text{actual}} - D_{\text{target}}|}{\max(D_{\text{target}}, 1)} + W_e \cdot \frac{|E_{\text{actual}} - E_{\text{target}}|}{\max(E_{\text{target}}, 100)} + W_{\text{dup}} \cdot P_{\text{backtrack}}$$
     - $P_{\text{backtrack}}$: 同一道路の過度な往復（ピストン）に対するペナルティ。
   - 最良ルート（および副産物として上位 2〜3 件の代替候補）を返却。

---

### 3.3 ハイブリッド標高算出設計（Valhalla × 国土地理院）

「瞬時の表示」と「日本国内の厳密な標高精度」を両立するため、`ElevationProvider` インターフェースによる 2 段階設計とする。

#### 標高ソースの使い分け
| 用途 | 使用ソース | 応答時間 | 特徴 |
| :--- | :--- | :--- | :--- |
| **1. ルート探索・即時表示** | **Valhalla `/height`**（Skadi 30m） | 5〜20ms | 外部通信ゼロ。まず即座にルートと概算標高を画面表示 |
| **2. 確定ルートの精密標高・グラフ** | **国土地理院 DEM5A / DEM10B**（5m / 10m） | 100〜500ms（キャッシュ時 < 30ms） | 最終確定した 1 ルートのみ対象。高精度プロファイルで画面を更新 |

#### 国土地理院プロバイダの高速化・簡素化設計
旧 C++ 実装の複雑な `SmartRefreshService`（バックグラウンドスレッド・Lua 減衰スクリプト）を廃止し、シンプルかつ高速な設計へ刷新する。

1. **サンプリング間引き**: ポリラインを距離ベースで等間隔サンプリング（例: 20〜50m 間隔、最大 500 点程度）に正規化。
2. **タイル重複排除 & 並列取得**: 全サンプル点が属するズームレベル 15 タイル `(z=15, x, y)` を `Set` で重複排除（通常 30km ルートで 5〜15 タイル程度）。
3. **Redis バルク取得 (`MGET`)**: 必要タイルを一括取得。キャッシュミスしたタイルのみ国土地理院 API（`dem5a` → 404 時 `dem10b` へフォールバック）を**同時接続数制限付き（例: 並列 4〜6）で並列フェッチ**し、Redis に TTL 180日（`allkeys-lru` 管理）で保存。
4. **標高ノイズ除去（獲得標高の精度向上）**:
   - 橋・トンネル・崖際での DEM スパイクを抑えるため、**移動平均フィルタ（窓幅 3〜5 点）**を適用。
   - **ヒステリシス積算（閾値 2.0〜3.0m）**: 閾値以上の累積上昇が確定したときのみ獲得標高へ加算（Strava / Garmin 等の実測値に近づける）。
   - **フォールバック**: 国土地理院 API 障害・タイムアウト時は自動的に Valhalla 標高値をそのまま返す（UX を止めない）。

---

### 3.4 おすすめスポット提案設計（Google Places API New）

#### 1リクエスト化による高速化・コスト削減
- **エンドポイント**: `POST https://places.googleapis.com/v1/places:searchText`
- **リクエストパラメータ**:
  - `searchAlongRouteParameters.polyline.encodedPolyline`: 確定ルートを簡略化（Douglas-Peucker 等で文字数制限内に圧縮）した `polyline5`
  - `textQuery`: ユーザー選択カテゴリ（例: `"カフェ 休憩"`, `"レストラン ランチ"`, `"コンビニ"`, `"道の駅 展望台"`）
  - `languageCode`: `"ja"`
  - `X-Goog-FieldMask`: 必要最小限フィールドのみ指定して課金 SKU を抑える（`places.id,places.displayName,places.location,places.primaryType,places.rating,places.userRatingCount,places.googleMapsUri,places.currentOpeningHours.openNow,routingSummaries`）
- **API 呼び出し回数の削減**: 現行の「最大 5 地点直列呼び出し」→ **カテゴリあたり 1 リクエスト**（複数カテゴリ時は並列最大 2〜3 リクエスト）へ削減。

#### サイクリスト向けスコアリング & 配置最適化
1. **距離配置バランス**: ルート全体（特に 30%〜75% の中盤休憩ゾーン）にバランスよく分散するよう選定（スタート直後に集中させない）。
2. **総合スコア算出**:
   - ルートからの逸脱距離（小さいほど高評価、上限 1.5km で足切り）
   - 評価点 × 口コミ数重み（例: `rating * log10(userRatingCount + 1)`）
   - 営業中ボーナス（`openNow === true`）
3. **キャッシュ**: 簡略化ルートハッシュ + カテゴリをキーに Redis へ TTL 24時間でキャッシュ（同一ルート再検索時の課金ゼロ化）。

---

### 3.5 API 仕様（責務分離設計）

全エンドポイントは `packages/shared` の Zod スキーマで入出力を厳密検証する。エラーレスポンスは共通形式 `{ error: { code, message, details? } }` とする。

#### 1. `POST /api/v1/routes`（ルート生成・即時返却）
**Request**:
```json
{
  "start": { "lat": 35.170915, "lon": 136.881537 },
  "end": { "lat": 35.181446, "lon": 136.906398 },
  "waypoints": [
    { "lat": 35.175, "lon": 136.895 }
  ],
  "preferences": {
    "target_distance_km": 40,
    "target_elevation_gain_m": 400,
    "bike_type": "road",
    "hill_preference": "balanced",
    "loop": false
  }
}
```

**Response (`200 OK`)**:
```json
{
  "route_id": "rt_01J...",
  "summary": {
    "total_distance_m": 41250,
    "estimated_moving_time_s": 5940,
    "total_elevation_gain_m": 385,
    "total_elevation_loss_m": 380,
    "max_elevation_m": 245,
    "min_elevation_m": 12,
    "elevation_source": "valhalla"
  },
  "geometry": "encoded_polyline5...",
  "elevation_profile": [
    { "distance_m": 0, "elevation_m": 14.2, "grade_pct": 0.0 }
  ],
  "alternatives": []
}
```

#### 2. `POST /api/v1/elevation/profile`（国土地理院精密標高プロファイル取得）
**Request**:
```json
{
  "geometry": "encoded_polyline5...",
  "sample_interval_m": 50
}
```

**Response (`200 OK`)**:
```json
{
  "source": "gsi_dem5a",
  "summary": {
    "total_elevation_gain_m": 412,
    "total_elevation_loss_m": 407,
    "max_elevation_m": 251.4,
    "min_elevation_m": 11.8
  },
  "profile": [
    { "distance_m": 0, "elevation_m": 12.1, "grade_pct": 0.5 }
  ]
}
```

#### 3. `POST /api/v1/spots/along-route`（ルート沿いおすすめスポット取得）
**Request**:
```json
{
  "geometry": "encoded_polyline5...",
  "categories": ["cafe", "restaurant", "convenience_store"],
  "max_results": 10,
  "max_detour_m": 1000
}
```

**Response (`200 OK`)**:
```json
{
  "stops": [
    {
      "id": "ChIJ...",
      "name": "サンプルカフェ",
      "category": "cafe",
      "rating": 4.5,
      "user_rating_count": 128,
      "location": { "lat": 35.192, "lon": 136.931 },
      "distance_from_start_m": 18500,
      "detour_distance_m": 120,
      "open_now": true,
      "google_maps_uri": "https://maps.google.com/?cid=..."
    }
  ]
}
```

#### 4. `GET /api/v1/health`
Valhalla・Redis の疎通状態を含むヘルスチェックを返却（コンテナ起動監視・CI 検証用）。正常時は `200 OK`、Valhalla 不通（`degraded`）時は `503 Service Unavailable` を返す。

> **実装追記（2027-01-01）**:
> - `apps/api` は `domain/`・`application/`・`infrastructure/`・`presentation/`・`composition/` の DDD 4 層構成を採用。
> - `POST /api/v1/routes` の `summary` には道路品質に基づく `safety_score`（0〜100）・`cycleway_ratio_pct`・`road_breakdown` を含む。
> - 標高タイルキャッシュは Redis キー `pedalmap:elev:v3:*` で `Float32Array` + `deflateRaw` バイナリ格納し、Singleflight・404 ネガティブキャッシュ（最大 1h）・DEM5A 一時障害フォールバック短期 TTL（5m）を適用。
> - 全 `/api/*` にボディサイズ上限（1 MB、`413 PAYLOAD_TOO_LARGE`）、ポリライン長上限（400,000 文字）、`X-Request-Id` を適用。

---

### 3.6 Frontend（`apps/web`）連携・UX 改善設計

現行の Next.js コンポーネント資産（`ControlPanel`, `MapContainer`, `WaypointsList`, `RouteStats`, `PlaceAutocomplete`, `RoutePolyline`）を活かしつつ、以下を段階的に強化する。

1. **段階的ローディング（Progressive Rendering）**:
   - `useRoute` フック内で `POST /api/v1/routes` 完了と同時に地図ポリラインと基本サマリを即描画。
   - 続けて `POST /api/v1/elevation/profile` と `POST /api/v1/spots/along-route` を `Promise.all` で非同期実行し、到着したものから順次 UI（標高グラフ／スポットマーカー・リスト）を更新。
2. **リクエスト制御**:
   - `AbortController` を導入し、再検索・パラメータ変更・キャンセル操作時に進行中の古いリクエストを確実に破棄（レースコンディション防止）。
3. **サイクリスト向け入力 UI 拡張**:
   - バイク種別選択（ロード / クロス / グラベル / MTB）
   - 坂道選好（平坦 / 標準 / ヒルクライム）
   - 「周回ルート」ワンクリック切替（出発地＝目的地）
   - 立ち寄りスポットカテゴリ選択（カフェ / 食事 / コンビニ / 絶景）
4. **標高プロファイルグラフ追加**:
   - 距離 × 標高のインタラクティブグラフ（マップ下部に折りたたみ可能パネル）を表示し、ホバー位置を地図上のピンと連動。
5. **外部エクスポート（拡張フェーズ）**:
   - Google Maps ナビリンク生成 / GPX ファイルダウンロード（サイコン取り込み用）。

---

## 4. パフォーマンス目標・信頼性・セキュリティ

### 4.1 パフォーマンス目標（ローカル / 同一 VPC 内 Valhalla）

| 指標 | 目標値（p95） |
| :--- | :--- |
| `POST /api/v1/routes`（単純ルート） | **< 200ms** |
| `POST /api/v1/routes`（距離・標高最適化 MCSS） | **< 600ms** |
| `POST /api/v1/elevation/profile`（キャッシュヒット） | **< 50ms** |
| `POST /api/v1/elevation/profile`（キャッシュミス・GSI 並列） | **< 800ms** |
| `POST /api/v1/spots/along-route`（Places API New） | **< 1,000ms** |

### 4.2 耐障害性・フォールバック
- **Redis 障害時**: キャッシュ操作はすべて `try/catch` で吸収し、キャッシュミス扱いで正常稼働（SPOF にしない）。
- **国土地理院 API 障害時**: Valhalla 標高値を維持したままエラーにせずフォールバック表示。
- **Google Places API キー未設定 / クォータ超過時**: ルート表示自体は成功させ、スポット欄のみ警告メッセージ表示。
- **Valhalla タイムアウト**: 候補探索の一部がタイムアウトしても `Promise.allSettled` により成功した候補から最良解を返却。

### 4.3 セキュリティ & 運用
- Google Places API キーは `apps/api` のサーバー側環境変数のみで使用（フロントエンド用 Maps JS キーとは分離可能）。
- CORS オリジン・リクエストサイズ・座標範囲（緯度 -90..90、経度 -180..180）・経由地数上限（最大 10 点）を Zod とミドルウェアで厳格に制限。
- 構造化 JSON ログ（リクエスト ID・Valhalla 応答時間・キャッシュヒット率・外部 API コスト回数）を出力し、ボトルネックを可視化。

---

## 5. テスト戦略と CI/CD 刷新

### 5.1 テストピラミッド
- **Unit Test (`Vitest`)**:
  - `packages/shared`: Polyline 5/6 エンコード・デコード、距離計算、標高スムージング＋ヒステリシス積算、Zod スキーマ検証
  - `apps/api`: `RouteOptimizer`（モック Valhalla）、`GsiElevationProvider`（モック HTTP / Redis）、`SpotScorer`、各ルートハンドラ
  - `apps/web`: `useRoute`（`AbortController`・段階ロード・エラー遷移）、主要コンポーネント
- **Integration Test**:
  - 実 Redis コンテナ + モック/実 Valhalla による API 結合テスト
  - 既存のテストシナリオ（[test_plan.md](file:///home/user/PedalMap/plans/test_plan.md) の F-01〜F-12、P-01〜P-04）を TypeScript テストスイートへ統合
- **精度検証テスト（PoC / ベンチマーク）**:
  - 中部地方の代表コース（平坦・丘陵・ヒルクライム・周回）で「目標距離誤差率」「目標獲得標高誤差率」「Valhalla vs 国土地理院の標高差分」「応答時間」を定量計測。

### 5.2 GitHub Actions の大幅軽量化
- [ci.yml](file:///home/user/PedalMap/.github/workflows/ci.yml): OSRM / Drogon の C++ ビルドジョブを削除し、**Node.js 20 単一ワークフロー**（`npm ci` → `typecheck` → `lint` → `format:check` → `test` → `build`）へ刷新（実行時間 1〜2 分以内）。
- [security.yml](file:///home/user/PedalMap/.github/workflows/security.yml): CodeQL の `c-cpp` マトリクス（および OSRM/Drogon ビルド）を削除し、`javascript-typescript` と Trivy スキャンに統一。

---

## 6. 段階的移行ロードマップ

```mermaid
flowchart LR
    P0[Phase 0\nValhalla PoC & 精度実測] --> P1[Phase 1\nモノレポ & API コア実装]
    P1 --> P2[Phase 2\n国土地理院精密標高 & Places New]
    P2 --> P3[Phase 3\nFrontend 刷新 & UX 強化]
    P3 --> P4[Phase 4\n旧 C++ 撤去 & CI/ドキュメント整備]
```

### Phase 0: Valhalla PoC & 標高精度・速度検証（最優先）
- [ ] `docker-compose.yml` に Valhalla サービス（中部地方 OSM + 標高ビルド）を追加
- [ ] 自転車ルート（Road / Gravel、`use_hills` 変化）と `/height` の応答速度・ルート品質を実測
- [ ] 同一ルート上で Valhalla 標高 vs 国土地理院 DEM5A の差分を確認し、スムージング／ヒステリシス閾値を決定
- **完了条件（DoD）**: 中部地方で自転車ルート計算が 1 リクエスト < 100ms で動作し、Valhalla 導入の妥当性が定量確認できていること。

### Phase 1: TypeScript モノレポ立ち上げ & ルート生成 API 実装
- [ ] ルート `package.json`（workspaces）・`packages/shared`・`apps/api`（Hono）を構築
- [ ] `ValhallaClient`・`ProbeGenerator`・`RouteOptimizer`（並列 MCSS）・`POST /api/v1/routes`・`GET /api/v1/health` を実装
- [ ] Vitest 単体テスト（モック Valhalla）を作成し、距離・標高・周回のロジックを検証
- **完了条件（DoD）**: `POST /api/v1/routes` が目標距離・獲得標高を満たす自転車ルートを目標時間内（< 600ms）で返却できること。

### Phase 2: 精密標高 API & おすすめスポット API 実装
- [ ] `GsiElevationProvider`（タイル重複排除・並列取得・Redis キャッシュ・移動平均＋ヒステリシス）と `POST /api/v1/elevation/profile` を実装
- [ ] `PlacesClient`（Google Places API New `searchAlongRouteParameters`）・`SpotScorer`・Redis キャッシュと `POST /api/v1/spots/along-route` を実装
- [ ] Vitest 単体テストおよび Redis 連携結合テストを追加
- **完了条件（DoD）**: 確定ルートの精密標高プロファイルとルート沿いスポット提案が独立エンドポイントで安定動作すること。

### Phase 3: Frontend 移行・段階描画 & サイクリスト UI 強化
- [ ] `frontend/` を `apps/web/` へ整理し、`packages/shared` の型・スキーマを参照するよう統一
- [ ] `useRoute` を刷新（ルート即時描画 → 標高精密化 & スポット非同期取得、`AbortController` 対応）
- [ ] バイク種別・坂道選好・周回モード・スポットカテゴリ UI と標高プロファイルグラフを実装
- [ ] `useRoute` および主要コンポーネントのテストを拡充
- **完了条件（DoD）**: ブラウザから出発地・目的地指定のみで即座に自転車ルート・標高グラフ・スポット提案が完結すること。

### Phase 4: 旧 C++ バックエンド廃止 & CI/ドキュメント刷新
- [ ] 旧 `backend/`（C++ / Drogon / OSRM）および関連設定（`.clang-format`, `.clang-tidy`）を削除
- [ ] [ci.yml](file:///home/user/PedalMap/.github/workflows/ci.yml) と [security.yml](file:///home/user/PedalMap/.github/workflows/security.yml) を TypeScript モノレポ仕様へ更新
- [ ] `README.md`・`ProjectPlan.md` を新構成に合わせて更新し、全 CI チェック通過を確認
- **完了条件（DoD）**: 旧 C++ 依存が完全に除去され、CI・セキュリティスキャンがすべてグリーンであること。

---

## 7. 想定リスクと緩和策

| リスク | 影響 | 緩和策 |
| :--- | :--- | :--- |
| Valhalla の初回タイル＋標高ビルドに時間・メモリがかかる | 開発環境セットアップの手間 | まずは中部地方 PBF（~150MB）に限定して数分でビルド可能にし、ビルド済みボリューム永続化＆手順スクリプト化。 |
| Google Places API (New) の `searchAlongRouteParameters` 課金コスト | 想定外の API 費用増加 | `X-Goog-FieldMask` を最小項目に限定＋Redis 24時間キャッシュ＋開発時はモックプロバイダ切替可能にする。 |
| 山間部で国土地理院 DEM5A が欠損（未整備エリア） | 標高取得失敗・0m 扱い | `dem5a` → `dem10b` → Valhalla `/height` の 3 段フォールバックを標準実装。 |
| 移行作業の肥大化・途中頓挫 | リリース遅延 | Phase 0〜4 を独立して動作確認・マージ可能な粒度に分割し、新 API が動くまで旧 `backend/` は温存する。 |
