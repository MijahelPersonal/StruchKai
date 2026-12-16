import { useEffect, useState } from 'react';
type Item = {
  chapterId: string;
  title: string;
  number: number | null;
  language: string;
  page: number;
};
export function ContinueReading() {
  const [items, setItems] = useState<Item[]>([]),
    [message, setMessage] = useState(''),
    [revision, setRevision] = useState(0);
  useEffect(
    () =>
      window.struchkaiWindows?.onProgressChanged?.((kind) => {
        if (kind === 'reading') setRevision((v) => v + 1);
      }),
    [],
  );
  useEffect(() => {
    let active = true;
    void window.struchkaiAuth
      ?.run('reader-history')
      .then((reply) => {
        if (!active) return;
        if (reply.error) {
          setMessage(reply.error);
          return;
        }
        if (Array.isArray(reply.data))
          setItems(
            reply.data.filter(
              (v): v is Item =>
                Boolean(v) &&
                typeof v === 'object' &&
                typeof v.chapterId === 'string' &&
                typeof v.title === 'string' &&
                typeof v.page === 'number',
            ),
          );
      })
      .catch(() => {
        if (active) setMessage('No se pudo consultar la lectura');
      });
    return () => {
      active = false;
    };
  }, [revision]);
  if (!items.length)
    return (
      <section
        className="continue-reading empty-reading"
        aria-label="Continuar leyendo"
      >
        <strong>Continuar leyendo</strong>
        <span>Tus capítulos aparecerán aquí.</span>
        <button onClick={() => setRevision(revision + 1)}>
          Actualizar lecturas
        </button>
        {message && <p role="status">{message}</p>}
      </section>
    );

  return (
    <section className="continue-reading" aria-label="Continuar leyendo">
      <header>
        <h3>Continuar leyendo</h3>
        <button onClick={() => setRevision(revision + 1)}>
          Actualizar lecturas
        </button>
      </header>
      {message && <p role="status">{message}</p>}
      {!items.length ? (
        <p>Tus capítulos leídos aparecerán aquí.</p>
      ) : (
        <ul className="reading-list">
          {items.map((item) => (
            <li key={item.chapterId}>
              <strong>{item.title}</strong>
              <span>
                Capítulo {item.number ?? 'sin número'} · {item.language} ·
                Página {item.page + 1}
              </span>
              <button
                onClick={() =>
                  void window.struchkaiWindows
                    ?.open({
                      kind: 'reader',
                      chapterId: item.chapterId,
                      title: item.title,
                      ...(item.number === null ? {} : { number: item.number }),
                      language: item.language,
                    })
                    .then((reply) =>
                      setMessage(reply.error ?? 'Lector abierto'),
                    )
                }
              >
                Continuar capítulo
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
