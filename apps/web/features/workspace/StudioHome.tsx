import Link from 'next/link';
import { useRef } from 'react';
import { ArrowLeft, Check, CircleX, WandSparkles, Copy, FileStack, ImageIcon, ImageUp, Layers3, PanelsTopLeft, History, MessageCircle, Images, Shirt, Sparkles } from 'lucide-react';
import type { UploadReference } from '@zimage/domain';
import { productNameFromFile } from '@/features/commerce/product-set-draft';
import { imageTypes } from '@/features/commerce/ProductSetStart';
import type { WorkspaceRoute } from './workspace-route';
import { PreviewImage } from '@/features/controls/PreviewImage';
import s from './studio.module.css';

const tools = [
  { title: '商品套图', icon: Layers3, href: '/create/product-set' },
  { title: 'AI 商品图', icon: ImageIcon, href: '/create/product-main' },
  { title: '爆款图复刻', icon: Copy, href: '/create/clone' },
  { title: 'A+ 详情页', icon: FileStack, href: '/create/detail' },
  { title: '服装商品图', icon: Shirt, href: '/create/apparel-catalog' },
];
const main = [
  { title: '工作台', icon: PanelsTopLeft, href: '/workspace' },
  { title: '任务记录', icon: History, href: '/workspace?view=tasks' },
  { title: '资产库', icon: Images, href: '/assets' },
];
export function StudioNav({ collapsed, route, go }: {
  collapsed: boolean; route: WorkspaceRoute; go: (url: string) => void;
}) {
  const selected = route.kind === 'home' ? route.view === 'tasks' ? '/workspace?view=tasks' : '/workspace' :
    route.kind === 'assets' ? '/assets' : route.kind === 'commerce' ? '/create/' + route.scene : '';
  function nav({ title, icon: Icon, href }: typeof tools[number]) {
    return <button type="button" key={href} aria-label={title} title={collapsed ? title : undefined}
      aria-current={selected === href ? 'page' : undefined} onClick={() => go(href)}><Icon size={18} />{!collapsed && title}</button>;
  }
  return <nav className={s.nav} aria-label="工作台导航" data-collapsed={collapsed}>
    {main.map(nav)}
    {!collapsed && <Link href="/create" className={s.navTitle} aria-label="工具目录">电商工具<span>全部</span></Link>}
    {tools.map(nav)}
  </nav>;
}
export function StudioTools() {
  return <div className={s.tools}>{tools.filter(tool => tool.href !== '/create/product-main').map(({ title, icon: Icon, href }) =>
    <Link href={href} key={href}><Icon size={17} />{title}</Link>)}</div>;
}

export function referenceTitle(references: UploadReference[]) {
  return productNameFromFile(references[0]?.name) || '商品原图';
}

export function StudioIntro({ apparel, references, draft, disabled, image, onMode, onFiles }: {
  apparel?: { name: string; href: string }; references: UploadReference[]; draft: string;
  disabled: boolean; image: boolean; onMode: (value: boolean) => void; onFiles: (files: File[]) => void;
}) {
  const photo = references[0];
  if (!apparel && !photo) return <h1 className={s.welcome}><Sparkles size={30} />今天想创作什么？</h1>;
  const files = references.flatMap(ref => ref.file ? [ref.file] : []);
  return <section className={s.apparelIntro}>
    {photo?.previewUrl && <PreviewImage src={photo.previewUrl} alt={photo.name} />}
    <div>
      <span>{apparel ? <><Check size={14} />来自服装方案</> : '参考图已带入'}</span>
      <h1>{apparel?.name || referenceTitle(references)}</h1>
      {!image ? <p>对话只发送文字。参考图会留在这里，切回生图后可继续使用。</p>
        : apparel ? <p>已将服装外观和陈列要求写入描述。可以继续调整，再确认生成。</p>
          : <p>{draft.trim() || '在下方描述要保留的商品细节，以及想要的背景、光线和构图。'}</p>}
      {apparel ? <Link href={apparel.href}>返回服装方案 <ArrowLeft size={15} /></Link> :
        <div className={s.referenceActions}>
          {!!files.length && <button type="button" disabled={disabled} onClick={() => onFiles(files)}>
            <Layers3 size={17} />{files.length === 1 ? '用这张做套图' : '用这些图做套图'}</button>}
          <button type="button" disabled={disabled} onClick={() => onMode(!image)}>
            {image ? <><MessageCircle size={17} />和 AI 讨论画面</> : <><ImageIcon size={17} />带入生图</>}
          </button>
        </div>}
    </div>
  </section>;
}

export function StudioToolbar({ session, image, disabled, onMode, onExample, onFiles, references, onClear }: {
  session?: boolean;
  onClear?: () => void;
  image: boolean; disabled: boolean; onMode: (value: boolean) => void;
  onExample: (value: string) => void; onFiles: (value: FileList | File[]) => void;
  references: UploadReference[];
}) {
  const picker = useRef<HTMLInputElement>(null);
  const files = references.flatMap(ref => ref.file ? [ref.file] : []);
  return <div className={s.modeBar}>
      <div className={s.tabs} role="group" aria-label="创作模式">
        <button type="button" aria-pressed={image} onClick={() => onMode(true)}><ImageIcon size={17} />生图</button>
        <button type="button" aria-pressed={!image} onClick={() => onMode(false)}><MessageCircle size={17} />对话</button>
      </div>
      {onClear ? <button className={s.help} type="button" onClick={onClear} disabled={disabled}><CircleX size={16} />清空</button> :
      !session && <div className={s.shortcuts}>
        {!files.length && <button type="button" className={s.example} disabled={disabled}
          onClick={() => onExample('一瓶琥珀色玻璃香氛，置于浅色石材台面，午后阳光穿过绿植投下柔和阴影。居中留白，真实商业摄影，不添加文字。')}>
          <WandSparkles size={16} />试用香氛示例</button>}
        <input ref={picker} type="file" accept={imageTypes} multiple hidden aria-label="选择套图商品原图"
          onChange={e => { if (e.target.files) onFiles(e.target.files); e.target.value = ''; }} />
        <button className={s.makeSet} disabled={disabled} type="button" onClick={() =>
          files.length ? onFiles(files) : picker.current?.click()}><ImageUp size={17} />
          {files.length ? files.length === 1 ? '用这张做套图' : '用这些图做套图' : '上传商品图做套图'}</button>
      </div>}
    </div>;
}
