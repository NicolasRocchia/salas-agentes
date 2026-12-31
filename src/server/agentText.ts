import { texts } from '../shared/texts/index.ts';

// Las frases se piden al escribir y no al cargar el módulo: el idioma se resuelve después, al arrancar.
export const forAgents = () => texts().forAgents;
