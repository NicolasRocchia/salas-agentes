import { useEffect, useRef } from 'react';

// Al volver a la ventana: la persona pudo instalar un programa o iniciar sesión mientras tanto.
export function useReturn(onReturn: () => void) {
  const latestRef = useRef(onReturn);
  latestRef.current = onReturn;
  useEffect(() => {
    const onFocus = () => latestRef.current();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
}
