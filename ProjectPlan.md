# PedalMap アーキテクチャ計画書 (v2.0)

## プロジェクト概要

出発地と目的地（または周回条件）を指定するだけで、バイク種別・坂道選好・目標距離・目標獲得標高を満たすサイクリングコースを瞬時に生成し、高精度な標高プロファイルとルート沿いのおすすめスポットを提案する Web アプリケーション。

## システムアーキテクチャ（DDD × ヘキサゴナル）

```mermaid
flowchart TB
    User[ユーザー] --> Web[apps/web - Next.js / TypeScript]

    Web -->|1. POST /api/v1/routes 即時描画| API[apps/api - Hono / DDD]
    Web -->|2. POST /api/v1/elevation/profile 非同期精密化| API
    Web -->|3. POST /api/v1/spots/along-route 非同期取得| API

    API -->|自転車動的ルート探索 + /height| Valhalla[Valhalla Container]
    API -->|確定ルート標高タイル並列取得| GSI[国土地理院 DEM5A/10B]
    API -->|開発時 Mock / 本番 Places New| Spots[Spot Provider Port]
    API -->|標高タイル & スポットキャッシュ| Redis[(Redis 7)]
```

## API エンドポイント仕様

1. `POST /api/v1/routes`: Valhalla 並列候補探索による最適ルート＋概算標高プロファイルを即時返却。
2. `POST /api/v1/elevation/profile`: 確定ポリラインに対し、国土地理院 DEM5A/10B（タイル重複排除並列取得＋Redis キャッシュ＋移動平均・ヒステリシス補正）で精密標高プロファイルを返却。
3. `POST /api/v1/spots/along-route`: ルート沿いの立ち寄りスポットを逸脱距離・評価・区間分散ポリシーで選定して返却（`SPOT_PROVIDER_MODE=mock|google` 透過切替）。
4. `GET /api/v1/health`: Valhalla・Redis・Spot Provider 状態のヘルスチェック。

詳細は [replacement_design.md](file:///home/user/PedalMap/plans/replacement_design.md) を参照。
