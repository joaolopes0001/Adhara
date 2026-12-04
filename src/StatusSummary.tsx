import { useI18n } from './i18n';
import { describePartial } from './partialReading';
import type { PartialReading } from './partialReading';
import './status.css';

/**
 * The scan at the right end of the bottom bar: "Scanning…" while it runs, then nothing, unless a limit or a
 * failure cut it: "Partial scan", in the warning colour, which opens the Summary on its Scan tab. The counts
 * themselves are in the Summary.
 */
export function ScanStatus({
  busy,
  reading,
  onOpen,
}: {
  busy: boolean;
  reading: PartialReading;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  if (busy) return <span className="status-scanning">{t('Scanning…')}</span>;
  if (!reading.partial) return null;
  return (
    <button
      className="status-partial tone-warning"
      data-key="partial"
      title={describePartial(reading)}
      onClick={onOpen}
    >
      {t('Partial scan')}
    </button>
  );
}
