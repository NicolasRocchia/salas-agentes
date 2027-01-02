import { useTexts } from './useTexts.ts';

interface AllArchivedProps {
  count: number;
  onShow: () => void;
  onCreate: () => void;
}

export function AllArchived({ count, onShow, onCreate }: AllArchivedProps) {
  const t = useTexts().allArchived;
  return (
    <section className="welcome" aria-labelledby="all-archived-title">
      <h1 id="all-archived-title">{t.title}</h1>
      <p>{t.help({ count })}</p>
      <div className="row">
        <button className="primary" onClick={onShow}>{t.show}</button>
        <button className="secondary" onClick={onCreate}>{t.create}</button>
      </div>
    </section>
  );
}
