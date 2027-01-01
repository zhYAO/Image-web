import { guardAdoption, guardGarmentPreview, guardPurchase, retouchPaused } from './retouch';
import { directionEnabled, retouchAccess } from './commerce-rollout';
import { authorizeCommercePlan, readLegacyAvailability, readTask, retiredTask, storagePlan } from "./commerce-inputs";
import type { SupabaseClient } from '@supabase/supabase-js';
import { creditsEnabled, creditCall, creditFailure, pendingCreditError } from "@/server/credits/credit-service";
import {
  APPAREL_SHOTS, COMMERCE_TEMPLATES,
  MODEL_REGISTRY_VERSION,
  UNSUPPORTED_IMAGE_CONFIG_MESSAGE,
  commerceCreateSchema,
  commerceSaveSchema,
  commerceSubmitSchema,
  commerceSelectSchema,
  commerceExportSchema,
  commerceCancelSchema,
  commerceArchiveSchema,
  commercePlanSchema,
  commerceExportResultSchema,
  compileCommerceSlot,
  commerceImageInputs,
  resolveImageModel,
  type CommercePlan,
} from "@zimage/domain";
import { z } from "zod";
import { ApiRouteError } from "@/server/api-error";
import { hashCanonicalRequest } from "@/server/image/image-service";

export type CommerceOperation =
  | "list"
  | "get"
  | "create"
  | "save"
  | "submit"
  | "select"
  | "export"
  | "archive"
  | "cancel";
