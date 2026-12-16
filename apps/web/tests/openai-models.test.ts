import {afterEach,expect,it,vi}from'vitest';
import {CHAT_PROVIDER_MODELS,resolveImageModel}from'@zimage/domain';
import {resolveChatProvider}from'@/server/chat/chat-providers';
import {useWorkspaceStore}from'@/store/workspace-store';
import {saveComposer,loadComposer}from'@/store/composer-storage';
afterEach(()=>{vi.unstubAllEnvs();useWorkspaceStore.getState().reset();});
it('registers gpt-6.1-sol as the single chat ID and preserves a session draft selection',()=>{
 expect(CHAT_PROVIDER_MODELS.map(v=>v.id)).toEqual(['gpt-6.1-sol']);
 useWorkspaceStore.getState().setSelectedChatModel('gpt-6.1-sol');expect(useWorkspaceStore.getState().selectedChatModel).toBe('gpt-6.1-sol');
 saveComposer('openai-test',useWorkspaceStore.getState());expect(loadComposer('openai-test')?.selectedChatModel).toBe('gpt-6.1-sol');
});
it('pins gpt-6.1-sol to the official endpoint and an independent server credential',()=>{
 vi.stubEnv('ZIMAGE_OPENAI_ENABLED','true');vi.stubEnv('SUPABASE_SECRET_KEY','sb_secret_test_only');vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://project.supabase.co');
 expect(resolveChatProvider('gpt-6.1-sol')).toMatchObject({model:'gpt-6.1-sol',endpoint:'https://project.supabase.co/functions/v1/openai-chat',provider:'gpt-6.1-sol'});
});
it('rejects OpenAI before transport when disabled or missing its key',()=>{
 vi.stubEnv('ZIMAGE_OPENAI_ENABLED','false');vi.stubEnv('SUPABASE_SECRET_KEY','sb_secret_test_only');vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://project.supabase.co');expect(()=>resolveChatProvider('gpt-6.1-sol')).toThrow();
 vi.stubEnv('ZIMAGE_OPENAI_ENABLED','true');vi.stubEnv('SUPABASE_SECRET_KEY','');expect(()=>resolveChatProvider('gpt-6.1-sol')).toThrow();
});
it.each(['gpt-image-2.6-flare','gpt-image-2.6-sunburst'])('registers %s with all 5 aspect ratios and 1K resolution',model=>{
 expect(resolveImageModel({provider:'openai',model})).toMatchObject({provider:'openai',model,capability:{resolutions:['1K'],aspectRatios:['1:1','3:4','4:3','9:16','16:9'],maxReferences:10}});
});
