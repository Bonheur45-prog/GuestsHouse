import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * Acts once on a value in the address (such as ?new=problem from the "+ New" menu), then takes
 * it out of the address so going back or reloading does not act again. Runs on every change of
 * the address, because a link can arrive while the screen is already open.
 */
export function useLinkParam(name: string, act: (value: string) => void): void {
  const location = useLocation();
  const navigate = useNavigate();
  const latest = useRef(act);
  useEffect(() => {
    latest.current = act;
  });
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const value = params.get(name);
    if (value === null) return;
    latest.current(value);
    params.delete(name);
    const rest = params.toString();
    navigate({ search: rest ? `?${rest}` : '' }, { replace: true });
  }, [location.search, name, navigate]);
}
