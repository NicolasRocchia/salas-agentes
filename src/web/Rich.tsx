import { Fragment, type ReactElement } from 'react';
import type { Part } from '../shared/texts/write.ts';

export function Rich({ parts }: { parts: readonly Part<ReactElement>[] }) {
  return parts.map(({ key, part }) => <Fragment key={key}>{part}</Fragment>);
}
