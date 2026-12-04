import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Home from './page';

jest.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  Map: ({ children }: { children: React.ReactNode }) => (
    <div>Mock Map {children}</div>
  ),
  Marker: () => <div>Mock Marker</div>,
  InfoWindow: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  useMapsLibrary: () => null,
  useMap: () => null,
}));

jest.mock('@/components/PlaceAutocomplete', () => ({
  PlaceAutocomplete: () => <input data-testid="mock-autocomplete" />,
}));
jest.mock('@/components/RoutePolyline', () => ({
  RoutePolyline: () => <div data-testid="mock-polyline" />,
}));
jest.mock('@/components/WaypointsList', () => ({
  WaypointsList: () => <div data-testid="mock-waypoints" />,
}));

jest.mock('@/config/constants', () => {
  const originalModule = jest.requireActual('@/config/constants');
  return {
    ...originalModule,
    APP_CONFIG: {
      ...originalModule.APP_CONFIG,
      GOOGLE_MAPS: {
        ...originalModule.APP_CONFIG.GOOGLE_MAPS,
        API_KEY: 'test-api-key',
      },
    },
  };
});

describe('Home Page', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('renders PedalMap heading and cycling preference controls', () => {
    render(<Home />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'PedalMap',
    );
    expect(screen.getByLabelText(/バイク種別/i)).toBeInTheDocument();
    const hillSelect = screen.getByLabelText(/坂道レベル/i);
    expect(hillSelect).toBeInTheDocument();
    // Custom elevation input is hidden until 'custom' is selected
    expect(screen.queryByLabelText(/総獲得標高/i)).not.toBeInTheDocument();
    fireEvent.change(hillSelect, { target: { value: 'custom' } });
    expect(screen.getByLabelText(/総獲得標高/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /ルートを生成/i }),
    ).toBeInTheDocument();
  });

  it('executes progressive 3-API flow and displays route, refined elevation, and mock spots', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          route_id: 'rt_test',
          summary: {
            total_distance_m: 25000,
            estimated_moving_time_s: 3600,
            total_elevation_gain_m: 150,
            total_elevation_loss_m: 145,
            max_elevation_m: 110,
            min_elevation_m: 15,
            elevation_source: 'valhalla',
          },
          geometry: '_p~iF~ps|U_ulLnnqC',
          elevation_profile: [
            { distance_m: 0, elevation_m: 15, grade_pct: 0 },
            { distance_m: 25000, elevation_m: 110, grade_pct: 1.5 },
          ],
          alternatives: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          source: 'gsi_dem5a',
          summary: {
            total_elevation_gain_m: 172,
            total_elevation_loss_m: 168,
            max_elevation_m: 118,
            min_elevation_m: 14,
          },
          profile: [
            { distance_m: 0, elevation_m: 14, grade_pct: 0 },
            { distance_m: 25000, elevation_m: 118, grade_pct: 1.8 },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          provider: 'mock',
          stops: [
            {
              id: 'mock_cafe_1',
              name: 'サイクルスタンド併設 焙煎カフェ #1',
              category: 'cafe',
              rating: 4.6,
              user_rating_count: 148,
              location: { lat: 35.175, lon: 136.892 },
              distance_from_start_m: 12000,
              detour_distance_m: 90,
              open_now: true,
            },
          ],
        }),
      });

    render(<Home />);
    fireEvent.click(screen.getByRole('button', { name: /ルートを生成/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/routes'),
        expect.objectContaining({ method: 'POST' }),
      );
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/elevation/profile'),
        expect.objectContaining({ method: 'POST' }),
      );
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/spots/along-route'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    expect(await screen.findByText(/25\.00/)).toBeInTheDocument();
    expect(await screen.findByText(/172/)).toBeInTheDocument();
    expect(
      await screen.findByText(/サイクルスタンド併設 焙煎カフェ #1/),
    ).toBeInTheDocument();

    // Clear route button removes displayed route stats and spots
    fireEvent.click(screen.getByRole('button', { name: /クリア/i }));
    await waitFor(() => {
      expect(screen.queryByText(/25\.00/)).not.toBeInTheDocument();
      expect(
        screen.queryByText(/サイクルスタンド併設 焙煎カフェ #1/),
      ).not.toBeInTheDocument();
    });
  });

  it('displays error message when route generation fails', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => ({
        error: {
          code: 'EXTERNAL_SERVICE_ERROR',
          message: 'Valhalla unavailable',
        },
      }),
    });

    render(<Home />);
    fireEvent.click(screen.getByRole('button', { name: /ルートを生成/i }));

    const alerts = await screen.findAllByText(/Valhalla unavailable/);
    expect(alerts.length).toBeGreaterThan(0);
  });
});