interface CommerceRpc {
  rpc(
    name: string,
    input: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { message?: string; code?: string } | null;
  }>;
}
function failure(message: string) {
  if (/retouch_quota_(daily|session)/.test(message)) return creditFailure({ message });
  if (/image_model_upgrade_required|image_model_unavailable/.test(message)) return new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: UNSUPPORTED_IMAGE_CONFIG_MESSAGE });
  if (/invalid_commerce_plan|PGRST202|commerce_not_ready/.test(message))
    return new ApiRouteError({
      code: "service_not_ready",
      status: 503,
      message: "创作服务尚未完成更新，请稍后重试；当前方案已保留。",
      retryable: true,
    });
  if (/invalid_model/.test(message))
    return new ApiRouteError({
      code: "bad_request",
      status: 400,
      message: "不支持当前比例或分辨率，请检查逐图设置。",
      retryable: false,
    });
  if (/commerce_brief_incomplete/.test(message))
    return new ApiRouteError({
      code: "bad_request",
      status: 400,
      message: "请检查标题与正文；商品模式还需要真实商品图。",
      retryable: false,
    });
  const map: Array<
    [
      RegExp,
      number,
      (
        | "conflict"
        | "not_found"
        | "asset_expired"
        | "quota_exceeded"
        | "bad_request"
        | "provider_error"
      ),
      string,
    ]
  > = [
    [
      /conflict|active_slot|slot_active|already_generated|recreate_required|task_archived|unknown_result|pending_result/,
      409,
      "conflict",
      "方案或图片状态已变化，请刷新后再确认。",
    ],
    [
      /not_found|forbidden|session_deleting|unauthorized/,
      404,
      "not_found",
      "任务或素材不存在，或无权访问。",
    ],
    [
      /expired|reference_|generation_unavailable/,
      410,
      "asset_expired",
      "参考图或结果已失效，请重新上传或选择。",
    ],
    [
      /quota/,
      429,
      "quota_exceeded",
      "本次操作额度不足，请减少提交内容或稍后重试。",
    ],
    [
      /provider_unavailable|feature_disabled/,
      503,
      "provider_error",
      "图片服务暂时不可用。",
    ],
    [
      /invalid|missing|required|brief_incomplete/,
      400,
      "bad_request",
      "请补齐商品资料并检查当前方案。",
    ],
  ];
  const result = map.find(([pattern]) => pattern.test(message));
  return new ApiRouteError(
    result
      ? {
          status: result[1],
          code: result[2],
          message: result[3],
          retryable: result[1] >= 500,
        }
      : {
          status: 503,
          code: "network",
          message: "创作任务暂时无法保存，请稍后重试。",
          retryable: true,
        },
  );
}
async function compile(plan: CommercePlan) {
  const compilerVersion = plan.apparel?.presentation
    ? "garment-" + plan.apparel.presentation.version
    : plan.editor?.direction ? "commerce-8" : "commerce-7";
  const template = COMMERCE_TEMPLATES.find((t) => t.id === plan.templateId && t.published);
  if (!template)
    throw new ApiRouteError({
      code: "bad_request",
      status: 400,
      message: "所选模板暂不可用。",
      retryable: false,
    });
  return Promise.all(
    plan.slots.map(async (slot) => {
      let capability;
      try {
        capability = resolveImageModel(slot).capability;
      } catch {
        throw failure("image_model_unavailable");
      }
      if (
        !capability.aspectRatios.includes(slot.aspectRatio) ||
        !capability.resolutions.includes(slot.resolution) ||
        slot.referenceIds.length > (capability.maxReferences ?? 10)
      )
        throw new ApiRouteError({
          code: "bad_request",
          status: 400,
          retryable: false,
          message: `请检查比例、分辨率和参考图数量。每张图最多可用 ${capability.maxReferences ?? 10} 张参考图。`,
        });
      let prompt: string;
      try {
        const material = plan.editor ? { ...plan.brief, name: plan.apparel?.productName ?? "" } : plan.brief;
        prompt = compileCommerceSlot(material, slot, plan.templateId, plan.slots, plan.apparel);
        const apparelModule = plan.apparel?.modules.find((m) => m.kind === "ai" && m.slotId === slot.id);
        if (!plan.apparel?.presentation && apparelModule && apparelModule.id !== "size") {
          prompt += "\n" + APPAREL_SHOTS[apparelModule.id].prompt;
          if (plan.apparel?.logoReferenceId)
            prompt += "\n最后一张为透明品牌标识，只按原图保留，不当作衣服或场景。";
          if (Array.from(prompt).length > 8000) throw new Error("请精简服装画面要求。");
        }
      } catch (error) {
        throw new ApiRouteError({
          code: "bad_request",
          status: 400,
          message: error instanceof Error ? error.message : "请精简图片要求后再保存。",
          retryable: false,
        });
      }
      const config = {
        aspectRatio: slot.aspectRatio,
        resolution: slot.resolution,
        count: 1,
        referenceIds: slot.referenceIds,
        ...(slot.targetWidth && slot.targetHeight
          ? { targetWidth: slot.targetWidth, targetHeight: slot.targetHeight }
          : {}),
        registryVersion: MODEL_REGISTRY_VERSION,
      };
      return {
        slotId: slot.id,
        prompt,
        config,
        provider: slot.provider,
        model: slot.model,
        templateVersion: template.version,
        compilerVersion,
        hash: await hashCanonicalRequest({
          slot:commerceImageInputs(slot),
          prompt,
          template: template.id,
          version: template.version,
          compiler: compilerVersion,
        }),
      };
    }),
  );
}
export function createCommerceService(client: CommerceRpc,ownerClient?:SupabaseClient) {
  return {
    async dispatch(
      userId: string,
      operation: CommerceOperation,
      taskId: string | undefined,
      raw: unknown,
      correlationId: string,
    ) {
      z.uuid().parse(userId);
      if (taskId) z.uuid().parse(taskId);
      const input =
        operation === "create"
          ? commerceCreateSchema.parse(raw)
          : operation === "save"
            ? commerceSaveSchema.parse(raw)
            : operation === "submit"
              ? commerceSubmitSchema.parse(raw)
              : operation === "select"
                ? commerceSelectSchema.parse(raw)
                : operation === "export"
                  ? commerceExportSchema.parse(raw)
                  : operation === "list"
                    ? z.object({ sessionId: z.uuid() }).parse(raw)
                    : operation === "archive"
                      ? commerceArchiveSchema.parse(raw)
                      : operation === "cancel"
                        ? commerceCancelSchema.parse(raw)
                        : z.object({ requestId: z.uuid().optional() }).parse(raw ?? {});
      if ("sessionId" in input) z.uuid().parse(input.sessionId);
      if (operation === "submit" && process.env.ZIMAGE_COMMERCE_SUBMIT_ENABLED === "false")
        throw new ApiRouteError({
          code: "service_not_ready",
          status: 503,
          message: "新的电商生图提交已暂停，已有任务仍可查看和下载。",
          retryable: true,
        });
      const args = {
        p_user_id: userId,
        p_operation: operation,
        p_task_id: taskId ?? null,
        p_input: input,
        p_request_hash: await hashCanonicalRequest({
          userId,
          operation,
          taskId,
          input,
        }),
        p_correlation_id: correlationId,
      };
      const loadCurrent = async (requestId?: string) => {
        const {data,error}=await client.rpc("commerce_dispatch",{
          ...args,p_operation:"get",p_input:requestId?{requestId}:{},p_compiled:[],
        });
        if(error) throw failure(error.message ?? error.code ?? "");
        const current=readTask(data);
        if(current.id!==taskId) throw failure("task_not_found");
        return readLegacyAvailability(client as SupabaseClient,userId,current);
      };
      // Legacy writes can return a committed receipt without expiration data.
      // Do not turn a failed metadata lookup into an apparent failed purchase.
      const mutationResult = async (value: unknown) => {
        const task = readTask(value);
        if (!task.retouch || process.env.ZIMAGE_COMMERCE_LEGACY_STORAGE !== "true") return task;
        try {
          return await readLegacyAvailability(client as SupabaseClient, userId, task);
        } catch {
          // The client must refresh this incomplete receipt before proceeding.
          return task;
        }
      };
      const purchase = operation === 'submit' ? commerceSubmitSchema.parse(input) : undefined;
      // Direct purchases go straight to the atomic dispatcher, which checks
      // the stored stage under lock even if the buyer omits retouch. A second
      // read could block recovery of a receipt from an earlier revision.
      if (purchase && (purchase.retouch || process.env.ZIMAGE_COMMERCE_LEGACY_STORAGE==='true')) {
        const current=await loadCurrent(purchase.requestId);
        const admitted=current.runs.some(r=>r.requestId===purchase.requestId);
        if(!admitted && (current.retouch || purchase.retouch)){
          if(!retouchAccess(userId).submit) retouchPaused();
          guardPurchase(current,purchase);
        }
      }
      if (operation === "submit" && creditsEnabled()) {
        // A missing or malformed receipt is not evidence that the transaction rolled back.
        // Only the explicit pre-dispatch stop above may report service_not_ready as a refusal.
        try {
          const receipt = await creditCall(client, userId, "commerce", {
            ...input,
            taskId,
            requestHash: args.p_request_hash,
            correlationId,
          });
          return await mutationResult(receipt);
        } catch (error) {
          if (error instanceof ApiRouteError && error.code !== "service_not_ready") throw error;
          throw pendingCreditError();
        }
      }
      if ("plan" in input && commercePlanSchema.parse(input.plan).scene === "xhs-poster") {
        const capability = await client.rpc("get_commerce_capabilities", {});
        if (capability.error || !(capability.data as { contentPosters?: boolean } | null)?.contentPosters)
          throw failure("commerce_not_ready");
      }
      let compiled: Awaited<ReturnType<typeof compile>> | undefined;
      if ("plan" in input) {
        // Authorized replay lookup must precede the current compiler registry.
        // The write transaction checks again after compilation to close races.
        const prior = await client.rpc("commerce_dispatch", {
          ...args,
          p_compiled: null,
        });
        if (prior.error) throw failure(prior.error.message ?? prior.error.code ?? "");
        if (prior.data !== null) return mutationResult(prior.data);
        const plan = commercePlanSchema.parse(input.plan);
        if(plan.retouch) {
          if(!retouchAccess(userId).enabled) retouchPaused();
          if(plan.retouch.stage==='accepted') {
            if(operation!=='save' || !taskId || !('expectedRevision' in input)) throw failure("invalid_retouch");
            const current=await loadCurrent();
            guardAdoption(current,plan,z.number().parse(input.expectedRevision));
            if(plan.retouch.mode==='first'){
              // Check the actual saved purchase, including a cover that is
              // not the first slot of a reordered apparel set.
              compiled = await compile(plan);
              const sample = compiled.find(s => s.slotId === plan.retouch!.sampleId);
              if(!sample || sample.hash!==current.slotHashes[sample.slotId])throw failure("revision_conflict");
            }
          } else if (plan.apparel) {
            const previous = operation === "save" && taskId ? await loadCurrent() : undefined;
            if (previous?.retouch?.stage === "preview") compiled = await compile(plan);
            guardGarmentPreview(plan, previous, compiled?.[0]?.hash);
          }
        }
        const originalPlan=plan.retouch?.goal ?? plan;
        if(originalPlan.editor?.direction && !directionEnabled(userId,originalPlan.scene))
          throw new ApiRouteError({code:'service_not_ready',status:503,retryable:true,message:'当前新方案保存已暂停。请保留草稿，已有任务可继续查看和下载。'});
        if (plan.editor || plan.apparel || plan.retouch) {
          await authorizeCommercePlan(
            client as SupabaseClient,
            userId,
            plan,
            "sessionId" in input ? z.uuid().parse(input.sessionId) : undefined,
            taskId,
            ownerClient,
          );
        }
      }
      compiled ??= "plan" in input ? await compile(commercePlanSchema.parse(input.plan)) : [];
      const { data, error } = await client.rpc("commerce_dispatch", {
        ...args,
        p_input:
          "plan" in input ? { ...input, plan: storagePlan(commercePlanSchema.parse(input.plan)) } : input,
        p_compiled: compiled,
      });
      if (error) throw failure(error.message ?? error.code ?? "");
      if (operation === "get")
        return readLegacyAvailability(client as SupabaseClient, userId, readTask(data));
      return operation === "list"
        ? z
            .array(z.unknown())
            .parse(data)
            .filter((item) => !retiredTask(item))
            .map(readTask)
        : operation === "export"
          ? commerceExportResultSchema.parse(data)
          : mutationResult(data);
    },
  };
}
