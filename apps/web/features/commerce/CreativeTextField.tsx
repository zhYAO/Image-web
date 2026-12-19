"use client";

import { useContext, useLayoutEffect, useId, useRef, useState } from "react";
import { useAuthStatus } from '@/features/auth/AuthStatusProvider';
import { CopyImages } from "./copy-images";
import { LoaderCircle, Sparkles } from "lucide-react";
import { useCredits, CreditFee } from "@/features/credits/CreditsProvider";
import { creativeTextChange } from "@zimage/domain";
import type {
  CreativeTextOptimizeRequest,
  CreativeTextFieldName,
  UploadReference,
} from "@zimage/domain";
import { requestCreativeTextOptimization } from '@/gateways/creative-text-gateway';
import styles from "./creative-text-field.module.css";

export interface CreativeTextFieldProps {
  value: string;
  onChange: (value: string) => void;
  field: CreativeTextFieldName;
  focusImage?: UploadReference;
  context?: string;
  productContext?: CreativeTextOptimizeRequest['productContext'];
  chatModel?: 'gpt-6.1-sol';
  maxLength?: number;
  multiline?: boolean;
  label?: string;
  'aria-label'?: string;
  rows?: number;
  name?: string;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  allowOptimization?:boolean;
  workbench?:boolean;
}

export function CreativeTextField(props: CreativeTextFieldProps) {
  const source = useContext(CopyImages);
  const { ownerId } = useAuthStatus();
  // Field identity owns its request, suggestion and undo. Changing meaning must
  // not transfer a title rewrite into a factual product-name editor.
  return <CreativeTextFieldEditor key={JSON.stringify([ownerId, props.field, props.context, source?.signature])} {...props} />;
}

