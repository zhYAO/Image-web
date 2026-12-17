'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { ChevronRight, ImageIcon, ImageUp, Info, MessageCircle, Upload } from 'lucide-react';
import {
  formatCredits, imageCreditItem, MAX_PRODUCT_REFERENCES, PRODUCT_SET_SHOTS, quoteCredits,
  type ProductSetSize, type SetGenerationSettings,
} from '@zimage/domain';
import { useCredits } from '@/features/credits/CreditsProvider';
import PublicExampleImage from './PublicExampleImage';
import styles from './product-set.module.css';

export const imageTypes = 'image/jpeg,image/png,image/webp';

export function useSetPrice(settings: SetGenerationSettings, count: ProductSetSize) {
  const credits = useCredits();
  if (!credits.present) return {};
  if (!credits.catalog?.enabled || !credits.wallet || credits.error) {
    return { warning: credits.error ?? (credits.catalog?.enabled === false ? '积分计费尚未启用' : '正在获取积分报价…'), refresh: credits.refresh };
  }
  try {
    const { totalMinor } = quoteCredits(credits.catalog, [imageCreditItem({ ...settings, count })]);
    return { total: formatCredits(totalMinor), unit: formatCredits(totalMinor / count),
      warning: totalMinor > credits.wallet.availableMinor ? '可用积分不足' : undefined, refresh: credits.refresh };
  } catch {
    return { warning: '当前规格暂无报价', refresh: credits.refresh };
  }
}

export function ShotExample({ index, priority }: { index: number; priority?: boolean }) {
  const shot = PRODUCT_SET_SHOTS[index]!;
  return <PublicExampleImage alt={`${shot.role}构图示例`} src={`/commerce/meitu-v1/kit-${shot.example}.webp`}
    width={560} height={480} loading={priority ? 'eager' : 'lazy'} draggable={false} />;
}

export function ProductSetStart({ settings, onFiles, onOther, onAdvanced, busy, error }: {
  settings: SetGenerationSettings;
  onFiles: (files: FileList) => void;
  onOther?: (mode: 'image' | 'chat') => void;
  onAdvanced?: () => void;
  busy?: boolean;
  error?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [issue, setIssue] = useState('');
  const price = useSetPrice(settings, 5);
  const compactPrice = useSetPrice(settings, 3);
  function accept(files: FileList) {
    if (busy || !files.length) return;
    if (files.length > MAX_PRODUCT_REFERENCES) {
      setIssue('一次最多选择 6 张同款商品图。');
      return;
    }
    setIssue('');
    onFiles(files);
  }
  return <section className={`${styles.set} ${styles.start}`} aria-label="商品套图">
    <div className={styles.lead}>
      <div><h1>一张商品图，做出一套上架图</h1>
        <p>上传后先核对商品和分图方案，确认时可选择整套下载。</p></div>
      <ol className={styles.steps}>{['上传', '确认方案', '下载'].map((label, index) =>
        <li key={label} aria-current={index === 0 ? 'step' : undefined}><span>{index + 1}</span>{label}</li>)}</ol>
    </div>
    <div className={styles.startCard}>
      <div className={styles.upload}>
        <div className={styles.heading}><h2>上传商品图</h2><span>1 至 6 张同款商品</span></div>
        <input type="file" accept={imageTypes} multiple hidden ref={input} aria-label="选择商品原图"
          onChange={event => { if (event.target.files) accept(event.target.files); event.target.value = ''; }} />
        <button className={styles.drop} data-hover={dragging} disabled={busy} type="button" aria-label="上传商品图做套图"
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); accept(e.dataTransfer.files); }}
          onClick={() => input.current?.click()}>
          <span className={styles.uploadIcon}><ImageUp size={29} /></span>
          <strong>把商品原图拖到这里</strong>
          <span>JPG、PNG 或 WebP · 每张不超过 10 MB</span>
          <span className={styles.primary}><Upload size={17} />{busy ? '正在检查图片…' : '上传商品图做套图'}</span>
          <span>确认方案后才计费</span>
        </button>
        {(issue || error) && <p role="alert" className={styles.warning}>{issue || error}</p>}
        <div className={styles.recommend}>
          <b>推荐 5 张 · {settings.aspectRatio} · {settings.resolution}</b>
          <span>{price.total ? <>预计 <strong>{price.total}</strong> 积分</> : price.warning}</span>
          <small>也可改为 3 张{compactPrice.total && `，预计 ${compactPrice.total} 积分`}。</small>
        </div>
        <p className={styles.tip}><Info size={16} />可先核对商品和分图方案，再决定是否生成。</p>
        {onAdvanced && <div className={styles.heading}><button className={styles.link} type="button" onClick={onAdvanced}>自定义张数和版式<ChevronRight size={15} /></button><Link className={styles.link} href="/create">返回工具目录</Link></div>}
      </div>
      <div className={styles.samples}>
        <div className={styles.heading}><h2>套图示例</h2><span>仅展示构图，不会用作你的原图</span></div>
        <div className={styles.mosaic}>{PRODUCT_SET_SHOTS.map((shot, index) =>
          <figure key={shot.role}><ShotExample index={index} priority={index === 0} />
            <figcaption>0{index + 1} {['白底主图', '外观', '场景', '耳垫细节', '佩戴效果'][index]}</figcaption>
          </figure>)}</div>
      </div>
    </div>
    {onOther && <div className={styles.other}>
      <span>其他创作</span>
      <button type="button" onClick={() => onOther('image')}><ImageIcon size={17} />单张商品图</button>
      <button type="button" onClick={() => onOther('chat')}><MessageCircle size={17} />先聊想法</button>
    </div>}
  </section>;
}
