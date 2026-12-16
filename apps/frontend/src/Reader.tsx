import { useEffect, useRef, useState } from 'react';
import type { MediaWindowRequest } from '@struchkai/contracts';
type Chapter = {
  chapterId: string;
  pageCount: number;
  page: number;
  credits: string[];
  language: string | null;
  externalUrl: string | null;
};
export function Reader({ context }: { context: MediaWindowRequest }) {
  const [chapter, setChapter] = useState<Chapter | null>(null),
    [page, setPage] = useState(0),
    [image, setImage] = useState(''),
    [message, setMessage] = useState(''),
    [revision, setRevision] = useState(0);
  const [imageKey, setImageKey] = useState('');
  const saveRef = useRef<() => Promise<void>>(async () => {});
  useEffect(
    () => window.struchkaiWindows?.onClosing(() => saveRef.current()),
    [],
  );
  useEffect(() => {
    let live = true;
    setChapter(null);
    setImage('');
    if (!context.chapterId) {
      setMessage('Selecciona un capítulo desde una ficha MangaDex.');
      return;
    }
    setMessage('Consultando capítulo…');
    void window.struchkaiAuth
      ?.run('reader-chapter', context.chapterId)
      .then((reply) => {
        if (!live) return;
        if (reply.error || !reply.data) {
          setMessage(reply.error ?? 'Capítulo no disponible');
          return;
        }
        const c = reply.data as Chapter;
        setChapter(c);
        setPage(Math.min(c.page, Math.max(0, c.pageCount - 1)));
        setMessage(
          c.externalUrl
            ? 'Este capítulo se lee en el sitio oficial del editor.'
            : c.pageCount
              ? ''
              : 'El proveedor no ofrece páginas para este capítulo.',
        );
      })
      .catch(() => {
        if (live) setMessage('No se pudo consultar el capítulo.');
      });
    return () => {
      live = false;
    };
  }, [context.chapterId, revision]);
  useEffect(() => {
    let live = true;
    setImage('');
    if (!chapter?.pageCount) return;
    setMessage('Cargando página…');
    void window.struchkaiAuth
      ?.run('reader-page', { chapterId: chapter.chapterId, page })
      .then((reply) => {
        if (!live) return;
        if (reply.error || !reply.data) {
          setMessage(reply.error ?? 'Página no disponible');
          return;
        }
        const data = reply.data as { image: string };
        if (!/^data:image\/(jpeg|png|webp);base64,/.test(data.image)) {
          setMessage('Formato no compatible');
          return;
        }
        setImage(data.image);
        setImageKey(chapter.chapterId + ':' + page);
        setMessage('');
      })
      .catch(() => {
        if (live) setMessage('Conexión interrumpida. Reintenta esta página.');
      });
    return () => {
      live = false;
    };
  }, [chapter, page, revision]);
  useEffect(() => {
    const save = async () => {
      if (
        chapter?.pageCount &&
        image &&
        imageKey === chapter.chapterId + ':' + page
      )
        await window.struchkaiAuth
          ?.run('reader-save', { chapterId: chapter.chapterId, page })
          .then((reply) => {
            if (reply.error) setMessage(reply.error);
          })
          .catch(() => setMessage('No se pudo guardar el progreso de lectura'));
    };
    saveRef.current = save;
    void save();
    return () => {
      saveRef.current = async () => {};
    };
  }, [chapter, page, image, imageKey]);
  return (
    <section aria-label="Lector de manga">
      <h2>Lectura de manga</h2>
      <p>
        Fuente: MangaDex · Idioma:{' '}
        {chapter?.language ?? context.language ?? 'No informado'}
      </p>
      <p>
        Créditos de grupos:{' '}
        {chapter?.credits.join(', ') || 'No informados por la fuente'}
      </p>
      <p role="status">{message}</p>
      {chapter?.externalUrl && (
        <button
          onClick={() =>
            void window.struchkaiAuth
              ?.run('reader-external', chapter.chapterId)
              .then((reply) => {
                if (reply.error) setMessage(reply.error);
              })
          }
        >
          Leer en el editor oficial
        </button>
      )}
      {chapter && chapter.pageCount > 0 && (
        <>
          <p>
            Página {page + 1} de {chapter.pageCount}
          </p>
          <button disabled={page <= 0} onClick={() => setPage(page - 1)}>
            Página anterior
          </button>
          <button
            disabled={page + 1 >= chapter.pageCount}
            onClick={() => setPage(page + 1)}
          >
            Página siguiente
          </button>
          <label>
            Ir a página{' '}
            <select
              value={page}
              onChange={(e) => setPage(Number(e.target.value))}
            >
              {Array.from({ length: chapter.pageCount }, (_, i) => (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          {image && imageKey === chapter.chapterId + ':' + page && (
            <img
              src={image}
              alt={'Página ' + (page + 1)}
              style={{ maxWidth: '100%', height: 'auto' }}
              onError={() =>
                setMessage('La imagen no se pudo decodificar. Reintenta.')
              }
            />
          )}
        </>
      )}
      <button onClick={() => setRevision(revision + 1)}>
        Reintentar capítulo y página
      </button>
    </section>
  );
}
