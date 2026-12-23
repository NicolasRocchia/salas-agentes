import { useSyncExternalStore } from 'react';
import { onLanguage, texts, type Texts } from '../shared/texts/index.ts';

export const useTexts = (): Texts => useSyncExternalStore(onLanguage, texts, texts);
