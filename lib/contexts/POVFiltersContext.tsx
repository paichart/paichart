"use client";

import React, { createContext, useContext, useCallback, useState, ReactNode } from 'react';
import { SalesTheatre } from '@prisma/client';
import type { ResultKey } from '@/lib/pov/project-results';

interface POVFilters {
  status?: string;
  forecastDate?: string;
  salesTheatre?: SalesTheatre;
  ownerName?: string;
  customerName?: string;
  result?: ResultKey;
}

/** Where the reader is in the list. Kept here, so that opening a project and coming back lands on the same page. */
export interface POVListPosition { page: number; sortField: string; sortDirection: 'asc' | 'desc' }
const START: POVListPosition = { page: 1, sortField: 'createdAt', sortDirection: 'desc' };

interface POVFiltersContextType {
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  filters: POVFilters;
  setFilters: (filters: POVFilters) => void;
  clearFilters: () => void;
  position: POVListPosition;
  setPosition: (change: Partial<POVListPosition>) => void;
}

const POVFiltersContext = createContext<POVFiltersContextType | null>(null);

export function POVFiltersProvider({ children }: { children: ReactNode }) {
  const [searchTerm, setSearch] = useState('');
  const [position, setPos] = useState<POVListPosition>(START);
  const setPosition = useCallback((change: Partial<POVListPosition>) => setPos((was) => ({ ...was, ...change })), []);
  // Another search or filter is another list: it starts at its first page.
  const setSearchTerm = (term: string) => { setSearch(term); setPosition({ page: 1 }); };
  const setFilters = (next: POVFilters) => { setFilterValues(next); setPosition({ page: 1 }); };
  const [filters, setFilterValues] = useState<POVFilters>({
    status: undefined,
    forecastDate: undefined,
    salesTheatre: undefined,
    ownerName: undefined,
    customerName: undefined,
    result: undefined,
  });

  const clearFilters = () => {
    setFilters({
      status: undefined,
      forecastDate: undefined,
      salesTheatre: undefined,
      ownerName: undefined,
      customerName: undefined,
      result: undefined,
    });
  };

  return (
    <POVFiltersContext.Provider
      value={{
        searchTerm,
        setSearchTerm,
        filters,
        setFilters,
        clearFilters,
        position,
        setPosition,
      }}
    >
      {children}
    </POVFiltersContext.Provider>
  );
}

export function usePOVFilters() {
  const context = useContext(POVFiltersContext);
  if (!context) {
    // Return default values if not in provider (for non-POV pages)
    return {
      searchTerm: '',
      setSearchTerm: () => {},
      filters: {},
      setFilters: () => {},
      clearFilters: () => {},
      position: START,
      setPosition: () => {},
    };
  }
  return context;
}
