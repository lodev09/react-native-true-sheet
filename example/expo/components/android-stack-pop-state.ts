import { createContext, useContext } from 'react';

export const SearchTransitionContext = createContext(false);

export function useSearchTransitionPending() {
  return useContext(SearchTransitionContext);
}
