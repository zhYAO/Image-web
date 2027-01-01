'use client';

import { useRef } from 'react';
import { garmentStructureConfirmed, hiddenCuff, wornDetailsSchema, type WornDetails } from '@zimage/domain';
import type { Photo } from './draft';
import s from './workbench.module.css';

const cuffs = {
  outer: '翻边露出正面',
  inner: '翻边露出反面',
  straight: '未翻起，袖缘可见',
  tucked: '收在身前，只见弯肘',
};
const placket = { open: '敞开', partial: '部分扣合', closed: '扣合' };
const facing = { left: '朝画面左方', right: '朝画面右方' };

export function WornFields({
  photo,
  number,
  suggestSleeves,
  allowBothTucked,
  onChange,
}: {
  photo: Photo;
  number: number;
  suggestSleeves: boolean;
  allowBothTucked?: boolean;
  onChange: (value: WornDetails | undefined) => void;
}) {
  const seen = useRef(false);
  const view = photo.garmentView;
  if (
    !photo.onBody ||
    !photo.id ||
    photo.extract ||
    photo.purpose === 'excluded' ||
    !(view === 'front' || view === 'side' || view === 'back')
  )
    return null;
  const d = photo.wornDetails;
  const hints = { front: '前襟 · 袖口 · 提裙', side: '朝向 · 提裙', back: '袖口 · 弯肘' };
  function update(key: keyof WornDetails, value?: string | true) {
    const next = { ...d };
    if (value) Object.assign(next, { [key]: value });
    else delete next[key];
    onChange(Object.keys(next).length ? wornDetailsSchema.parse(next) : undefined);
  }
  const select = (
    key: Exclude<keyof WornDetails, 'hemLifted'>,
    label: string,
    items: Record<string, string>,
  ) => (
    <label className={s.inlineChoice}>
      <span>{label}</span>
      <select
        aria-label={`第 ${number} 张的${label}`}
        value={d?.[key] ?? ''}
        onChange={(event) => update(key, event.currentTarget.value)}
      >
        <option value="">按实拍判断</option>
        {Object.entries(items).map(([value, name]) =>
          value === 'tucked' && view !== 'back' ? null : (
            <option
              key={value}
              value={value}
              disabled={value === 'tucked' && garmentStructureConfirmed(photo)}
            >
              {name}
            </option>
          ),
        )}
      </select>
    </label>
  );
  return (
    <details
      className={s.disclosure}
      ref={(panel) => {
        // Offer once, then leave native keyboard and toggle state to the user.
        if (panel && suggestSleeves && !d && !seen.current) {
          panel.open = true;
          seen.current = true;
        }
      }}
    >
      <summary
        onClick={() => {
          seen.current = true;
        }}
      >
        穿搭细节<span>{d ? `已标 ${Object.keys(d).length} 项` : hints[view]}</span>
      </summary>
      <div className={s.group}>
        <small>选填，按画面分左右。只标看得清的地方，换视图会清除本张标注。</small>
        {suggestSleeves && view === 'front' && (
          <small>沿每只袖子看折线外露出的布面。两边可能不同，看不清就保留「按实拍判断」。</small>
        )}
        {suggestSleeves && view === 'back' && (
          <small>
            从背面分别看两侧。确认弯肘、前臂收在身前且看不到袖口时，才选「收在身前，只见弯肘」。不确定就保留「按实拍判断」。
          </small>
        )}
        {allowBothTucked &&
          view === 'back' &&
          !garmentStructureConfirmed(photo) &&
          photo.detailState !== 'missing' &&
          photo.detailState !== 'partial-print' &&
          (!d?.leftCuff || d.leftCuff === 'tucked') &&
          (!d?.rightCuff || d.rightCuff === 'tucked') &&
          (!d?.leftCuff || !d?.rightCuff) && (
            <button
              type="button"
              className={s.link}
              onClick={() => onChange({ ...d, leftCuff: 'tucked', rightCuff: 'tucked' })}
            >
              确认两侧都只见弯肘
            </button>
          )}
        {view === 'side' && select('facing', '衣身朝向', facing)}
        {view === 'front' && select('placket', '前襟', placket)}
        {view !== 'side' && (
          <>
            {select('leftCuff', '画面左袖', cuffs)}
            {select('rightCuff', '画面右袖', cuffs)}
          </>
        )}
        {view !== 'back' && (
          <label className={s.inline}>
            <input
              type="checkbox"
              className={s.check}
              checked={!!d?.hemLifted}
              onChange={(event) => update('hemLifted', event.currentTarget.checked || undefined)}
            />
            实拍裙摆被提起或吹起，恢复自然下垂
          </label>
        )}
        {view === 'back' && garmentStructureConfirmed(photo) && (
          <small>若只看到弯肘，请先取消关键结构完整可见的标记。</small>
        )}
        {hiddenCuff(d) && <small>保留弯肘遮挡。需要展示袖口时，请补充能看清袖口的同款实拍。</small>}
        {d && (
          <button className={s.link} type="button" onClick={() => onChange(undefined)}>
            清除穿搭细节
          </button>
        )}
      </div>
    </details>
  );
}
