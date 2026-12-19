export type Difference = 'server' | 'address' | 'fields' | 'no_address' | 'unknown';

export type Connection =
  | { state: 'absent' }
  | { state: 'same' }
  | { state: 'outdated' }
  | { state: 'different'; difference: Difference; address: string | null; fields: string[]; unknownFields: number; seen: string }
  | { state: 'unreadable' };

export type ProgramConnection = Connection | { state: 'missing-program' };
