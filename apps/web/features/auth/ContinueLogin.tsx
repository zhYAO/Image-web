import Link from 'next/link';
import { useState, useSyncExternalStore, type FormEventHandler, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CircleHelp, LockKeyhole, Mail, ShieldCheck, Sparkles } from 'lucide-react';
import { BrandMark } from '@/features/brand/BrandMark';
import { scenes } from '@/features/brand/scenes';
import Image from '@/features/commerce/PublicExampleImage';
import { ContentDialog } from '@/features/controls/NativeControls';
import { workspaceRoute } from '@/features/workspace/workspace-route';
import { safeReturnTo } from './return-to';
import s from './continue-login.module.css';

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}
const clientSearch = () => window.location.search;
const serverSearch = () => '';

/** Only show a known product destination. Never echo arbitrary return URLs. */
export function useLoginDestination() {
  const search = useSyncExternalStore(subscribe, clientSearch, serverSearch);
  const path = safeReturnTo(new URLSearchParams(search).get('returnTo'));
  const url = new URL(path, 'https://local.invalid');
  const route = workspaceRoute(url.pathname, url.search);
  if (route.kind === 'commerce') {
    const scene = scenes.find(item => item.id === route.scene);
    if (!scene) return;
    const title = scene.name;
    return { title, image: scene.image };
  }
  if ((route.kind==='session'||route.kind==='home')&&new URLSearchParams(search).has('returnTo')) {
    return {title:route.kind==='session'?route.taskId?'生成结果':'创作会话':route.view==='tasks'?'任务记录':'创作工作台',image:scenes[0]!.image};
  }
  if (route.kind === 'assets' || /^\/account\/?$/.test(url.pathname)) {
    return {
      title: route.kind === 'assets' ? '资产库' : '个人账户',
      image: scenes.find(item => item.id === 'product-set')!.image,
    };
  }
}

type Props = {
  destination: NonNullable<ReturnType<typeof useLoginDestination>>;
  pending: boolean;
  captchaPending: boolean;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onRecovery: () => void;
  onRegister: () => void;
  children: ReactNode;
};

export function ContinueLogin({ destination, pending, captchaPending, onSubmit, onRecovery, onRegister, children }: Props) {
  const [help, setHelp] = useState(false);
  return <main className={s.screen} aria-label="ZImage 账号访问">
    <aside>
      <Image src={destination.image} alt="" width={750} height={1000} loading="eager" />
      <div>
        <span><Sparkles size={15} />继续创作</span>
        <h2>{destination.title}</h2>
        <p>ZImage　/　电商图片工作台</p>
      </div>
    </aside>
    <section>
      <header>
        <Link href="/home"><BrandMark width={34} height={34} />ZImage</Link>
        <Link href="/home"><ArrowLeft size={15} />返回首页</Link>
      </header>
      <div className={s.panel}>
        <h1>欢迎回来</h1>
        <p>登录后将直接进入「{destination.title}」。</p>
        <form onSubmit={onSubmit}>
          <label className={s.field}>邮箱
            <span><Mail size={18} /><input name="email" required type="email" autoComplete="email" placeholder="请输入邮箱" /></span>
          </label>
          <div className={s.password}>
            <label className={s.field}>密码
              <span><LockKeyhole size={18} /><input name="password" required type="password" autoComplete="current-password" placeholder="请输入密码" /></span>
            </label>
            <button type="button" onClick={onRecovery} disabled={pending}>忘记密码</button>
          </div>
          <p className={s.note}><ShieldCheck size={16} />请使用已注册的邮箱登录。</p>
          {children}
          <button type="submit" disabled={pending || captchaPending}>{pending ? '正在登录…' : '登录并继续'}<ArrowRight size={17} /></button>
        </form>
        <div className={s.signup}>还没有账号？<button type="button" onClick={onRegister} disabled={pending}>注册说明</button></div>
        <button className={s.help} type="button" onClick={() => setHelp(true)}><CircleHelp size={17} />登录遇到问题</button>
      </div>
    </section>
    <ContentDialog title="登录遇到问题" width={438} open={help} onClose={() => setHelp(false)} footer={null}>
      <p>请核对邮箱和密码。忘记密码时，可用注册邮箱接收重置验证码。</p>
      <p>如果没有收到邮件，请检查垃圾邮件或稍后重试。目前仅支持邮箱登录。</p>
      <button type="button" onClick={onRecovery} disabled={pending}>找回密码</button>
    </ContentDialog>
  </main>;
}
