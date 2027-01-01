import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { garmentExtractKey, WorkspaceError, type CommerceGateway } from '@zimage/domain';
import { normalizeReferenceUploadFile, withReferenceImage } from '@/gateways/reference-upload-file';
import { prepareGarmentUpload } from '@/gateways/garment-upload';
import { preferFirstProof, promotePhoto } from './groups';
import { garmentVersion, moved, titleFor, type Form, type Change, type Photo } from './draft';

type Role = Photo['role'];
export const countRole = (form: Form, role: Role) => form.photos.filter((p) => p.role === role).length;
export function uploadLimit(form: Form, role: Role) {
  if (role === 'logo') return Math.min(1, 10 - countRole(form, 'product'));
  if (role === 'background') return 1;
  if (role === 'style') return form.tool === 'clone' ? 20 : 10 - Math.max(1, countRole(form, 'product'));
  if (form.tool === 'apparel-catalog') return 10 - countRole(form, 'logo');
  if (form.tool === 'detail') return Math.min(6, 10 - countRole(form, 'style'));
  return 6;
}
export const messageOf = (err: unknown, fallback = '操作失败，请稍后重试。') =>
  err instanceof WorkspaceError
    ? err.safe.message
    : err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message)
      ? err.message
      : fallback;

async function validateLogo(file: File) {
  const ok = await withReferenceImage(file, (image, w, h, mime) => {
    if (mime !== 'image/png') return false;
    const canvas = document.createElement('canvas');
    // Scan strips to avoid making another full-size copy of a large PNG.
    canvas.width = w;
    canvas.height = Math.min(h, 128);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    let visible = false,
      transparent = false;
    for (let y = 0; y < h; y += 128) {
      const rows = Math.min(h - y, 128);
      ctx.clearRect(0, 0, w, rows);
      ctx.drawImage(image, 0, y, w, rows, 0, 0, w, rows);
      const { data } = ctx.getImageData(0, 0, w, rows);
      for (let i = 3; i < data.length; i += 4) {
        visible ||= data[i]! > 0;
        transparent ||= data[i]! < 255;
        if (visible && transparent) return true;
      }
    }
    return false;
  });
  if (!ok) throw Error('请上传有可见图案和透明背景的 PNG Logo。');
}

