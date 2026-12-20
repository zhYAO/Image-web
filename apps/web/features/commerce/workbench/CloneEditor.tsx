'use client';

import { useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { Card, Choices, Description, Pictures, Ratios, Reference, type EditorFields } from './Fields';
import { importPicture, messageOf } from './uploads';
import { numberOf } from './tools';
import { Notice } from './Shell';
import s from './workbench.module.css';

export function CloneEditor({ form, change, uploads }: EditorFields) {
  const { clone } = form;
  const styles = form.photos.filter((p) => p.role === 'style');
  const [importing, setImport] = useState(false);
  const [message, show] = useState<{ error: boolean; text: string }>();
  const inFlight = useRef(false);
  const update = (patch: Partial<typeof clone>) => change((d) => ({ ...d, clone: { ...d.clone, ...patch } }));
  function override(id: string, text?: string) {
    const overrides = { ...clone.overrides };
    if (text === undefined) delete overrides[id];
    else overrides[id] = text;
    update({ overrides });
  }
  async function add() {
    if (inFlight.current) return;
    inFlight.current = true;
    setImport(true);
    show(undefined);
    try {
      const { file, fromPage } = await importPicture(clone.url);
      if (uploads.choose('style', [file]))
        show({
          error: false,
          text: fromPage ? '已从网页提取 1 张参考图。' : '已从图片直链导入 1 张参考图。',
        });
    } catch (e) {
      show({ error: true, text: messageOf(e, '导入失败，已保留链接，可手动上传。') });
    } finally {
      inFlight.current = false;
      setImport(false);
    }
  }
  return (
    <>
      <Card title="参考与商品">
        <Pictures
          title="复刻参考图"
          role="style"
          form={form}
          uploads={uploads}
          hint={`已选 ${styles.length} 张 · 支持 1–20 张`}
          compact
        />
        <details className={s.disclosure}>
          <summary>导入商品链接 · 每次导入 1 张公开 HTTPS 参考图</summary>
          <div className={s.row}>
            <input
              type="url"
              aria-label="公开 HTTPS 链接"
              className={s.grow}
              placeholder="https://"
              maxLength={2048}
              disabled={importing}
              value={clone.url}
              onChange={(e) => update({ url: e.target.value })}
            />
            <button
              type="button"
              className={s.secondary}
              disabled={importing || !clone.url.trim() || styles.length >= 20}
              onClick={() => void add()}
            >
              {importing ? '导入中…' : '导入一张'}
            </button>
          </div>
          {message && <Notice level={message.error ? 'danger' : 'success'} text={message.text} />}
        </details>
        <Pictures
          title="商品原图"
          role="product"
          form={form}
          uploads={uploads}
          compact
          hint="选填 · 最多 6 张，上传后将替换参考图中的主体"
        />
        <div className={s.group}>
          <div className={s.inlineChoice}>
            <b>复刻程度</b>
            <Choices
              name="复刻程度"
              value={clone.mode}
              options={[
                ['style', '参考风格'],
                ['faithful', '高度复刻'],
              ]}
              onSelect={(mode) => update({ mode })}
            />
          </div>
          <small>
            {clone.mode === 'style'
              ? '沿用参考图的光线、色彩和构图，商品外观以原图为准。'
              : '尽量贴近对应参考图的布局、视角、光影和场景。'}
          </small>
        </div>
        <Ratios form={form} change={change} />
        <label className={s.group}>
          <b>统一替换要求（选填）</b>
          <textarea
            rows={2}
            maxLength={2000}
            value={clone.common}
            onChange={(e) => update({ common: e.target.value })}
            placeholder="统一替换的主体、颜色或要保留的细节"
          />
        </label>
        <details className={s.disclosure}>
          <summary>补充商品资料（选填）</summary>
          <Description form={form} change={change} />
        </details>
      </Card>
      <Card
        title="每张参考图的要求"
        actions={
          <span className={s.tag}>
            {styles.length} 张参考图 → {styles.length} 张成图
          </span>
        }
        foot={
          <>
            <Info size={14} />
            按参考图顺序出图。重新排序后，每张图仍保留自己的要求。
          </>
        }
      >
        <p className={s.muted}>默认沿用左侧统一要求。单独修改只影响这一张，可随时恢复。</p>
        {!styles.length && <div className={s.blank}>添加参考图后，可逐张修改要求。</div>}
        <div className={s.lines}>
          {styles.map(({ key, id, name, error }, index) => {
            const edited = id && Object.hasOwn(clone.overrides, id);
            return (
              <div key={key} className={s.shot} data-edited={!!edited}>
                {id && !error ? (
                  <Reference gateway={uploads.gateway} id={id} name={name} />
                ) : (
                  <span className={s.thumb}>{error ? '需重传' : '上传中'}</span>
                )}
                <div className={s.grow}>
                  <div className={s.between}>
                    <strong title={name}>
                      {numberOf(index)}　{name}
                    </strong>
                    {id && !error && (
                      <div className={s.override}>
                        <small>{edited ? '已单独修改' : '沿用统一要求'}</small>
                        <button
                          type="button"
                          className={s.link}
                          onClick={() => override(id, edited ? undefined : clone.common)}
                        >
                          {edited ? '恢复统一要求' : '单独修改'}
                        </button>
                      </div>
                    )}
                  </div>
                  {id && edited && (
                    <textarea
                      aria-label={'第' + (index + 1) + '张单独要求'}
                      rows={2}
                      maxLength={2000}
                      value={clone.overrides[id]}
                      onChange={(e) => override(id, e.target.value)}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </>
  );
}
