import type { DiscoverMode, DiscoverSort } from '@minglo/types';
import { create } from 'zustand';

/** Filters shared by the Discover tab and the filter sheet (kept for the session). */
export interface DiscoverFilters {
  sort?: DiscoverSort;
  countryCodes: string[];
  city: string;
  distanceKm?: number;
  onlineOnly: boolean;
  verifiedOnly: boolean;
  ageMin?: number;
  ageMax?: number;
}

export const EMPTY_DISCOVER_FILTERS: DiscoverFilters = {
  countryCodes: [],
  city: '',
  onlineOnly: false,
  verifiedOnly: false,
};

interface DiscoverState {
  mode: DiscoverMode;
  filters: DiscoverFilters;
  setMode: (mode: DiscoverMode) => void;
  setFilters: (filters: DiscoverFilters) => void;
}

export const useDiscoverStore = create<DiscoverState>((set) => ({
  mode: 'dating',
  filters: EMPTY_DISCOVER_FILTERS,
  setMode: (mode) => set({ mode }),
  setFilters: (filters) => set({ filters }),
}));

/** Number of filters that differ from the defaults (badge on the filter button). */
export function activeFilterCount(f: DiscoverFilters): number {
  return [
    f.sort,
    f.countryCodes.length > 0,
    f.city.trim(),
    f.distanceKm,
    f.onlineOnly,
    f.verifiedOnly,
    f.ageMin !== undefined || f.ageMax !== undefined,
  ].filter(Boolean).length;
}
