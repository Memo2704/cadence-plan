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
        <button className="btn primary" onClick={props.onCreate} title="Crea un proyecto vacío. Se guarda en la carpeta de proyectos al usar Archivo → Guardar."><Icon name="plus" /> Nuevo proyecto</button>
        <button
          className="btn"
          onClick={() => upload.current?.click()}
          title={'Abre un archivo de tu equipo.\n.pod: ProjectLibre / OpenProj · .mpp: Microsoft Project · .xml: Microsoft Project XML.\nSe copia a la carpeta de proyectos; el archivo original no se modifica.'}
        >
          <Icon name="upload" /> Subir .pod, .mpp o .xml…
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
          <h2 id="recovery-title">Trabajo sin guardar recuperable</h2>
          <p className="muted">
            Copias automáticas de proyectos que tenían cambios sin guardar cuando se cerró la aplicación. «Recuperar» abre la copia como un archivo nuevo en la carpeta de proyectos; tu archivo original no se toca.
          </p>
          <table className="file-table">
            <tbody>
              {recovery.map((f) => (
                <tr key={f.name}>
                  <td className="ellipsis" title={f.name}>{f.name}</td>
                  <td className="muted">{new Date(f.modified).toLocaleString('es')}</td>
                  <td>
                    <button
                      className="btn"
                      title="Borra esta copia de recuperación. No afecta a tus archivos guardados."
                      onClick={() =>
                        props.run(async () => {
                          await api.discardRecovery(f.name);
                          await refresh();
                        })
                      }
                    >
                      Descartar
                    </button>
                  </td>
                  <td><button className="btn primary" onClick={() => props.onOpenRecovery(f.name)} title="Abre la copia con los cambios que no se habían guardado.">Recuperar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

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
                  <td><button className="btn" onClick={() => props.onOpenSample(f.name)} title="Abre una copia del ejemplo para explorarlo o practicar; el ejemplo original queda intacto.">Abrir copia</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
