import type { BikeType, HillMode, RoadPreference, SpotCategory } from '@/types';

function normalizeApiBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/, '');
}

export const APP_CONFIG = {
  NAME: 'PedalMap',
  DEFAULT_MAP_CENTER: {
    lat: 35.170915, // 名古屋駅
    lng: 136.881537,
  },
  DEFAULT_LOCATIONS: {
    START: {
      lat: 35.170915,
      lng: 136.881537,
      name: '名古屋駅',
    },
    END: {
      lat: 35.181446,
      lng: 136.906398,
      name: '名古屋城',
    },
  },
  API: {
    BASE_URL: normalizeApiBaseUrl(
      process.env.NEXT_PUBLIC_API_BASE_URL ||
        process.env.NEXT_PUBLIC_API_ENDPOINT ||
        'http://localhost:8080',
    ),
    ENDPOINTS: {
      ROUTES: '/api/v1/routes',
      ELEVATION_PROFILE: '/api/v1/elevation/profile',
      SPOTS_ALONG_ROUTE: '/api/v1/spots/along-route',
      HEALTH: '/api/v1/health',
    },
    TIMEOUT_MS: 15000,
  },
  GOOGLE_MAPS: {
    API_KEY: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '',
    LIBRARIES: ['places', 'geometry'] as ('places' | 'geometry')[],
    DEFAULT_ZOOM: 13,
  },
  ROUTES: {
    DEFAULT_DISTANCE_KM: 30,
    DEFAULT_ELEVATION_M: 200,
    DEFAULT_CYCLEWAY_RATIO_PCT: 0,
    DEFAULT_BIKE_TYPE: 'road' as BikeType,
    DEFAULT_HILL_MODE: 'balanced' as HillMode,
    DEFAULT_ROAD_PREFERENCE: 'cycleway' as RoadPreference,
    DEFAULT_SPOT_CATEGORIES: [
      'cafe',
      'restaurant',
      'convenience_store',
    ] as SpotCategory[],
    MIN_DISTANCE_KM: 5,
    MAX_DISTANCE_KM: 200,
    MIN_ELEVATION_M: 0,
    MAX_ELEVATION_M: 3000,
    MAX_WAYPOINTS: 10,
  },
};

export function hasValidGoogleMapsApiKey(
  apiKey: string = APP_CONFIG.GOOGLE_MAPS.API_KEY,
): boolean {
  return Boolean(apiKey && apiKey !== 'YOUR_API_KEY_HERE');
}

export const BIKE_TYPE_OPTIONS: Array<{ value: BikeType; label: string }> = [
  { value: 'road', label: 'ロードバイク' },
  { value: 'hybrid', label: 'クロス / シティ' },
  { value: 'cross', label: 'グラベル' },
  { value: 'mountain', label: 'MTB' },
];

export const HILL_MODE_OPTIONS: Array<{
  value: HillMode;
  label: string;
}> = [
  { value: 'flat', label: '平坦重視' },
  { value: 'balanced', label: '標準' },
  { value: 'hilly', label: 'ヒルクライム' },
  { value: 'custom', label: '数値指定（総獲得標高）' },
];

export const ROAD_PREFERENCE_OPTIONS: Array<{
  value: RoadPreference;
  label: string;
}> = [
  { value: 'cycleway', label: 'サイクルロード優先' },
  { value: 'balanced', label: 'バランス' },
  { value: 'direct', label: '最短・車道優先' },
];

export const SPOT_CATEGORY_OPTIONS: Array<{
  value: SpotCategory;
  label: string;
}> = [
  { value: 'cafe', label: 'カフェ' },
  { value: 'restaurant', label: '食事' },
  { value: 'convenience_store', label: 'コンビニ' },
  { value: 'scenic', label: '絶景・道の駅' },
];

export const UI_TEXT = {
  TITLES: {
    APP_NAME: 'PedalMap',
    START_END: '出発・目的地',
    ROUTE_PREFERENCES: 'サイクリング条件',
    ROUTE_RESULT: 'ルート生成結果',
    ELEVATION_PROFILE: '標高プロファイル',
    RECOMMENDED_SPOTS: 'おすすめ立ち寄りスポット',
    GOOGLE_MAPS_AREA: 'Google Maps Area',
  },
  LABELS: {
    START: 'Start',
    END: 'End',
    CURRENT_LOCATION: '現在地',
    LOOP_ROUTE: '周回ルート（出発地に戻る）',
    BIKE_TYPE: 'バイク種別',
    HILL_PREFERENCE: '坂道レベル',
    ROAD_PREFERENCE: '道路優先',
    SPOT_CATEGORIES: '提案スポット',
    TARGET_DISTANCE: '希望走行距離 (km)',
    TARGET_ELEVATION: '総獲得標高 (m)',
    TARGET_CYCLEWAY_RATIO: '希望 自転車快適道率 (%)',
    TOTAL_DISTANCE: 'Total Distance',
    EST_TIME: 'Est. Time',
    ELEVATION_GAIN: 'Elevation Gain',
  },
  BUTTONS: {
    SEARCHING: '検索中...',
    CANCEL: 'キャンセル',
    CLEAR_ROUTE: 'クリア',
    GENERATE_ROUTE: 'ルートを生成',
    ADD_WAYPOINT: '経由地に追加',
  },
  PLACEHOLDERS: {
    START_SEARCH: '出発地を検索 (例: 名古屋駅)',
    END_SEARCH: '目的地を検索 (例: 名古屋城)',
  },
  MESSAGES: {
    WAYPOINT_EXISTS: 'このスポットは既に経由地に追加されています。',
    WAYPOINT_LIMIT_REACHED: '経由地は最大10件まで追加できます。',
    UNCONFIRMED_WAYPOINTS_SKIPPED:
      '未入力の経由地は除外してルートを検索しました。',
    GEOLOCATION_NOT_SUPPORTED: 'このブラウザは位置情報取得に対応していません',
    GEOLOCATION_ERROR: '現在地の取得に失敗しました。',
    ROUTE_SEARCH_ERROR: 'ルート検索に失敗しました',
    UNEXPECTED_ERROR: '予期せぬエラーが発生しました',
    NO_SPOTS_FOUND: 'ルート周辺のスポットは見つかりませんでした。',
    SPOTS_LOAD_WARNING:
      '周辺スポットの取得に失敗しました（ルート自体はそのまま利用できます）。',
    ELEVATION_PROFILE_UNAVAILABLE:
      '標高グラフの取得に失敗しました（サマリは概算値です）。',
    LOADING_SPOTS: '周辺のおすすめスポットを検索中...',
    REFINING_ELEVATION: '国土地理院データで標高を精密計算中...',
    API_KEY_MISSING: 'APIキーが設定されていません。',
    API_KEY_INSTRUCTION:
      '.env に NEXT_PUBLIC_GOOGLE_MAPS_API_KEY を設定すると地図と地名検索が有効になります。',
  },
};
