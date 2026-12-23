import { Fragment, type ReactElement, type ReactNode } from 'react';
import type { Part } from '../shared/texts/write.ts';

interface RichProps {
  parts: readonly Part<ReactElement>[];
  text?: (said: string) => ReactNode;
}

export function Rich({ parts, text = (said) => said }: RichProps) {
  return parts.map(({ key, part }) => <Fragment key={key}>{typeof part === 'string' ? text(part) : part}</Fragment>);
}
