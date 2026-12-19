// El botón cambió con el primer clic de un doble clic: el segundo confirmaría algo que la persona no llegó a leer.
export const isSecondClick = ({ detail }: { detail: number }): boolean => detail > 1;
