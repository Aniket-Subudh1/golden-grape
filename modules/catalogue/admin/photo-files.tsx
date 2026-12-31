'use client';

import { toast, useTranslation } from '@payloadcms/ui';
import { ImageUp, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { checkPhotos, importPhoto } from '../actions';
import type { PhotoMatch } from '../photos';

// The photo part of the Import / Export page (components/admin/import-export.tsx): photos named after a reference,
// matched to their products, then sent one by one. Files without a product stay listed with the reason.

type Lang = 'fr' | 'en' | 'de' | 'pt';
type Row = { file: File; match: PhotoMatch; status: PhotoMatch['status'] | 'done' | 'unreadable' | 'failed' };

const TEXT = {
  fr: {
    title: 'Importer les photos des produits',
    intro: 'Nommez chaque photo avec la référence (SKU) du produit : « GDP.jpg », ou « GDP_1.jpg », « GDP_2.jpg »… pour plusieurs photos, dans cet ordre. Elles rejoignent « Photos et texte » du produit. Les photos déjà en place restent ; une photo importée à nouveau sous le même nom remplace l’ancienne. JPG, PNG, WebP ou AVIF, 15 Mo au plus par photo.',
    choose: 'Choisir les photos',
    matched: (n: number, p: number) => `${n} photo${n > 1 ? 's' : ''} à importer pour ${p} produit${p > 1 ? 's' : ''}.`,
    problems: (n: number) => `${n} fichier${n > 1 ? 's' : ''} non importé${n > 1 ? 's' : ''} : voir la raison dans la liste.`,
    import: 'Importer les photos',
    progress: (d: number, t: number) => `Import en cours… ${d} / ${t}. Gardez cette page ouverte.`,
    done: (n: number) => `Import terminé : ${n} photo${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}.`,
    file: 'Fichier',
    product: 'Produit',
    state: 'État',
    status: { add: 'À ajouter', replace: 'Remplacera l’ancienne', same: 'Déjà en place', done: 'Importée', format: 'Format non pris en charge', size: 'Fichier vide ou de plus de 15 Mo', unknown: 'Aucun produit avec cette référence', duplicate: 'Même nom qu’un autre fichier choisi', unreadable: 'Photo illisible', failed: 'Échec de l’envoi : importez à nouveau' },
    forbidden: 'Session expirée ou accès refusé. Reconnectez-vous.',
    error: 'Opération impossible. Réessayez.',
  },
  en: {
    title: 'Import product photos',
    intro: 'Name each photo after the product’s reference (SKU): “GDP.jpg”, or “GDP_1.jpg”, “GDP_2.jpg”… for several photos, in that order. They join the product’s “Photos and text”. Photos already there stay; a photo imported again under the same name replaces the old one. JPG, PNG, WebP or AVIF, 15 MB at most per photo.',
    choose: 'Choose the photos',
    matched: (n: number, p: number) => `${n} photo${n > 1 ? 's' : ''} to import for ${p} product${p > 1 ? 's' : ''}.`,
    problems: (n: number) => `${n} file${n > 1 ? 's' : ''} not imported: see the reason in the list.`,
    import: 'Import the photos',
    progress: (d: number, t: number) => `Importing… ${d} / ${t}. Keep this page open.`,
    done: (n: number) => `Import finished: ${n} photo${n > 1 ? 's' : ''} added.`,
    file: 'File',
    product: 'Product',
    state: 'State',
    status: { add: 'To add', replace: 'Will replace the old one', same: 'Already there', done: 'Imported', format: 'Format not supported', size: 'Empty file or over 15 MB', unknown: 'No product with this reference', duplicate: 'Same name as another chosen file', unreadable: 'Unreadable photo', failed: 'Not sent: import again' },
    forbidden: 'Session expired or access refused. Sign in again.',
    error: 'Could not do that. Try again.',
  },
  de: {
    title: 'Produktfotos importieren',
    intro: 'Benennen Sie jedes Foto nach der Artikelnummer (SKU) des Produkts: „GDP.jpg“ oder „GDP_1.jpg“, „GDP_2.jpg“… für mehrere Fotos, in dieser Reihenfolge. Sie erscheinen beim Produkt unter „Fotos und Text“. Vorhandene Fotos bleiben; ein erneut unter demselben Namen importiertes Foto ersetzt das alte. JPG, PNG, WebP oder AVIF, höchstens 15 MB pro Foto.',
    choose: 'Fotos wählen',
    matched: (n: number, p: number) => `${n} Foto${n > 1 ? 's' : ''} für ${p} Produkt${p > 1 ? 'e' : ''} zu importieren.`,
    problems: (n: number) => `${n} Datei${n > 1 ? 'en' : ''} nicht importiert: Grund siehe Liste.`,
    import: 'Fotos importieren',
    progress: (d: number, t: number) => `Import läuft… ${d} / ${t}. Lassen Sie diese Seite geöffnet.`,
    done: (n: number) => `Import beendet: ${n} Foto${n > 1 ? 's' : ''} hinzugefügt.`,
    file: 'Datei',
    product: 'Produkt',
    state: 'Status',
    status: { add: 'Wird hinzugefügt', replace: 'Ersetzt das alte Foto', same: 'Schon vorhanden', done: 'Importiert', format: 'Format nicht unterstützt', size: 'Leere Datei oder über 15 MB', unknown: 'Kein Produkt mit dieser Artikelnummer', duplicate: 'Gleicher Name wie eine andere gewählte Datei', unreadable: 'Foto nicht lesbar', failed: 'Nicht gesendet: erneut importieren' },
    forbidden: 'Sitzung abgelaufen oder Zugriff verweigert. Bitte neu anmelden.',
    error: 'Das ging nicht. Bitte erneut versuchen.',
  },
  pt: {
    title: 'Importar as fotos dos produtos',
    intro: 'Dê a cada foto o nome da referência (SKU) do produto: «GDP.jpg», ou «GDP_1.jpg», «GDP_2.jpg»… para várias fotos, por esta ordem. Ficam em «Fotos e texto» do produto. As fotos já existentes mantêm-se; uma foto importada de novo com o mesmo nome substitui a antiga. JPG, PNG, WebP ou AVIF, 15 MB no máximo por foto.',
    choose: 'Escolher as fotos',
    matched: (n: number, p: number) => `${n} foto${n > 1 ? 's' : ''} a importar para ${p} produto${p > 1 ? 's' : ''}.`,
    problems: (n: number) => `${n} ficheiro${n > 1 ? 's' : ''} não importado${n > 1 ? 's' : ''}: veja o motivo na lista.`,
    import: 'Importar as fotos',
    progress: (d: number, t: number) => `A importar… ${d} / ${t}. Mantenha esta página aberta.`,
    done: (n: number) => `Importação concluída: ${n} foto${n > 1 ? 's' : ''} adicionada${n > 1 ? 's' : ''}.`,
    file: 'Ficheiro',
    product: 'Produto',
    state: 'Estado',
    status: { add: 'A adicionar', replace: 'Vai substituir a antiga', same: 'Já existe', done: 'Importada', format: 'Formato não suportado', size: 'Ficheiro vazio ou com mais de 15 MB', unknown: 'Nenhum produto com esta referência', duplicate: 'Mesmo nome que outro ficheiro escolhido', unreadable: 'Foto ilegível', failed: 'Não enviada: importe de novo' },
    forbidden: 'Sessão expirada ou acesso recusado. Inicie sessão de novo.',
    error: 'Não foi possível. Tente de novo.',
  },
};

const isPending = (r: Row) => r.status === 'add' || r.status === 'replace' || r.status === 'failed';
const isGood = (r: Row) => r.status === 'add' || r.status === 'replace' || r.status === 'same' || r.status === 'done';

export default function PhotoFiles() {
  const { i18n } = useTranslation();
  const lang = (i18n.language in TEXT ? i18n.language : 'fr') as Lang;
  const t = TEXT[lang];
  const [rows, setRows] = useState<Row[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number; added: number; finished: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(files: File[]) {
    if (!files.length) return;
    setRows([]);
    setProgress(null);
    setBusy(true);
    try {
      const res = await checkPhotos(null, { files: files.map((f) => ({ name: f.name, size: f.size })) });
      if (!res.ok) return void toast.error(res.error === 'FORBIDDEN' ? t.forbidden : t.error);
      const found = res.data.map((match, i): Row => ({ file: files[i], match, status: match.status }));
      // What needs attention first; the rest stays in the order of the files.
      setRows([...found.filter((r) => !isGood(r)), ...found.filter(isGood)]);
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    const todo = rows.filter(isPending);
    const state = { done: 0, total: todo.length, added: 0, finished: false };
    setBusy(true);
    setProgress(state);
    try {
      for (const row of todo) {
        const data = new FormData();
        data.set('file', row.file);
        // A lost connection fails this photo only: it is listed, and importing again sends what is missing.
        const res = await importPhoto(null, data).catch(() => null);
        if (res && !res.ok && res.error === 'FORBIDDEN') return void toast.error(t.forbidden);
        const reason = res && !res.ok && res.message && res.message in t.status ? (res.message as Row['status']) : 'failed';
        const status = res?.ok ? (res.data.status === 'same' ? 'same' : 'done') : reason;
        setRows((all) => all.map((r) => (r.file === row.file ? { ...r, status } : r)));
        Object.assign(state, { done: state.done + 1, added: state.added + (status === 'done' ? 1 : 0) });
        setProgress({ ...state });
      }
      setProgress({ ...state, finished: true });
    } finally {
      setBusy(false);
    }
  }

  const pending = rows.filter(isPending);
  const problems = rows.filter((r) => !isGood(r)).length;
  const products = new Set(pending.map((r) => ('product' in r.match ? r.match.product.id : '')));

  return (
    <section className="gg-card gg-io">
      <header className="gg-card__head">
        <div>
          <h2>{t.title}</h2>
          <p>{t.intro}</p>
        </div>
      </header>
      <div className="gg-io__body">
        <div className="gg-actions">
          <label className={pending.length ? 'gg-btn' : 'gg-btn gg-btn--primary'}>
            <ImageUp />
            <span>{t.choose}</span>
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              disabled={busy}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = ''; // the same files can be chosen again after a correction
                void choose(files);
              }}
            />
          </label>
          {pending.length > 0 && (
            <button type="button" className="gg-btn gg-btn--primary" disabled={busy} onClick={() => void run()}>
              <Upload />
              <span>{t.import}</span>
            </button>
          )}
        </div>

        {progress && (
          <div className="gg-io__progress" role="status">
            <div className="gg-io__bar">
              <span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
            </div>
            <p className="gg-io__note">{progress.finished ? t.done(progress.added) : t.progress(progress.done, progress.total)}</p>
          </div>
        )}
        {!progress && pending.length > 0 && <p className="gg-io__note">{t.matched(pending.length, products.size)}</p>}
        {problems > 0 && <p className="gg-io__note gg-io__note--bad">{t.problems(problems)}</p>}
        {rows.length > 0 && (
          <div className="gg-stock__table gg-io__map">
            <table>
              <thead>
                <tr>
                  <th>{t.file}</th>
                  <th>{t.product}</th>
                  <th>{t.state}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="gg-io__on">
                    <td>{r.file.name}</td>
                    <td>{'product' in r.match && <Link href={`/admin/collections/products/${r.match.product.id}`} target="_blank">{r.match.product.name}</Link>}</td>
                    <td className={isGood(r) ? undefined : 'gg-io__note--bad'}>{t.status[r.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
