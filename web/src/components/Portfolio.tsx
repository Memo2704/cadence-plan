import { useEffect, useRef, useState } from 'react';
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
}

export function Portfolio(props: Props) {
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [samples, setSamples] = useState<FileEntry[]>([]);
  const upload = useRef<HTMLInputElement>(null);

  useEffect(() => {
    props.run(async () => {
      const [f, s] = await Promise.all([api.files(), api.samples()]);
      setFiles(f);
      setSamples(s);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open.length]);

  return (
    <div className="portfolio scroll">
      <div className="toolbar">
        <button className="btn primary" onClick={props.onCreate}>Nuevo proyecto</button>
        <button className="btn" onClick={() => upload.current?.click()}>Subir .pod, .mpp o .xml…</button>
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

      <section className="cards">
        <h2>Abiertos en esta sesión</h2>
        {props.open.length === 0 && <p className="muted">Ningún proyecto abierto.</p>}
        <div className="card-grid">
          {props.open.map((p) => (
            <button key={p.id} className={`card${p.id === props.activeId ? ' active' : ''}`} onClick={() => props.onActivate(p.id)}>
              <strong className="ellipsis" title={p.name}>{p.name}</strong>
              <span className="muted">{formatDate(p.start)} → {formatDate(p.finish)}</span>
              <span className="muted ellipsis">{p.file ?? 'Sin guardar'}{p.dirty ? ' · cambios sin guardar' : ''}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="cards">
        <h2>Carpeta de proyectos</h2>
        {files.length === 0 && <p className="muted">No hay archivos .pod en la carpeta de proyectos todavía.</p>}
        <table className="file-table">
          <tbody>
            {files.map((f) => (
              <tr key={f.name}>
                <td className="ellipsis" title={f.name}>{f.name}</td>
                <td className="muted">{(f.size / 1024).toFixed(0)} KB</td>
                <td className="muted">{new Date(f.modified).toLocaleString('es')}</td>
                <td><button className="btn" onClick={() => props.onOpenFile(f.name)}>Abrir</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {samples.length > 0 && (
        <section className="cards">
          <h2>Ejemplos incluidos</h2>
          <p className="muted">Se copian a la carpeta de proyectos antes de abrirse; los originales no se modifican.</p>
          <table className="file-table">
            <tbody>
              {samples.map((f) => (
                <tr key={f.name}>
                  <td className="ellipsis" title={f.name}>{f.name}</td>
                  <td className="muted">{(f.size / 1024).toFixed(0)} KB</td>
                  <td />
                  <td><button className="btn" onClick={() => props.onOpenSample(f.name)}>Abrir copia</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