export type EnsureSession = (title: string, requestId: string) => Promise<string>;
export type Uploads = ReturnType<typeof useUploads>;
export function useUploads(
  gateway: CommerceGateway,
  current: MutableRefObject<Form>,
  change: Change,
  ensure: EnsureSession,
  offerFirst = false,
) {
  // Upload may outlive a permission request or a route change. Never write
  // an empty draft or upgrade the user's choice after the first upload.
  const initialGateway = useRef(gateway);
  const allowed = useRef(false);
  const decided = useRef(false);
  useLayoutEffect(() => {
    allowed.current = offerFirst && gateway === initialGateway.current;
    return () => {
      allowed.current = false;
    };
  }, [gateway, offerFirst]);
  const files = useRef(new Map<string, File>());
  const jobs = useRef<Photo[]>([]);
  const active = useRef(0),
    alive = useRef(true);
  const session = useRef<Promise<string> | undefined>(undefined);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const sessionId = useCallback(async () => {
    const draft = current.current;
    if (draft.sessionId) return draft.sessionId;
    session.current ??= ensure(titleFor(draft), draft.id)
      .then((id) => {
        if (alive.current && current.current.id === draft.id) change((form) => ({ ...form, sessionId: id }));
        return id;
      })
      .catch((err) => {
        session.current = undefined;
        throw err;
      });
    return session.current;
  }, [current, change, ensure]);

  function setPhoto(key: string, patch: Partial<Photo>) {
    if (!alive.current || !current.current.photos.some((p) => p.key === key)) return;
    change((d) => ({ ...d, photos: d.photos.map((p) => (p.key === key ? { ...p, ...patch } : p)) }));
  }
  async function perform(photo: Photo) {
    const file = files.current.get(photo.key);
    const isCurrent = () =>
      alive.current &&
      current.current.photos.some((p) => p.key === photo.key) &&
      files.current.get(photo.key) === file;
    if (!file || !isCurrent()) return;
    try {
      const garment = current.current.tool === 'apparel-catalog' && photo.role === 'product';
      const prepared = await (garment
        ? prepareGarmentUpload(file, isCurrent)
        : normalizeReferenceUploadFile(file));
      if (photo.role === 'logo') await validateLogo(prepared);
      if (!isCurrent()) return;
      const id = await sessionId();
      if (!isCurrent()) return;
      const refId = await gateway.upload(
        id,
        { file: prepared, name: prepared.name, mimeType: prepared.type, size: prepared.size },
        current.current.uploadGroupId,
      );
      if (!isCurrent()) return;
      files.current.delete(photo.key);
      change((d) => {
        const target = d.photos.find((p) => p.key === photo.key);
        if (!target) return d;
        const ready = { ...target, id: refId, error: undefined, ...(garment && { name: prepared.name }) };
        const next = { ...d, photos: d.photos.map((p) => (p === target ? ready : p)) };
        if (decided.current || target.role !== 'product' || target.extract || target.purpose === 'excluded')
          return next;
        decided.current = true;
        if (
          !allowed.current ||
          d.photos.some((p) => p.role === 'product' && p.id && !p.extract) ||
          !preferFirstProof(next, ready)
        )
          return next;
        return { ...next, retouchMode: 'first' };
      });
    } catch (error) {
      if (isCurrent()) setPhoto(photo.key, { error: messageOf(error, '上传失败，请重试这一张。') });
    }
  }
  function run() {
    while (active.current < 2 && jobs.current.length && alive.current) {
      const job = jobs.current.shift()!;
      active.current++;
      void perform(job).finally(() => {
        active.current--;
        run();
      });
    }
  }
  function release(key: string) {
    const source = current.current.photos.find((p) => p.key === key);
    files.current.delete(key);
    if (source?.id)
      for (const photo of current.current.photos)
        if (photo.extract?.id === source.id) files.current.delete(photo.key);
  }
  function choose(
    role: Role,
    list: File[],
    replace?: string,
    detail?: { extract: NonNullable<Photo['extract']>; focus: boolean },
  ) {
    if (!alive.current || !list.length) return false;
    const draft = current.current;
    if (replace && !draft.photos.some((p) => p.key === replace && p.role === role)) return false;
    if (detail) {
      const { extract } = detail;
      const parent = draft.photos.find((p) => p.role === 'product' && p.id === extract.id);
      if (
        draft.tool !== 'apparel-catalog' ||
        draft.apparel.legacyCamera ||
        garmentVersion(draft) < 8 ||
        !parent ||
        parent.garmentView === 'detail' ||
        parent.error ||
        parent.extract ||
        parent.purpose === 'excluded' ||
        draft.photos.some((p) => p.extract && garmentExtractKey(p.extract) === garmentExtractKey(extract))
      )
        return false;
    }
    const room = replace ? 1 : uploadLimit(draft, role) - countRole(draft, role);
    if (list.length > room) {
      setNotice(
        room > 0 ? '本栏还可添加 ' + room + ' 张，请重新选择。' : '已达到数量上限，请先移除一张图片。',
      );
      return false;
    }
    setNotice('');
    const added = list.map((file) => {
      const photo: Photo = { key: crypto.randomUUID(), role, name: file.name };
      if (detail) {
        photo.garmentView = 'detail';
        photo.extract = detail.extract;
      } else if (replace && draft.photos.find((p) => p.key === replace)?.extract)
        photo.garmentView = 'detail';
      files.current.set(photo.key, file);
      return photo;
    });
    if (replace) release(replace);
    change((d) => ({
      ...d,
      ...(detail?.focus &&
        d.apparel.selected.includes('fabric') && { apparel: { ...d.apparel, fabricFocus: detail.extract } }),
      photos: replace ? d.photos.map((p) => (p.key === replace ? added[0]! : p)) : [...d.photos, ...added],
    }));
    jobs.current.push(...added);
    run();
    return true;
  }
  function remove(key: string) {
    release(key);
    change((d) => ({ ...d, photos: d.photos.filter((p) => p.key !== key) }));
  }
  function retry(photo: Photo) {
    if (!files.current.has(photo.key) || !current.current.photos.find((p) => p.key === photo.key)?.error)
      return;
    setPhoto(photo.key, { error: undefined });
    jobs.current.push(photo);
    run();
  }
  function move(role: Role, index: number, to: number) {
    change((d) => {
      const ordered = moved(
        d.photos.filter((p) => p.role === role),
        index,
        to,
      );
      let i = 0;
      return { ...d, photos: d.photos.map((p) => (p.role === role ? ordered[i++]! : p)) };
    });
  }
  return {
    choose,
    addDetail: (file: File, extract: NonNullable<Photo['extract']>, focus: boolean) =>
      choose('product', [file], undefined, { extract, focus }),
    promote: (key: string) => change((d) => promotePhoto(d, key)),
    remove,
    retry,
    move,
    sessionId,
    notice,
    gateway,
    setPhoto,
    canRetry: (key: string) => files.current.has(key),
  };
}

export async function importPicture(value: string) {
  if (!/^https:\/\/[^\s]+$/i.test(value.trim())) throw Error('请填写公开 HTTPS 图片或商品页链接。');
  const response = await fetch('/api/commerce/import-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: value.trim() }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Error((body?.message || '链接导入失败。') + ' 已保留链接，可手动上传。');
  }
  const blob = await response.blob();
  const source = response.headers.get('x-source-url');
  const kind = response.headers.get('x-import-source');
  const fromPage = kind ? kind === 'page' : Boolean(source && source !== value.trim());
  return { file: new File([blob], fromPage ? '网页提取图' : '图片直链', { type: blob.type }), fromPage };
}
