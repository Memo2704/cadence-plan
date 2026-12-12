import { useEffect, useState } from 'react';

/**
 * Who the user is, for «Mi trabajo» and the «Mis tareas» filter (D-36): the name of a resource,
 * kept in this browser only. The app is local and has no accounts, so the user picks it.
 */
const KEY = 'cadence.me';
const EVENT = 'cadence-me';

export function getMe(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function setMe(name: string) {
  try {
    if (name) localStorage.setItem(KEY, name);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: lasts until reload */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: name }));
}

export function useMe(): [string, (name: string) => void] {
  const [me, set] = useState(getMe);
  useEffect(() => {
    const on = (e: Event) => set((e as CustomEvent<string>).detail ?? getMe());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return [me, setMe];
}

/** names match without case or surrounding spaces, as in Mi equipo */
export const sameName = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
