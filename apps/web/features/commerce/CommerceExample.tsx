import { DETAIL_MODULES, type CommerceScene } from '@zimage/domain';
import { PreviewImage } from '@/features/controls/PreviewImage';
import { publicAssetUrl } from '@/lib/public-assets';
import styles from './meitu.module.css';

/** Static reviewed examples are never used as generated task results. */
export function CommerceExample({ scene }: { scene: CommerceScene }) {
  const image = (name: string, alt: string) => (
    <PreviewImage className={styles.exampleImage}
      src={publicAssetUrl(`/commerce/meitu-v1/${name}.webp`)}
      width={720} height={720} alt={alt} />
  );
  const card = (name: string, caption: string, className?: string) => (
    <figure key={name} className={className}>
      {image(name, caption)}<figcaption>{caption}</figcaption>
    </figure>
  );
  if (scene === 'clone') return <div className={styles.beforeAfter}>
    {card('clone-reference', '01 · 参考风格')}
    {card('clone-result', '02 · 替换商品与配色')}
  </div>;
  if (scene === 'product-main') return <div className={styles.mainArt}>
    <div className={styles.exampleFit}>{card('shoot-botanical', '自然氛围 · 原创示例', styles.mainHero)}</div>
    <div className={styles.exampleGallery}>
      {card('shoot-product', '商品原图')}{card('shoot-studio', '影棚光影')}
    </div>
  </div>;
  if (scene === 'detail') return <div className={styles.detailArt}>
    <div className={styles.exampleFit}><div className={styles.longPreview}>
      {['hero', 'selling', 'scene', 'angle', 'atmosphere', 'texture'].map(name =>
        <div key={name}>{image(`detail-${name}`, '详情页模块原创示例')}</div>)}
    </div></div>
    <div className={`${styles.detailTiles} ${styles.exampleGallery}`}>
      {['hero', 'selling', 'scene', 'angle'].map((name, index) =>
        card(`detail-${name}`, `0${index + 1} · ${DETAIL_MODULES[index]}`))}
    </div>
  </div>;
  return <div className={styles.setArt}>
    <div className={styles.exampleFit}>{card('kit-product', '01 · 主图 / 白底展示', styles.setMain)}</div>
    <div className={styles.exampleGallery}>
      {['scene', 'model', 'detail', 'selling'].map((name, index) =>
        card(`kit-${name}`, `0${index + 2} · ${['场景展示', '模特场景', '细节说明', '卖点详解'][index]}`))}
    </div>
  </div>;
}
