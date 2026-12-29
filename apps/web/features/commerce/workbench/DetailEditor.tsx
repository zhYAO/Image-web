'use client';

import { useState } from 'react';
import { automaticCaption, DETAIL_MODULES } from '@zimage/domain';
import { Info, Layers, Plus } from 'lucide-react';
import Image from '../PublicExampleImage';
import { Arrows, Card, Choices, Description, Pictures, Reference, type EditorFields } from './Fields';
import { detailPreset, moved, type DetailModule } from './draft';
import { outputCount, selectedModules } from './plans';
import { uploadLimit } from './uploads';
import { Modal } from './Shell';
import { numberOf, toolFor } from './tools';
import s from './workbench.module.css';

const covers = ['hero', 'selling', 'product', 'scene', 'texture', 'angle', 'atmosphere'];

export function DetailEditor({ form, change, uploads, total, packageOption }: EditorFields) {
  const { detail } = form;
  const { advanced, modules } = detail;
  const selected = selectedModules(form);
  const originals = form.photos.filter((p) => p.role === 'product' && p.id && !p.error);
  const source = originals.find((p) => p.sourceScene)?.sourceScene;
  const origin = source === 'product-main' ? '套图自定义' : source && toolFor(source)?.title;
  const [adding, add] = useState(false);
  const [preset, confirm] = useState<number>();
  const update = (patch: Partial<typeof detail>) =>
    change((d) => ({ ...d, detail: { ...d.detail, ...patch } }));
  function patch(index: number, changes: Partial<DetailModule>) {
    update({ modules: modules.map((m, i) => (i === index ? { ...m, ...changes } : m)) });
  }
  function applyPreset(count: number) {
    update({
      modules: detailPreset(count).map((m) => ({
        ...m,
        ...modules.find((current) => current.name === m.name),
        enabled: true,
      })),
    });
    confirm(undefined);
  }
  const options = [
    ['4', '精简 4 项'],
    ['6', '完整 6 项'],
  ] as const;
  const active = options.find(
    ([n]) =>
      Number(n) === modules.length && modules.every((m, i) => m.enabled && m.name === DETAIL_MODULES[i]),
  )?.[0];
  return (
    <>
      <Card
        title="商品与规格"
        actions={packageOption}
        foot={
          <>
            <Layers size={14} />
            按勾选顺序输出模块，生成前可调整。
          </>
        }
      >
        <Pictures
          title="商品原图"
          role="product"
          form={form}
          uploads={uploads}
          compact
          hint={origin ? `来自${origin} · ${originals.length}/${uploadLimit(form, 'product')} 张` : undefined}
        />
        <div className={s.group}>
          <details className={s.disclosure} open={form.photos.some((p) => p.role === 'style') || undefined}>
            <summary>风格参考图（选填，最多 {uploadLimit(form, 'style')} 张）</summary>
            <Pictures title="风格参考图" role="style" form={form} uploads={uploads} compact />
          </details>
          <small className={s.inline}>
            <Info size={14} />
            商品图与风格图合计 ≤ 10 张，商品图 ≤ 6 张
          </small>
        </div>
        <Description form={form} change={change} />
        <div className={s.group}>
          <b>A+ 规格</b>
          <Choices
            name="A+ 规格"
            value={advanced ? 'advanced' : 'standard'}
            options={[
              ['standard', '普通 A+'],
              ['advanced', '高级 A+'],
            ]}
            onSelect={(v) => update({ advanced: v === 'advanced' })}
          />
          <div className={s.infoBox}>
            <b>{advanced ? '高级 A+ · 桌面 1464×600、移动 600×450' : '普通 A+ · 970×600 · 每项 1 张'}</b>
            <p>
              {selected.length} 个模块{advanced ? ' × 桌面与移动两版' : ''} · {outputCount(form)} 张
              {!detail.package && total && ' · 预计 ' + total + ' 积分'}
            </p>
            <small>
              {advanced ? '按规格分开导出，支持分别拼成长图。' : '高级版每个模块含桌面和移动两版。'}
            </small>
          </div>
        </div>
      </Card>
      <Card
        title="模块清单"
        actions={
          <Choices
            name="模块预设"
            value={active ?? ''}
            options={options}
            onSelect={(value) => {
              const count = Number(value);
              if (modules.some((m) => m.text.trim() && !detailPreset(count).some((p) => p.name === m.name)))
                confirm(count);
              else applyPreset(count);
            }}
          />
        }
        foot={
          <>
            <Info size={14} />
            自动只摘取描述中的外观短语。指定文案请先核对依据。标题单独排版，不额外扣费。
          </>
        }
      >
        <div className={s.between}>
          <small>
            已选 {selected.length} 项 · 每项 {advanced ? 2 : 1} 张
          </small>
          <div className={s.columnHead}>
            <small>文案模式</small>
            <small>调序</small>
          </div>
        </div>
        <div className={s.lines}>
          {modules.map((m, i) => {
            const position = DETAIL_MODULES.indexOf(m.name);
            const product = originals.length ? originals[position % originals.length] : undefined;
            return (
              <div className={s.line} key={m.name} data-active={m.enabled}>
                <div className={s.lineHead}>
                  <input
                    type="checkbox"
                    checked={m.enabled}
                    aria-label={m.name}
                    data-adjust-price={m.enabled}
                    onChange={() => patch(i, { enabled: !m.enabled })}
                  />
                  {product?.id ? (
                    <Reference
                      key={product.id}
                      gateway={uploads.gateway}
                      id={product.id}
                      name={product.name}
                      passive
                    />
                  ) : (
                    <Image
                      src={'/commerce/meitu-v1/detail-' + covers[position % covers.length] + '.webp'}
                      width={112}
                      height={82}
                      alt=""
                    />
                  )}
                  <div className={s.grow}>
                    <strong>{m.name}</strong>
                    <small>{m.enabled ? numberOf(selected.indexOf(m)) : '未选'}</small>
                  </div>
                  <Choices
                    name={m.name + '文案模式'}
                    small
                    value={m.mode}
                    options={[
                      ['auto', '自动'],
                      ['exact', '指定'],
                      ['none', '无文字'],
                    ]}
                    onSelect={(mode) => patch(i, { mode })}
                  />
                  <Arrows
                    at={i}
                    length={modules.length}
                    name={m.name}
                    move={(to) => update({ modules: moved(modules, i, to) })}
                  />
                </div>
                {m.mode === 'auto' && (
                  <small>
                    成品标题 ·{' '}
                    {automaticCaption(form.description, m.name) || '暂无可核对的短语，保留无字画面'}
                  </small>
                )}
                {m.mode === 'exact' && (
                  <textarea
                    aria-label={m.name + '指定文案'}
                    maxLength={160}
                    rows={2}
                    placeholder="请填写画面中准确出现的文案"
                    value={m.text}
                    onChange={(e) => patch(i, { text: e.target.value })}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className={s.row}>
          <button
            type="button"
            className={s.secondary}
            disabled={modules.length >= 16}
            onClick={() => add(true)}
          >
            <Plus size={16} />
            添加其他模块
          </button>
          <small>16 个可选模块，已添加项不可重复选择</small>
        </div>
        <details className={s.disclosure}>
          <summary>视觉策略</summary>
          <textarea
            aria-label="视觉策略"
            placeholder="补充整套页面的色彩、风格或构图要求"
            rows={3}
            maxLength={2000}
            value={detail.strategy}
            onChange={(e) => update({ strategy: e.target.value })}
          />
        </details>
        {adding && (
          <Modal title="添加其他模块" onClose={() => add(false)}>
            <div className={s.allModules}>
              {DETAIL_MODULES.map((name) => (
                <button
                  type="button"
                  className={s.secondary}
                  key={name}
                  disabled={modules.some((m) => m.name === name)}
                  onClick={() =>
                    update({ modules: [...modules, { name, enabled: true, mode: 'auto', text: '' }] })
                  }
                >
                  {name}
                  {modules.some((m) => m.name === name) && ' · 已添加'}
                </button>
              ))}
            </div>
            <button type="button" className={s.primary} onClick={() => add(false)}>
              完成
            </button>
          </Modal>
        )}
        {preset && (
          <Modal title="更换模块预设？" onClose={() => confirm(undefined)}>
            <p>新预设中没有的模块及其文案将被移除。保留模块的文案不变。</p>
            <button type="button" className={s.primary} onClick={() => applyPreset(preset)}>
              切换为 {preset} 项
            </button>
          </Modal>
        )}
      </Card>
    </>
  );
}
