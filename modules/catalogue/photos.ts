import type { Payload } from 'payload';
import sharp from 'sharp';
import { AppError } from '@/lib/errors';
import { withTx } from '@/lib/tx';

// Product photos in bulk (client request, 31 Dec): a file named after a size's reference goes to its product's
// photos. "GDP.jpg" is the photo of reference GDP; "GDP_1.jpg", "GDP_2.jpg"… are its photos in that order.

const EXTENSION = /\.(jpe?g|png|webp|avif)$/i;
/** Below the 20 MB a request may carry (next.config.ts, nginx). */
const MAX_BYTES = 15 * 1024 * 1024;

type PhotoFile = { name: string; size: number };
/** `add`, `replace` (the product has a photo of that name) and `same` (that very file is there) have a product. */
export type PhotoMatch =
  | { status: 'add' | 'replace' | 'same'; product: { id: string; name: string }; sku: string; number: number; key: string }
  | { status: 'format' | 'size' | 'unknown' | 'duplicate' };

const idOf = (v: unknown) => (typeof v === 'object' && v ? (v as { id: string }).id : String(v));
/** macOS writes "é" in file names as two characters; the case of a file name is not reliable either. */
const fold = (s: string) => s.normalize('NFC').trim().toLowerCase();
const keyOf = (sku: string, number: number) => (number ? `${sku}_${number}` : sku);

/** Which product each file belongs to, in the order given; nothing is written. */
export async function matchPhotos(payload: Payload, files: PhotoFile[]): Promise<PhotoMatch[]> {
  const opts = { limit: 0, depth: 0, overrideAccess: true } as const;
  const { docs: variants } = await payload.find({ collection: 'variants', ...opts, select: { sku: true, product: true } });
  const bySku = new Map<string, typeof variants>();
  for (const v of variants) bySku.set(fold(v.sku), [...(bySku.get(fold(v.sku)) ?? []), v]);
  const find = (sku: string) => {
    const found = bySku.get(fold(sku)) ?? [];
    return found.length > 1 ? found.find((v) => v.sku === sku) : found[0];
  };

  const seen = new Set<string>();
  const named = files.map(({ name, size }) => {
    if (!EXTENSION.test(name)) return 'format' as const;
    if (size === 0 || size > MAX_BYTES) return 'size' as const;
    const stem = name.replace(EXTENSION, '').normalize('NFC').trim();
    // The whole name first: a reference may itself end in "_1".
    const numbered = /^(.+)_(\d+)$/.exec(stem);
    const whole = find(stem);
    const variant = whole ?? (numbered ? find(numbered[1]) : undefined);
    if (!variant) return 'unknown' as const;
    const number = whole || !numbered ? 0 : Number(numbered[2]);
    const key = keyOf(variant.sku, number);
    if (seen.has(key)) return 'duplicate' as const;
    seen.add(key);
    return { product: idOf(variant.product), sku: variant.sku, number, key, size };
  });

  const ids = [...new Set(named.flatMap((n) => (typeof n === 'string' ? [] : [n.product])))];
  const { docs: products } = await payload.find({ collection: 'products', ...opts, locale: 'fr', where: { id: { in: ids } }, select: { name: true, images: true } });
  const { docs: media } = await payload.find({ collection: 'media', ...opts, where: { id: { in: products.flatMap((p) => (p.images ?? []).map(idOf)) } }, select: { importName: true, importSize: true } });
  const productById = new Map(products.map((p) => [p.id, p]));
  const mediaById = new Map(media.map((m) => [m.id, m]));
  return named.map((n) => {
    if (typeof n === 'string') return { status: n };
    const product = productById.get(n.product);
    if (!product) return { status: 'unknown' };
    const there = (product.images ?? []).map((i) => mediaById.get(idOf(i))).find((m) => m?.importName === n.key);
    const status = !there ? 'add' : there.importSize === n.size ? 'same' : 'replace';
    return { status, product: { id: product.id, name: product.name }, sku: n.sku, number: n.number, key: n.key };
  });
}

/** A HEIC renamed ".jpg" would be stored, then shown by no browser: the content decides, not the name. */
async function assertPhoto(data: Buffer) {
  const { format, compression } = await sharp(data).metadata().catch(() => ({ format: undefined, compression: undefined }));
  if (!['jpeg', 'png', 'webp'].includes(format ?? '') && compression !== 'av1') throw new AppError('VALIDATION', 'unreadable');
}

/**
 * Adds one photo to its product, found again from the file's name. A photo imported before under that name is
 * replaced where it stands (the old one stays in the library: another page may use it); a new one goes before the
 * photos of the same reference with a higher number, otherwise last. Photos added by hand and their order are kept.
 */
export async function attachPhoto(payload: Payload, file: File) {
  const [match] = await matchPhotos(payload, [file]);
  if (!('product' in match)) throw new AppError('VALIDATION', match.status);
  if (match.status === 'same') return match;
  const data = Buffer.from(await file.arrayBuffer());
  await assertPhoto(data);

  await withTx(payload, async ({ req }) => {
    const opts = { req, depth: 0, locale: 'fr', overrideAccess: true } as const;
    const photo = await payload
      .create({
        collection: 'media',
        data: { alt: match.product.name, importName: match.key, importSize: file.size },
        file: { data, name: file.name.normalize('NFC'), mimetype: file.type, size: file.size },
        ...opts,
      })
      .catch((error: unknown) => {
        // By name: the production build holds two copies of Payload's error classes, so `instanceof` misses it.
        throw error instanceof Error && error.name === 'FileUploadError' ? new AppError('VALIDATION', 'unreadable') : error;
      });
    const product = await payload.findByID({ collection: 'products', id: match.product.id, select: { images: true }, ...opts });
    const images = (product.images ?? []).map(idOf);
    const { docs } = await payload.find({ collection: 'media', where: { id: { in: images } }, limit: 0, select: { importName: true }, ...opts });
    const names = new Map(docs.map((m) => [m.id, m.importName ?? '']));
    const numberOf = (id: string) => {
      const name = names.get(id) ?? '';
      return name.startsWith(`${match.sku}_`) ? Number(name.slice(match.sku.length + 1)) : 0;
    };
    const old = images.findIndex((id) => names.get(id) === match.key);
    const next = images.findIndex((id) => numberOf(id) > match.number);
    if (old >= 0) images[old] = photo.id;
    else images.splice(next < 0 ? images.length : next, 0, photo.id);
    await payload.update({ collection: 'products', id: match.product.id, data: { images }, ...opts });
  });
  return match;
}
