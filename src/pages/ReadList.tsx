import { EmptyState, StudyCard, TotalLines } from "../components/ui";
import { useT } from "../i18n";
import type { Study } from "../types";

export default function ReadList({
  studies,
  onRead,
  onImport,
  onExplore,
}: {
  studies: Study[];
  onRead: (id: string) => void;
  onImport: () => void;
  onExplore: (studyId: string, sans: string[]) => void;
}) {
  const t = useT();
  if (studies.length === 0)
    return (
      <EmptyState
        title={t("read.nothing")}
        text={t("read.nothingSub")}
        action={t("box.import")}
        onAction={onImport}
      />
    );
  return (
    <div className="page wide-page">
      <h2>{t("read.title")}</h2>
      <p className="muted">{t("read.subtitle")}</p>
      <TotalLines studies={studies} />
      <div className="study-grid">
        {studies.map((s) => (
          <StudyCard key={s.id} study={s}>
            <div className="practice-modes">
              <button className="primary" onClick={() => onRead(s.id)}>
                {t("read.chapters")}
              </button>
              <button onClick={() => onExplore(s.id, [])}>{t("nav.explorer")}</button>
            </div>
          </StudyCard>
        ))}
      </div>
    </div>
  );
}
