import { useCallback, useEffect, useState } from "react";
import { requestJson } from "../lib/apiClient";
import type { PurgeSummary, StorageReport } from "../lib/account";

const WARN_RATIO = 0.8;

const formatBytes = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(2)} GB`
    : bytes >= 1024 ** 2
      ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
      : `${Math.ceil(bytes / 1024)} KB`;

const isEmpty = (p: PurgeSummary) =>
  p.scouts + p.scoutReplays + p.sharedScouts + p.derivedAlts + p.replays + p.threadPosts === 0;

/** Uso de la base y purga de scouts que nadie usa hace meses (vista previa antes de borrar). */
export function StorageCard() {
  const [months, setMonths] = useState(6);
  const [report, setReport] = useState<StorageReport | null>(null);
  const [purged, setPurged] = useState<PurgeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (value: number) => {
    setError(null);
    try {
      setReport(await requestJson<StorageReport>(`/api/admin/storage?months=${value}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load(months);
  }, [load, months]);

  const purge = async () => {
    if (!report || !window.confirm(`¿Borrar los scouts sin uso hace más de ${months} meses? No se puede deshacer.`))
      return;
    setBusy(true);
    setError(null);
    try {
      const { purged } = await requestJson<{ purged: PurgeSummary }>("/api/admin/storage/purge", { months });
      setPurged(purged);
      await load(months);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const ratio = report?.usedBytes != null ? report.usedBytes / report.limitBytes : null;
  const preview = report?.preview;

  return (
    <section className="card admin-section storage-card">
      <h3>Almacenamiento</h3>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {report && (
        <>
          {ratio !== null ? (
            <>
              <div className="progress-bar" aria-label="Uso de la base">
                <div className="progress-fill" style={{ width: `${Math.min(100, ratio * 100)}%` }} />
              </div>
              <p className="hint">
                {formatBytes(report.usedBytes!)} de {formatBytes(report.limitBytes)} ({Math.round(ratio * 100)} %)
              </p>
              {ratio >= WARN_RATIO && (
                <p className="error">La base está cerca del límite gratuito: conviene purgar scouts sin uso.</p>
              )}
            </>
          ) : (
            <p className="hint">El proveedor de la base no informa el espacio usado.</p>
          )}

          <label className="storage-months">
            Scouts sin uso hace más de
            <input
              type="number"
              min={1}
              max={60}
              value={months}
              onChange={(e) => setMonths(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
            />
            meses
          </label>
          {preview && (
            <p className="hint">
              {isEmpty(preview)
                ? "No hay nada para purgar con ese período."
                : `Se borrarían ${preview.scouts} scouts (${preview.scoutReplays} equipos guardados, ${preview.sharedScouts} links compartidos, ` +
                  `${preview.derivedAlts} alts detectadas), ${preview.replays} replays que ya no usa nadie y ${preview.threadPosts} posts ` +
                  `históricos: ~${formatBytes(preview.approxBytes)}. Las alts cargadas a mano y las replays de Live Tours se conservan.`}
            </p>
          )}
          <button className="danger" disabled={busy || !preview || isEmpty(preview)} onClick={() => void purge()}>
            {busy ? "Purgando…" : "Purgar scouts sin uso"}
          </button>
          {purged && (
            <p className="hint" role="status">
              Listo: se borraron {purged.scouts} scouts y {purged.replays} replays (~{formatBytes(purged.approxBytes)}).
            </p>
          )}
        </>
      )}
    </section>
  );
}
