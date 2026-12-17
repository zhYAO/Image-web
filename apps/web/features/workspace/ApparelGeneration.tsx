'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ArrowLeft, Download, Maximize2, PanelsTopLeft, Pencil } from 'lucide-react';
import type { GenerationBatch } from '@zimage/domain';
import { ImageGallery, PreviewImage } from '@/features/controls/PreviewImage';
import { VisibleAsset } from './WorkspaceTimeline';
import s from './apparel-generation.module.css';

export type ApparelSource = { name: string; href: string; shooting?: string; prompt: string };
export type ApparelSubmission = { source: ApparelSource; files: File[] };

function Original({ file }: { file: File }) {
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  const mount = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div ref={mount} className={s.original}>
    {preview?.file === file && <PreviewImage src={preview.url} alt="商品原图" />}
  </div>;
}

/** A focused view of the completed single image. The session still owns
 * generation, download and retry, including all pending or partial results. */
export default function ApparelGeneration({ batch, submission, onEdit, onTimeline, onDownload, resolveAssetUrl }: {
  batch: GenerationBatch;
  submission: ApparelSubmission;
  onEdit: () => void;
  onTimeline: () => void;
  onDownload: (batch: GenerationBatch) => void;
  resolveAssetUrl?: (id: string, refresh?: boolean) => Promise<string | undefined>;
}) {
  const { source, files } = submission;
  const [index, setIndex] = useState(0);
  const asset = batch.assets[0]!;
  const original = files[index];
  const summary = (source.prompt === batch.prompt && source.shooting?.trim()) || batch.prompt;
  return <section className={s.view} aria-label="服装图片生成结果">
    <header>
      <div>
        <h1>{source.name} · 成图</h1>
        <p>{batch.config.aspectRatio}　·　{batch.config.resolution}　·　已完成</p>
      </div>
      <button type="button" onClick={onEdit}><Pencil size={16} />修改描述</button>
      <button type="button" className={s.primary} onClick={() => onDownload(batch)}><Download size={17} />下载原图</button>
    </header>
    <div className={s.content}>
      <aside>
        {original && <>
          <h2>商品原图</h2>
          <Original file={original} />
          {files.length > 1 && <div className={s.indices} role="group" aria-label="切换原图">
            {files.map((file, i) => <button key={i} title={file.name} type="button"
              aria-label={'查看原图 ' + (i + 1)} aria-pressed={i === index} onClick={() => setIndex(i)}>{i + 1}</button>)}
          </div>}
          <hr />
        </>}
        <h2>画面要求</h2>
        <p className={s.description}>{summary}</p>
        <Link href={source.href}><ArrowLeft size={16} />返回服装方案</Link>
        <div className={s.more}>
          <Link href="/workspace"><PanelsTopLeft size={16} />回到工作台</Link>
          <button type="button" onClick={onTimeline}>查看会话</button>
        </div>
      </aside>
      <div className={s.result}>
        <ImageGallery>
          <VisibleAsset id={asset.id} initialUrl={asset.url} alt="服装成图" resolveAssetUrl={resolveAssetUrl} />
        </ImageGallery>
        <span aria-hidden="true"><Maximize2 size={18} /></span>
      </div>
    </div>
  </section>;
}
