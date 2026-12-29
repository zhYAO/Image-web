import { useCallback, useEffect, useRef, useState } from 'react';
import { withSubjectUpdate, type Change, type Form, type Recovery } from './draft';
import { persistForm, readRecovery, writeRecovery, forgetForm, storeAvailable } from './storage';
import { messageOf } from './uploads';

export function useDraft(owner: string, initial: Form) {
  const [form, setForm] = useState(initial);
  const [storageError, fail] = useState('');
  const [recovery, setRecovery] = useState<Recovery>(() => {
    try {
      return readRecovery(owner, initial.id);
    } catch {
      return {};
    }
  });
  const current = useRef(form),
    receipt = useRef(recovery);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true),
    submitted = useRef(false),
    dirty = useRef(false);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current || submitted.current) return;
    try {
      persistForm(owner, current.current);
      dirty.current = false;
    } catch (error) {
      if (alive.current) fail(messageOf(error));
    }
  }, [owner]);
  const check = useCallback(() => {
    try {
      if (!storeAvailable()) throw Error('浏览器存储不可用，请允许本站存储后再提交付费请求。');
      const original = readRecovery(owner, initial.id);
      receipt.current = original;
      setRecovery(original);
      fail('');
      flush();
    } catch (error) {
      fail(messageOf(error));
    }
  }, [owner, initial.id, flush]);
  useEffect(() => {
    alive.current = true;
    void Promise.resolve().then(() => {
      if (alive.current) check();
    });
    window.addEventListener('pagehide', flush);
    return () => {
      alive.current = false;
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush, check]);
  const change: Change = useCallback(
    (next) => {
      if (!alive.current || submitted.current) return;
      const updated = withSubjectUpdate(
        current.current,
        typeof next === 'function' ? next(current.current) : next,
      );
      current.current = updated;
      setForm(updated);
      clearTimeout(timer.current);
      dirty.current = true;
      timer.current = setTimeout(flush, 240);
    },
    [flush],
  );
  const record = useCallback(
    (value: Partial<Recovery>) => {
      if (!alive.current || submitted.current) throw Error('已离开当前草稿，恢复时请核对原请求。');
      const result = { ...receipt.current, ...value };
      persistForm(owner, current.current);
      writeRecovery(owner, current.current.id, result);
      dirty.current = false;
      receipt.current = result;
      setRecovery(result);
    },
    [owner],
  );
  const complete = useCallback(() => {
    submitted.current = true;
    clearTimeout(timer.current);
    writeRecovery(owner, current.current.id, {});
    forgetForm(owner, current.current);
  }, [owner]);
  return { form, change, current, alive, record, receipt, complete, recovery, storageError, check };
}
