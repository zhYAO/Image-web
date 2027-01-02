import * as domain from '@zimage/domain';
import { z } from 'zod';

type Schema = Record<string, unknown>;
type Content = Record<string, { schema?: Schema }>;
type Parameter = { in: string; name: string; required: boolean; schema: Schema; description?: string };
type ApiResponse = { description: string; content: Content; headers?: Record<string, { schema: Schema }> };
type Operation = {
  operationId: string; description: string; responses: Record<string, ApiResponse>;
  security: { anonymousSession: never[] }[]; parameters: Parameter[];
  requestBody?: { required: boolean; content: Content }; deprecated?: boolean;
  'x-auth-policy': string; 'x-cache-control': string;
  'x-sse'?: { framing: string; schema: string; events: string[]; terminalEvents: string[] };
};
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const json = (schema?: Schema): Content => ({ 'application/json': schema ? { schema } : {} });
const binary = (...types: string[]): Content => Object.fromEntries(types.map(type => [type, { schema: { type: 'string', format: 'binary' } }]));
const union = (...names: string[]): Schema => ({ anyOf: names.map(ref) });
const array = (name: string): Schema => ({ type: 'array', items: ref(name) });
const query = (name: string, schema: Schema = { type: 'string' }, required = false): Parameter => ({ in: 'query', name, required, schema });
const idempotency: Parameter = { in: 'header', name: 'idempotency-key', required: true, schema: { type: 'string', format: 'uuid' }, description: 'Reuse this UUID for the same logical request. Different payload under the same UUID conflicts.' };
const billing = 'Integer Minor amounts (100 minor units = 1 credit); billing {version,totalMinor} confirms prices independently reconstructed by the server. Keep the stable request identity on retry. An unknown result requires reconciliation; never automatically refund, resubmit or purchase again.';
type ErrorStatus = 400 | 401 | 402 | 403 | 404 | 408 | 409 | 410 | 413 | 429 | 500 | 503;
const errorDescriptions: Record<ErrorStatus, string> = {
  '400': 'Invalid input, CAPTCHA or model selection.',
  '401': 'Missing, invalid or revoked identity/session; not a dependency outage.',
  '402': 'Insufficient credits; admission rejected.',
  '403': 'Missing or untrusted Origin for a state-changing request.',
  '404': 'Resource absent, inactive or not owned.',
  '408': 'Upload ingestion deadline exceeded; retain the original file before retrying.',
  '409': 'Request/revision conflict, price_changed or billing_pending; unknown results require reconciliation.',
  '410': 'Asset expired or unavailable.', '413': 'Multipart payload too large.',
  '429': 'Rate limit, independent preview quota or daily image quota exceeded.',
  '500': 'Unexpected failure normalized to the safe API error envelope.',
  '503': 'Identity, configuration, database, storage, provider or credit service unavailable; not evidence of logout.',
};
function operation(operationId: string, description: string, options: {
  auth?: string; cache?: string; success?: string; content?: Content; errors?: readonly ErrorStatus[];
  body?: Schema; bodyContent?: Content; parameters?: Parameter[];
} = {}): Operation {
  const auth = options.auth ?? 'verified-user-and-route-specific-ownership';
  const cache = options.cache ?? 'not-set-by-handler';
  return {
    operationId, description, security: auth === 'verified-user-and-route-specific-ownership' ? [{ anonymousSession: [] }] : [],
    parameters: options.parameters ?? [], 'x-auth-policy': auth, 'x-cache-control': cache,
    ...(options.body || options.bodyContent ? { requestBody: { required: true, content: options.bodyContent ?? json(options.body) } } : {}),
    responses: {
      [options.success ?? '200']: { description: 'Success', content: options.content ?? json(),
        ...(cache === 'not-set-by-handler' ? {} : { headers: { 'Cache-Control': { schema: { type: 'string', const: cache } } } }),
      },
      ...Object.fromEntries((options.errors ?? [400, 401, 500, 503] as const).map(status => [String(status), { description: errorDescriptions[status], content: json(ref('ApiError')) }])),
    },
  };
}
function retired(operationId: string): Operation {
  return { operationId, description: 'Retired batch write. Always 410 before authentication, database access, claiming or submission. Authenticated history reads remain available.', deprecated: true, security: [], parameters: [], 'x-auth-policy': 'retired-before-auth', 'x-cache-control': 'no-store', responses: {
    '410': { description: 'Batch creation/advancement is disabled.', content: json(ref('Gone')), headers: { 'Cache-Control': { schema: { type: 'string', const: 'no-store' } } } },
  } };
}
function schemas(): Record<string, Schema> {
  const contracts: Record<string, z.ZodType> = {
    ApiError: domain.apiErrorSchema, Account: domain.accountSchema, AccountPatch: domain.accountPatchSchema,
    Credentials: domain.credentialsSchema, Registration: domain.registrationSchema, EmailAuth: domain.emailAuthSchema, Otp: domain.otpSchema,
    ChatRequest: domain.chatRequestSchema, ChatEvent: domain.chatEventSchema,
    ImageRequest: domain.imageRequestSchema, RecreateImageRequest: domain.recreateImageRequestSchema,
    ImageSubmission: domain.imageSubmissionResponseSchema, ImageBatch: domain.generationBatchResponseSchema,
    AssetUrlBatchRequest: domain.assetUrlBatchRequestSchema, AssetUrlBatchResponse: domain.assetUrlBatchResponseSchema,
    GenerationAssetUrl: domain.generationAssetUrlResponseSchema, ReferenceUpload: domain.referenceUploadResponseSchema,
    CreateSession: domain.createSessionRequestSchema, RenameSession: domain.renameSessionRequestSchema,
    Session: domain.sessionResponseSchema, Sessions: domain.listSessionsResponseSchema, DeleteSession: domain.deleteSessionResponseSchema, Timeline: domain.timelineResponseSchema,
    Skills: domain.skillsResponseSchema, ProviderStatus: domain.providerStatusResponseSchema, Quota: domain.quotaSchema,
    CreditWallet: domain.creditWalletSchema, CreditLedger: domain.creditLedgerSchema, CreditCatalog: domain.creditCatalogSchema, CreditQuote: domain.creditQuoteSchema, CreditConfirmation: domain.creditConfirmationSchema,
    CreditQuoteRequest: z.union([z.strictObject({ items: z.array(domain.creditItemSchema).min(1).max(8) }), z.strictObject({ action: z.enum(['image', 'recreate', 'commerce']), input: z.record(z.string(), z.unknown()) })]),
    OptimizeRequest: domain.creativeTextOptimizeRequestSchema, OptimizeResult: domain.creativeTextOptimizeResponseSchema,
    PackageRequest:domain.packageRequestSchema,PackageOrder:domain.packageOrderViewSchema,PackageQuote:domain.packageQuoteResponseSchema,PackageAvailability:z.object({enabled:z.boolean()}),PackageOrders:z.object({orders:z.array(z.object({id:z.uuid()})).max(100)}),
    CommerceApparel: domain.commerceApparelSchema, CommerceEditor: domain.commerceEditorSchema,
    CreationLibrary: domain.libraryPageSchema,
    CommerceTask: domain.commerceTaskSchema, ApparelTask: domain.apparelTaskSchema,
    CommerceCreate: domain.commerceCreateSchema, ApparelCreate: domain.apparelCreateSchema,
    CommerceSave: domain.commerceSaveSchema, ApparelSave: domain.apparelSaveSchema,
    RetouchAccess: domain.retouchAccessSchema,
    CommerceSubmit: domain.commerceSubmitSchema, ApparelSubmit: domain.apparelSubmitSchema,
    CommerceSelect: domain.commerceSelectSchema, ApparelSelect: domain.apparelSelectSchema,
    CommerceExport: domain.commerceExportSchema, ApparelExport: domain.apparelExportSchema,
    CommerceExportResult: domain.commerceExportResultSchema, ApparelExportResult: domain.apparelExportResultSchema,
    CommerceArchive: domain.commerceArchiveSchema, CommerceCancel: domain.commerceCancelSchema,
    CommercePromote: domain.commercePromoteSchema, CommercePromoteResult: domain.commercePromoteResultSchema,
    CreativeBatch: domain.creativeBatchSchema,
    CommerceDownload: domain.commerceDownloadSchema,
    SampleRequest: domain.sampleRequestSchema, SampleReport: domain.sampleReportSchema,
    DeleteAccount: domain.credentialsSchema.pick({ password: true }).extend({ confirmation: z.literal('DELETE') }),
    PasswordRequest: z.object({ password: z.string(), recovery: z.boolean().default(false) }), RecoveryVerify: domain.otpSchema.extend({ password: z.string() }),
    Accepted: z.object({ accepted: z.literal(true) }),
    PasswordResult: z.union([z.object({ updated: z.literal(false), reason: z.string().optional() }), z.object({ updated: z.literal(true), reauthenticationRequired: z.boolean() })]),
    Gone: z.object({ code: z.literal('gone'), message: z.string() }), VerifiedSession: z.object({ id: z.uuid() }),
    SignedReference: z.object({ url: z.string(), expiresAt: z.iso.datetime() }), UploadCount: z.object({ count: z.number().int().min(0), limit: z.literal(64) }),
  };
  // Input projection represents apparel's pre-transform shape too. Runtime
  // refinements/normalization, ownership and engine dispatch remain authoritative.
  const result: Record<string, Schema> = Object.fromEntries(Object.entries(contracts).map(([name, schema]) => {
    const { $schema: dialect, ...shape } = z.toJSONSchema(schema, { io: 'input' });
    void dialect;
    return [name, shape];
  }));
  // These runtime schemas use preprocess. Preserve their exact wire allowlists
  // explicitly instead of turning an unsupported conversion into an empty schema.
  const publicValue = (maxLength: number) => ({ anyOf: [{ type: 'string', minLength: 1, maxLength, description: 'Trimmed nonblank string, no control characters; runtime refinement applies.' }, { type: 'null' }] });
  result.PublicConfig = {
    type: 'object', additionalProperties: false,
    required: ['schemaVersion', 'formalAuth', 'dataMode', 'captchaSiteKey', 'approvedLegalVersion', 'registrationEnabled'],
    properties: { schemaVersion: { type: 'integer', const: 1 }, formalAuth: { type: 'boolean' }, dataMode: { type: 'string', const: 'http' }, captchaSiteKey: publicValue(2048), approvedLegalVersion: publicValue(80), registrationEnabled: { type: 'boolean' } },
    allOf: [{ if: { properties: { registrationEnabled: { const: true } }, required: ['registrationEnabled'] }, then: { properties: { formalAuth: { const: true }, captchaSiteKey: { type: 'string' }, approvedLegalVersion: { type: 'string' } } } }],
    'x-domain-schema': 'publicConfigSchema',
  };
  result.ApiMeta = { type: 'object', additionalProperties: false, required: ['schemaVersion', 'backendRelease', 'api', 'capabilities'], properties: {
    schemaVersion: { type: 'integer', const: 1 }, backendRelease: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
    api: { type: 'object', additionalProperties: false, required: ['major', 'minor'], properties: { major: { type: 'integer', const: 1 }, minor: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } } },
    capabilities: { type: 'array', maxItems: 256, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[a-z][a-z0-9]*(?:[._:-][a-z0-9]+)*$' } },
  }, 'x-domain-schema': 'apiMetaSchema' };
  return result;
}
export function buildOpenApiDocument() {
  const readErrors = [400, 401, 404, 500, 503] as const;
  const writeErrors = [400, 401, 403, 404, 409, 410, 429, 500, 503] as const;
  const paidErrors = [400, 401, 402, 403, 404, 409, 410, 429, 500, 503] as const;
  const paths: Record<string, Record<string, Operation>> = {
    '/api/account': {
      get: operation('getAccount', 'Current verified owner profile and email.', { content: json(ref('Account')) }),
      patch: operation('updateAccount', 'Update display name and return the verified account.', { body: ref('AccountPatch'), content: json(ref('Account')), errors: [400, 401, 403, 500, 503] }),
      delete: operation('requestAccountDeletion', 'Reauthenticate password and confirmation DELETE. HTTP 200 may contain accepted:false. Accepted asynchronous deletion signs out locally.', { body: ref('DeleteAccount'), content: json({ type: 'object', required: ['accepted'], properties: { accepted: { type: 'boolean' }, status: { const: 'deleting' } } }), errors: [400, 401, 403, 500, 503] }),
    },
    '/api/auth/session': { get: operation('getVerifiedSession', 'Verified owner ID only; no profile or email. A 503 is not evidence of logout.', { cache: 'private, no-store', content: json(ref('VerifiedSession')), errors: [401, 500, 503] }) },
    '/api/health/ready': { get: operation('getReleaseHealth', 'Public liveness/build version only, not database, authentication, queue or provider readiness.', { auth: 'public', cache: 'no-store', errors: [], content: json({ type: 'object', required: ['status', 'version'], properties: { status: { const: 'ok' }, version: { type: 'string' } } }) }) },
    '/api/public-config': { get: operation('getPublicConfig', 'Public configuration for verified accounts over HTTP. Registration requires an approved legal version and CAPTCHA site key. Invalid configuration returns 503.', { auth: 'public', cache: 'no-store', content: json(ref('PublicConfig')), errors: [503] }) },
    '/api/meta': { get: operation('getApiMeta', 'Backend release, API major/minor and implemented capabilities, not dependency health or permission to charge. Missing/invalid release identity returns 503. Deployment checks must also verify the exact backend combination.', { auth: 'public', cache: 'no-store', content: json(ref('ApiMeta')), errors: [503] }) },
    '/api/credits': { get: operation('getCreditWallet', 'Owner availableMinor, frozenMinor and spentMinor; 100 minor units = 1 credit.', { cache: 'no-store', content: json(ref('CreditWallet')) }) },
    '/api/credits/ledger': { get: operation('getCreditLedger', 'Append-only owner ledger newest first; items and nextCursor.', { cache: 'no-store', content: json(ref('CreditLedger')), parameters: [query('cursor', { type: 'string', pattern: '^\\d{1,18}$' })] }) },
    '/api/credits/pricing': { get: operation('getCreditPrices', 'Current prices and enabled flag from the account pricing service. An unavailable catalog returns 503.', { cache: 'no-store', content: json(ref('CreditCatalog')) }) },
    '/api/credits/quote': { post: operation('quoteCredits', `POST priced items or action image/recreate/commerce and input; returns version, totalMinor and priced items. ${billing}`, { cache: 'no-store', body: ref('CreditQuoteRequest'), content: json(ref('CreditQuote')), errors: paidErrors }) },
    '/api/chat': { post: operation('streamChat', `SSE data frames contain chatEventSchema JSON. Before headers failures use HTTP errors; afterward stream.failed. Disconnect aborts upstream but cannot prove zero cost. Credit mode requires a stable requestId for replay/recovery. ${billing}`, { cache: 'no-cache, no-transform', body: ref('ChatRequest'), content: { 'text/event-stream': { schema: { type: 'string', description: 'data: <chatEventSchema JSON> followed by two newlines' } } }, errors: paidErrors }) },
    '/api/creative-text/optimize': { post: operation('optimizeCreativeText', `Optimize a field or draft from up to three private session images. Empty text requires imageContext. A commerce submission pause returns 503 before billing. Credit mode requires a stable requestId. ${billing}`, { cache: 'no-store', body: ref('OptimizeRequest'), content: json(ref('OptimizeResult')), errors: paidErrors }) },
    '/api/image': { post: operation('submitImage', `Direct generation takes up to ${domain.MAX_DIRECT_REFERENCES} referenceIds, or ${domain.MAX_APPAREL_REFERENCES} when params.scene is apparel-catalog including display photos and logo. A skillId requires saved Skill confirmation and returns 409 here. Recover matching idempotency-key before new admission. ${billing}`, { success: '202', parameters: [idempotency], body: ref('ImageRequest'), content: json(ref('ImageSubmission')), errors: paidErrors }) },
    '/api/image/recreate': { post: operation('recreateImage', `Recreate single/failed/all; generationId is required only for single mode. ${billing}`, { success: '202', parameters: [idempotency], body: ref('RecreateImageRequest'), content: json(ref('ImageSubmission')), errors: paidErrors }) },
    '/api/image/{id}': { get: operation('getImageBatch', 'Owner generation batch in an active business session.', { content: json(ref('ImageBatch')), errors: readErrors }) },
    '/api/assets/{id}/content': { get: operation('readPrivateObject', 'Read an unexpired native signed asset after rechecking the current owner, session and object lifetime.', { auth: 'expiring-object-signature', cache: 'private, no-store', parameters: [query('expires', { type:'integer' }, true), query('signature', { type:'string' }, true)], content: binary('image/png','image/jpeg','image/webp'), errors: [404,503] }) },
    '/api/generations/asset-urls': { post: operation('signVisibleGenerationAssets', 'Sign up to 24 owned assets in active sessions for 60 seconds.', { body: ref('AssetUrlBatchRequest'), content: json(ref('AssetUrlBatchResponse')), errors: [400,401,403,503] }) },
    '/api/generations/{id}/asset-url': { get: operation('signGenerationAsset', 'Owner/active-session checks before signing a private asset for 60 seconds; expiry is 410. Handler does not explicitly set Cache-Control.', { content: json(ref('GenerationAssetUrl')), errors: [400, 401, 404, 410, 500, 503] }) },
    '/api/references/{id}/asset-url': { get: operation('signReferenceAsset', 'Owner/active-session reference lookup. Sign active, unexpired uploads for one hour. Missing or inaccessible photos return 404, expired uploads 410 and unavailable lookups 503.', { cache: 'no-store', content: json(ref('SignedReference')), errors: [400, 401, 404, 410, 500, 503] }) },
    '/api/commerce-packages':{
      get:operation('getCommercePackage','Read availability or recover the original owned order. Existing recovery remains available when new paid calls are disabled.',{cache:'private, no-store',content:json(union('PackageAvailability','PackageOrder','PackageOrders')),parameters:[query('active',{type:'string',enum:['1']}),query('orderId',{type:'string',format:'uuid'}),query('quoteId',{type:'string',format:'uuid'})],errors:[400,401,404,409,500,503]}),
      post:operation('manageCommercePackage','Confirm a frozen maximum, analyze, review facts, plan and submit one whole A+ package. Settle only verified actual usage; missing evidence or cap overruns require review. Cancellation before image submission refunds all. Cost configuration and both feature switches start disabled.',{cache:'private, no-store',body:ref('PackageRequest'),content:json(union('PackageQuote','PackageOrder')),errors:[400,401,402,403,404,409,410,413,429,500,503]}),
    },
    '/api/commerce-analysis': { post: operation('analyzeCommerceImages', 'Verified-user analysis admission is closed pending approved metered pricing and durable recovery. Always returns service_not_ready; never uploads, reserves credit or calls a provider.', { success: '503', errors: [401, 403, 503] }) },
    '/api/health/providers': { get: operation('getProviderHealth', 'Verified user only. Stored provider health and registry capabilities; this read does not call providers.', { content: json(ref('ProviderStatus')), errors: [401, 500, 503] }) },
    '/api/quotas': { get: operation('getQuota', 'Verified owner independent daily image quota.', { content: json(ref('Quota')), errors: [401, 500, 503] }) },
    '/api/sessions': {
      get: operation('listSessions', 'List authenticated owner sessions.', { content: json(ref('Sessions')), errors: [401, 500, 503] }),
      post: operation('createSession', 'Create one session; optional requestId is the preview reservation business identity.', { success: '201', body: ref('CreateSession'), content: json(ref('Session')), errors: writeErrors }),
    },
    '/api/sessions/{id}': {
      delete: operation('deleteSession', 'Mark an owned session deleting; accepted deletion is asynchronous.', { success: '202', content: json(ref('DeleteSession')), errors: writeErrors }),
      patch: operation('renameSession', 'Rename an owned active session.', { body: ref('RenameSession'), content: json(ref('Session')), errors: writeErrors }),
    },
    '/api/sessions/{id}/timeline': { get: operation('getTimeline', 'Owned session timeline with cursor and optional task state.', { content: json(ref('Timeline')), parameters: [query('after', { type: 'integer', minimum: 1 }), query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 50 })], errors: readErrors }) },
    '/api/skills': { get: operation('listSkills', 'Public registry metadata; no provider calls.', { auth: 'public', content: json(ref('Skills')), errors: [500] }) },
    '/api/creative-templates': { get: operation('listCreativeTemplates', 'Public scenes and template metadata (id/name/version/source/validation/published). Nested metadata shape is not fully modeled.', { auth: 'public', errors: [] }) },
    '/api/openapi.json': { get: operation('getOpenApiDocument', 'This structural API document. Inventory and local fixtures do not constitute HTTP/Proxy acceptance.', { auth: 'public', cache: 'public, max-age=300', errors: [] }) },
    '/api/uploads': {
      get: operation('countReferenceUploads', 'Count owner active/pending references in an active session; server limit 64 (composer selection limit remains 4).', { cache: 'private, no-store', content: json(ref('UploadCount')), parameters: [query('sessionId', { type: 'string', format: 'uuid' }, true)], errors: readErrors }),
      post: operation('uploadReference', 'Multipart file and sessionId. Optional uploadGroupId reuses a ready, unexpired upload only for identical file bytes and metadata in the same owner, session and draft. PNG/JPEG/WebP <=10 MiB; invalid file validation remains HTTP 400. Total multipart ingestion is bounded to 10 MiB + 256 KiB and 30 seconds, with two admitted uploads per process through Storage finalization. Validate identity and active-session ownership before private Storage write; existing durable intents and compensation remain.', {
        success: '201', content: json(ref('ReferenceUpload')), errors: [...writeErrors, 408, 413],
        bodyContent: { 'multipart/form-data': { schema: {
          type: 'object', required: ['file', 'sessionId'],
          properties: { file: { type: 'string', format: 'binary' }, sessionId: { type: 'string', format: 'uuid' }, uploadGroupId: { type: 'string', format: 'uuid' } },
        } } },
      }),
    },
    '/api/commerce/import-url': { post: operation('importPublicProductImage', 'Import one public HTTPS image after DNS, address, redirect, type and size checks. X-Import-Source identifies image or page. No provider generation.', { cache: 'private, no-store', body: { type: 'object', required: ['url'], properties: { url: { type: 'string', format: 'uri', maxLength: 2048 } } }, content: binary('image/png', 'image/jpeg', 'image/webp'), errors: [400, 401, 403, 500, 503] }) },
    '/api/creative-batches': { post: retired('createRetiredCreativeBatch'), get: operation('listCreativeBatchHistory', 'Read owner history by sessionId; does not resume or submit pending items.', { cache: 'no-store', parameters: [query('sessionId', { type: 'string', format: 'uuid' }, true)], content: json(array('CreativeBatch')), errors: readErrors }) },
    '/api/creative-batches/{id}': { get: operation('getCreativeBatchHistory', 'Read owned historical batch; launch remains retired.', { cache: 'no-store', content: json(ref('CreativeBatch')), errors: readErrors }), post: retired('advanceRetiredCreativeBatch') },
    '/api/creative-batches/{id}/progress': { get: operation('getCreativeBatchProgress', 'Read owned historical progress including terminal state; shape is not fully modeled. Does not advance work.', { cache: 'no-store', errors: readErrors }) },
    '/api/creative-batches/{id}/download': { post: operation('downloadCreativeBatch', 'Owner history ZIP validates current tasks/assets and includes a report for partial/empty results. Does not restart generation.', { cache: 'private, no-store', content: binary('application/zip'), errors: writeErrors }) },
    '/api/internal/creative-batch-worker': { post: retired('runRetiredCreativeBatchWorker') },
    '/api/creation-library': {
      get: operation('listCreationLibrary', 'Page through active owner task IDs or successful non-commerce images. Group image batches by session across all pages before display.', { cache: 'private, no-store', parameters: [query('kind', { type:'string', enum:['tasks','images'] }, true), query('after', { type:'string', format:'uuid' })], content:json(ref('CreationLibrary')), errors:readErrors }),
    },
    '/api/creative-tasks': {
      get: operation('listCreativeTasks', 'List owned tasks by sessionId; engine=apparel-catalog chooses the existing apparel handler.', { cache: 'no-store', parameters: [query('sessionId', { type: 'string', format: 'uuid' }, true)], content: json({ anyOf: [array('CommerceTask'), array('ApparelTask')] }), errors: readErrors }),
      post: operation('createCreativeTask', 'Save a task revision. Optional editor.direction v2 binds one product group to ordered image observations and immutable shot choices. Apparel v31 keeps the photographed opening and both sleeve positions for eligible single worn fronts. Apparel v30 accepts optional front-only wornDetails marks for one buttonRow (left or right, 1 to 16 visible buttons), chestFlaps and waistFlaps (left, right or both) in image coordinates. Apparel v29 retains wrist positions with individual cuff confirmations and uses the visible sleeve outline for rear views. Optional footwearPose 1 recomputes sideRest per shot from a single oriented shoe and an explicit resting side. Confirmed views keep the original as their only input. Optional studyShift values 1 through 3 rotate only an eligible automatic close-up in an eligible product set using the styling 12 family. Optional sceneLight 1 on direction and server-recomputed slot styling selects local lighting for eligible existing compact sets or supported side-rest footwear. Expanding those to five retains only an unchanged cover light. Optional sceneLight 2 separates the product from the setting on eligible automatic signature and context shots of new three- or five-shot sets using styling 12 or 20. Edited shots, directed props and archived orders do not upgrade. Styling 23 directs a horizontal camera on eligible measured night views in automatic three-shot sets. A measured rim is not a product classification. Styling 22 uses a horizontal telephoto view for upright products with a measured rim under the same constraints as styling 21. Styling 21 uses the adopted cover as the second reference for camera height and proportions only in an unedited compact night context with a measured rim. The first reference controls product identity. Styling 20 isolates the middle or a single outer edge in eligible automatic details. Styling 19 holds the camera height constant for automatic wide shots with the same rim evidence as styling 17. Styling 18 frames automatic detail shots using marks visible inside the crop only. Styling 17 reframes whole views independently when a dark compact set has a measured curved rim above a tall color field. It preserves the study and does not reuse the first background. Styling 16 varies close-up boundaries, background and lighting by visible area on an undirected automatic study, preserving the other styling 12 cameras. Styling 15 refines the viewing height of upright, tall containers with a clearly visible side in eligible low-light sets. Styling 14 can vary the physical cover and context for an undirected compact first-shot set with a single usable dark product photo and measured edge colors. Its study and historical paid cameras are unchanged. Styling 13 retains the version 12 set and uses a separate full view only for an eligible automatic study with a confirmed product direction. The study keeps the visible side and component orientation while varying distance, light and background. It does not count as a room or a close-up. Optional direction.perspective 1 enables upright projection on eligible v4 product shots. Version 2 adds shallow top projection to eligible whole views in automatic product sets with styling 9 or 10. Styling 10 only changes eligible cover sets and positioning. Perspective 3 can also use the accepted creative cover for projection on matching whole views of one upright product. Its original photo stays first. Styling 11 and 12 require measured upperArc before sharing this projection. Without this signal, independently restage the raw photo. Covers use the surface belonging to the selected setting. Styling 12 also gives automatic wide and negative-space shots distinct physical settings. A diagonal outline alone cannot establish an upright or overhead view. Other scenes and close-ups have independent lighting and framing. Existing revisions retain their original prompts. For apparel-catalog, 1–4 AI slots are billed on submit and the optional size module is rendered locally. In apparel.presentation v18, original full photos may have detailState (print, partial-print or missing). Use view worn for an unknown worn angle, or onBody true with front, back or side. Replace incomplete photos before a whole-garment render. A new garment retouch preview requires v33. Apparel v33 strengthens worn-to-still-life detail fidelity (preserving real fit, collar shape, cuff rolls, fastener count, pockets, stitch lines and occlusion while blocking scarf, body posture and background texture bleed), strictly restricts macro and local references to real selections without expanding to neck or unrelated areas, blocks missing required whole-garment or dual-face references, and surfaces explicit view degradation when front/back direction is unconfirmed. A single eligible worn front uses the original opening, cuff surfaces and arm positions on a white cover. It preserves observed sleeve positions on worn back views and relaxes temporary pulls on still skirts. Native workers can request a 1056x1408 canvas for eligible v20, v21, v22, v23, v24, v25, v26, v27, v28, v29, v30, v31, v32 and v33 3:4 1K apparel photography, based on the purchased revision. Clients cannot specify this provider canvas. V28 anchors visible wrist heights and pocket rows on a single automatic front coat proof and its guided outfit. V26 distinguishes the original button and buttonhole edges on eligible front views of a single worn coat. V24 permits optional wornDetails only on original onBody views. A front can specify placket (open, closed, partial). Front and back can specify leftCuff and rightCuff as seen on screen (outer, inner, straight, or tucked on a back without confirmed structure). A side can specify facing (left or right), independent of sideFacing. Front and side can flag hemLifted (true). Observations cannot certify hidden details. V23 distinguishes visible fastening and cuff folds on frontal worn coats and asks for supporting evidence when the requested detail is reported indistinct. V19 adds clear for confirmed structure. From v20, print confirms the pattern only. Use complete to confirm both structure and pattern on this view. Known missing details require unobstructed full photos of the same face before purchase. Older paid cameras keep their prompts. Version 17 distinguishes a button location from a request to fasten patterned outerwear. Version 16 and later send only the matching uploaded extract to a marked fabric slot, followed by the optional logo. The full ordered brief remains available for comparisons and other slots. Unmatched marks keep all references. Version 15 and later frame the visible trouser details across the selected width without prescribing a pair. A flat profile preserves overlapping, uneven and single legs when specified. Version 14 and later follow visible panels under a removable styling layer. A stand-alone trouser profile can use a side flat lay to show separate cuffs. Marked trouser details can be laid flat when the selected camera and support allow it. Version 12 and later support optional sideFacing (front or back) on a side input only. A profile never proves a full front or rear. Versions 11 and later prioritize the matching detail extract for a focused macro, otherwise use the marked field on its original. The upload order does not change. Version 10 and later protect uncertain sleeve surfaces. Versions 9 and later separate the supported resting shape from transient poses, keep documented cuts and explicit motion, and use local detail references from permitted views. Lower garments can use an oblique rear flat lay or a supported profile. They bind ordered views to product uploads only, with auto, flat, volume or hanger styling. An optional fabricFocus pairs one product reference id with an upright normalized box (x, y, w, h) for the fabric shot only. Specify the target for outfit-only photos. Explicit accessory exclusions guide separation of fabric layers. A v8 or newer detail input may include extract {id,box} referring to a non-detail product input and an upright normalized region. The extracted photo counts toward the ten-reference limit, including the optional Logo. Original uploads remain ordered and the frame follows garment construction. Saved v1 through v17 plans retain their camera settings. Label a full back or side before requesting one. Detail-only inputs can generate only fabric. Omission preserves the legacy camera. A+ accepts at most ten inputs including 1–6 products. Only the legacy fixed layout uses plan.engine.', { cache: 'no-store', body: union('CommerceCreate', 'ApparelCreate'), content: json(union('CommerceTask', 'ApparelTask')), errors: writeErrors }),
    },
    '/api/creative-tasks/retouch': { get: operation('readRetouchAccess','Read the signed-in account’s permission to prepare a single proof and to submit new paid shots. The server repeats eligibility, approval and charge checks on writes.',{cache:'private, no-store',content:json(ref('RetouchAccess')),errors:readErrors}) },
    '/api/creative-tasks/observe': { post: operation('observeCreativeSample','Read only. Measure color, contrast, light and visual structure of one active session upload or upright region. Include scene numbers from this user\'s recent delivered plans for identical and adjacent uploads. Set cameraVersion to 4 to include the detail area, perimeter colors, earlier positions and up to twelve delivered directions for this sample plus two from other products per shooting mode. On a complete product upload with cameraVersion 4, opt in with readUpperArc to include upperArc when a prominent curved upper contour is visible on a plain field. For the same scope, X-ZImage-Rim-Observation with value 1 opts into rimAboveColumn, a measurement of two curved edges above a tall field of color in a dark photograph. For an uncropped product with cameraVersion 4, X-ZImage-Study-History header values 1 and 2 opt into recentStudies (at most two different successful automatic detail areas for this sample). Value 2 also opts into recentRooms (one to three distinct environments actually delivered in its latest eligible automatic set). With history 2, X-ZImage-Adjacent-Rooms: 1 also requests adjacentRooms (only one to three distinct physical scene numbers from the latest eligible delivery for another original of this owner). No external model or credits.',{cache:'private, no-store',parameters:[{in:'header',name:'X-ZImage-Study-History',required:false,schema:{type:'string',enum:['1','2']}},{in:'header',name:'X-ZImage-Adjacent-Rooms',required:false,schema:{type:'string',enum:['1']}},{in:'header',name:'X-ZImage-Rim-Observation',required:false,schema:{type:'string',enum:['1']}}],body:ref('SampleRequest'),content:json(ref('SampleReport')),errors:writeErrors}) },
    '/api/creative-tasks/{id}': {
      get: operation('getCreativeTask', 'Read owned commerce task, asset expiry and permitted retries. An optional requestId reconciles the original receipt without another submission.', { cache: 'no-store', parameters:[query('requestId',{type:'string',format:'uuid'})], content: json(union('CommerceTask', 'ApparelTask')), errors: readErrors }),
      patch: operation('saveCreativeTask', 'Save owned plan with revision checks.', { cache: 'no-store', body: union('CommerceSave', 'ApparelSave'), content: json(union('CommerceTask', 'ApparelTask')), errors: writeErrors }),
    },
    '/api/creative-tasks/{id}/select': { post: operation('selectCreativeTaskAsset', 'Select existing generation/run with revision checks.', { cache: 'no-store', body: union('CommerceSelect', 'ApparelSelect'), content: json(union('CommerceTask', 'ApparelTask')), errors: writeErrors }) },
    '/api/creative-tasks/{id}/export': { post: operation('exportCreativeTask', 'Validate owner selection and return export metadata, not bytes.', { cache: 'no-store', body: union('CommerceExport', 'ApparelExport'), content: json(union('CommerceExportResult', 'ApparelExportResult')), errors: writeErrors }) },
    '/api/creative-tasks/{id}/archive': { post: operation('archiveCreativeTask', 'Archive commerce task; apparel engine rejects this operation with 400.', { cache: 'no-store', body: ref('CommerceArchive'), content: json(ref('CommerceTask')), errors: writeErrors }) },
    '/api/creative-tasks/{id}/cancel': { post: operation('cancelCreativeTask', 'Cancel supported commerce work without assuming unknown outcomes refundable. Apparel rejects this operation with 400.', { cache: 'no-store', body: ref('CommerceCancel'), content: json(ref('CommerceTask')), errors: writeErrors }) },
    '/api/creative-tasks/{id}/promote': { post: operation('promoteCreativeTaskReference', 'Promote an owned result into a reference with durable intent/compensation checks.', { body: ref('CommercePromote'), content: json(ref('CommercePromoteResult')), errors: writeErrors }) },
    '/api/creative-tasks/{id}/assets/{assetId}': { get: operation('readApparelTaskAsset', 'Owner-checked apparel JPEG bytes with nosniff.', { cache: 'private, no-store', content: binary('image/jpeg'), errors: [400, 401, 404, 410, 500, 503] }) },
    '/api/creative-tasks/{id}/download': { post: operation('downloadCreativeTask', 'Owner single/zip/long JPG/PNG or apparel ZIP. GPT product images export at the selected aspect ratio. Preview returns one current quick-set PNG without recording an export. Proof renders the selected final JPG/PNG using the same per-slot frames as download, without an export. Proof includes the optional X-ZImage-Inspection header with versioned source and final pixel digests, light and texture maps, and edge warnings. Contain preserves the full image. V19 3:4 model shots use matching margins on complex backgrounds. Original (fit original) retains the oriented source aspect ratio in proof, single or ZIP for apparel AI slots without fixed dimensions, extra copy or layouts. Incompatible with long, preview, safeExport and focus. Cover takes a single slot focus. Detail is for unlocked apparel fabric shots without a logo on v8 or newer. Marked fabric shots on apparel.presentation v13 and later default to contain. With v16, contain leaves high-contrast margins white on marked fabric shots. Current apparel previews and downloads can reuse source bytes after access checks. A timed-out apparel transfer returns a retryable 503 without requesting new generation. Choosing detail may center-crop an opaque source up to 6 percent per side. Larger gaps and transparency preserve the full image. ZIP names retain original slot ordinals. safeExport ec03-white-8 requires one current selection, single PNG, valid revision and eligible detail template; apparel rejects safeExport. Live selection checks remain authoritative. Staged bundles and long images check expiry again before delivery. A retryable capacity error allows download from the same selection. Delivery responses include X-ZImage-Delivery-Task, X-ZImage-Delivery-Revision and X-ZImage-Delivery-Source headers for provenance tracing.', { cache: 'private, no-store', body: union('CommerceDownload', 'ApparelExport'), content: binary('application/zip', 'image/jpeg', 'image/png'), errors: writeErrors }) },
  };
  const submit = operation('submitCreativeTask', `Submit saved task with stable body requestId and revision. Opt-in retouch requires the current stage. Apparel retouch edition 7 keeps garment openings and separates the resting hem from temporary tension. Selected garment proofs use retouch edition 8 to preserve visible overlap, orientation and attached details. Apparel retouch edition 9 keeps flat and hanging shots separate. A flat-to-hanging or hanging-to-flat change uses the original photos without a transferred proof. Apparel retouch edition 10 limits oblique shots to visible edges and separates worn closures and accessories. New garment previews use the server-verified edition and guide slots. Editing a saved preview may retain its edition only with the same compiled sample and compatible views. Saved product covers retain styling version 4. Automatic sets retain styling version 5 for compatible whole and wide shots and saved close-ups. Saved styling version 6 trials retain their close-ups. Styling version 7 is reserved for first-shot product sets. It stages compatible covers, long shots and negative-space shots independently. A version 7 long shot uses the original product without attaching the cover. Styling version 8 uses version 7 for eligible full views and changes the light pattern only in existing background space on automatic close-ups. It keeps the version 5 focal point, framing and main light. Styling version 9 preserves the version 8 detail shot, coordinates the horizon across compatible single products and stages wide and negative-space views independently from a styled cover. Versions 7 through 9 require the first proof as a delivered cover. Other slots retain their earlier shot versions. Explicit lighting and framing take precedence. Separate proofs keep a neutral background. Earlier proof editions retain their original instructions. Proofs requiring an extra reference check available transfer capacity before purchase. This does not reserve the upload. Approval saves a revision without purchase. Submit only the unpaid remainder. A retake requires the latest generation id and one slot. Commerce and apparel AI admission return 202. Legacy fixed layout rendering returns 200. Existing submission gates remain authoritative. ${billing}`, { cache: 'no-store', success: '202', body: union('CommerceSubmit', 'ApparelSubmit'), content: json(ref('CommerceTask')), errors: paidErrors });
  submit.responses['200'] = { description: 'Apparel rendering result', content: json(ref('ApparelTask')), headers: { 'Cache-Control': { schema: { type: 'string', const: 'no-store' } } } };
  paths['/api/creative-tasks/{id}/submit'] = { post: submit };
  for (const [path, methods] of Object.entries(paths)) for (const method of Object.values(methods)) {
    for (const match of path.matchAll(/\{([^}]+)\}/g)) {
      const name = match[1];
      if (name) method.parameters.push({ in: 'path', name, required: true, schema: method.deprecated ? { type: 'string' } : { type: 'string', format: 'uuid' }, description: 'Validated by the route/domain helper; API ownership checks remain mandatory.' });
    }
    if (path.startsWith('/api/creative-tasks') && !path.includes('/assets/') && !path.endsWith('/promote') && !path.endsWith('/retouch')) method.parameters.push(query('engine', { type: 'string', enum: ['apparel-catalog'] }));
  }
  for (const [path, id, body, content, errors] of [
    ['login', 'loginAccount', 'Credentials', json({ type: 'object', required: ['authenticated'], properties: { authenticated: { const: true } } }), [400, 401, 403, 429, 500, 503]],
    ['register', 'registerAccount', 'Registration', json(ref('Accepted')), [400, 403, 429, 500, 503]],
    ['resend', 'resendSignupOtp', 'EmailAuth', json(ref('Accepted')), [400, 403, 429, 500, 503]],
    ['recovery', 'requestPasswordRecovery', 'EmailAuth', json(ref('Accepted')), [400, 403, 429, 500, 503]],
    ['verify', 'verifySignupOtp', 'Otp', json({ type: 'object', required: ['returnTo', 'userId'], properties: { returnTo: { type: 'string' }, userId: { type: 'string' } } }), [400, 401, 403, 429, 500, 503]],
    ['recovery/verify', 'verifyPasswordRecovery', 'RecoveryVerify', json(ref('PasswordResult')), [400, 403, 429, 500, 503]],
  ] as const) paths[`/api/auth/${path}`] = { post: operation(id, 'Authentication flow requires exact trusted Origin, flow-specific CAPTCHA and server rate limiting. Register requires matching APPROVED_LEGAL_VERSION; mail requests avoid account enumeration. OTP consumed only by explicit POST, never page opening. Password result HTTP 200 may contain updated:false. Server normalizes returnTo.', { auth: 'auth-flow-specific-checks', body: ref(body), content, errors: [...errors] }) };
  paths['/api/auth/logout'] = { post: operation('logoutAccount', 'Sign out the local session with trusted Origin and JSON body.', { auth: 'auth-flow-specific-checks', body: { type: 'object' }, content: json({ type: 'object', required: ['signedOut'], properties: { signedOut: { const: true } } }), errors: [400, 401, 403, 500] }) };
  paths['/api/auth/password'] = { post: operation('updatePassword', 'Verified owner password change; policy failure returns updated:false with HTTP 200. recovery=true signs out globally; otherwise signs out other sessions.', { body: ref('PasswordRequest'), content: json(ref('PasswordResult')), errors: [400, 401, 403, 500, 503] }) };
  for (const path of ['/api/public-config', '/api/meta']) {
    const unavailable = paths[path]?.get?.responses['503'];
    if (!unavailable) throw new Error(`Missing runtime API unavailable response: ${path}`);
    unavailable.headers = { 'Cache-Control': { schema: { type: 'string', const: 'no-store' } } };
  }
  const chat = paths['/api/chat']?.post;
  if (!chat) throw new Error('Missing chat API documentation');
  chat['x-sse'] = { framing: 'data: <JSON>\n\n', schema: 'chatEventSchema', events: domain.chatEventSchema.options.map(option => option.shape.type.value), terminalEvents: ['message.completed', 'stream.failed'] };
  return {
    openapi: '3.1.0',
    info: { title: 'ZImage Web API', version: '1.0.0', description: 'Existing v1 methods plus runtime discovery. No provider secrets. Structural input-schema projections retain domain fields; custom refinements, normalization, ownership and engine dispatch remain enforced by existing handlers. Media types without schema are explicitly unmodeled, not complete DTO contracts. x-cache-control records success-handler evidence only; not-set-by-handler does not assert public caching. Implicit HEAD/OPTIONS, Proxy/Cookie refresh, ingress/CDN behavior and real provider/queue/billing readiness require separate HTTP/environment acceptance.' },
    components: { schemas: schemas(), securitySchemes: {
      // Preserve the published key for consumers; actual Supabase SSR cookies
      // may be project-specific/chunked. Cookie presence never proves ownership.
      anonymousSession: { in: 'cookie', name: 'sb-access-token', type: 'apiKey', description: 'Legacy documentation key. Existing Supabase SSR session cookies are verified via require_verified_user_id and route ownership; this historical name is illustrative, not a new token endpoint.' },
    } },
    paths, security: [{ anonymousSession: [] }], servers: [{ url: '/' }],
  };
}
