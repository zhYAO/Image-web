import type { SupabaseClient } from '@supabase/supabase-js';
import { decodeRaster, fitInsideRaster, orientRaster, RASTER_LIMITS, withRasterWork, writeRaster } from '../images/raster-engine';
import { isolatedRaster, runImageTool } from '../native/image-tool';
import { inspectRaster, type RasterFormat } from '../images/raster-header';
import { recentlyUploaded } from '../assets/recent-uploads';
import { ApiRouteError } from '../api-error';
import { assertActiveBusinessSession } from '../session-access';
import { commerceAnalysisRequestSchema, isReferenceMime, isReferenceSize, MAX_UPLOAD_BYTES } from '@zimage/domain';
import type { Database } from '@/lib/supabase/database.generated';

type ReferenceRow = Pick<Database['public']['Tables']['reference_uploads']['Row'],
  'user_id' | 'session_id' | 'status' | 'write_state' | 'storage_bucket' | 'storage_path' |
  'mime_type' | 'size_bytes' | 'upload_expires_at'>;

export function activeReference(row: ReferenceRow, userId: string, sessionId: string) {
  return row.user_id === userId && row.session_id === sessionId &&
    row.status === 'active' && row.write_state === 'ready' &&
    Date.parse(row.upload_expires_at) > Date.now() && row.storage_bucket === 'uploads' &&
    row.storage_path.startsWith(`${userId}/${sessionId}/references/`) &&
    isReferenceSize(row.size_bytes) && isReferenceMime(row.mime_type);
}

type ReferenceRequest = Pick<ReturnType<typeof commerceAnalysisRequestSchema.parse>, "sessionId" | "references">;

export async function ownedReferenceMetadata(admin:SupabaseClient,userId:string,request:ReferenceRequest, maxBytes=30*1024*1024) {
 await assertActiveBusinessSession(admin,userId,request.sessionId,{retryOnUnavailable:true});
 const {data,error}=await admin.from('reference_uploads').select('id,user_id,session_id,status,write_state,upload_expires_at,storage_bucket,storage_path,size_bytes,mime_type,source_generation_id').eq('user_id',userId).eq('session_id',request.sessionId).in('id',request.references.map(r=>r.id));
 if(error) throw new ApiRouteError({code:'service_not_ready',status:503,retryable:true,message:'暂时无法核对原图，请稍后重试。'});
 if(data?.length!==request.references.length) throw Error('reference_forbidden');
 let sourceBytes = 0;
 return request.references.map(ref => {
  const row=data.find(r=>r.id===ref.id);
  if (!row || !activeReference(row, userId, request.sessionId)) throw Error('reference_expired_or_forbidden');
  sourceBytes += row.size_bytes;
  if (sourceBytes > maxBytes) throw Error('analysis_input_too_large');
  return {ref,row};
 });
}

export async function loadOwnedAnalysisReferences(admin:SupabaseClient,userId:string,request:ReferenceRequest, maxSide = 2048) {
 const references=await ownedReferenceMetadata(admin,userId,request);
 const results=[]; let total=0,normalized=0;
 for(const {ref,row} of references) {
  if (Date.parse(row.upload_expires_at) <= Date.now()) throw Error('reference_expired_or_forbidden');
  const local = recentlyUploaded(row);
  const source = local ? { data: local, error: null } : await admin.storage.from('uploads').download(row.storage_path);
  if(source.error || !source.data || !isReferenceSize(source.data.size)) throw Error('reference_unavailable');
  total+=source.data.size; if(total>30*1024*1024) throw Error('analysis_input_too_large');
  const file = source.data;
  const bytes = await withRasterWork(async () => {
   const input = new Uint8Array(await file.arrayBuffer());
   const limits = { ...RASTER_LIMITS, maxBytes:MAX_UPLOAD_BYTES, expectedFormat:row.mime_type.slice(6) as RasterFormat };
   if (isolatedRaster()) return runImageTool('analysis', input, inspectRaster(input, limits), 4*1024*1024, {side:maxSide});
   const { pixels, meta } = await decodeRaster(input, limits);
   return writeRaster(fitInsideRaster(orientRaster(pixels,meta.orientation),maxSide,maxSide,false),'png');
  });
  normalized+=bytes.length;
  if(normalized>16*1024*1024)throw Error('analysis_input_too_large');
  if(bytes.length>4*1024*1024) throw Error('analysis_image_too_large');
  results.push({...ref,dataUrl:`data:image/png;base64,${Buffer.from(bytes).toString('base64')}`});
 }
 return results;
}
