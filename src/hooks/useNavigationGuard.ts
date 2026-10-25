import { createContext, useContext, useEffect } from 'react';

export const NavigationGuardContext = createContext<(message: string | null) => void>(() => {});

export function useNavigationGuard(enabled: boolean, message: string) {
  const setGuard = useContext(NavigationGuardContext);
  useEffect(() => {
    if (!enabled) return;
    setGuard(message);
    const handleUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      setGuard(null);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [enabled, message, setGuard]);
}
