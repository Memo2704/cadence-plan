import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api, type FileEntry, type ProjectInfo } from '../api';
import { formatDate } from '../time';

interface Props {
  open: ProjectInfo[];
  activeId: string | null;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  onActivate: (id: string) => void;
  onCreate: () => void;
  onOpenFile: (file: string) => void;
  onOpenSample: (file: string) => void;
  onUpload: (file: File) => void;
  onOpenRecovery: (file: string) => void;
}

export function Portfolio(props: Props) {
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [samples, setSamples] = useState<FileEntry[]>([]);
  const [recovery, setRecovery] = useState<FileEntry[]>([]);
  const upload = useRef<HTMLInputElement>(null);

  const refresh = () =>
    props.run(async () => {
      const [f, s, r] = await Promise.all([api.files(), api.samples(), api.recovery()]);
      setFiles(f);
      setSamples(s);
      setRecovery(r); // the backend leaves out copies of projects that are open right now
    });
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open.length]);

  return (
    <div className="portfolio scroll">
      <div className="toolbar">
        <button className="btn primary" onClick={props.onCreate} title="Creates an empty plan. It is saved in the plans folder with File → Save."><Icon name="plus" /> New plan</button>
        <button
          className="btn"
          onClick={() => upload.current?.click()}
          title={'Opens a file from your computer.\n.pod: ProjectLibre / OpenProj · .mpp: Microsoft Project · .xml: Microsoft Project XML.\nIt is copied to the plans folder; the original file is not changed.'}
        >
          <Icon name="upload" /> Upload .pod, .mpp or .xml…
        </button>
        <input
          ref={upload}
          type="file"
          accept=".pod,.mpp,.xml"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) props.onUpload(f);
            e.target.value = '';
          }}
        />
      </div>

      {recovery.length > 0 && (
        <section className="cards recovery" aria-labelledby="recovery-title">
          <h2 id="recovery-title">Unsaved work you can recover</h2>
          <p className="muted">
            Automatic copies of plans that had unsaved changes when the app closed. «Recover» opens the copy as a new file in the plans folder; your original file is not touched.
          </p>
          <table className="file-table">
            <tbody>
              {recovery.map((f) => (
                <tr key={f.name}>
                  <td className="ellipsis" title={f.name}>{f.name}</td>
                  <td className="muted">{new Date(f.modified).toLocaleString('en-GB')}</td>
                  <td>
                    <button
                      className="btn"
                      title="Deletes this recovery copy. Your saved files are not affected."
                      onClick={() =>
                        props.run(async () => {
                          await api.discardRecovery(f.name);
                          await refresh();
                        })
                      }
                    >
                      Discard
                    </button>
                  </td>
                  <td><button className="btn primary" onClick={() => props.onOpenRecovery(f.name)} title="Opens the copy with the changes that had not been saved.">Recover</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="cards">
        <h2>Open in this session</h2>
        {props.open.length === 0 && <p className="muted">No plans open.</p>}
        <div className="card-grid">
          {props.open.map((p) => (
            <button key={p.id} className={`card${p.id === props.activeId ? ' active' : ''}`} onClick={() => props.onActivate(p.id)}>
              <strong className="ellipsis" title={p.name}>{p.name}</strong>
              <span className="muted">{formatDate(p.start)} → {formatDate(p.finish)}</span>
              <span className="muted ellipsis">{p.file ?? 'Not saved'}{p.dirty ? ' · unsaved changes' : ''}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="cards">
        <h2>Plans folder</h2>
        {files.length === 0 && <p className="muted">No .pod files in the plans folder yet.</p>}
        <table className="file-table">
          <tbody>
            {files.map((f) => (
              <tr key={f.name}>
                <td className="ellipsis" title={f.name}>{f.name}</td>
                <td className="muted">{(f.size / 1024).toFixed(0)} KB</td>
                <td className="muted">{new Date(f.modified).toLocaleString('en-GB')}</td>
                <td><button className="btn" onClick={() => props.onOpenFile(f.name)}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {samples.length > 0 && (
        <section className="cards">
          <h2>Bundled samples</h2>
          <p className="muted">They are copied to the plans folder before opening; the originals are not changed.</p>
          <table className="file-table">
            <tbody>
              {samples.map((f) => (
                <tr key={f.name}>
                  <td className="ellipsis" title={f.name}>{f.name}</td>
                  <td className="muted">{(f.size / 1024).toFixed(0)} KB</td>
                  <td />
                  <td><button className="btn" onClick={() => props.onOpenSample(f.name)} title="Opens a copy of the sample to explore or practise; the original sample stays as it is.">Open a copy</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
