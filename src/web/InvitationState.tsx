import type { Texts } from '../shared/texts/index.ts';
import { describeStep, isWaiting, type Attempt, type Step } from './invitation.ts';
import { useTexts } from './useTexts.ts';

interface InvitationStateProps {
  attempt: Attempt | null;
  step: Step | null;
  onAgain: () => void;
}

const AGAIN: Partial<Record<Step, keyof Pick<Texts['invitation'], 'another' | 'createAnother' | 'retry'>>> = {
  joined: 'another',
  left: 'createAnother',
  expired: 'createAnother',
  gone: 'createAnother',
  full: 'retry',
};

export function InvitationState({ attempt, step, onAgain }: InvitationStateProps) {
  const { invitation: t } = useTexts();
  const again = step && AGAIN[step];
  return (
    <>
      <p role="status" className={step === 'joined' ? 'invitation-state joined' : 'invitation-state'}>
        {attempt && step && describeStep(t, attempt, step)}
        {attempt?.problem === 'offline' && step && isWaiting(step) && ` ${t.unchecked}`}
      </p>
      {step === 'joined' && (
        <details>
          <summary>{t.silent}</summary>
          <ol className="muted">
            <li>{t.silentSteps.mention}</li>
            <li>{t.silentSteps.chat}</li>
            <li>{t.silentSteps.room}</li>
            <li>{t.silentSteps.remove}</li>
          </ol>
        </details>
      )}
      {again && (
        <div className="row">
          <button type="button" className="small" onClick={onAgain}>{t[again]}</button>
        </div>
      )}
    </>
  );
}
