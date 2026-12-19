'use client';
import { ToolCards } from './workbench/Shell';
import s from './workbench/workbench.module.css';

export function CommerceCatalogue() {
  return (
    <div className={s.home}>
      <ToolCards />
    </div>
  );
}
