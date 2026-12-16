import Link from 'next/link';
import { useRef } from 'react';
import { Bot, Copy, FileStack, ImageIcon, ImageUp, Layers3, LayoutDashboard, ListChecks, MessageCircle, PackageOpen, Shirt, Sparkles } from 'lucide-react';
import type { UploadReference } from '@zimage/domain';
import { imageTypes } from '@/features/commerce/ProductSetStart';
import type { WorkspaceRoute } from './workspace-route';
import s from './studio.module.css';

const tools = [
  { title: '商品套图', icon: Layers3, href: '/create/product-set' },
  { title: 'AI 商品图', icon: ImageIcon, href: '/create/product-main' },
  { title: '爆款图复刻', icon: Copy, href: '/create/clone' },
  { title: 'A+ 详情页', icon: FileStack, href: '/create/detail' },
  { title: '服装商品图', icon: Shirt, href: '/create/apparel-catalog' },
];
const main = [
  { title: '工作台', icon: LayoutDashboard, href: '/workspace' },
  { title: '任务记录', icon: ListChecks, href: '/workspace?view=tasks' },
  { title: '资产库', icon: PackageOpen, href: '/assets' },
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
    {!collapsed && <button className={s.navTitle} onClick={() => go('/create')}>电商工具<span>全部</span></button>}
    {tools.map(nav)}
  </nav>;
}
export function StudioTools() {
  return <div className={s.tools}>{tools.slice(1).map(({ title, icon: Icon, href }) =>
    <Link href={href} key={href}><Icon size={17} />{title}</Link>)}</div>;
}

export function StudioIntro({ image, disabled, onMode, onExample, onFiles, references }: {
  image: boolean; disabled: boolean; onMode: (value: boolean) => void;
  onExample: (value: string) => void; onFiles: (value: FileList | File[]) => void;
  references: UploadReference[];
}) {
  const picker = useRef<HTMLInputElement>(null);
  const files = references.flatMap(ref => ref.file ? [ref.file] : []);
  return <>
    <h1 className={s.welcome}><Sparkles size={30} />今天想创作什么？</h1>
    <div className={s.modeBar}>
      <div className={s.tabs} role="group" aria-label="创作模式">
        <button type="button" aria-pressed={image} onClick={() => onMode(true)}><ImageIcon size={17} />生图</button>
        <button type="button" aria-pressed={!image} onClick={() => onMode(false)}><MessageCircle size={17} />对话</button>
      </div>
      <div className={s.shortcuts}>
        {!files.length && <button type="button" className={s.example} disabled={disabled}
          onClick={() => onExample('一瓶琥珀色玻璃香氛，置于浅色石材台面，午后阳光穿过绿植投下柔和阴影。居中留白，真实商业摄影，不添加文字。')}>
          <Bot size={16} />试用香氛示例</button>}
        <input ref={picker} type="file" accept={imageTypes} multiple hidden aria-label="选择套图商品原图"
          onChange={e => { if (e.target.files) onFiles(e.target.files); e.target.value = ''; }} />
        <button className={s.makeSet} disabled={disabled} type="button" onClick={() =>
          files.length ? onFiles(files) : picker.current?.click()}><ImageUp size={17} />
          {files.length ? files.length === 1 ? '用这张做套图' : '用这些图做套图' : '上传商品图做套图'}</button>
      </div>
    </div>
  </>;
}
