import { ProbeCandidate } from './detourProbeStrategy.js';
import { RoutePreferences } from './routePreferences.js';

export class ElevationGuidedCandidateSelector {
  selectTopCandidates(
    probes: readonly ProbeCandidate[],
    probeElevations: readonly (number | null)[],
    baselineElevationM: number,
    startElevationM: number,
    preferences: RoutePreferences,
    maxCandidates = 5,
  ): ProbeCandidate[] {
    if (probes.length === 0) {
      return [];
    }

    const wantMoreClimb =
      (preferences.hasElevationTarget &&
        preferences.targetElevationGainM > baselineElevationM + 30) ||
      preferences.hillPreference === 'hilly';

    const wantFlatter =
      (preferences.hasElevationTarget &&
        preferences.targetElevationGainM < baselineElevationM - 30) ||
      preferences.hillPreference === 'flat';

    const scored = probes
      .map((probe, idx) => {
        const elev = probeElevations[idx] ?? null;
        if (elev === null) {
          return null; // Skip ocean / out-of-coverage points
        }
        const deltaFromStart = elev - startElevationM;
        let score = 0;

        if (preferences.hasElevationTarget) {
          // Estimate cumulative gain (~2.2x peak elevation delta across rolling hills)
          const estimatedGainM = Math.max(0, deltaFromStart) * 2.2 + 25;
          const diff = Math.abs(
            estimatedGainM - preferences.targetElevationGainM,
          );
          // Prefer probes whose estimated elevation gain matches target; break ties toward climbing when target is high
          score = -diff + (wantMoreClimb ? deltaFromStart * 0.15 : 0);
        } else if (wantMoreClimb) {
          score = deltaFromStart;
        } else if (wantFlatter) {
          score = -Math.abs(deltaFromStart);
        } else {
          score = -Math.abs(deltaFromStart - 60);
        }

        return { probe, score };
      })
      .filter(
        (item): item is { probe: ProbeCandidate; score: number } =>
          item !== null,
      );

    if (scored.length === 0) {
      return probes.slice(0, maxCandidates);
    }

    scored.sort((a, b) => b.score - a.score);

    // Pick diverse top candidates so we don't cluster all probes on one exact spot
    const selected: ProbeCandidate[] = [];
    for (const item of scored) {
      if (selected.length >= maxCandidates) {
        break;
      }
      const tooClose = selected.some(
        (existing) =>
          existing.anchorPoint.distanceTo(item.probe.anchorPoint).meters < 1000,
      );
      if (!tooClose) {
        selected.push(item.probe);
      }
    }

    // Fill remainder if diversity filter left slots open
    for (const item of scored) {
      if (selected.length >= maxCandidates) {
        break;
      }
      if (!selected.includes(item.probe)) {
        selected.push(item.probe);
      }
    }

    return selected;
  }
}