function CreativeTextFieldEditor({
  value,
  onChange,
  field,
  focusImage,
  context,
  productContext,
  chatModel,
  maxLength = 6000,
  multiline,
  label,
  rows = 3,
  name,
  id,
  placeholder,
  disabled,
  allowOptimization=true,
  workbench=false,
  "aria-label": ariaLabel,
}: CreativeTextFieldProps) {
  const credits = useCredits();
  const source = useContext(CopyImages);
  const formatOnly = Boolean(value.trim()) && ["name", "facts"].includes(field);
  const actionLabel = !value.trim() && source ? "AI 看图写文案" : formatOnly ? "AI 整理格式" : "AI 优化当前内容";
  const lastRequest = useRef<
    { key: string; input: CreativeTextOptimizeRequest } | undefined
  >(undefined);
  const optimizationModel = chatModel ?? ('gpt-6.1-sol');
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const latestChange = useRef(onChange);
  useLayoutEffect(() => { latestChange.current = onChange; }, [onChange]);
  const current = useRef(value);
  const { ownerId } = useAuthStatus();
  const revision = useRef(0);
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [suggestion, setSuggestion] = useState<string>();
  const [undo, setUndo] = useState<{ before: string; after: string }>();
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    if (current.current !== value) { current.current = value; revision.current += 1; }
  }, [value]);
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  function apply(text: string) {
    if (text === current.current) {
      setSuggestion(undefined);
      setStatus('未产生修改，当前内容已保留。');
      return;
    }
    setUndo({ before: current.current, after: text });
    current.current = text;
    latestChange.current(text);
    setSuggestion(undefined);
  }
  async function optimize() {
    if (!allowOptimization || active.current || disabled || (!value.trim() && !source)) return;
    const controller = new AbortController();
    active.current = controller;
    const submitted = value;
    const startedRevision = revision.current;
    setPending(true);
    setFailed(false);
    setStatus(source ? "正在准备参考图…" : "正在优化…");
    setSuggestion(undefined);
    try {
      const imageContext = source ? await source.prepare(focusImage, controller.signal, setStatus) : undefined;
      if (controller.signal.aborted) return;
      if (imageContext) setStatus("正在看图撰写…");
      const key = JSON.stringify({
        imageContext,
        field,
        text: submitted,
        context,
        productContext,
        chatModel: optimizationModel,
        maxLength,
      });
      if (lastRequest.current?.key !== key)
        lastRequest.current = {
          key,
          input: {
            imageContext,
            field,
            text: submitted,
            context,
            productContext,
            chatModel: optimizationModel,
            maxLength,
            requestId: crypto.randomUUID(),
            billing: credits.confirm([
              {
                operation: "optimize",
                provider: optimizationModel,
                model: optimizationModel,
                resolution: "",
                count: 1,
              },
            ]),
          },
        };
      const result = await requestCreativeTextOptimization(
        lastRequest.current.input,
        controller.signal,
        ownerId,
      );
      lastRequest.current = undefined;
      if (active.current !== controller || controller.signal.aborted) return;
      const change = creativeTextChange(submitted, result.text);
      if (change === 'unchanged') {
        setStatus(formatOnly ? '格式已清晰，无需调整；商品事实已保留。' : '本次未发现合适的改写，原文已保留。可补充商品特点或设计要求后再试。');
        return;
      }
      if (
        current.current !== submitted ||
        revision.current !== startedRevision
      ) {
        setSuggestion(result.text);
        setStatus('你已编辑内容，请确认后应用建议。');
      } else {
        apply(result.text);
        setStatus(!submitted.trim() ? '已根据图片生成，请核对商品信息。' : change === 'formatted' ? '仅调整格式。' : '已润色，请核对商品事实。');
      }
    } catch (error) {
      if(error instanceof Error && "newRequest" in error && error.newRequest)lastRequest.current=undefined;
      if (active.current !== controller || controller.signal.aborted) return;
      setFailed(true);
      setStatus(
        error instanceof Error && ("userMessage" in error || /积分|报价|费用|图片|参考图|上传|会话/.test(error.message))
          ? `${error.message} 原内容已保留。`
          : "优化失败，原内容已保留，请稍后重试。",
      );
    } finally {
      if (active.current === controller) { active.current = null; setPending(false); }
    }
  }
  const props = {
    id: inputId,
    name,
    value,
    maxLength,
    placeholder,
    disabled,
    "aria-label": ariaLabel,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      revision.current += 1; current.current = event.target.value;
      setUndo(undefined); onChange(event.target.value);
    },
  };
  return (
    <div className={styles.field}>
      {workbench?<div className={styles.fieldHeader}>
        <label htmlFor={inputId}>{label}</label>
        {allowOptimization&&<button type="button" disabled={disabled||pending||!value.trim()} onClick={()=>void optimize()} aria-busy={pending}>
          <Sparkles size={15}/>AI 润色 <span>· <CreditFee quoteOnly items={[{operation:'optimize',provider:optimizationModel,model:optimizationModel,resolution:'',count:1}]}/>/次</span>
        </button>}
      </div>:label && <label htmlFor={inputId}>{label}</label>}
      <div className={styles.editor}>
      {multiline ? <textarea {...props} rows={rows} /> : <input {...props} />}
      {allowOptimization && !workbench && (
        <button className={styles.sparkle} type="button" title={actionLabel} aria-label={actionLabel}
          aria-busy={pending} disabled={disabled || pending || (!value.trim() && !source)} onClick={() => void optimize()}>
          {pending ? <LoaderCircle className={styles.spin} size={17} aria-hidden /> : <Sparkles size={16} aria-hidden />}
        </button>
      )}
    </div>
      {allowOptimization&&!workbench&&<CreditFee
        items={[
          {
            operation: "optimize",
            provider: optimizationModel,
            model: optimizationModel,
            resolution: "",
            count: 1,
          },
        ]}
      />}
      {(status || undo || pending) && (
        <div className={styles.feedback}>
          <span role={failed ? "alert" : "status"}>{status}</span>
          {pending && (
            <button type="button" onClick={() => { active.current?.abort(); active.current = null; setPending(false); setStatus('已取消，当前内容已保留。'); }}>取消优化</button>
          )}
          {!pending && undo && value === undo.after && (
            <button type="button" disabled={disabled} onClick={() => { onChange(undo.before); current.current = undo.before; setUndo(undefined); setStatus('已撤销优化。'); }}>撤销优化</button>
          )}
        </div>
      )}
      {suggestion && (
        <div className={styles.suggestion}><p>{suggestion}</p><button type="button" disabled={disabled} onClick={() => { apply(suggestion); setStatus('已应用建议。'); }}>应用建议</button><button type="button" onClick={() => { setSuggestion(undefined); setStatus('已保留当前内容。'); }}>忽略建议</button></div>
      )}
    </div>
  );
}
