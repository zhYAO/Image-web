import { useLayoutEffect, useRef } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { newSizeRow, sizeFields, sizeLimits, type SizeRow } from "./apparel-sizes";
import styles from "./apparel.module.css";

export function ApparelSizes({ rows, onChange }: { rows: SizeRow[]; onChange: (rows: SizeRow[]) => void }) {
  const section = useRef<HTMLElement>(null);
  const pendingFocus = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const target = section.current?.querySelector<HTMLInputElement>(`[data-input-id="${pendingFocus.current}"]`);
    target?.focus();
    pendingFocus.current = undefined;
  }, [rows]);
  function append() {
    const row = newSizeRow();
    pendingFocus.current = row.id;
    onChange([...rows, row]);
  }
  function change(row: SizeRow, patch: Partial<SizeRow>) {
    onChange(rows.map(item => item.id === row.id ? { ...item, ...patch } : item));
  }
  return (
    <section ref={section} aria-label="尺码信息" className={styles.sizes}>
      <div className={styles.sectionHead}>
        <h3>尺码信息 <small>选填</small></h3>
        <button type="button" onClick={append}><Plus size={15} />添加尺码</button>
      </div>
      {rows.map((row, index) => {
        const prefix = `第 ${index + 1} 行`;
        return (
          <fieldset className={styles.sizeRow} key={row.id} aria-label={prefix + "尺码信息"}>
            <div className={styles.sizeFields}>
              {sizeFields.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    data-input-id={key === "size" ? row.id : undefined}
                    aria-label={prefix + label}
                    maxLength={sizeLimits[key].maxLength ?? undefined}
                    placeholder={key === "size" ? "如 M" : key === "weightRecommendation" ? "如 50–60 kg" : "如 56 cm"}
                    value={row[key]}
                    onChange={event => change(row, { [key]: event.target.value })}
                  />
                </label>
              ))}
            </div>
            {row.extra.map((item, position) => (
              <div key={item.id} className={styles.customField}>
                {(["name", "value"] as const).map(key => (
                  <input key={key} data-input-id={key === "name" ? item.id : undefined} aria-label={prefix + `自定义尺寸 ${position + 1} ` + (key === "name" ? "名称" : "数值")}
                    placeholder={key === "name" ? "名称，如腰围" : "数值，如 72 cm"} maxLength={key === "name" ? 24 : 80}
                    value={item[key]} onChange={event => change(row, {
                      extra: row.extra.map(entry => entry.id === item.id ? { ...entry, [key]: event.target.value } : entry),
                    })} />
                ))}
                <button type="button" aria-label={"删除" + prefix + `自定义尺寸 ${position + 1}`}
                  onClick={() => change(row, { extra: row.extra.filter(entry => entry.id !== item.id) })}><X size={16} /></button>
              </div>
            ))}
            <div className={styles.sectionHead}>
              <button type="button" onClick={() => {
                const id = crypto.randomUUID();
                pendingFocus.current = id;
                change(row, { extra: [...row.extra, { id, name: "", value: "" }] });
              }}>
                <Plus size={14} />自定义尺寸
              </button>
              <button type="button" aria-label={"删除" + prefix + "尺码"} onClick={() => onChange(rows.filter(item => item.id !== row.id))}>
                <Trash2 size={14} />删除此行
              </button>
            </div>
          </fieldset>
        );
      })}
    </section>
  );
}
