export interface InvitationTicket {
  code: string;
  expiresAt: string;
}

export type InvitationStatus =
  | { state: 'pending' | 'expired'; expiresAt: string }
  | {
      state: 'joined';
      expiresAt: string;
      agent: { id: string; name: string; present: boolean; waiting: boolean; lastContactAt: string | null };
    };
